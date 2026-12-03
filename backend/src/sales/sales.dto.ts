// Entradas das rotas de vendas (docs/plans/vendas-v1.md, seção 4).
// `.strict()` em tudo: estabelecimento, total, linha, autor, situação ou
// qualquer campo a mais é recusado. A tela nunca manda total nem linha: o
// servidor calcula (sale-math.ts). Quantidades em milésimos inteiros, com as
// casas da unidade; preços em centavos inteiros.
import { z } from 'zod';
import { idSchema, requestKeySchema } from '../accounts/accounts.dto.js';
import { optionalApprovalSchema } from '../approvals/approval.dto.js';
import { dateSchema } from '../appointments/appointment.dto.js';
import { MAIOR_PERIODO_DO_PAINEL_EM_DIAS } from '../dashboard/dashboard.dto.js';
import { PAYMENT_METHODS } from '../migrations/1793059200000-AppointmentPayments.js';
import { STOCK_UNITS, MAX_MOVEMENT_MILLI, quantidadeValidaNaUnidade } from '../stock/stock-quantity.js';
import { TYPED_SALE_DESCRIPTION_MAX } from '../migrations/1795305600000-TypedSale.js';
import { MAX_SALE_ITEMS, MAX_SALE_TOTAL_CENTS, MAX_UNIT_PRICE_CENTS, totalDaVenda } from './sale-math.js';

export const saleIdSchema = idSchema;

const preco = z.number().int().positive().max(MAX_UNIT_PRICE_CENTS);
const motivo = z.string().trim().min(3).max(300).transform((v) => v.replace(/\s+/g, ' '));
const observacao = z
  .string()
  .trim()
  .max(300)
  .transform((v) => (v === '' ? null : v.replace(/\s+/g, ' ')))
  .nullable()
  .optional()
  .transform((v) => v ?? null);

/** A espera retomada e a versão lida. */
const draftRefSchema = z
  .object({ id: idSchema, version: z.number().int().min(1).max(2_147_483_647) })
  .strict()
  .optional();

const itemDaVenda = z
  .object({
    productId: idSchema,
    quantityMilli: z.number().int().positive().max(MAX_MOVEMENT_MILLI),
    /** Unidade que a tela mostrou: mudou no cadastro, 409 `UNIDADE_ALTERADA`. */
    expectedUnit: z.enum(STOCK_UNITS),
    /** Preço sugerido que a tela mostrou (`null` = sem sugerido). Mudou no
     * cadastro, 409 `PRECO_ALTERADO` sem gravar. */
    expectedSuggestedPriceCents: preco.nullable(),
    /** Preço aplicado. Diferente do sugerido (ou sem sugerido) exige
     * `VENDAS_ALTERAR_PRECO`. */
    unitPriceCents: preco,
  })
  .strict()
  .superRefine((i, ctx) => {
    if (!quantidadeValidaNaUnidade(i.quantityMilli, i.expectedUnit)) {
      ctx.addIssue({ code: 'custom', path: ['quantityMilli'], message: 'Quantidade com casas que a unidade não aceita.' });
    }
  });

export const createSaleSchema = z
  .object({
    requestKey: requestKeySchema,
    /** Cliente escolhido por toque num resultado da busca; `null` = balcão. */
    consumerId: idSchema.nullable(),
    items: z.array(itemDaVenda).min(1).max(MAX_SALE_ITEMS),
    /** Autorização pontual do preço diferente do sugerido, quando a pessoa
     * tem `VENDAS_ALTERAR_PRECO` em "somente com autorização". Fica fora da
     * impressão: o reenvio da mesma venda devolve a original sem conferir a
     * senha de novo. */
    approval: optionalApprovalSchema,
    /** Confirmação a partir de uma espera (docs/plans/pdv-balcao.md, seção
     * 3.4): a espera e a versão que a tela retomou. A venda trava a espera,
     * confere o alcance e a versão (409 `ESPERA_ALTERADA` se outra tela a
     * mudou) e a apaga na mesma transação. */
    draft: draftRefSchema,
  })
  .strict()
  .superRefine((v, ctx) => conferirItens(v.items, ctx));
export type CreateSaleDto = z.infer<typeof createSaleSchema>;

/** Linhas da venda e da espera de produtos: produto sem repetição e total
 * dentro dos limites da venda. */
function conferirItens(items: readonly z.infer<typeof itemDaVenda>[], ctx: z.RefinementCtx) {
  const ids = items.map((i) => i.productId);
  if (new Set(ids).size !== ids.length) {
    ctx.addIssue({ code: 'custom', path: ['items'], message: 'Produto repetido na venda: use uma linha por produto.' });
    return;
  }
  // O zod v4 roda este refinamento mesmo com item inválido (já recusado
  // acima): sem preço e quantidade válidos não há total a conferir.
  let total: number;
  try {
    total = totalDaVenda(items);
  } catch {
    return;
  }
  if (total < 1) ctx.addIssue({ code: 'custom', path: ['items'], message: 'O total da venda precisa ser de pelo menos R$ 0,01.' });
  if (total > MAX_SALE_TOTAL_CENTS) ctx.addIssue({ code: 'custom', path: ['items'], message: 'O total passa do limite de uma venda.' });
}

/** Maior valor de uma venda digitada: o da linha única (`ck_sale_items_price`),
 * que já cabe no teto da venda. */
export const MAX_TYPED_SALE_CENTS = Math.min(MAX_UNIT_PRICE_CENTS, MAX_SALE_TOTAL_CENTS);

/** Venda digitada (docs/plans/pdv-balcao.md, seção 3.3): um valor positivo em
 * centavos, descrição e cliente opcionais. Nunca produto, quantidade, linha,
 * total, tipo ou autorização: o servidor monta a linha única. Descrição vazia
 * vira ausência (o servidor grava "Venda digitada"). */
export const createTypedSaleSchema = z
  .object({
    requestKey: requestKeySchema,
    consumerId: idSchema.nullable(),
    description: z
      .string()
      .trim()
      .max(TYPED_SALE_DESCRIPTION_MAX)
      .transform((v) => (v === '' ? null : v.replace(/\s+/g, ' ')))
      .nullable()
      .optional()
      .transform((v) => v ?? null),
    amountCents: z.number().int().positive().max(MAX_TYPED_SALE_CENTS),
    draft: draftRefSchema,
  })
  .strict();
export type CreateTypedSaleDto = z.infer<typeof createTypedSaleSchema>;

/** Conteúdo de uma espera (docs/plans/pdv-balcao.md, seção 3.4), o mesmo da
 * venda correspondente: na de produtos, as linhas do carrinho (o preço
 * sugerido que a tela mostrou e o aplicado; diferente, fica como preço
 * digitado); na digitada, valor, descrição e cliente. Nunca autorização: uma
 * autorização dada antes da espera não é reaproveitada. */
const conteudoDeProdutos = {
  kind: z.literal('PRODUTOS'),
  consumerId: idSchema.nullable(),
  items: z.array(itemDaVenda).min(1).max(MAX_SALE_ITEMS),
};
const conteudoDigitado = {
  kind: z.literal('DIGITADA'),
  consumerId: idSchema.nullable(),
  description: createTypedSaleSchema.shape.description,
  amountCents: createTypedSaleSchema.shape.amountCents,
};
const conferirConteudo = (v: { kind: string; items?: readonly z.infer<typeof itemDaVenda>[] }, ctx: z.RefinementCtx) => {
  if (v.kind === 'PRODUTOS' && v.items) conferirItens(v.items, ctx);
};

/** Guardar em espera: a chave do pedido (o reenvio devolve a mesma espera). */
export const createSaleDraftSchema = z
  .discriminatedUnion('kind', [
    z.object({ requestKey: requestKeySchema, ...conteudoDeProdutos }).strict(),
    z.object({ requestKey: requestKeySchema, ...conteudoDigitado }).strict(),
  ])
  .superRefine(conferirConteudo);
export type CreateSaleDraftDto = z.infer<typeof createSaleDraftSchema>;

const versaoEsperada = z.number().int().min(1).max(2_147_483_647);

/** Atualizar a espera retomada: a versão lida (outra tela mudou depois, 409
 * `ESPERA_ALTERADA`) e a chave do pedido (o reenvio da mesma atualização
 * devolve a espera atualizada). O tipo não muda. */
export const updateSaleDraftSchema = z
  .discriminatedUnion('kind', [
    z.object({ requestKey: requestKeySchema, expectedVersion: versaoEsperada, ...conteudoDeProdutos }).strict(),
    z.object({ requestKey: requestKeySchema, expectedVersion: versaoEsperada, ...conteudoDigitado }).strict(),
  ])
  .superRefine(conferirConteudo);
export type UpdateSaleDraftDto = z.infer<typeof updateSaleDraftSchema>;

/** Descartar: a versão lida. */
export const discardSaleDraftSchema = z.object({ expectedVersion: versaoEsperada }).strict();
export type DiscardSaleDraftDto = z.infer<typeof discardSaleDraftSchema>;

/** `approval`: autorização pontual de outra pessoa, quando quem cancela tem
 * a ação em "somente com autorização" (sem ela, a senha recente própria). */
export const cancelSaleSchema = z.object({ reason: motivo, approval: optionalApprovalSchema }).strict();
export type CancelSaleDto = z.infer<typeof cancelSaleSchema>;

/** `tenderedCents`: o valor entregue em dinheiro (plano do PDV, seção 3.5),
 * opcional e só na forma Dinheiro; o troco é entregue − total, nunca gravado
 * à parte e nunca movimento de caixa. */
export const recordSalePaymentSchema = z
  .object({
    requestKey: requestKeySchema,
    method: z.enum(PAYMENT_METHODS),
    receivedOn: dateSchema,
    notes: observacao,
    tenderedCents: z.number().int().positive().max(MAX_SALE_TOTAL_CENTS).optional(),
  })
  .strict();
export type RecordSalePaymentDto = z.infer<typeof recordSalePaymentSchema>;

export const refundSalePaymentSchema = z.object({ reason: motivo, approval: optionalApprovalSchema }).strict();
export type RefundSalePaymentDto = z.infer<typeof refundSalePaymentSchema>;

/** Escopo das consultas: `mine` (o que a pessoa registrou) ou `all`
 * (consulta geral, só com `VENDAS_VISUALIZAR`). */
export const SALES_SCOPES = ['mine', 'all'] as const;
export type SalesScope = (typeof SALES_SCOPES)[number];

const diaUtc = (data: string) => {
  const [ano, mes, dia] = data.split('-').map(Number);
  return Date.UTC(ano, mes - 1, dia) / 86_400_000;
};

/** O mesmo período do Início: datas locais inclusivas, as duas ou nenhuma
 * (mês corrente no fuso do estabelecimento), no máximo 366 dias. */
function conferirPeriodo(v: { from?: string; to?: string }, ctx: z.RefinementCtx) {
  if (!v.from && !v.to) return;
  if (!v.from || !v.to) {
    ctx.addIssue({ code: 'custom', path: ['from'], message: 'Informe o início e o fim do período.' });
    return;
  }
  const dias = diaUtc(v.to) - diaUtc(v.from) + 1;
  if (dias < 1) ctx.addIssue({ code: 'custom', path: ['to'], message: 'O fim do período vem antes do início.' });
  else if (dias > MAIOR_PERIODO_DO_PAINEL_EM_DIAS) {
    ctx.addIssue({ code: 'custom', path: ['to'], message: `O período pode ter no máximo ${MAIOR_PERIODO_DO_PAINEL_EM_DIAS} dias.` });
  }
}

export const saleListQuerySchema = z
  .object({
    scope: z.enum(SALES_SCOPES).optional().default('mine'),
    status: z.enum(['ATIVA', 'CANCELADA']).optional(),
    from: dateSchema.optional(),
    to: dateSchema.optional(),
    cursor: z.string().max(200).optional(),
  })
  .strict()
  .superRefine(conferirPeriodo);
export type SaleListQueryDto = z.infer<typeof saleListQuerySchema>;

export const salePaymentListQuerySchema = z
  .object({
    scope: z.enum(SALES_SCOPES).optional().default('mine'),
    from: dateSchema.optional(),
    to: dateSchema.optional(),
  })
  .strict()
  .superRefine(conferirPeriodo);
export type SalePaymentListQueryDto = z.infer<typeof salePaymentListQuerySchema>;

/** Catálogo do Balcão (docs/plans/pdv-balcao.md, seção 3.1): busca pelo nome
 * e, à parte ou junto, a categoria e a subcategoria cadastradas no estoque.
 * `withoutSubcategory=true` lista os produtos da categoria sem subcategoria
 * (nunca junto de `subcategoryId`). */
export const saleCatalogQuerySchema = z
  .object({
    q: z.string().trim().max(80).optional(),
    cursor: z.string().max(200).optional(),
    categoryId: idSchema.optional(),
    subcategoryId: idSchema.optional(),
    withoutSubcategory: z.enum(['true']).optional(),
  })
  .strict()
  .superRefine((q, ctx) => {
    if (q.subcategoryId && q.withoutSubcategory) {
      ctx.addIssue({ code: 'custom', message: 'Escolha uma subcategoria ou "sem subcategoria", nunca as duas.', path: ['withoutSubcategory'] });
    }
    if ((q.subcategoryId || q.withoutSubcategory) && !q.categoryId) {
      ctx.addIssue({ code: 'custom', message: 'A subcategoria vem junto da categoria.', path: ['categoryId'] });
    }
  });
export type SaleCatalogQueryDto = z.infer<typeof saleCatalogQuerySchema>;

/** Busca limitada de clientes para a venda: pelo menos 2 caracteres. */
export const saleConsumerSearchSchema = z.object({ q: z.string().trim().min(2).max(80) }).strict();
export type SaleConsumerSearchDto = z.infer<typeof saleConsumerSearchSchema>;

/** Lista "A receber" (docs/plans/permissoes-individuais.md, seção 2.5):
 * busca opcional pelo nome do cliente ou pelo identificador da venda (inteiro
 * ou parte), e o cursor da página. A venda não tem número sequencial. */
export const receivableListQuerySchema = z
  .object({
    q: z.string().trim().min(1).max(80).optional(),
    cursor: z.string().max(200).optional(),
  })
  .strict();
export type ReceivableListQueryDto = z.infer<typeof receivableListQuerySchema>;

export const purchaseListQuerySchema = z.object({ cursor: z.string().max(200).optional() }).strict();
export type PurchaseListQueryDto = z.infer<typeof purchaseListQuerySchema>;
