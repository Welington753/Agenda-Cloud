// Venda em espera (docs/plans/pdv-balcao.md, seção 3.4): o que a confirmação
// da venda e as rotas da espera usam em comum.
//
// ALCANCE: uma regra só, `canHandleSaleDraft` (sales-access.ts): o tipo da
// espera exige a permissão da venda correspondente AGORA e a espera de outra
// pessoa exige `VENDAS_ESPERA_OUTRAS` (o dono sempre). Fora do alcance, 404
// `ESPERA_NAO_ENCONTRADA`, a mesma resposta da espera que não existe (nunca
// 403, que confirmaria a existência).
//
// CONSUMO NA CONFIRMAÇÃO: na transação da venda, depois da trava do cliente
// (a mesma ordem da unificação: cadastro antes da espera), a espera é travada
// com `FOR UPDATE`, conferida (alcance, tipo e versão) e apagada. Duas
// confirmações da mesma espera fazem fila na trava: a segunda encontra a
// espera apagada e recebe 404; a venda nunca sai duas vezes.
//
// ENCERRAR: só `encerrarEspera` apaga uma espera. Na mesma transação, o pedido
// que a criou (`sale_draft_requests`) guarda o que houve com ela: um reenvio
// atrasado de guardar é reconhecido e recebe 409 `ESPERA_ENCERRADA`.
import { ConflictException, NotFoundException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import type { AuthorizedTenant } from '../common/tenant-authorization.js';
import { linhasDe } from '../common/linhas-de.js';
import type { SaleKind } from '../migrations/1795305600000-TypedSale.js';
import { SALE_DRAFT_REQUEST_KEY_CONSTRAINT, type SaleDraftOutcome } from '../migrations/1795651200000-SaleDraftRequests.js';
import { canHandleSaleDraft } from './sales-access.js';

export const ESPERA_NAO_ENCONTRADA_CODE = 'ESPERA_NAO_ENCONTRADA';

export const esperaNaoEncontrada = () =>
  new NotFoundException({
    code: ESPERA_NAO_ENCONTRADA_CODE,
    message: 'Esta espera não existe mais: pode ter sido concluída ou descartada.',
  });

export const esperaAlterada = (version: number) =>
  new ConflictException({
    code: 'ESPERA_ALTERADA',
    message: 'Esta espera foi alterada em outra tela. Abra a espera de novo antes de continuar.',
    version,
  });

/** O pedido de guardar (ou de atualizar) é de uma espera que já virou venda ou
 * foi descartada. Só para quem alcança a espera. */
export const esperaEncerrada = (e: { number: number; outcome: SaleDraftOutcome }) =>
  new ConflictException({
    code: 'ESPERA_ENCERRADA',
    message: `A Espera ${e.number} já tinha sido guardada e depois foi ${
      e.outcome === 'CONCLUIDA' ? 'concluída em venda' : 'descartada'
    }. Nada foi guardado de novo.`,
    number: e.number,
    outcome: e.outcome,
  });

export function ehEsperaNaoEncontrada(error: unknown): boolean {
  if (!(error instanceof NotFoundException)) return false;
  const corpo = error.getResponse();
  return typeof corpo === 'object' && corpo !== null && (corpo as { code?: unknown }).code === ESPERA_NAO_ENCONTRADA_CODE;
}

export interface EsperaTravada {
  id: string;
  number: number;
  kind: SaleKind;
  version: number;
  createdByMembershipId: string;
  consumerId: string | null;
}

/** Trava a espera (`FOR UPDATE`) e confere o alcance de quem pede. Espera de
 * outro estabelecimento, inexistente ou fora do alcance: 404. */
export async function travarEspera(tx: EntityManager, a: AuthorizedTenant, draftId: string): Promise<EsperaTravada> {
  const [l] = linhasDe<{
    id: string;
    number: number;
    kind: SaleKind;
    version: number;
    created_by_membership_id: string;
    consumer_id: string | null;
  }>(
    await tx.query(
      `SELECT id, number, kind, version, created_by_membership_id, consumer_id
         FROM sale_drafts WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
      [a.tenantId, draftId],
    ),
  );
  if (!l) throw esperaNaoEncontrada();
  const espera: EsperaTravada = {
    id: l.id,
    number: Number(l.number),
    kind: l.kind,
    version: Number(l.version),
    createdByMembershipId: l.created_by_membership_id,
    consumerId: l.consumer_id,
  };
  if (!canHandleSaleDraft(a.subject, a.overrides ?? [], { kind: espera.kind, ownDraft: espera.createdByMembershipId === a.membershipId })) {
    throw esperaNaoEncontrada();
  }
  return espera;
}

/** Apaga a espera já travada (as linhas saem em cascata) e registra o
 * desfecho no pedido que a criou. A espera guardada por uma API anterior à
 * tabela ganha a linha aqui. */
export async function encerrarEspera(tx: EntityManager, tenantId: string, draftId: string, outcome: SaleDraftOutcome, now: Date): Promise<void> {
  await tx.query(
    `INSERT INTO sale_draft_requests (created_by_membership_id, request_key, tenant_id, request_fingerprint, draft_id, number, kind, outcome, closed_at)
     SELECT created_by_membership_id, request_key, tenant_id, request_fingerprint, id, number, kind, $3::varchar, $4::timestamptz
       FROM sale_drafts WHERE tenant_id = $1 AND id = $2
     ON CONFLICT ON CONSTRAINT ${SALE_DRAFT_REQUEST_KEY_CONSTRAINT} DO UPDATE SET outcome = EXCLUDED.outcome, closed_at = EXCLUDED.closed_at`,
    [tenantId, draftId, outcome, now],
  );
  await tx.query(`DELETE FROM sale_drafts WHERE tenant_id = $1 AND id = $2`, [tenantId, draftId]);
}

/** Na confirmação da venda: trava, confere tipo e versão e encerra a espera.
 * Devolve a espera consumida para a auditoria da venda. */
export async function consumirEspera(
  tx: EntityManager,
  a: AuthorizedTenant,
  kind: SaleKind,
  ref: { id: string; version: number },
  now: Date,
): Promise<EsperaTravada> {
  const espera = await travarEspera(tx, a, ref.id);
  // Tipo diferente: para quem pede, é como se a espera não existisse nesta rota.
  if (espera.kind !== kind) throw esperaNaoEncontrada();
  if (espera.version !== ref.version) throw esperaAlterada(espera.version);
  await encerrarEspera(tx, a.tenantId, espera.id, 'CONCLUIDA', now);
  return espera;
}
