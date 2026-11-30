// Leituras da gestão de contas. Cada uma numa transação READ ONLY /
// REPEATABLE READ, com a autorização relida no banco ANTES da consulta, como
// em platform.service.ts. Nenhuma devolve hash, token, link ou dado de sessão
// além de contagens.
//
// Os contadores vêm do mesmo conjunto filtrado da lista (sem o filtro de
// situação, que é o que eles detalham), nunca da página carregada.
import { effectiveOverrides } from '../common/tenant-authorization.js';
import { isManagerPermission } from '../common/manager-permissions.js';
import { accessSubject, legacySubject } from '../common/access-evaluation.js';
import { INDIVIDUAL_PERMISSIONS } from '../common/individual-permissions.js';
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { PlatformRole } from '../entities/enums/platform-role.enum.js';
import type { EstablishmentRole } from '../entities/enums/establishment-role.enum.js';
import type { Permission } from '../entities/enums/permission.enum.js';
import { PermissionMode } from '../entities/enums/permission-mode.enum.js';
import { EFFECTIVE_PLATFORM_PERMISSIONS, platformCapabilities } from '../platform/platform-access.js';
import type { AuditQuery, InvitesQuery, UsersQuery } from './accounts.dto.js';
import { canManageAccount, loadActor, platformDataVisibility, requireCapability, type Actor } from './actor.js';
import { INVITE_COLUMNS, INVITE_FROM, INVITE_STATUS_SQL, type InviteView } from './invite-views.js';
import { PASSWORD_RESET_COLUMNS, PASSWORD_RESET_FROM, type PasswordResetView } from './password-resets.service.js';
import {
  EFFECTIVE_TENANT_PERMISSIONS,
  EFFECTIVE_TENANT_ROLES,
  TENANT_AREAS,
  tenantEffectiveAccess,
} from './tenant-effective-access.js';
import { MAX_INVITE_SENDS } from './account-token.js';
import { STAFF_PERMISSIONS } from '../team/staff-access.js';
import { MODULAR_PLAN_ID } from '../commercial/modular-plan.js';

const escaparLike = (texto: string) => `%${texto.replace(/[\\%_]/g, '\\$&')}%`;

interface Filtro {
  sql: string;
  values: unknown[];
}

function juntar(clausulas: string[]): string {
  return clausulas.length ? `WHERE ${clausulas.join(' AND ')}` : '';
}

const TENANT_NAME = `(SELECT COALESCE(un.name, t.slug::text) FROM units un
  WHERE un.tenant_id = t.id AND un.is_primary = true ORDER BY un.created_at, un.id LIMIT 1)`;

interface MembershipRow {
  id: string;
  tenantId: string;
  tenantName: string;
  tenantSlug: string;
  tenantStatus: string;
  role: EstablishmentRole;
  accessModel: string;
  status: string;
  professional: { id: string; name: string; active: boolean } | null;
  createdAt: string;
  permissionsConfirmed: boolean;
  overrides: { permission: Permission; mode: PermissionMode }[];
}

function vinculoParaTela(row: MembershipRow) {
  // Os mesmos ajustes que as rotas usam: o gerente sem confirmação do dono
  // (e, no INDIVIDUAL, qualquer papel sem ela) não tem nenhum `GRANTED`
  // valendo. O modelo do vínculo decide a regra, como nas rotas.
  const subject = accessSubject(row.role, row.accessModel);
  const valem = effectiveOverrides(subject, row.permissionsConfirmed, row.overrides);
  const concessaoQueVale = (o: { permission: string; mode: string }) =>
    o.mode === PermissionMode.GRANTED &&
    (subject.accessModel === 'INDIVIDUAL'
      ? subject.role !== 'DONO' && row.permissionsConfirmed && (INDIVIDUAL_PERMISSIONS as readonly string[]).includes(o.permission)
      : (STAFF_PERMISSIONS as readonly string[]).includes(o.permission) ||
        (row.role === 'GERENTE' && row.permissionsConfirmed && isManagerPermission(o.permission)));
  const denied = row.overrides.filter((o) => o.mode === PermissionMode.DENIED).map((o) => o.permission);
  return {
    id: row.id,
    tenant: { id: row.tenantId, name: row.tenantName, slug: row.tenantSlug, status: row.tenantStatus },
    role: row.role,
    /** `SUSPENDED`: o dono suspendeu este acesso; o vínculo não opera. */
    status: row.status,
    professional: row.professional,
    roleHasAccess: EFFECTIVE_TENANT_ROLES.includes(row.role),
    createdAt: row.createdAt,
    deniedPermissions: denied.filter((p) => EFFECTIVE_TENANT_PERMISSIONS.includes(p)).sort(),
    /** Ajustes antigos sem efeito em nenhuma rota (ex.: `GRANTED`): só
     * mostrados, nunca editados aqui. */
    ineffectiveOverrides: row.overrides
      .filter((o) => o.mode !== PermissionMode.DENIED || !EFFECTIVE_TENANT_PERMISSIONS.includes(o.permission))
      .filter((o) => !concessaoQueVale(o))
      .map((o) => `${o.mode}:${o.permission}`)
      .sort(),
    effectiveAccess: tenantEffectiveAccess(subject, valem),
  };
}

const MEMBERSHIP_COLUMNS = `m.id, m.tenant_id AS "tenantId", ${TENANT_NAME} AS "tenantName",
    t.slug AS "tenantSlug", t.status AS "tenantStatus", m.role, m.access_model AS "accessModel", m.status, m.created_at AS "createdAt",
    m.permissions_confirmed_at IS NOT NULL AS "permissionsConfirmed",
    (SELECT json_build_object('id', p.id, 'name', p.name, 'active', p.active) FROM professionals p
      WHERE p.tenant_id = m.tenant_id AND p.id = m.professional_id) AS professional,
    COALESCE((SELECT json_agg(json_build_object('permission', o.permission, 'mode', o.mode) ORDER BY o.permission)
      FROM membership_permission_overrides o WHERE o.membership_id = m.id AND o.tenant_id = m.tenant_id), '[]'::json)
      AS overrides`;
const MEMBERSHIP_FROM = `FROM memberships m JOIN tenants t ON t.id = m.tenant_id`;
const MEMBERSHIP_SELECT = `SELECT ${MEMBERSHIP_COLUMNS} ${MEMBERSHIP_FROM}`;

/** Convite de responsável (DONO) ainda pendente para a conta `u`. "Pendente"
 * é o mesmo de `INVITE_STATUS_SQL`: convite vencido não conta. */
const PENDING_OWNER_INVITE = `oi.target_user_id = u.id AND oi.type = 'ESTABLISHMENT' AND oi.status = 'PENDING'
  AND oi.establishment_role = 'DONO' AND oi.expires_at > now() AND oi.tenant_id IS NOT NULL`;

/** Estabelecimentos dos quais a conta `u` é responsável: vínculo DONO real
 * ou convite de DONO pendente. Vínculos de funcionário nunca entram. */
const OWNED_TENANT_IDS = `(SELECT om.tenant_id FROM memberships om WHERE om.user_id = u.id AND om.role = 'DONO'
  UNION SELECT oi.tenant_id FROM invites oi WHERE ${PENDING_OWNER_INVITE})`;

/** Aba "Contas dos estabelecimentos": só quem é responsável por ao menos um
 * estabelecimento. Conta só de funcionário fica na equipe de cada
 * estabelecimento; conta sem vínculo nenhum não é presumida cliente; papel de
 * plataforma não entra na decisão (conta com os dois aparece pelo vínculo, sem
 * os dados administrativos). Nada é apagado nem alterado. */
export const ESTABLISHMENT_ACCOUNT_SQL = `EXISTS ${OWNED_TENANT_IDS}`;

/** Aba "Administradores do sistema": contas com papel de plataforma. */
export const ADMIN_ACCOUNT_SQL = `u.platform_role IS NOT NULL`;

/** Uma linha por estabelecimento do responsável, sem repetir a conta: vínculo
 * DONO (`OWNER`) ou convite pendente (`PENDING_INVITE`) para um
 * estabelecimento em que ainda não é dono. */
const OWNED_ESTABLISHMENTS_JSON = `COALESCE((SELECT json_agg(json_build_object('tenantId', t.id, 'tenantName', ${TENANT_NAME},
    'tenantStatus', t.status, 'relation', x.relation, 'membershipStatus', x.membership_status) ORDER BY x.created_at, t.id)
  FROM (SELECT om.tenant_id, 'OWNER' AS relation, om.status::text AS membership_status, om.created_at
          FROM memberships om WHERE om.user_id = u.id AND om.role = 'DONO'
        UNION ALL
        SELECT DISTINCT ON (oi.tenant_id) oi.tenant_id, 'PENDING_INVITE', NULL, oi.created_at
          FROM invites oi WHERE ${PENDING_OWNER_INVITE}
           AND NOT EXISTS (SELECT 1 FROM memberships xm WHERE xm.user_id = u.id AND xm.tenant_id = oi.tenant_id AND xm.role = 'DONO')) x
  JOIN tenants t ON t.id = x.tenant_id), '[]'::json)`;

@Injectable()
export class AccountsDirectoryService {
  constructor(private readonly dataSource: DataSource) {}

  private read<T>(actorId: string, operation: (manager: EntityManager, actor: Actor) => Promise<T>): Promise<T> {
    return this.dataSource.transaction('REPEATABLE READ', async (manager) => {
      await manager.query('SET TRANSACTION READ ONLY');
      const actor = await loadActor(manager, actorId);
      if (!actor.caps.viewDirectory) throw new ForbiddenException('Sem acesso à administração da plataforma.');
      return operation(manager, actor);
    });
  }

  /** Para rotas que não leem o diretório mas só servem ao portal: a mesma
   * recusa de quem não é proprietário da plataforma. */
  async assertViewer(actorId: string): Promise<void> {
    const actor = await loadActor(this.dataSource.manager, actorId);
    if (!actor.caps.viewDirectory) throw new ForbiddenException('Sem acesso à administração da plataforma.');
  }

  async access(actorId: string) {
    const actor = await loadActor(this.dataSource.manager, actorId);
    return {
      canViewEstablishments: actor.caps.viewDirectory,
      capabilities: actor.caps,
      platformRole: actor.caps.viewDirectory ? actor.platformRole : null,
    };
  }

  /** O que cada papel e permissão faz DE FATO nesta versão (gerado das
   * mesmas funções usadas pelas rotas). */
  roles(actorId: string) {
    return this.read(actorId, async () => ({
      platformRoles: Object.values(PlatformRole).map((role) => ({
        role,
        withoutPermissions: platformCapabilities({ status: 'ACTIVE' as never, platformRole: role, platformPermissions: [] }),
        withEffectivePermissions: platformCapabilities({
          status: 'ACTIVE' as never,
          platformRole: role,
          platformPermissions: [...EFFECTIVE_PLATFORM_PERMISSIONS],
        }),
      })),
      effectivePlatformPermissions: EFFECTIVE_PLATFORM_PERMISSIONS,
      tenantAreas: TENANT_AREAS.map((area) => ({ key: area.key, label: area.label })),
      effectiveTenantRoles: EFFECTIVE_TENANT_ROLES,
      effectiveTenantPermissions: EFFECTIVE_TENANT_PERMISSIONS,
      tenantRoleAccess: (['DONO', 'GERENTE', 'RECEPCIONISTA', 'PROFISSIONAL'] as EstablishmentRole[]).map((role) => ({
        role,
        // Tabela de referência dos papéis, sem vínculo: o que cada papel tem
        // sem ajuste nenhum no modelo LEGADO (no INDIVIDUAL, nada sem concessão).
        areas: tenantEffectiveAccess(legacySubject(role), []).filter((a) => a.allowed).map((a) => a.key),
      })),
      maxInviteSends: MAX_INVITE_SENDS,
    }));
  }

  /** Planos do catálogo com o preço em vigor de cada ciclo (`null`:
   * pendente, nunca gratuito), para a criação de estabelecimento. */
  plans(actorId: string) {
    const preco = (ciclo: string) =>
      `(SELECT pp.amount_cents FROM plan_prices pp WHERE pp.plan_id = plans.id AND pp.billing_cycle = '${ciclo}'
         ORDER BY pp.recorded_at DESC, pp.id DESC LIMIT 1)`;
    return this.read(actorId, (manager) =>
      manager.query(
        `SELECT id, code, name, price_cents AS "catalogPriceCents", max_professionals AS "maxProfessionals",
                max_units AS "maxUnits",
                json_build_object('MONTHLY', ${preco('MONTHLY')}, 'QUARTERLY', ${preco('QUARTERLY')}) AS "cyclePrices"
           FROM plans WHERE id <> '${MODULAR_PLAN_ID}' ORDER BY max_professionals, name, id`,
      ),
    );
  }

  establishmentOptions(actorId: string) {
    return this.read(actorId, async (manager) => {
      const items = await manager.query<{ id: string; name: string }[]>(
        `SELECT t.id, ${TENANT_NAME} AS name FROM tenants t ORDER BY 2, t.id LIMIT 501`,
      );
      return { items: items.slice(0, 500), truncated: items.length > 500 };
    });
  }

  listUsers(actorId: string, query: UsersQuery) {
    return this.read(actorId, async (manager, actor) => {
      const admins = query.scope === 'ADMINS';
      // Contas administrativas: só quem cuida dos acessos da plataforma.
      if (admins) requireCapability(actor, 'managePlatformAccess');
      // A aba vale antes da busca, da paginação e dos contadores.
      const base: string[] = [admins ? ADMIN_ACCOUNT_SQL : ESTABLISHMENT_ACCOUNT_SQL];
      const values: unknown[] = [];
      if (query.q) {
        values.push(escaparLike(query.q));
        const n = values.length;
        const daConta = `u.name ILIKE $${n} OR u.email::text ILIKE $${n} OR u.username::text ILIKE $${n}`;
        base.push(
          admins
            ? `(${daConta})`
            : `(${daConta} OR EXISTS (SELECT 1 FROM tenants t WHERE t.id IN ${OWNED_TENANT_IDS}
                AND (${TENANT_NAME} ILIKE $${n} OR t.slug::text ILIKE $${n})))`,
        );
      }
      if (query.tenantId && !admins) {
        values.push(query.tenantId);
        base.push(`$${values.length} IN ${OWNED_TENANT_IDS}`);
      }
      const comSituacao = [...base];
      const valoresComSituacao = [...values];
      if (query.status) {
        valoresComSituacao.push(query.status);
        comSituacao.push(`u.status = $${valoresComSituacao.length}::user_status`);
      }
      const filtro: Filtro = { sql: juntar(comSituacao), values: valoresComSituacao };
      const [count] = await manager.query<{ total: number }[]>(
        `SELECT count(*)::int AS total FROM users u ${filtro.sql}`,
        filtro.values,
      );
      // Cada aba devolve só os dados dela: a de estabelecimentos nunca leva
      // papel nem permissão de plataforma, a de administradores nunca leva
      // vínculos com estabelecimentos.
      const colunasDaAba = admins
        ? `u.platform_role AS "platformRole"`
        : `${OWNED_ESTABLISHMENTS_JSON} AS establishments`;
      const items = await manager.query(
        `SELECT u.id, u.name, COALESCE(u.email::text, u.username::text) AS email, u.status, u.email_verified AS "emailVerified",
                u.created_at AS "createdAt", u.updated_at AS "updatedAt",
                EXISTS (SELECT 1 FROM credentials c WHERE c.user_id = u.id) AS "hasPassword",
                ${colunasDaAba}
           FROM users u ${filtro.sql}
          ORDER BY u.created_at DESC, u.id DESC
          LIMIT $${filtro.values.length + 1} OFFSET $${filtro.values.length + 2}`,
        [...filtro.values, query.pageSize, (query.page - 1) * query.pageSize],
      );
      const [summary] = await manager.query<Record<string, number>[]>(
        `SELECT count(*)::int AS total,
                count(*) FILTER (WHERE u.status = 'ACTIVE')::int AS active,
                count(*) FILTER (WHERE u.status = 'INVITED')::int AS invited,
                count(*) FILTER (WHERE u.status = 'SUSPENDED')::int AS suspended
           FROM users u ${juntar(base)}`,
        values,
      );
      return { scope: query.scope, items, total: count.total, page: query.page, pageSize: query.pageSize, summary };
    });
  }

  userDetail(actorId: string, userId: string) {
    return this.read(actorId, async (manager, actor) => {
      const [user] = await manager.query<
        {
          id: string;
          name: string;
          email: string;
          phone: string | null;
          status: string;
          emailVerified: boolean;
          platformRole: PlatformRole | null;
          platformPermissions: string[];
          createdAt: string;
          updatedAt: string;
          lastSeenAt: string | null;
          hasPassword: boolean;
          activeSessions: number;
        }[]
      >(
        `SELECT u.id, u.name, COALESCE(u.email::text, u.username::text) AS email, u.phone, u.status, u.email_verified AS "emailVerified",
                u.platform_role AS "platformRole", COALESCE(u.platform_permissions::text[], '{}') AS "platformPermissions",
                u.created_at AS "createdAt", u.updated_at AS "updatedAt", u.last_seen_at AS "lastSeenAt",
                EXISTS (SELECT 1 FROM credentials c WHERE c.user_id = u.id) AS "hasPassword",
                (SELECT count(*)::int FROM sessions s WHERE s.user_id = u.id AND s.revoked_at IS NULL
                  AND s.expires_at > now()) AS "activeSessions"
           FROM users u WHERE u.id = $1`,
        [userId],
      );
      if (!user) throw new NotFoundException('Conta não encontrada.');
      const memberships = await manager.query<MembershipRow[]>(
        `${MEMBERSHIP_SELECT} WHERE m.user_id = $1 ORDER BY m.created_at, m.id`,
        [userId],
      );
      const invites = await manager.query<{ invite: InviteView }[]>(
        `SELECT ${INVITE_COLUMNS} ${INVITE_FROM} WHERE i.target_user_id = $1 ORDER BY i.created_at DESC, i.id DESC LIMIT 20`,
        [userId],
      );
      // `latestPasswordReset` mantém o contrato do web anterior ao
      // autoatendimento, que lê `requestedBy.name` sem conferir: só links da
      // administração (sempre com autor). O link de "Esqueci minha senha"
      // (sem autor) vai em campo próprio, que o web anterior ignora.
      const ultimoLink = (origem: 'ADMIN' | 'SELF_SERVICE') =>
        manager.query<{ reset: PasswordResetView }[]>(
          `SELECT ${PASSWORD_RESET_COLUMNS} FROM ${PASSWORD_RESET_FROM}
            WHERE r.user_id = $1 AND r.origin = $2 ORDER BY r.created_at DESC, r.id DESC LIMIT 1`,
          [userId, origem],
        );
      const [reset] = await ultimoLink('ADMIN');
      const [resetProprio] = await ultimoLink('SELF_SERVICE');
      const visibilidade = platformDataVisibility(actor, {
        platformRole: user.platformRole,
        hasEstablishmentLink:
          memberships.length > 0 || invites.some((linha) => linha.invite.type === 'ESTABLISHMENT'),
      });
      if (visibilidade === 'NOT_FOUND') throw new NotFoundException('Conta não encontrada.');
      const ocultar = visibilidade === 'HIDDEN';
      // `pode` usa o papel real: ocultar o dado nunca libera uma ação.
      const pode = canManageAccount(actor, { id: user.id, platformRole: user.platformRole });
      return {
        ...user,
        platformRole: ocultar ? null : user.platformRole,
        platformPermissions: ocultar ? [] : user.platformPermissions,
        /** Dados de plataforma omitidos para quem olha (conta classificada
         * pelo vínculo com estabelecimento). */
        platformDataHidden: ocultar,
        platformCapabilities: platformCapabilities(
          ocultar
            ? null
            : {
                status: user.status as never,
                platformRole: user.platformRole ?? undefined,
                platformPermissions: user.platformPermissions as never,
              },
        ),
        ineffectivePlatformPermissions: ocultar
          ? []
          : user.platformPermissions.filter((p) => !EFFECTIVE_PLATFORM_PERMISSIONS.includes(p as never)),
        memberships: memberships.map(vinculoParaTela),
        invites: invites.map((linha) => linha.invite).filter((c) => !ocultar || c.type === 'ESTABLISHMENT'),
        latestPasswordReset: reset?.reset ?? null,
        latestSelfServicePasswordReset: resetProprio?.reset ?? null,
        /** O que a conta que está olhando pode fazer aqui (o servidor confere
         * de novo em cada operação). */
        allowedActions: {
          edit: pode,
          block: pode && user.status !== 'SUSPENDED',
          reactivate: pode && user.status === 'SUSPENDED',
          resetPassword: pode && user.status === 'ACTIVE' && user.hasPassword,
          changePlatformAccess: actor.caps.managePlatformAccess && user.id !== actor.id,
          manageMemberships: pode,
        },
      };
    });
  }

  establishmentMembers(actorId: string, tenantId: string) {
    return this.read(actorId, async (manager, actor) => {
      const [tenant] = await manager.query<{ id: string }[]>('SELECT id FROM tenants WHERE id = $1', [tenantId]);
      if (!tenant) throw new NotFoundException('Estabelecimento não encontrado.');
      const rows = await manager.query<
        (MembershipRow & { userId: string; userName: string; userEmail: string; userStatus: string; platformRole: PlatformRole | null })[]
      >(
        `SELECT ${MEMBERSHIP_COLUMNS}, u.id AS "userId", u.name AS "userName", COALESCE(u.email::text, u.username::text) AS "userEmail",
                u.status AS "userStatus", u.platform_role AS "platformRole"
           ${MEMBERSHIP_FROM} JOIN users u ON u.id = m.user_id
          WHERE m.tenant_id = $1 ORDER BY m.created_at, m.id`,
        [tenantId],
      );
      const invites = await manager.query<{ invite: InviteView }[]>(
        `SELECT ${INVITE_COLUMNS} ${INVITE_FROM} WHERE i.tenant_id = $1 AND ${INVITE_STATUS_SQL} = 'PENDING'
          ORDER BY i.created_at DESC, i.id DESC`,
        [tenantId],
      );
      return {
        members: rows.map((row) => ({
          ...vinculoParaTela(row),
          user: { id: row.userId, name: row.userName, email: row.userEmail, status: row.userStatus },
          canManage: canManageAccount(actor, { id: row.userId, platformRole: row.platformRole }),
        })),
        pendingInvites: invites.map((linha) => linha.invite),
        canInvite: actor.caps.manageEstablishments,
      };
    });
  }

  listInvites(actorId: string, query: InvitesQuery) {
    return this.read(actorId, async (manager) => {
      const base: string[] = [];
      const values: unknown[] = [];
      if (query.q) {
        values.push(escaparLike(query.q));
        base.push(`(i.target_name ILIKE $${values.length} OR i.target_email::text ILIKE $${values.length})`);
      }
      if (query.tenantId) {
        values.push(query.tenantId);
        base.push(`i.tenant_id = $${values.length}`);
      }
      const comSituacao = [...base];
      const valoresComSituacao = [...values];
      if (query.status) {
        valoresComSituacao.push(query.status);
        comSituacao.push(`${INVITE_STATUS_SQL} = $${valoresComSituacao.length}`);
      }
      const [count] = await manager.query<{ total: number }[]>(
        `SELECT count(*)::int AS total ${INVITE_FROM} ${juntar(comSituacao)}`,
        valoresComSituacao,
      );
      const items = await manager.query<{ invite: InviteView }[]>(
        `SELECT ${INVITE_COLUMNS} ${INVITE_FROM} ${juntar(comSituacao)}
          ORDER BY i.created_at DESC, i.id DESC
          LIMIT $${valoresComSituacao.length + 1} OFFSET $${valoresComSituacao.length + 2}`,
        [...valoresComSituacao, query.pageSize, (query.page - 1) * query.pageSize],
      );
      const [summary] = await manager.query<Record<string, number>[]>(
        `SELECT count(*)::int AS total,
                count(*) FILTER (WHERE ${INVITE_STATUS_SQL} = 'PENDING')::int AS pending,
                count(*) FILTER (WHERE ${INVITE_STATUS_SQL} = 'ACCEPTED')::int AS accepted,
                count(*) FILTER (WHERE ${INVITE_STATUS_SQL} = 'EXPIRED')::int AS expired,
                count(*) FILTER (WHERE ${INVITE_STATUS_SQL} = 'REVOKED')::int AS revoked,
                count(*) FILTER (WHERE ${INVITE_STATUS_SQL} = 'PENDING'
                  AND i.delivery_status IN ('FAILED', 'NOT_CONFIGURED'))::int AS "deliveryProblems"
           ${INVITE_FROM} ${juntar(base)}`,
        values,
      );
      return {
        items: items.map((linha) => linha.invite),
        total: count.total,
        page: query.page,
        pageSize: query.pageSize,
        summary,
      };
    });
  }

  listAudit(actorId: string, query: AuditQuery) {
    return this.read(actorId, async (manager) => {
      const clausulas: string[] = [];
      const values: unknown[] = [];
      if (query.action) {
        values.push(query.action);
        clausulas.push(`a.action::text = $${values.length}`);
      }
      if (query.tenantId) {
        values.push(query.tenantId);
        clausulas.push(`a.tenant_id = $${values.length}`);
      }
      if (query.targetUserId) {
        values.push(query.targetUserId);
        clausulas.push(`(a.target_user_id = $${values.length} OR a.actor_user_id = $${values.length})`);
      }
      const where = juntar(clausulas);
      const [count] = await manager.query<{ total: number }[]>(
        `SELECT count(*)::int AS total FROM audit_logs a ${where}`,
        values,
      );
      const items = await manager.query(
        `SELECT a.id, a.occurred_at AS "occurredAt", a.action, a.summary,
                json_build_object('id', a.actor_user_id, 'name', a.actor_name) AS actor,
                CASE WHEN tu.id IS NULL THEN NULL ELSE json_build_object('id', tu.id, 'name', tu.name, 'email', COALESCE(tu.email::text, tu.username::text)) END
                  AS target,
                CASE WHEN t.id IS NULL THEN NULL ELSE json_build_object('id', t.id, 'name', ${TENANT_NAME}) END AS tenant,
                a.previous_data AS "previousData", a.new_data AS "newData"
           FROM audit_logs a
           LEFT JOIN users tu ON tu.id = a.target_user_id
           LEFT JOIN tenants t ON t.id = a.tenant_id
           ${where}
          ORDER BY a.occurred_at DESC, a.id DESC
          LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
        [...values, query.pageSize, (query.page - 1) * query.pageSize],
      );
      return { items, total: count.total, page: query.page, pageSize: query.pageSize };
    });
  }
}
