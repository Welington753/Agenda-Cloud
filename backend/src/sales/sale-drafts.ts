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
import { ConflictException, NotFoundException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import type { AuthorizedTenant } from '../common/tenant-authorization.js';
import { linhasDe } from '../common/linhas-de.js';
import type { SaleKind } from '../migrations/1795305600000-TypedSale.js';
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

/** Na confirmação da venda: trava, confere tipo e versão e apaga a espera
 * (as linhas saem em cascata). Devolve a espera consumida para a auditoria
 * da venda. */
export async function consumirEspera(
  tx: EntityManager,
  a: AuthorizedTenant,
  kind: SaleKind,
  ref: { id: string; version: number },
): Promise<EsperaTravada> {
  const espera = await travarEspera(tx, a, ref.id);
  // Tipo diferente: para quem pede, é como se a espera não existisse nesta rota.
  if (espera.kind !== kind) throw esperaNaoEncontrada();
  if (espera.version !== ref.version) throw esperaAlterada(espera.version);
  await tx.query(`DELETE FROM sale_drafts WHERE tenant_id = $1 AND id = $2`, [a.tenantId, espera.id]);
  return espera;
}
