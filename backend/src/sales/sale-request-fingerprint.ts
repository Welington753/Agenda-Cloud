// Impressão digital de um pedido de venda (`sales.request_fingerprint`): a
// mesma `requestKey` só devolve a venda gravada quando representa a MESMA
// venda. Cliente, produto, quantidade, unidade esperada, preço sugerido visto
// ou preço aplicado diferentes: é outra venda, 409 `CHAVE_REUTILIZADA` sem
// gravar. Itens ordenados por produto (a ordem na tela não muda a venda);
// sha256 do JSON canônico, como no estoque.
//
// O recebimento não tem coluna de impressão: o reenvio compara os próprios
// campos gravados (venda, forma, data e observação), ver
// `mesmoRecebimento`.
import { impressao, textoNormalizado } from '../stock/stock-request-fingerprint.js';
import type { CreateSaleDto } from './sales.dto.js';

type ItemDoPedido = CreateSaleDto['items'][number];

/** Itens ordenados por produto, só os campos que definem o pedido. */
function itensDoPedido(items: readonly ItemDoPedido[]) {
  return [...items]
    .sort((a, b) => (a.productId < b.productId ? -1 : a.productId > b.productId ? 1 : 0))
    .map((i) => ({
      productId: i.productId,
      quantityMilli: i.quantityMilli,
      expectedUnit: i.expectedUnit,
      expectedSuggestedPriceCents: i.expectedSuggestedPriceCents,
      unitPriceCents: i.unitPriceCents,
    }));
}

/** Venda de produtos. Confirmada a partir de uma espera, a espera e a versão
 * entram no pedido (só nesse caso: a impressão das vendas sem espera continua
 * a de antes). */
export function impressaoDaVenda(d: Pick<CreateSaleDto, 'consumerId' | 'items' | 'draft'>): string {
  return impressao({ op: 'sale', consumerId: d.consumerId ?? null, items: itensDoPedido(d.items), ...(d.draft ? { draft: d.draft } : {}) });
}

/** Venda digitada: cliente, descrição gravada e valor. Outra operação
 * (`typed-sale`) que a venda de produtos: a mesma chave numa e noutra é
 * outro pedido (409 `CHAVE_REUTILIZADA`). */
export function impressaoDaVendaDigitada(d: {
  consumerId: string | null;
  description: string;
  amountCents: number;
  draft?: { id: string; version: number };
}): string {
  return impressao({
    op: 'typed-sale',
    consumerId: d.consumerId ?? null,
    description: textoNormalizado(d.description),
    amountCents: d.amountCents,
    ...(d.draft ? { draft: d.draft } : {}),
  });
}

/** Conteúdo de uma espera (criação ou atualização). Na atualização, a espera
 * e a versão lida também definem o pedido: o reenvio da mesma atualização
 * devolve a espera atualizada; outra atualização com a mesma chave, 409. */
export function impressaoDaEspera(
  d:
    | { kind: 'PRODUTOS'; consumerId: string | null; items: readonly ItemDoPedido[] }
    | { kind: 'DIGITADA'; consumerId: string | null; description: string | null; amountCents: number },
  atualizacao?: { draftId: string; expectedVersion: number },
): string {
  const op = atualizacao ? 'sale-draft-update' : 'sale-draft';
  const alvo: { [chave: string]: string | number } = atualizacao ? { draftId: atualizacao.draftId, expectedVersion: atualizacao.expectedVersion } : {};
  if (d.kind === 'PRODUTOS') return impressao({ op, kind: d.kind, consumerId: d.consumerId ?? null, items: itensDoPedido(d.items), ...alvo });
  return impressao({
    op,
    kind: d.kind,
    consumerId: d.consumerId ?? null,
    description: textoNormalizado(d.description),
    amountCents: d.amountCents,
    ...alvo,
  });
}

/** Reenvio do recebimento: mesmo pedido quando venda, forma, data,
 * observação e valor entregue coincidem. */
export function mesmoRecebimento(
  gravado: { saleId: string; method: string; receivedOn: string; notes: string | null; tenderedCents?: number | null },
  pedido: { saleId: string; method: string; receivedOn: string; notes: string | null; tenderedCents?: number | null },
): boolean {
  return (
    gravado.saleId === pedido.saleId &&
    gravado.method === pedido.method &&
    gravado.receivedOn === pedido.receivedOn &&
    textoNormalizado(gravado.notes) === textoNormalizado(pedido.notes) &&
    (gravado.tenderedCents ?? null) === (pedido.tenderedCents ?? null)
  );
}

/** Repetição de cancelamento ou estorno (idempotentes pelo estado): o mesmo
 * motivo devolve o que já está gravado; outro motivo é outro pedido. */
export function mesmoMotivo(gravado: string | null, pedido: string): boolean {
  return textoNormalizado(gravado) === textoNormalizado(pedido);
}
