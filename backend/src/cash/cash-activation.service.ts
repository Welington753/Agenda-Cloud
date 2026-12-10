// Ativação e desativação do controle de caixa pelo dono
// (docs/plans/permissoes-individuais.md, seções 4.1 e 4.8; escolha 8).
//
// PRÉVIA: todas as pessoas (menos o dono) cujas concessões efetivas, LEGADO ou
// INDIVIDUAL, incluem receber ou estornar vendas ou atendimentos, diretamente
// ou com autorização, e que ainda não abrem caixa. Para cada uma, o dono
// escolhe, sem nada pré-marcado: operar caixa (abrir e, à escolha, fechar,
// entrada e sangria direta ou com autorização) ou deixar de receber e
// estornar. A versão da prévia muda com qualquer alteração dessas pessoas.
//
// ATIVAR (só o dono, senha recente, adicional Vendas), numa transação:
// - trava o estabelecimento com FOR UPDATE (os recebimentos leem o controle
//   com FOR SHARE; a equipe e a assinatura gravam com o estabelecimento
//   travado);
// - repetição com a mesma chave devolve o estado gravado;
// - já com a trava, confere o adicional Vendas (`cashControlContracted`): sem
//   ele, 409 `RECURSO_NAO_CONTRATADO`. Uma retirada do adicional em paralelo
//   ou termina antes e recusa, ou espera a ativação;
// - relê e trava as pessoas: lista diferente da prévia, 409 `EQUIPE_ALTERADA`;
//   pessoa sem escolha, 409 `ATIVACAO_INCOMPLETA` com as pendentes (nunca se
//   retira acesso por omissão);
// - pessoas LEGADO da lista passam a INDIVIDUAL com o conjunto efetivo de
//   hoje (o que a prévia mostrou), mais a escolha;
// - grava as concessões, a ativação e a auditoria de cada pessoa.
//
// DESATIVAR: só com todos os caixas fechados (409 `CAIXAS_ABERTOS`), com ou
// sem o adicional. O histórico fica; as concessões de caixa ficam gravadas,
// sem efeito, até uma nova ativação. Com a chave do caixa obrigatório no PDV
// ligada e o adicional Vendas (docs/plans/caixa-obrigatorio-no-pdv.md, seção
// 3.3), 409 `CONTROLE_DE_CAIXA_OBRIGATORIO`; o gatilho
// `tenants_pdv_cash_guard` é a garantia final.
import { ConflictException, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { DataSource } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { loadActor } from '../accounts/actor.js';
import { recordAudit } from '../accounts/audit.js';
import { requireRecentReauth } from '../accounts/reauth.js';
import { featureEnabled } from '../commercial/commercial-gate.js';
import { accessSubject, type AccessSubject } from '../common/access-evaluation.js';
import { AUTHORIZE_PERMISSION, needsApproval, type ApprovableAction } from '../common/approval-access.js';
import { linhasDe } from '../common/linhas-de.js';
import { effectiveOverrides, resolveAuthorizedTenant, type AuthorizedTenant, type PermissionOverrideLike } from '../common/tenant-authorization.js';
import { FeatureKey } from '../entities/enums/feature-key.enum.js';
import { canRecordPayments, canRefundPayments } from '../payments/payment-access.js';
import { canReceiveSales, canRefundSalePayments } from '../sales/sales-access.js';
import { PAPEL_INTERNO, gravarLinhasIndividuais } from '../team/individual-access.service.js';
import {
  individualApprovalFromRows,
  individualAvailability,
  individualGrantedFromRows,
  legacyAccessAsIndividual,
  ordenarAutorizacoes,
  ordenarOferta,
  validarConcessoesIndividuais,
  type OfferedPermission,
} from '../team/individual-team-access.js';
import { CASH_OWNER_ONLY_MESSAGE, canOpenCash, isCashOwner } from './cash-access.js';
import { ACTIVATION_RELEASED, caixaObrigatorioNoPdv, cashControlContracted } from './cash-control.js';
import { PDV_CASH_CONSTRAINT } from '../migrations/1795737600000-PdvCashRequirement.js';
import { restricaoDoErro } from '../sales/sales.service.js';
import type { ActivateCashControlDto, ActivationChoice } from './cash.dto.js';

const conflito = (code: string, message: string, extra: Record<string, unknown> = {}) => new ConflictException({ code, message, ...extra });

/** O que deixa de valer para quem fica sem caixa: receber e estornar (vendas e
 * atendimentos) e as autorizações desses estornos, que dependem deles. */
export const SEM_CAIXA_SAI: readonly OfferedPermission[] = [
  'VENDAS_RECEBER',
  'VENDAS_RECEBER_OUTRAS',
  'VENDAS_ESTORNAR_RECEBIMENTO',
  AUTHORIZE_PERMISSION.VENDAS_ESTORNAR_RECEBIMENTO,
  'RECEBIMENTOS_REGISTRAR',
  'RECEBIMENTOS_ESTORNAR',
  AUTHORIZE_PERMISSION.RECEBIMENTOS_ESTORNAR,
];
const SEM_CAIXA_SAI_COM_AUTORIZACAO: readonly ApprovableAction[] = ['VENDAS_ESTORNAR_RECEBIMENTO', 'RECEBIMENTOS_ESTORNAR'];

interface PessoaRow {
  id: string;
  user_id: string;
  role: string;
  access_model: string;
  status: string;
  professional_id: string | null;
  name: string;
  permissions_confirmed: boolean;
  overrides: { permission: string; mode: string }[];
}

/** Versão do que decide o acesso da pessoa (vínculo e linhas gravadas). */
function versaoDaPessoa(p: PessoaRow): string {
  const linhas = p.overrides.map((o) => `${o.permission}:${o.mode}`).sort();
  const texto = JSON.stringify([p.role, p.access_model, p.professional_id, p.status, p.permissions_confirmed, linhas]);
  return createHash('sha256').update(texto).digest('hex').slice(0, 24);
}

/** O que a pessoa faz hoje que entra no caixa. */
export interface RecebeHoje {
  salesReceive: boolean;
  salesRefund: 'DIRETO' | 'COM_AUTORIZACAO' | null;
  appointmentsReceive: boolean;
  appointmentsRefund: 'DIRETO' | 'COM_AUTORIZACAO' | null;
}

export function recebeHoje(subject: AccessSubject, overrides: readonly PermissionOverrideLike[]): RecebeHoje {
  const nivel = (acao: ApprovableAction, politica: typeof canRefundSalePayments) =>
    politica(subject, overrides) ? 'DIRETO' : needsApproval(subject, overrides, acao, politica) ? 'COM_AUTORIZACAO' : null;
  return {
    salesReceive: canReceiveSales(subject, overrides),
    salesRefund: nivel('VENDAS_ESTORNAR_RECEBIMENTO', canRefundSalePayments),
    appointmentsReceive: canRecordPayments(subject, overrides),
    appointmentsRefund: nivel('RECEBIMENTOS_ESTORNAR', canRefundPayments),
  };
}

export const afetada = (r: RecebeHoje) => r.salesReceive || r.appointmentsReceive || r.salesRefund !== null || r.appointmentsRefund !== null;

/** O acesso da pessoa escrito no catálogo individual: no INDIVIDUAL, o
 * gravado; no LEGADO, o efetivo de hoje (a proposta da conversão). */
function conjuntoAtual(p: PessoaRow): { granted: OfferedPermission[]; approval: ApprovableAction[] } {
  const subject = accessSubject(p.role, p.access_model);
  if (p.access_model === 'INDIVIDUAL') {
    return { granted: individualGrantedFromRows(p.overrides), approval: individualApprovalFromRows(p.overrides) };
  }
  const valem = effectiveOverrides(subject, p.permissions_confirmed, p.overrides as PermissionOverrideLike[]) as unknown as PermissionOverrideLike[];
  return {
    granted: legacyAccessAsIndividual(subject, valem, { permissionsConfirmed: p.permissions_confirmed, withProfessional: !!p.professional_id }),
    approval: [],
  };
}

/** O conjunto depois da escolha do dono. */
export function conjuntoComEscolha(
  atual: { granted: readonly OfferedPermission[]; approval: readonly ApprovableAction[] },
  escolha: ActivationChoice,
): { granted: OfferedPermission[]; approval: ApprovableAction[] } {
  if (escolha.choice === 'SEM_CAIXA') {
    return {
      granted: ordenarOferta(atual.granted.filter((p) => !SEM_CAIXA_SAI.includes(p))),
      approval: ordenarAutorizacoes(atual.approval.filter((a) => !SEM_CAIXA_SAI_COM_AUTORIZACAO.includes(a))),
    };
  }
  const caixa: OfferedPermission[] = ['CAIXA_ABRIR'];
  if (escolha.close) caixa.push('CAIXA_FECHAR');
  if (escolha.entry) caixa.push('CAIXA_ENTRADA');
  if (escolha.withdrawal === 'DIRETO') caixa.push('CAIXA_SANGRIA');
  const semSangria = (a: ApprovableAction) => a !== 'CAIXA_SANGRIA';
  return {
    granted: ordenarOferta([...atual.granted.filter((p) => !p.startsWith('CAIXA_')), ...caixa]),
    approval: ordenarAutorizacoes([...atual.approval.filter(semSangria), ...(escolha.withdrawal === 'COM_AUTORIZACAO' ? ['CAIXA_SANGRIA' as const] : [])]),
  };
}

@Injectable()
export class CashActivationService {
  constructor(private readonly dataSource: DataSource) {}

  private dono(manager: EntityManager, userId: string, tenantId: string) {
    return resolveAuthorizedTenant(manager, userId, tenantId, {
      permitido: (s) => isCashOwner(s),
      mensagemProibido: CASH_OWNER_ONLY_MESSAGE,
      recurso: null,
    });
  }

  /** Estado do controle de caixa (só o dono). */
  async status(userId: string, tenantId: string) {
    const manager = this.dataSource.manager;
    const a = await this.dono(manager, userId, tenantId);
    const [t] = linhasDe<{ enabled_at: Date | null; enabled_by: string | null }>(
      await manager.query(
        `SELECT t.cash_control_enabled_at AS enabled_at, u.name AS enabled_by
           FROM tenants t LEFT JOIN users u ON u.id = t.cash_control_enabled_by_user_id WHERE t.id = $1`,
        [a.tenantId],
      ),
    );
    const abertos = linhasDe<{ id: string; number: number; name: string }>(
      await manager.query(
        `SELECT cs.id, cs.number, u.name FROM cash_sessions cs JOIN memberships m ON m.tenant_id = cs.tenant_id AND m.id = cs.membership_id
           JOIN users u ON u.id = m.user_id WHERE cs.tenant_id = $1 AND cs.closed_at IS NULL ORDER BY cs.number`,
        [a.tenantId],
      ),
    );
    return {
      enabled: !!t.enabled_at,
      enabledAt: t.enabled_at ? new Date(t.enabled_at).toISOString() : null,
      enabledBy: t.enabled_by ? { name: t.enabled_by } : null,
      activationReleased: ACTIVATION_RELEASED,
      addonContracted: await cashControlContracted(manager, a.tenantId),
      /** Caixa obrigatório no PDV (chave ligada e adicional Vendas): receber
       * vendas exige caixa aberto, e o controle não desliga. */
      pdvCashRequired: await caixaObrigatorioNoPdv(manager, a.tenantId, false),
      openSessions: abertos.map((s) => ({ id: s.id, number: s.number, operator: { name: s.name } })),
    };
  }

  /** Prévia da ativação: as pessoas afetadas e a versão. */
  async preview(userId: string, tenantId: string) {
    const manager = this.dataSource.manager;
    const a = await this.dono(manager, userId, tenantId);
    const { people, version } = await this.montarPrevia(manager, a, false);
    return { activationReleased: ACTIVATION_RELEASED, people, version };
  }

  private async montarPrevia(manager: EntityManager, a: AuthorizedTenant, travar: boolean) {
    const pessoas = linhasDe<PessoaRow>(
      await manager.query(
        `SELECT m.id, m.user_id, m.role::text AS role, m.access_model, m.status, m.professional_id, u.name,
                m.permissions_confirmed_at IS NOT NULL AS permissions_confirmed,
                COALESCE((SELECT json_agg(json_build_object('permission', o.permission, 'mode', o.mode) ORDER BY o.permission)
                  FROM membership_permission_overrides o WHERE o.tenant_id = m.tenant_id AND o.membership_id = m.id), '[]'::json) AS overrides
           FROM memberships m JOIN users u ON u.id = m.user_id
          WHERE m.tenant_id = $1 AND m.role <> 'DONO'
          ORDER BY u.name, m.id${travar ? ' FOR UPDATE OF m' : ''}`,
        [a.tenantId],
      ),
    );
    const lista = [];
    for (const p of pessoas) {
      const subject = accessSubject(p.role, p.access_model);
      const valem = effectiveOverrides(subject, p.permissions_confirmed, p.overrides as PermissionOverrideLike[]) as unknown as PermissionOverrideLike[];
      const recebe = recebeHoje(subject, valem);
      // Quem já abre caixa (concessão guardada de uma ativação anterior) não
      // precisa de escolha.
      if (!afetada(recebe) || canOpenCash(subject, valem)) continue;
      const atual = conjuntoAtual(p);
      lista.push({
        row: p,
        view: {
          membershipId: p.id,
          name: p.name,
          accessModel: p.access_model,
          status: p.status,
          receives: recebe,
          current: atual,
          version: versaoDaPessoa(p),
        },
      });
    }
    const versao = createHash('sha256')
      .update(JSON.stringify(lista.map((l) => [l.view.membershipId, l.view.version])))
      .digest('hex')
      .slice(0, 24);
    return { people: lista.map((l) => l.view), version: versao, rows: lista.map((l) => l.row) };
  }

  async activate(userId: string, sessionId: string, tenantId: string, dto: ActivateCashControlDto, now = new Date()) {
    return this.dataSource.transaction(async (tx) => {
      await requireRecentReauth(tx, sessionId, now);
      const a = await this.dono(tx, userId, tenantId);
      const [t] = linhasDe<{ enabled: boolean; request_key: string | null }>(
        await tx.query(
          `SELECT cash_control_enabled_at IS NOT NULL AS enabled, cash_control_request_key AS request_key FROM tenants WHERE id = $1 FOR UPDATE`,
          [a.tenantId],
        ),
      );
      if (t.enabled) {
        if (t.request_key === dto.requestKey) return { created: false, enabled: true };
        throw conflito('JA_ATIVO', 'O controle de caixa já está ativo neste estabelecimento.');
      }
      if (!(await cashControlContracted(tx, a.tenantId))) {
        throw conflito('RECURSO_NAO_CONTRATADO', 'O controle de caixa faz parte do adicional Vendas, que este estabelecimento não contratou.');
      }
      const previa = await this.montarPrevia(tx, a, true);
      if (previa.version !== dto.expectedVersion) {
        throw conflito('EQUIPE_ALTERADA', 'A equipe mudou desde a conferência. Confira a lista de novo antes de ativar.', {
          preview: { people: previa.people, version: previa.version },
        });
      }
      const porPessoa = new Map(dto.choices.map((c) => [c.membershipId, c]));
      if (porPessoa.size !== dto.choices.length || dto.choices.some((c) => !previa.people.some((p) => p.membershipId === c.membershipId))) {
        throw conflito('ESCOLHA_INVALIDA', 'Há escolhas repetidas ou de pessoas fora da lista. Confira a lista de novo.');
      }
      const pendentes = previa.people.filter((p) => !porPessoa.has(p.membershipId));
      if (pendentes.length) {
        throw conflito('ATIVACAO_INCOMPLETA', 'Escolha, para cada pessoa da lista, se passa a operar caixa ou deixa de receber e estornar.', {
          pending: pendentes.map((p) => ({ membershipId: p.membershipId, name: p.name })),
        });
      }
      const contratados = new Set<FeatureKey>();
      for (const f of [FeatureKey.ESTOQUE, FeatureKey.VENDAS, FeatureKey.COMISSOES]) if (await featureEnabled(tx, a.tenantId, f)) contratados.add(f);
      const disponibilidade = individualAvailability(a.subject, a.overrides ?? [], contratados, true);
      const actor = await loadActor(tx, userId);
      const resumo = { comCaixa: 0, semCaixa: 0, convertidas: 0 };
      for (const row of previa.rows) {
        const escolha = porPessoa.get(row.id)!;
        const atual = conjuntoAtual(row);
        const depois = conjuntoComEscolha(atual, escolha);
        const entram = depois.granted.filter((p) => !atual.granted.includes(p));
        const entramComAutorizacao = depois.approval.filter((x) => !atual.approval.includes(x) && !atual.granted.includes(x));
        validarConcessoesIndividuais(disponibilidade, { withProfessional: !!row.professional_id, cashControl: true }, depois.granted, entram, {
          lista: depois.approval,
          entram: entramComAutorizacao,
        });
        if (row.access_model === 'LEGADO') {
          await tx.query(
            `UPDATE memberships SET role = $2::establishment_role, access_model = 'INDIVIDUAL',
                    permissions_confirmed_at = COALESCE(permissions_confirmed_at, $3)
              WHERE id = $1 AND tenant_id = $4`,
            [row.id, PAPEL_INTERNO, now, a.tenantId],
          );
          resumo.convertidas += 1;
        }
        await gravarLinhasIndividuais(tx, a.tenantId, row.id, row.overrides, depois.granted, depois.approval);
        if (escolha.choice === 'CAIXA') resumo.comCaixa += 1;
        else resumo.semCaixa += 1;
        await recordAudit(
          tx,
          {
            action: 'USER_PERMISSION_CHANGED',
            actor,
            tenantId: a.tenantId,
            targetUserId: row.user_id,
            summary:
              escolha.choice === 'CAIXA'
                ? `Ativação do controle de caixa: ${row.name} passa a operar o próprio caixa.`
                : `Ativação do controle de caixa: ${row.name} deixa de receber e estornar.`,
            previousData: { accessModel: row.access_model, role: row.role, granted: atual.granted, approval: atual.approval },
            newData: { accessModel: 'INDIVIDUAL', granted: depois.granted, approval: depois.approval, choice: escolha },
          },
          now,
        );
      }
      await tx.query(
        `UPDATE tenants SET cash_control_enabled_at = $2, cash_control_enabled_by_user_id = $3, cash_control_request_key = $4 WHERE id = $1`,
        [a.tenantId, now, userId, dto.requestKey],
      );
      await recordAudit(
        tx,
        {
          action: 'CASH_CONTROL_ENABLED',
          actor,
          tenantId: a.tenantId,
          summary: `Controle de caixa ativado: ${resumo.comCaixa} pessoa(s) passam a operar caixa e ${resumo.semCaixa} deixam de receber e estornar.`,
          newData: resumo,
        },
        now,
      );
      return { created: true, enabled: true };
    });
  }

  async deactivate(userId: string, sessionId: string, tenantId: string, now = new Date()) {
    return this.dataSource.transaction(async (tx) => {
      await requireRecentReauth(tx, sessionId, now);
      const a = await this.dono(tx, userId, tenantId);
      const [t] = linhasDe<{ enabled: boolean }>(
        await tx.query(`SELECT cash_control_enabled_at IS NOT NULL AS enabled FROM tenants WHERE id = $1 FOR UPDATE`, [a.tenantId]),
      );
      if (!t.enabled) return { created: false, enabled: false };
      if (await caixaObrigatorioNoPdv(tx, a.tenantId)) throw controleObrigatorio();
      const abertos = linhasDe<{ number: number; name: string }>(
        await tx.query(
          `SELECT cs.number, u.name FROM cash_sessions cs JOIN memberships m ON m.tenant_id = cs.tenant_id AND m.id = cs.membership_id
             JOIN users u ON u.id = m.user_id WHERE cs.tenant_id = $1 AND cs.closed_at IS NULL ORDER BY cs.number`,
          [a.tenantId],
        ),
      );
      if (abertos.length) {
        throw conflito('CAIXAS_ABERTOS', 'Para desativar, todos os caixas precisam estar fechados.', {
          open: abertos.map((c) => ({ number: c.number, operator: { name: c.name } })),
        });
      }
      await tx.query(
        `UPDATE tenants SET cash_control_enabled_at = NULL, cash_control_enabled_by_user_id = NULL, cash_control_request_key = NULL WHERE id = $1`,
        [a.tenantId],
      );
      await recordAudit(
        tx,
        {
          action: 'CASH_CONTROL_DISABLED',
          actor: await loadActor(tx, userId),
          tenantId: a.tenantId,
          summary: 'Controle de caixa desativado. O histórico dos caixas continua guardado.',
          newData: { enabled: false },
        },
        now,
      );
      return { created: true, enabled: false };
    }).catch((error: unknown) => {
      if (restricaoDoErro(error) === PDV_CASH_CONSTRAINT) throw controleObrigatorio();
      throw error;
    });
  }
}

const controleObrigatorio = () =>
  conflito('CONTROLE_DE_CAIXA_OBRIGATORIO', 'Com o PDV contratado, o controle de caixa não pode ser desligado.');
