// Lista "A receber" e detalhe limitado de quem recebe sem a consulta geral
// (docs/plans/permissoes-individuais.md, seção 2.5). Só SQL e forma da
// resposta: quem chama já autorizou e passa o alcance de `receivableScope`
// (sales-access.ts), a mesma função do recebimento.
//
// ELEGÍVEL para receber: venda ATIVA sem recebimento ativo. A lista mostra
// só as elegíveis dentro do alcance, sempre com `tenant_id`. Campos:
// identificador da venda, data e hora, quem registrou, nome do cliente,
// itens com quantidade e preço, e total. Nunca telefone nem e-mail do
// cliente, recebimentos de outras pessoas, cancelamento ou estorno.
import type { ReceivableScope } from './sales-access.js';
import { dataLocalDe } from '../availability/time-zone.js';
import { iso, numero } from '../stock/stock-common.js';
import type { StockUnit } from '../stock/stock-quantity.js';
import type { SaleKind, SaleView } from './sales-views.js';

/** Venda elegível para receber (alias `s` de `sales`). */
export const VENDA_A_RECEBER_SQL = `s.status = 'ATIVA' AND NOT EXISTS (
    SELECT 1 FROM sale_payments ap WHERE ap.tenant_id = s.tenant_id AND ap.sale_id = s.id AND ap.refunded_at IS NULL)`;

/** Condição SQL do alcance de receber (alias `s`). `usuario` devolve o
 * parâmetro do usuário e só é chamado quando a condição o usa (o
 * PostgreSQL recusa parâmetro sem uso). `null`: nenhuma venda está no
 * alcance. */
export function condicaoDoAlcance(alcance: ReceivableScope, usuario: () => string): string | null {
  if (alcance.own && alcance.others) return 'TRUE';
  if (alcance.own) return `s.recorded_by_user_id = ${usuario()}`;
  if (alcance.others) return `s.recorded_by_user_id <> ${usuario()}`;
  return null;
}

export interface ReceivableItemView {
  productName: string;
  unit: StockUnit;
  quantityMilli: number;
  unitPriceCents: number;
  lineTotalCents: number;
}

/** Linha da lista "A receber". */
export interface ReceivableSaleView {
  id: string;
  /** `DIGITADA`: um item com a descrição, 1 UN. */
  kind: SaleKind;
  totalCents: number;
  recordedAt: string;
  localDate: string;
  recordedBy: { id: string; name: string };
  consumer: { id: string; name: string } | null;
  items: ReceivableItemView[];
}

export const SELECT_A_RECEBER = `SELECT s.id, s.kind, s.total_cents::text AS total_cents, s.recorded_at, s.recorded_by_user_id,
    ru.name AS recorded_by_name, s.consumer_id, c.name AS consumer_name, t.timezone,
    (SELECT json_agg(json_build_object('productName', i.product_name, 'unit', i.unit, 'quantityMilli', i.quantity_milli,
                                       'unitPriceCents', i.unit_price_cents, 'lineTotalCents', i.line_total_cents)
                     ORDER BY i.position)
       FROM sale_items i WHERE i.tenant_id = s.tenant_id AND i.sale_id = s.id) AS items
  FROM sales s
  JOIN tenants t ON t.id = s.tenant_id
  JOIN users ru ON ru.id = s.recorded_by_user_id
  LEFT JOIN consumers c ON c.tenant_id = s.tenant_id AND c.id = s.consumer_id`;

export interface ReceivableRow {
  id: string;
  kind: SaleKind;
  total_cents: string;
  recorded_at: Date;
  recorded_by_user_id: string;
  recorded_by_name: string;
  consumer_id: string | null;
  consumer_name: string | null;
  timezone: string;
  items:
    | {
        productName: string;
        unit: StockUnit;
        quantityMilli: number | string;
        unitPriceCents: number | string;
        lineTotalCents: number | string;
      }[]
    | null;
}

export function toReceivableView(l: ReceivableRow): ReceivableSaleView {
  return {
    id: l.id,
    kind: l.kind,
    totalCents: numero(l.total_cents),
    recordedAt: iso(l.recorded_at)!,
    localDate: dataLocalDe(new Date(l.recorded_at), l.timezone),
    recordedBy: { id: l.recorded_by_user_id, name: l.recorded_by_name },
    consumer: l.consumer_id ? { id: l.consumer_id, name: l.consumer_name ?? '' } : null,
    items: (l.items ?? []).map((i) => ({
      productName: i.productName,
      unit: i.unit,
      quantityMilli: Number(i.quantityMilli),
      unitPriceCents: Number(i.unitPriceCents),
      lineTotalCents: Number(i.lineTotalCents),
    })),
  };
}

/** Detalhe de uma venda para quem só recebe: a venda e os itens, só os
 * recebimentos que a própria pessoa gravou, e nada do cancelamento, do preço
 * sugerido nem de quem autorizou o preço. A situação continua visível;
 * `receivable` diz se ainda está a receber e `restricted` avisa a tela do
 * recorte. */
export function detalheLimitado(venda: SaleView, userId: string): SaleView {
  const proprios = venda.payments.filter((p) => p.recordedBy.id === userId);
  const { priceApprovedBy: _autorizacao, ...visivel } = venda;
  return {
    ...visivel,
    items: venda.items.map((i) => ({ ...i, suggestedPriceCents: null })),
    payments: proprios,
    activePaymentId: proprios.find((p) => p.refund === null)?.id ?? null,
    cancellation: null,
    restricted: true,
  };
}
