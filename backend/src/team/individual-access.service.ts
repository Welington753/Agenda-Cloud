// "Equipe e acessos" com permissões individuais (docs/plans/permissoes-individuais.md,
// etapa 3, bloco 3): o dono cria o acesso, edita as concessões e converte um
// acesso do modelo anterior. É a ÚNICA escrita de `memberships.access_model`
// e `memberships.job_title`.
//
// Em todas as três, numa transação só e com a senha do dono confirmada há
// pouco NESTA sessão:
// - quem age é o dono deste estabelecimento, sem `EQUIPE_GERENCIAR` negada
//   (`resolveTeamManager`); a delegação da gestão da equipe não existe ainda;
// - o vínculo alvo é de equipe deste estabelecimento, travado (`FOR UPDATE`);
//   dono, outro estabelecimento ou inexistente: 404;
// - o conjunto é conferido no servidor (individual-team-access.ts): só o que
//   este dono pode conceder, com o adicional contratado, com o profissional
//   ligado quando a concessão é da própria agenda e com as dependências
//   técnicas. A lista do navegador nunca é tomada como certa;
// - as linhas gravadas ficam exatamente iguais ao conjunto (mais
//   `ESTOQUE_GERENCIAR` só com as quatro operações de estoque, seção 5.3), sem
//   nenhum `DENIED`;
// - o histórico entra na mesma transação, com o antes e o depois.
//
// VERSÃO ESPERADA: a edição e a conversão levam a versão do acesso que a tela
// leu (`accessVersion`). Qualquer mudança no vínculo ou nas linhas desde então
// (outra aba, outra pessoa) responde 409 `ALTERADO_POR_OUTRA_TELA` sem gravar.
//
// QUANDO VALE: a autorização relê o vínculo a cada requisição, então uma
// concessão retirada vale já na próxima requisição da pessoa, inclusive com a
// sessão aberta.
//
// CARGO E PAPEL INTERNO: o cargo é texto livre e nunca é lido por política
// nenhuma. O papel interno do vínculo individual é GERENTE (seção 2.1), que
// no modelo individual não limita nem amplia nada; nenhuma rota recebe papel.
//
// CONVERSÃO: só acontece por esta rota, com `confirmConversion: true`. A
// tela mostra o acesso que vale hoje (`legacyAccessAsIndividual`, que não
// copia os `GRANTED` que o papel antigo ignorava) e as diferenças; o servidor
// grava exatamente o conjunto confirmado. Abrir a tela, cancelar ou usar as
// rotas antigas nunca muda o modelo, e as rotas antigas recusam um acesso
// individual (`PERMISSOES_NO_MODELO_NOVO`, team.service.ts).
import { ConflictException, Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { loadActor } from '../accounts/actor.js';
import { recordAudit } from '../accounts/audit.js';
import { requireRecentReauth } from '../accounts/reauth.js';
import { CREDENTIAL_ALGORITHM, hashPassword } from '../auth/password-hasher.js';
import { isUniqueViolation } from '../auth/unique-violation.js';
import { accessSubject } from '../common/access-evaluation.js';
import { linhasDe } from '../common/linhas-de.js';
import { effectiveOverrides, type PermissionOverrideLike } from '../common/tenant-authorization.js';
import { generateId } from '../entities/common/generate-id.js';
import type { ApprovableAction } from '../common/approval-access.js';
import {
  accessVersion,
  individualApprovalFromRows,
  individualGrantedFromRows,
  ordenarAutorizacoes,
  legacyAccessAsIndividual,
  ordenarOferta,
  storedGrantsFor,
  validarConcessoesIndividuais,
  type OfferedPermission,
} from './individual-team-access.js';
import { expireStaleStaffInvites, isOperational, lockTenantForSeats, seatLimitMessage, staffSeatUsage } from './seats.js';
import { lockStaffMembership, profissionalLivre, type StaffMembershipRow } from './staff-membership.js';
import { resolveTeamManager } from './team-authorization.js';
import { controleDeCaixa } from '../cash/cash-control.js';
import type { IndividualAccessChangeDto, IndividualAccountDto, IndividualConversionDto } from './team.dto.js';

const conflito = (code: string, message: string) => new ConflictException({ code, message });

/** Papel interno de todo vínculo individual (seção 2.1). */
export const PAPEL_INTERNO = 'GERENTE';

export interface IndividualAccountCreated {
  /** `false`: o mesmo formulário já tinha criado este acesso. */
  created: boolean;
  membershipId: string;
  userId: string;
  username: string;
}

function versaoDe(v: StaffMembershipRow): string {
  return accessVersion({
    role: v.role,
    accessModel: v.access_model,
    jobTitle: v.job_title,
    professionalId: v.professional_id,
    status: v.status,
    permissionsConfirmed: v.permissions_confirmed,
    overrides: v.overrides,
  });
}

function conferirVersao(v: StaffMembershipRow, esperada: string): void {
  if (versaoDe(v) !== esperada) {
    throw conflito('ALTERADO_POR_OUTRA_TELA', 'Este acesso mudou desde que você abriu a tela. Recarregue antes de salvar.');
  }
}

const rotulo = (v: { email: string }) => v.email;

@Injectable()
export class IndividualAccessService {
  constructor(private readonly dataSource: DataSource) {}

  /** Cria a conta (login interno, senha definitiva do dono), o vínculo
   * individual e as concessões. Repetir o mesmo formulário devolve o acesso
   * já criado, sem senha e sem mexer em nada. */
  async create(
    actorId: string,
    sessionId: string,
    tenantId: string,
    dto: IndividualAccountDto,
    now = new Date(),
  ): Promise<IndividualAccountCreated> {
    const repetido = await this.replay(actorId, dto.requestKey);
    if (repetido) return repetido;
    const hash = await hashPassword(dto.password);
    try {
      return await this.dataSource.transaction(async (manager) => {
        await requireRecentReauth(manager, sessionId, now);
        const gestor = await resolveTeamManager(manager, actorId, tenantId);
        const tenant = await lockTenantForSeats(manager, gestor.tenantId);
        if (!isOperational(tenant.status)) {
          throw conflito('ESTABELECIMENTO_FORA_DE_OPERACAO', 'O estabelecimento não está em operação.');
        }
        await expireStaleStaffInvites(manager, tenant.id, now);
        const profissional = dto.professionalId ? await profissionalLivre(manager, tenant.id, dto.professionalId, now) : null;
        const vagas = await staffSeatUsage(manager, tenant.id, tenant.teamUserLimit, now);
        if (vagas.used >= vagas.limit) throw conflito('LIMITE_DO_PLANO', seatLimitMessage(vagas));
        const concedidas = ordenarOferta(dto.granted);
        const comAutorizacao = ordenarAutorizacoes(dto.approval ?? []);
        // O estabelecimento já está travado (vagas): o estado do caixa relido
        // aqui é o que vale contra uma ativação simultânea.
        const caixaAtivo = await controleDeCaixa(manager, tenant.id, false);
        validarConcessoesIndividuais(gestor.individualAvailability, { withProfessional: !!profissional, cashControl: caixaAtivo }, concedidas, concedidas, {
          lista: comAutorizacao,
          entram: comAutorizacao,
        });

        const userId = generateId();
        const membershipId = generateId();
        await manager.query(
          `INSERT INTO users (id, name, email, username, email_verified, status, must_change_password, created_at, updated_at)
           VALUES ($1, $2, NULL, $3, false, 'ACTIVE', false, $4, $4)`,
          [userId, dto.name, dto.username, now],
        );
        await manager.query(
          `INSERT INTO credentials (id, user_id, password_hash, algorithm, updated_at) VALUES ($1, $2, $3, $4, $5)`,
          [generateId(), userId, hash, CREDENTIAL_ALGORITHM, now],
        );
        // Criar é a confirmação do dono: o que ele marcou e conferiu vale.
        await manager.query(
          `INSERT INTO memberships (id, user_id, tenant_id, role, professional_id, status, created_at,
                                    permissions_confirmed_at, access_model, job_title)
           VALUES ($1, $2, $3, $4::establishment_role, $5, 'ACTIVE', $6, $6, 'INDIVIDUAL', $7)`,
          [membershipId, userId, tenant.id, PAPEL_INTERNO, profissional?.id ?? null, now, dto.jobTitle],
        );
        await gravarLinhasIndividuais(manager, tenant.id, membershipId, [], concedidas, comAutorizacao);
        await manager.query(
          `INSERT INTO staff_account_requests (actor_user_id, request_key, tenant_id, membership_id, user_id, created_at)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [actorId, dto.requestKey, tenant.id, membershipId, userId, now],
        );
        const actor = await loadActor(manager, actorId);
        await recordAudit(
          manager,
          {
            action: 'STAFF_ACCESS_CREATED',
            actor,
            tenantId: tenant.id,
            targetUserId: userId,
            summary: `Acesso com permissões individuais criado para ${dto.username}${
              dto.jobTitle ? ` (cargo: ${dto.jobTitle})` : ''
            }, ${profissional ? `ligado a ${profissional.name}` : 'sem profissional ligado'}, com senha definida pelo responsável.`,
            newData: {
              username: dto.username,
              accessModel: 'INDIVIDUAL',
              jobTitle: dto.jobTitle,
              professionalId: profissional?.id ?? null,
              granted: concedidas,
              approval: comAutorizacao,
              mustChangePassword: false,
            },
          },
          now,
        );
        return { created: true, membershipId, userId, username: dto.username };
      });
    } catch (error) {
      if (isUniqueViolation(error, 'uq_users_username') || isUniqueViolation(error, 'uq_users_login_identifier')) {
        throw conflito('USUARIO_EM_USO', 'Este login já está em uso na plataforma. Escolha outro.');
      }
      if (isUniqueViolation(error, 'uq_memberships_professional_id')) {
        throw conflito('PROFISSIONAL_COM_ACESSO', 'Este profissional já tem um acesso.');
      }
      if (isUniqueViolation(error, 'pk_staff_account_requests')) {
        const outro = await this.replay(actorId, dto.requestKey);
        if (outro) return outro;
      }
      throw error;
    }
  }

  /** Edita um acesso já individual: cargo, profissional ligado e o conjunto
   * final de concessões. */
  async update(
    actorId: string,
    sessionId: string,
    tenantId: string,
    membershipId: string,
    dto: IndividualAccessChangeDto,
    now = new Date(),
  ) {
    try {
      return await this.dataSource.transaction(async (manager) => {
        await requireRecentReauth(manager, sessionId, now);
        const gestor = await resolveTeamManager(manager, actorId, tenantId);
        // Estabelecimento antes do vínculo: a mesma fila de quem ocupa um
        // profissional (criação, convite, aceite, troca de perfil).
        const tenant = await lockTenantForSeats(manager, gestor.tenantId);
        const vinculo = await lockStaffMembership(manager, gestor.tenantId, membershipId);
        if (vinculo.access_model !== 'INDIVIDUAL') {
          throw conflito(
            'CONVERSAO_NECESSARIA',
            'Este acesso ainda usa as permissões do modelo anterior. Converta-o para as permissões individuais antes.',
          );
        }
        conferirVersao(vinculo, dto.expectedVersion);
        const trocaProfissional = dto.professionalId !== vinculo.professional_id;
        let novoProfissional: string | null = null;
        if (trocaProfissional && dto.professionalId) {
          if (!isOperational(tenant.status)) {
            throw conflito('ESTABELECIMENTO_FORA_DE_OPERACAO', 'O estabelecimento não está em operação.');
          }
          novoProfissional = (await profissionalLivre(manager, tenant.id, dto.professionalId, now)).name;
        }
        const atuais = individualGrantedFromRows(vinculo.overrides);
        const novas = ordenarOferta(dto.granted);
        const entram = novas.filter((p) => !atuais.includes(p));
        // Autorização: entra o que não estava em autorização nem permitido
        // (passar de permitida para "somente com autorização" só restringe).
        const autorizacaoAtual = individualApprovalFromRows(vinculo.overrides);
        const comAutorizacao = ordenarAutorizacoes(dto.approval ?? []);
        const entramComAutorizacao = comAutorizacao.filter((a) => !autorizacaoAtual.includes(a) && !atuais.includes(a));
        const caixaAtivo = await controleDeCaixa(manager, tenant.id, false);
        validarConcessoesIndividuais(gestor.individualAvailability, { withProfessional: !!dto.professionalId, cashControl: caixaAtivo }, novas, entram, {
          lista: comAutorizacao,
          entram: entramComAutorizacao,
        });

        const trocaCargo = dto.jobTitle !== vinculo.job_title;
        if (trocaCargo || trocaProfissional) {
          await manager.query(`UPDATE memberships SET job_title = $2, professional_id = $3 WHERE id = $1 AND tenant_id = $4`, [
            vinculo.id,
            dto.jobTitle,
            dto.professionalId,
            gestor.tenantId,
          ]);
        }
        const { mudou } = await gravarLinhasIndividuais(manager, gestor.tenantId, vinculo.id, vinculo.overrides, novas, comAutorizacao);
        const saem = atuais.filter((p) => !novas.includes(p));
        const mudouAutorizacao =
          comAutorizacao.length !== autorizacaoAtual.length || comAutorizacao.some((a) => !autorizacaoAtual.includes(a));
        if (trocaCargo || trocaProfissional || mudou) {
          const actor = await loadActor(manager, actorId);
          const partes = [
            trocaCargo ? `cargo de "${vinculo.job_title ?? 'sem cargo'}" para "${dto.jobTitle ?? 'sem cargo'}"` : null,
            trocaProfissional
              ? `profissional ligado de ${vinculo.professional_name ?? 'nenhum'} para ${novoProfissional ?? 'nenhum'}`
              : null,
            entram.length || saem.length ? `${entram.length} permissão(ões) concedida(s) e ${saem.length} retirada(s)` : null,
            mudouAutorizacao ? `ações somente com autorização: ${comAutorizacao.length ? comAutorizacao.join(', ') : 'nenhuma'}` : null,
          ].filter(Boolean);
          await recordAudit(
            manager,
            {
              action: 'USER_PERMISSION_CHANGED',
              actor,
              tenantId: gestor.tenantId,
              targetUserId: vinculo.user_id,
              summary: `Acesso individual de ${rotulo(vinculo)} alterado: ${partes.join('; ') || 'sem mudança de permissão'}.`,
              previousData: { jobTitle: vinculo.job_title, professionalId: vinculo.professional_id, granted: atuais, approval: autorizacaoAtual },
              newData: {
                jobTitle: dto.jobTitle,
                professionalId: dto.professionalId,
                granted: novas,
                approval: comAutorizacao,
                added: entram,
                removed: saem,
              },
            },
            now,
          );
        }
        return { membershipId: vinculo.id, jobTitle: dto.jobTitle, professionalId: dto.professionalId, granted: novas, approval: comAutorizacao };
      });
    } catch (error) {
      if (isUniqueViolation(error, 'uq_memberships_professional_id')) {
        throw conflito('PROFISSIONAL_COM_ACESSO', 'Este profissional já tem um acesso.');
      }
      throw error;
    }
  }

  /** Converte um acesso do modelo anterior, com o conjunto que o dono conferiu
   * a partir do acesso que vale hoje. O profissional ligado não muda aqui. */
  async convert(
    actorId: string,
    sessionId: string,
    tenantId: string,
    membershipId: string,
    dto: IndividualConversionDto,
    now = new Date(),
  ) {
    return this.dataSource.transaction(async (manager) => {
      await requireRecentReauth(manager, sessionId, now);
      const gestor = await resolveTeamManager(manager, actorId, tenantId);
      const vinculo = await lockStaffMembership(manager, gestor.tenantId, membershipId);
      if (vinculo.access_model !== 'LEGADO') {
        throw conflito('JA_INDIVIDUAL', 'Este acesso já usa as permissões individuais. Recarregue a página.');
      }
      conferirVersao(vinculo, dto.expectedVersion);
      const subject = accessSubject(vinculo.role, vinculo.access_model);
      const valem = effectiveOverrides(subject, vinculo.permissions_confirmed, vinculo.overrides) as unknown as PermissionOverrideLike[];
      const atuais = legacyAccessAsIndividual(subject, valem, {
        permissionsConfirmed: vinculo.permissions_confirmed,
        withProfessional: !!vinculo.professional_id,
      });
      const novas = ordenarOferta(dto.granted);
      const entram = novas.filter((p) => !atuais.includes(p));
      const saem = atuais.filter((p) => !novas.includes(p));
      // A conversão não trava o estabelecimento pelas vagas: lê o caixa com
      // FOR SHARE, contra uma ativação simultânea (FOR UPDATE).
      const caixaAtivo = await controleDeCaixa(manager, gestor.tenantId);
      validarConcessoesIndividuais(gestor.individualAvailability, { withProfessional: !!vinculo.professional_id, cashControl: caixaAtivo }, novas, entram);

      await manager.query(
        `UPDATE memberships SET role = $2::establishment_role, access_model = 'INDIVIDUAL', job_title = $3,
                permissions_confirmed_at = COALESCE(permissions_confirmed_at, $4)
          WHERE id = $1 AND tenant_id = $5`,
        [vinculo.id, PAPEL_INTERNO, dto.jobTitle, now, gestor.tenantId],
      );
      await gravarLinhasIndividuais(manager, gestor.tenantId, vinculo.id, vinculo.overrides, novas);
      const actor = await loadActor(manager, actorId);
      await recordAudit(
        manager,
        {
          action: 'USER_PERMISSION_CHANGED',
          actor,
          tenantId: gestor.tenantId,
          targetUserId: vinculo.user_id,
          summary: `Acesso de ${rotulo(vinculo)} convertido para as permissões individuais, conferido pelo dono: ${entram.length} permissão(ões) concedida(s) e ${saem.length} retirada(s) em relação ao acesso anterior.`,
          previousData: {
            accessModel: 'LEGADO',
            role: vinculo.role,
            jobTitle: vinculo.job_title,
            effective: atuais,
            storedRows: vinculo.overrides.map((o) => `${o.permission}:${o.mode}`).sort(),
          },
          newData: { accessModel: 'INDIVIDUAL', role: PAPEL_INTERNO, jobTitle: dto.jobTitle, granted: novas, added: entram, removed: saem },
        },
        now,
      );
      return { membershipId: vinculo.id, jobTitle: dto.jobTitle, granted: novas };
    });
  }

  private async replay(actorId: string, requestKey: string): Promise<IndividualAccountCreated | null> {
    const [linha] = linhasDe<{ membership_id: string; user_id: string; username: string }>(
      await this.dataSource.manager.query(
        `SELECT r.membership_id, r.user_id, u.username::text AS username
           FROM staff_account_requests r JOIN users u ON u.id = r.user_id
          WHERE r.actor_user_id = $1 AND r.request_key = $2`,
        [actorId, requestKey],
      ),
    );
    if (!linha) return null;
    return { created: false, membershipId: linha.membership_id, userId: linha.user_id, username: linha.username };
  }
}

/** Deixa as linhas de ajuste do vínculo exatamente iguais a
 * `storedGrantsFor(conjunto)` em `GRANTED` e às ações escolhidas em
 * `APPROVAL`: apaga o resto (inclusive `DENIED` e os `GRANTED` que o
 * papel antigo ignorava) e acrescenta o que falta. Uma ação que muda de
 * nível sai e entra de novo (a linha é única por permissão). */
export async function gravarLinhasIndividuais(
  manager: EntityManager,
  tenantId: string,
  membershipId: string,
  gravadas: readonly { permission: string; mode: string }[],
  conjunto: readonly OfferedPermission[],
  comAutorizacao: readonly ApprovableAction[] = [],
): Promise<{ mudou: boolean }> {
  const alvo = new Map<string, string>([
    ...storedGrantsFor(conjunto).map((p) => [p, 'GRANTED'] as const),
    ...comAutorizacao.map((a) => [a, 'APPROVAL'] as const),
  ]);
  const fica = (o: { permission: string; mode: string }) => alvo.get(o.permission) === o.mode;
  const ficam = new Set(gravadas.filter(fica).map((o) => o.permission));
  const sair = gravadas.filter((o) => !fica(o)).map((o) => o.permission);
  const entrar = [...alvo.keys()].filter((p) => !ficam.has(p));
  if (sair.length) {
    await manager.query(
      `DELETE FROM membership_permission_overrides
        WHERE tenant_id = $1 AND membership_id = $2 AND permission::text = ANY($3)`,
      [tenantId, membershipId, sair],
    );
  }
  for (const permission of entrar) {
    await manager.query(
      `INSERT INTO membership_permission_overrides (id, tenant_id, membership_id, permission, mode)
       VALUES ($1, $2, $3, $4::permission, $5::permission_mode)`,
      [generateId(), tenantId, membershipId, permission, alvo.get(permission)],
    );
  }
  return { mudou: sair.length > 0 || entrar.length > 0 };
}
