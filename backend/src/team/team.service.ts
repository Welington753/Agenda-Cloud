// "Equipe e acessos": o dono vê os acessos da equipe (profissionais e
// gerentes), os profissionais sem acesso e os convites antigos ainda
// pendentes, e administra os acessos de equipe.
//
// O que cada ação faz (e o que NÃO faz):
//
// - Suspender: o vínculo fica `SUSPENDED`. A pessoa deixa de operar ESTE
//   estabelecimento já na próxima requisição; a conta, a senha, as sessões e
//   os acessos a outros estabelecimentos continuam. Libera a vaga do plano.
// - Reativar: volta a `ACTIVE` se houver vaga, se o profissional ligado (o
//   do funcionário sempre; o do gerente, quando há) estiver ativo e se a
//   CONTA não estiver bloqueada pela administração da plataforma (só ela
//   reativa uma conta bloqueada).
// - Remover acesso: apaga só este vínculo (e os ajustes dele). A conta e os
//   outros vínculos ficam; agenda, reservas e o cadastro do profissional ficam.
//   Recusado com venda em espera da pessoa (`ACESSO_COM_ESPERAS`) ou histórico
//   de caixa (`ACESSO_COM_HISTORICO`): ver membership-removal.ts.
// - Permissões: as três ações sobre os próprios atendimentos (quem tem
//   profissional ligado) e, no gerente, as áreas do estabelecimento — só as
//   que o próprio dono pode fazer, com as dependências junto
//   (team-permissions.ts). Salvar as permissões de um gerente é a
//   CONFIRMAÇÃO do dono: um gerente antigo só passa a ter área depois disso.
// - Perfil e profissional: troca o perfil (profissional ou gerente) e o
//   profissional ligado do MESMO vínculo, sem remover e recriar. A conta, o
//   login, a senha, as sessões e o histórico ficam. Nenhum agendamento muda
//   de profissional. O novo profissional segue as regras da criação (deste
//   estabelecimento, ativo, sem outro acesso e sem convite pendente). A vaga
//   não muda: os dois perfis ocupam vaga igual. As permissões vão junto, no
//   conjunto que o dono conferiu e confirmou na tela: a troca nunca concede
//   nada sozinha. Trocar o PERFIL só vale para a conta que é só deste
//   estabelecimento (sem papel na plataforma e sem outro vínculo).
//
// Só vínculos PROFISSIONAL, GERENTE e RECEPCIONISTA passam por aqui: o dono
// não altera outro dono nem a si mesmo, e nada aqui concede papel de
// plataforma. RECEPCIONISTA (docs/plans/vendas-v1.md) não tem profissional
// ligado e só recebe as concessões de vendas da lista dela.
//
// Mudanças de acesso exigem senha confirmada há pouco NESTA sessão (a mesma
// reautenticação da administração), e o histórico entra na mesma transação.
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { generateId } from '../entities/common/generate-id.js';
import { loadActor } from '../accounts/actor.js';
import { recordAudit } from '../accounts/audit.js';
import { requireRecentReauth } from '../accounts/reauth.js';
import { MAX_INVITE_SENDS } from '../accounts/account-token.js';
import { effectiveOverrides, type PermissionOverrideLike } from '../common/tenant-authorization.js';
import {
  MANAGER_AREA_LABELS,
  MANAGER_PERMISSIONS,
  MANAGER_PERMISSION_META,
  MANAGER_PERMISSION_REQUIRES,
  RECEPTIONIST_PERMISSIONS,
} from '../common/manager-permissions.js';
import {
  accessGrantedPermissions,
  accessSubject,
  effectiveAccess,
  type AccessSubject,
  type EffectivePermission,
} from '../common/access-evaluation.js';
import { isUniqueViolation } from '../auth/unique-violation.js';
import { featureEnabled } from '../commercial/commercial-gate.js';
import { SALES_NEW_SALE_FEATURES, canHandleSaleDraft } from '../sales/sales-access.js';
import {
  activeProfessionals,
  isOperational,
  lockTenantForSeats,
  seatLimitMessage,
  staffSeatUsage,
  EFFECTIVE_TEAM_USER_LIMIT_SQL,
} from './seats.js';
import {
  STAFF_PERMISSIONS,
  STAFF_PERMISSION_LABELS,
  type OverrideRow,
  type TeamRole,
} from './staff-access.js';
import { resolveTeamManager, type TeamManager } from './team-authorization.js';
import { removalBlockers, removalRefusal, type HeldSaleOfMembership } from './membership-removal.js';
import type { StaffAccessChangeDto, StaffPermissionsChangeDto, TeamPermission } from './team.dto.js';
import { validarConcessoes } from './team-permissions.js';
import { EstablishmentRole } from '../entities/enums/establishment-role.enum.js';
import { lockStaffMembership, profissionalLivre, type StaffMembershipRow } from './staff-membership.js';
import {
  INDIVIDUAL_AREA_LABELS,
  INDIVIDUAL_OFFER,
  NEEDS_PROFESSIONAL,
  notYetAvailable,
  isCashOffer,
  CASH_CONTROL_REQUIRES,
  OFFER_REQUIRES,
  accessVersion,
  APPROVAL_OFFER,
  individualApprovalFromRows,
  individualGrantedFromRows,
  individualMeta,
  legacyAccessAsIndividual,
} from './individual-team-access.js';
import { accessTemplatesView } from './access-templates.js';

const conflito = (code: string, message: string) => new ConflictException({ code, message });
const ROLE_LABEL: Readonly<Record<TeamRole, string>> = {
  PROFISSIONAL: 'profissional',
  GERENTE: 'gerente',
  RECEPCIONISTA: 'recepcionista',
};

/** Como o histórico nomeia o acesso: o individual tem o papel interno
 * GERENTE, que não é cargo nem perfil, e por isso não aparece como "gerente". */
function descricaoDoAcesso(v: Pick<StaffMembershipRow, 'role' | 'access_model'>): string {
  return v.access_model === 'INDIVIDUAL' ? 'Acesso individual' : `Acesso de ${ROLE_LABEL[v.role]}`;
}

const PAPEIS_DE_EQUIPE: readonly string[] = [
  EstablishmentRole.PROFISSIONAL,
  EstablishmentRole.GERENTE,
  EstablishmentRole.RECEPCIONISTA,
];

/** O que vale hoje para o vínculo, pela base comum
 * (common/access-evaluation.ts), com os ajustes EFETIVOS (sem a confirmação
 * exigida, nada). LEGADO: as três ações próprias e as áreas de gerente, na
 * ordem do catálogo; a recepcionista só as dela, o dono nenhuma. INDIVIDUAL:
 * as concessões do catálogo novo, que esta tela não edita. */
export function grantedTeamPermissions(
  subject: AccessSubject,
  permissionsConfirmed: boolean,
  overrides: readonly OverrideRow[],
): EffectivePermission[] {
  const valem = effectiveOverrides(subject, permissionsConfirmed, overrides) as unknown as PermissionOverrideLike[];
  return accessGrantedPermissions(effectiveAccess(subject, valem));
}

/** O vínculo está no modelo INDIVIDUAL: as rotas desta tela (formato antigo,
 * com o teto por papel) não gravam nada nele (docs/plans/permissoes-individuais.md,
 * seção 5.3). Recusa antes de qualquer conferência ou gravação. */
function recusarModeloNovo(vinculo: Pick<StaffMembershipRow, 'role' | 'access_model'>): void {
  if (accessSubject(vinculo.role, vinculo.access_model).accessModel === 'INDIVIDUAL') {
    throw conflito(
      'PERMISSOES_NO_MODELO_NOVO',
      'Este acesso usa as permissões individuais e não pode ser alterado por esta tela. Recarregue a página.',
    );
  }
}

/** O dono consegue concluir ou descartar TODAS estas esperas agora: a mesma
 * regra e os mesmos adicionais das rotas de espera. */
async function alcancaAsEsperas(manager: EntityManager, gestor: TeamManager, esperas: readonly HeldSaleOfMembership[]): Promise<boolean> {
  if (esperas.length === 0) return false;
  for (const recurso of SALES_NEW_SALE_FEATURES) if (!(await featureEnabled(manager, gestor.tenantId, recurso))) return false;
  return esperas.every((e) =>
    canHandleSaleDraft(gestor.subject, gestor.overrides ?? [], { kind: e.kind, ownDraft: e.createdByMembershipId === gestor.membershipId }),
  );
}

@Injectable()
export class TeamService {
  constructor(private readonly dataSource: DataSource) {}

  /** Acessos, profissionais, convites e vagas, numa leitura consistente. */
  overview(userId: string, tenantId: string, now = new Date()) {
    return this.dataSource.transaction('REPEATABLE READ', async (manager) => {
      await manager.query('SET TRANSACTION READ ONLY');
      const gestor = await resolveTeamManager(manager, userId, tenantId);
      const [tenant] = await manager.query<
        { name: string; slug: string; plan_name: string; max_professionals: number | null; team_user_limit: number }[]
      >(
        `SELECT COALESCE((SELECT name FROM units WHERE tenant_id = t.id AND is_primary = true ORDER BY created_at, id LIMIT 1),
                  t.slug::text) AS name, t.slug::text AS slug, p.name AS plan_name, p.max_professionals,
                ${EFFECTIVE_TEAM_USER_LIMIT_SQL} AS team_user_limit
           FROM tenants t JOIN plans p ON p.id = t.plan_id WHERE t.id = $1`,
        [gestor.tenantId],
      );
      const vagas = await staffSeatUsage(manager, gestor.tenantId, Number(tenant.team_user_limit), now);
      const ativos = await activeProfessionals(manager, gestor.tenantId);
      const profissionais = await manager.query<
        { id: string; name: string; active: boolean; future_appointments: number }[]
      >(
        `SELECT p.id, p.name, p.active,
                (SELECT count(*)::int FROM appointments a WHERE a.tenant_id = p.tenant_id AND a.professional_id = p.id
                   AND a.status IN ('PENDING', 'CONFIRMED') AND a.start_at > $2) AS future_appointments
           FROM professionals p WHERE p.tenant_id = $1 ORDER BY p.active DESC, p.name, p.id`,
        [gestor.tenantId, now],
      );
      const vinculos = await manager.query<
        {
          id: string;
          role: string;
          access_model: string;
          job_title: string | null;
          status: string;
          professional_id: string | null;
          user_id: string;
          name: string;
          email: string;
          sem_email: boolean;
          username: string | null;
          papel_plataforma: boolean;
          vinculos: number;
          user_status: string;
          status_changed_at: string | null;
          created_at: string;
          permissions_confirmed: boolean;
          overrides: OverrideRow[];
        }[]
      >(
        `SELECT m.id, m.role, m.access_model, m.job_title, m.status, m.professional_id, m.status_changed_at, m.created_at,
                m.permissions_confirmed_at IS NOT NULL AS permissions_confirmed,
                u.id AS user_id, u.name, COALESCE(u.email::text, u.username::text) AS email, u.email IS NULL AS sem_email,
                u.username::text AS username, u.platform_role IS NOT NULL AS papel_plataforma,
                (SELECT count(*)::int FROM memberships o WHERE o.user_id = u.id) AS vinculos,
                u.status AS user_status,
                COALESCE((SELECT json_agg(json_build_object('permission', o.permission, 'mode', o.mode))
                  FROM membership_permission_overrides o WHERE o.tenant_id = m.tenant_id AND o.membership_id = m.id),
                  '[]'::json) AS overrides
           FROM memberships m JOIN users u ON u.id = m.user_id
          WHERE m.tenant_id = $1 AND (m.professional_id IS NOT NULL OR m.role <> 'DONO')
          ORDER BY m.created_at, m.id`,
        [gestor.tenantId],
      );
      const convites = await manager.query<
        {
          id: string;
          professional_id: string;
          target_name: string;
          target_email: string;
          expires_at: string;
          send_count: number;
          delivery_status: string;
          delivery_failure: string | null;
          account_exists: boolean;
        }[]
      >(
        `SELECT i.id, i.professional_id, i.target_name, i.target_email, i.expires_at, i.send_count,
                i.delivery_status, i.delivery_failure,
                EXISTS (SELECT 1 FROM credentials c WHERE c.user_id = i.target_user_id) AS account_exists
           FROM invites i
          WHERE i.tenant_id = $1 AND i.professional_id IS NOT NULL AND i.status = 'PENDING' AND i.expires_at > $2`,
        [gestor.tenantId, now],
      );
      const profissionalPor = new Map(profissionais.map((p) => [p.id, p]));
      const vinculoPor = new Map(vinculos.filter((v) => v.professional_id).map((v) => [v.professional_id!, v]));
      const convitePor = new Map(convites.map((c) => [c.professional_id, c]));

      const acessoDe = (v: (typeof vinculos)[number]) => {
        const ehDono = v.role === EstablishmentRole.DONO;
        const deEquipe = PAPEIS_DE_EQUIPE.includes(v.role);
        return {
          membershipId: v.id,
          role: v.role,
          isOwner: ehDono,
          status: v.status,
          statusChangedAt: v.status_changed_at,
          user: {
            id: v.user_id,
            name: v.name,
            // E-mail ou, na conta sem e-mail, o login interno.
            email: v.email,
            username: v.username,
            hasEmail: !v.sem_email,
            status: v.user_status,
          },
          // Só a conta criada pelo dono (login e senha, sem e-mail, sem papel
          // na plataforma e só com este vínculo) recebe nova senha
          // temporária por aqui.
          canResetTemporaryPassword:
            deEquipe && v.sem_email && !!v.username && !v.papel_plataforma && v.vinculos === 1,
          // O perfil só muda na conta que é só deste estabelecimento. O
          // profissional ligado muda em qualquer acesso de equipe.
          canChangeRole: deEquipe && !v.papel_plataforma && v.vinculos === 1,
          /** Gerente de antes da tela nova: nada vale até o dono confirmar. */
          permissionsPending: v.role === EstablishmentRole.GERENTE && !v.permissions_confirmed,
          grantedPermissions: deEquipe
            ? grantedTeamPermissions(accessSubject(v.role, v.access_model), v.permissions_confirmed, v.overrides)
            : [],
          // Permissões individuais (docs/plans/permissoes-individuais.md,
          // etapa 3, bloco 3). O cargo é só texto: não concede nada.
          accessModel: v.access_model,
          jobTitle: v.job_title,
          /** Versão esperada das gravações deste acesso (409 se mudou). */
          accessVersion: accessVersion({
            role: v.role,
            accessModel: v.access_model,
            jobTitle: v.job_title,
            professionalId: v.professional_id,
            status: v.status,
            permissionsConfirmed: v.permissions_confirmed,
            overrides: v.overrides,
          }),
          /** O acesso no catálogo novo: no INDIVIDUAL, o que está concedido;
           * no LEGADO, o que vale HOJE (a proposta da conversão, nunca as
           * linhas que o papel antigo ignora). */
          individualAccess: !deEquipe
            ? []
            : v.access_model === 'INDIVIDUAL'
              ? individualGrantedFromRows(v.overrides)
              : legacyAccessAsIndividual(
                  accessSubject(v.role, v.access_model),
                  effectiveOverrides(accessSubject(v.role, v.access_model), v.permissions_confirmed, v.overrides) as unknown as PermissionOverrideLike[],
                  { permissionsConfirmed: v.permissions_confirmed, withProfessional: !!v.professional_id },
                ),
          /** Ações em "somente com autorização" (etapa 4): só no INDIVIDUAL. */
          individualApproval: deEquipe && v.access_model === 'INDIVIDUAL' ? individualApprovalFromRows(v.overrides) : [],
        };
      };
      const situacaoDe = (v: (typeof vinculos)[number], profissionalAtivo: boolean | null) => {
        if (v.role === EstablishmentRole.DONO) return 'OWNER';
        if (!PAPEIS_DE_EQUIPE.includes(v.role)) return 'LEGACY_ROLE';
        if (v.status !== 'ACTIVE') return 'SUSPENDED';
        if (v.role === EstablishmentRole.PROFISSIONAL && !v.professional_id) return 'PROFESSIONAL_INACTIVE';
        if (v.professional_id && profissionalAtivo === false) return 'PROFESSIONAL_INACTIVE';
        if (v.role === EstablishmentRole.GERENTE && !v.permissions_confirmed) return 'PERMISSIONS_PENDING';
        return 'ACTIVE';
      };

      return {
        tenant: { id: gestor.tenantId, name: tenant.name, slug: tenant.slug },
        plan: { name: tenant.plan_name, maxProfessionals: tenant.max_professionals },
        seats: vagas,
        professionals: { active: ativos, limit: tenant.max_professionals },
        grantablePermissions: gestor.grantable.map((p) => ({ permission: p, label: STAFF_PERMISSION_LABELS[p] })),
        permissionLabels: STAFF_PERMISSIONS.map((p) => ({ permission: p, label: STAFF_PERMISSION_LABELS[p] })),
        /** Catálogo das áreas do gerente: rótulo, explicação, dependências e
         * se ESTE dono pode concedê-la. */
        managerPermissions: MANAGER_PERMISSIONS.map((p) => ({
          permission: p,
          area: MANAGER_PERMISSION_META[p].area,
          areaLabel: MANAGER_AREA_LABELS[MANAGER_PERMISSION_META[p].area],
          label: MANAGER_PERMISSION_META[p].label,
          detail: MANAGER_PERMISSION_META[p].detail,
          requires: MANAGER_PERMISSION_REQUIRES[p],
          grantable: gestor.grantableManager.includes(p),
          /** Depende de um adicional que o estabelecimento não contratou. */
          addonMissing: gestor.managerWithoutFeature.includes(p),
        })),
        /** As áreas que o perfil Recepcionista pode receber (subconjunto do
         * catálogo acima). */
        receptionistPermissions: RECEPTIONIST_PERMISSIONS,
        /** Catálogo das permissões individuais, com o alcance de cada uma, as
         * dependências técnicas, as sugestões e se ESTE dono pode concedê-la
         * agora (e, se não, por quê). */
        // Os itens do caixa só aparecem com o controle de caixa ativo.
        individualCatalog: INDIVIDUAL_OFFER.filter((p) => gestor.cashControl || !isCashOffer(p)).map((p) => {
          const meta = individualMeta(p);
          const lido = gestor.individualAvailability.get(p);
          const motivo = lido === undefined ? 'DONO_SEM_PERMISSAO' : lido;
          return {
            permission: p,
            area: meta.area,
            areaLabel: INDIVIDUAL_AREA_LABELS[meta.area],
            label: meta.label,
            detail: meta.detail,
            // Com o controle de caixa ativo, receber e estornar exigem abrir
            // caixa (dependência condicional): a tela fecha o conjunto igual
            // ao servidor.
            requires: gestor.cashControl ? [...OFFER_REQUIRES[p], ...(CASH_CONTROL_REQUIRES[p] ?? [])] : OFFER_REQUIRES[p],
            suggests: meta.suggests ?? [],
            needsProfessional: NEEDS_PROFESSIONAL.includes(p),
            /** Aceita "somente com autorização" (etapa 4). */
            approvable: (APPROVAL_OFFER as readonly string[]).includes(p),
            grantable: motivo === null,
            unavailableReason: motivo,
          };
        }),
        /** Modelos de acesso (Gerente, Profissional, Recepcionista): só
         * sugestões que a tela aplica ao formulário; nada disso é gravado. */
        accessTemplates: accessTemplatesView(gestor.cashControl),
        /** O que esta tela ainda não concede, com o motivo. */
        notYetAvailable: notYetAvailable(gestor.cashControl),
        /** Caixa obrigatório no PDV: receber e estornar venda exigem caixa
         * aberto (docs/plans/caixa-obrigatorio-no-pdv.md, seção 3.4). */
        pdvCashRequired: gestor.pdvCashRequired,
        maxInviteSends: MAX_INVITE_SENDS,
        /** Todos os acessos que não são do dono, com ou sem profissional. */
        accesses: vinculos
          .filter((v) => v.role !== EstablishmentRole.DONO)
          .map((v) => {
            const p = v.professional_id ? profissionalPor.get(v.professional_id) : undefined;
            return {
              ...acessoDe(v),
              professional: p ? { id: p.id, name: p.name, active: p.active, futureAppointments: p.future_appointments } : null,
              situation: situacaoDe(v, p ? p.active : null),
            };
          }),
        /** Por profissional, como a tela anterior lê (mantido enquanto as duas
         * versões convivem). */
        members: profissionais.map((p) => {
          const v = vinculoPor.get(p.id);
          const c = convitePor.get(p.id);
          return {
            professional: { id: p.id, name: p.name, active: p.active, futureAppointments: p.future_appointments },
            access: v ? acessoDe(v) : null,
            invite: c
              ? {
                  id: c.id,
                  name: c.target_name,
                  email: c.target_email,
                  expiresAt: c.expires_at,
                  sendCount: c.send_count,
                  delivery: { status: c.delivery_status, failure: c.delivery_failure },
                  accountExists: c.account_exists,
                }
              : null,
            situation: v ? situacaoDe(v, p.active) : c ? 'INVITED' : 'NO_ACCESS',
          };
        }),
      };
    });
  }

  async suspend(actorId: string, sessionId: string, tenantId: string, membershipId: string, now = new Date()) {
    return this.dataSource.transaction(async (manager) => {
      await requireRecentReauth(manager, sessionId, now);
      const gestor = await resolveTeamManager(manager, actorId, tenantId);
      const vinculo = await this.lockStaffMembership(manager, gestor.tenantId, membershipId);
      if (vinculo.status === 'SUSPENDED') throw conflito('JA_SUSPENSO', 'Este acesso já está suspenso.');
      await manager.query(
        `UPDATE memberships SET status = 'SUSPENDED', status_changed_at = $2, status_changed_by_user_id = $3 WHERE id = $1`,
        [vinculo.id, now, actorId],
      );
      const actor = await loadActor(manager, actorId);
      await recordAudit(
        manager,
        {
          action: 'MEMBERSHIP_SUSPENDED',
          actor,
          tenantId: gestor.tenantId,
          targetUserId: vinculo.user_id,
          summary: `${descricaoDoAcesso(vinculo)} de ${vinculo.email} suspenso neste estabelecimento.`,
          previousData: {
            membershipId: vinculo.id,
            role: vinculo.role,
            status: 'ACTIVE',
            professionalId: vinculo.professional_id,
          },
          newData: { status: 'SUSPENDED' },
        },
        now,
      );
      return { membershipId: vinculo.id, status: 'SUSPENDED' as const };
    });
  }

  async reactivate(actorId: string, sessionId: string, tenantId: string, membershipId: string, now = new Date()) {
    return this.dataSource.transaction(async (manager) => {
      await requireRecentReauth(manager, sessionId, now);
      const gestor = await resolveTeamManager(manager, actorId, tenantId);
      // Estabelecimento antes do vínculo: mesma ordem do convite e do aceite.
      const tenant = await lockTenantForSeats(manager, gestor.tenantId);
      if (!isOperational(tenant.status)) throw new NotFoundException('Estabelecimento não encontrado.');
      const vinculo = await this.lockStaffMembership(manager, gestor.tenantId, membershipId);
      if (vinculo.status === 'ACTIVE') throw conflito('JA_ATIVO', 'Este acesso já está ativo.');
      if (vinculo.user_status === 'SUSPENDED') {
        throw conflito(
          'CONTA_BLOQUEADA',
          'A conta desta pessoa está bloqueada pela administração da plataforma. Só a administração pode reativá-la.',
        );
      }
      // O funcionário precisa do profissional dele ativo; o gerente, só se
      // tiver profissional ligado.
      const exigeProfissional = vinculo.role === 'PROFISSIONAL' || !!vinculo.professional_id;
      if (exigeProfissional && !vinculo.professional_active) {
        throw conflito('PROFISSIONAL_INATIVO', 'O profissional deste acesso está desativado. Reative-o antes.');
      }
      const vagas = await staffSeatUsage(manager, gestor.tenantId, tenant.teamUserLimit, now);
      if (vagas.used >= vagas.limit) throw conflito('LIMITE_DO_PLANO', seatLimitMessage(vagas));
      await manager.query(
        `UPDATE memberships SET status = 'ACTIVE', status_changed_at = $2, status_changed_by_user_id = $3 WHERE id = $1`,
        [vinculo.id, now, actorId],
      );
      const actor = await loadActor(manager, actorId);
      await recordAudit(
        manager,
        {
          action: 'MEMBERSHIP_REACTIVATED',
          actor,
          tenantId: gestor.tenantId,
          targetUserId: vinculo.user_id,
          summary: `${descricaoDoAcesso(vinculo)} de ${vinculo.email} reativado neste estabelecimento.`,
          previousData: { membershipId: vinculo.id, role: vinculo.role, status: 'SUSPENDED' },
          newData: { status: 'ACTIVE', seatsUsed: vagas.used + 1, seatsLimit: vagas.limit },
        },
        now,
      );
      return { membershipId: vinculo.id, status: 'ACTIVE' as const };
    });
  }

  async remove(actorId: string, sessionId: string, tenantId: string, membershipId: string, now = new Date()) {
    await this.dataSource.transaction(async (manager) => {
      await requireRecentReauth(manager, sessionId, now);
      const gestor = await resolveTeamManager(manager, actorId, tenantId);
      const vinculo = await this.lockStaffMembership(manager, gestor.tenantId, membershipId);
      const impedimentos = await removalBlockers(manager, gestor.tenantId, vinculo.id);
      const recusa = removalRefusal(impedimentos, {
        by: 'DONO',
        suspended: vinculo.status === 'SUSPENDED',
        canResolve: await alcancaAsEsperas(manager, gestor, impedimentos.heldSales),
      });
      if (recusa) throw recusa;
      await manager.query('DELETE FROM memberships WHERE id = $1 AND tenant_id = $2', [vinculo.id, gestor.tenantId]);
      const actor = await loadActor(manager, actorId);
      await recordAudit(
        manager,
        {
          action: 'MEMBERSHIP_REMOVED',
          actor,
          tenantId: gestor.tenantId,
          targetUserId: vinculo.user_id,
          summary: `${descricaoDoAcesso(vinculo)} de ${vinculo.email} removido deste estabelecimento.`,
          previousData: {
            membershipId: vinculo.id,
            role: vinculo.role,
            status: vinculo.status,
            professionalId: vinculo.professional_id,
            granted: grantedTeamPermissions(
              accessSubject(vinculo.role, vinculo.access_model),
              vinculo.permissions_confirmed,
              vinculo.overrides,
            ),
          },
        },
        now,
      );
    });
  }

  async setPermissions(
    actorId: string,
    sessionId: string,
    tenantId: string,
    membershipId: string,
    dto: StaffPermissionsChangeDto,
    now = new Date(),
  ) {
    return this.dataSource.transaction(async (manager) => {
      await requireRecentReauth(manager, sessionId, now);
      const gestor = await resolveTeamManager(manager, actorId, tenantId);
      const vinculo = await this.lockStaffMembership(manager, gestor.tenantId, membershipId);
      recusarModeloNovo(vinculo);
      // O que a tela mostrava é o que VALE (gerente sem confirmação: nada).
      const atuais = grantedTeamPermissions(accessSubject(vinculo.role, vinculo.access_model), vinculo.permissions_confirmed, vinculo.overrides).sort();
      if (JSON.stringify(atuais) !== JSON.stringify([...dto.expectedGranted].sort())) {
        throw conflito('ALTERADO_POR_OUTRA_TELA', 'As permissões mudaram desde que você abriu a tela. Recarregue.');
      }
      const novas = [...dto.granted].sort() as TeamPermission[];
      const entram = novas.filter((p) => !atuais.includes(p));
      // Só concede o que o próprio dono pode fazer. Retirar é sempre possível.
      validarConcessoes(gestor, { role: vinculo.role, withProfessional: !!vinculo.professional_id }, novas, entram);

      const { gravadas, remover, acrescentar } = await this.gravarConcessoes(manager, gestor.tenantId, vinculo, novas);
      const confirmou = vinculo.role === 'GERENTE' && !vinculo.permissions_confirmed;
      if (vinculo.role === 'GERENTE') {
        await manager.query('UPDATE memberships SET permissions_confirmed_at = $2 WHERE id = $1', [vinculo.id, now]);
      }
      if (remover.length || acrescentar.length || confirmou) {
        const actor = await loadActor(manager, actorId);
        await recordAudit(
          manager,
          {
            action: 'USER_PERMISSION_CHANGED',
            actor,
            tenantId: gestor.tenantId,
            targetUserId: vinculo.user_id,
            summary: confirmou
              ? `Permissões de gerente de ${vinculo.email} confirmadas pelo dono.`
              : `Permissões de ${ROLE_LABEL[vinculo.role]} de ${vinculo.email} alteradas.`,
            previousData: { granted: atuais, ...(confirmou ? { storedGranted: gravadas.sort() } : {}) },
            newData: { granted: novas },
          },
          now,
        );
      }
      return { membershipId: vinculo.id, grantedPermissions: novas };
    });
  }

  async changeAccess(
    actorId: string,
    sessionId: string,
    tenantId: string,
    membershipId: string,
    dto: StaffAccessChangeDto,
    now = new Date(),
  ) {
    try {
      return await this.dataSource.transaction(async (manager) => {
        await requireRecentReauth(manager, sessionId, now);
        const gestor = await resolveTeamManager(manager, actorId, tenantId);
        // Estabelecimento antes do vínculo: a mesma fila de quem ocupa um
        // profissional (criação, convite, aceite).
        const tenant = await lockTenantForSeats(manager, gestor.tenantId);
        const vinculo = await this.lockStaffMembership(manager, gestor.tenantId, membershipId);
        recusarModeloNovo(vinculo);
        const atuais = grantedTeamPermissions(accessSubject(vinculo.role, vinculo.access_model), vinculo.permissions_confirmed, vinculo.overrides).sort();
        if (
          vinculo.role !== dto.expected.role ||
          vinculo.professional_id !== dto.expected.professionalId ||
          JSON.stringify(atuais) !== JSON.stringify([...dto.expected.granted].sort())
        ) {
          throw conflito('ALTERADO_POR_OUTRA_TELA', 'Este acesso mudou desde que você abriu a tela. Recarregue.');
        }
        if (dto.role === 'RECEPCIONISTA' && dto.professionalId) {
          throw conflito('PERFIL_SEM_PROFISSIONAL', 'O perfil Recepcionista não tem profissional ligado.');
        }
        const trocaPerfil = dto.role !== vinculo.role;
        const trocaProfissional = dto.professionalId !== vinculo.professional_id;
        if (trocaPerfil && (vinculo.papel_plataforma || vinculo.vinculos !== 1)) {
          throw conflito(
            'PERFIL_NAO_E_DO_ESTABELECIMENTO',
            'Esta conta também trabalha em outro estabelecimento ou administra a plataforma: o perfil dela não muda por aqui.',
          );
        }
        let novoProfissional: string | null = null;
        if (trocaProfissional && dto.professionalId) {
          if (!isOperational(tenant.status)) {
            throw conflito('ESTABELECIMENTO_FORA_DE_OPERACAO', 'O estabelecimento não está em operação.');
          }
          novoProfissional = (await profissionalLivre(manager, tenant.id, dto.professionalId, now)).name;
        }
        const novas = [...dto.granted].sort() as TeamPermission[];
        const entram = novas.filter((p) => !atuais.includes(p));
        // Só o que o dono marcou e pode conceder, e só o que se aplica ao novo
        // perfil e profissional. Retirar é sempre possível.
        validarConcessoes(gestor, { role: dto.role, withProfessional: !!dto.professionalId }, novas, entram);

        const confirmou = dto.role === 'GERENTE' && (trocaPerfil || !vinculo.permissions_confirmed);
        if (trocaPerfil || trocaProfissional || confirmou) {
          // No gerente, salvar aqui é a confirmação do dono (ver
          // effectiveOverrides); no profissional, a marca não se aplica.
          await manager.query(
            `UPDATE memberships SET role = $2::establishment_role, professional_id = $3,
                    permissions_confirmed_at = CASE WHEN $2 = 'GERENTE' THEN COALESCE(permissions_confirmed_at, $4) END
              WHERE id = $1`,
            [vinculo.id, dto.role, dto.professionalId, now],
          );
        }
        const { remover, acrescentar } = await this.gravarConcessoes(manager, gestor.tenantId, vinculo, novas);
        if (trocaPerfil || trocaProfissional || confirmou || remover.length || acrescentar.length) {
          const actor = await loadActor(manager, actorId);
          const partes = [
            trocaPerfil ? `perfil de ${ROLE_LABEL[vinculo.role]} para ${ROLE_LABEL[dto.role]}` : null,
            trocaProfissional
              ? `profissional ligado de ${vinculo.professional_name ?? 'nenhum'} para ${novoProfissional ?? 'nenhum'}`
              : null,
            'permissões conferidas e confirmadas pelo dono',
          ].filter(Boolean);
          await recordAudit(
            manager,
            {
              action: 'USER_PERMISSION_CHANGED',
              actor,
              tenantId: gestor.tenantId,
              targetUserId: vinculo.user_id,
              summary: `Acesso de ${vinculo.email} alterado: ${partes.join('; ')}. Nenhum agendamento mudou de profissional.`,
              previousData: { role: vinculo.role, professionalId: vinculo.professional_id, granted: atuais },
              newData: { role: dto.role, professionalId: dto.professionalId, granted: novas },
            },
            now,
          );
        }
        return {
          membershipId: vinculo.id,
          role: dto.role,
          professionalId: dto.professionalId,
          grantedPermissions: novas,
        };
      });
    } catch (error) {
      if (isUniqueViolation(error, 'uq_memberships_professional_id')) {
        throw conflito('PROFISSIONAL_COM_ACESSO', 'Este profissional já tem um acesso.');
      }
      throw error;
    }
  }

  /** Deixa os `GRANTED` gravados iguais a `novas`. Contra o que está GRAVADO
   * (não só o que vale): um `GRANTED` antigo de um gerente sem confirmação
   * que o dono não marcou sai agora. Os `DENIED` ficam (só restringem). */
  private async gravarConcessoes(
    manager: EntityManager,
    tenantId: string,
    vinculo: StaffMembershipRow,
    novas: readonly TeamPermission[],
  ) {
    const gravadas = vinculo.overrides.filter((o) => o.mode === 'GRANTED').map((o) => o.permission);
    const remover = gravadas.filter((p) => !novas.includes(p as TeamPermission));
    const acrescentar = novas.filter((p) => !gravadas.includes(p));
    if (remover.length) {
      await manager.query(
        `DELETE FROM membership_permission_overrides
          WHERE tenant_id = $1 AND membership_id = $2 AND mode = 'GRANTED' AND permission::text = ANY($3)`,
        [tenantId, vinculo.id, remover],
      );
    }
    for (const permission of acrescentar) {
      await manager.query(
        `INSERT INTO membership_permission_overrides (id, tenant_id, membership_id, permission, mode)
         VALUES ($1, $2, $3, $4::permission, 'GRANTED')
         ON CONFLICT (tenant_id, membership_id, permission) DO UPDATE SET mode = 'GRANTED'`,
        [generateId(), tenantId, vinculo.id, permission],
      );
    }
    return { gravadas, remover, acrescentar };
  }

  private lockStaffMembership(manager: EntityManager, tenantId: string, membershipId: string): Promise<StaffMembershipRow> {
    return lockStaffMembership(manager, tenantId, membershipId);
  }
}
