// Venda digitada (docs/plans/pdv-balcao.md, seção 3.3): uma venda por valor
// informado, com descrição e cliente opcionais, sem produto e sem estoque.
// Regras puras da tela; quem recusa é o servidor (`POST sales/typed`, com as
// mesmas regras de valor e descrição em backend/src/sales/sales.dto.ts).
import type { CorpoDaVendaDigitada, ItemDaVenda, ResumoDeVenda, TipoDeVenda } from "@/lib/api/vendas-api";
import { formatarQuantidade } from "@/lib/estoque/quantidade";
import { precoParaCentavos } from "@/lib/servicos/dinheiro";
import { MAIOR_PRECO_UNITARIO_CENTAVOS, MAIOR_TOTAL_CENTAVOS } from "./calculo";

/** Rótulo do tipo de venda e descrição gravada quando nenhuma foi informada
 * (`TYPED_SALE_DEFAULT_DESCRIPTION` na migration 36). */
export const ROTULO_VENDA_DIGITADA = "Venda digitada";
export const ROTULO_DO_TIPO: Record<TipoDeVenda, string> = {
  PRODUTOS: "Venda de produtos",
  DIGITADA: ROTULO_VENDA_DIGITADA,
};

/** Mesmo limite da API (`TYPED_SALE_DESCRIPTION_MAX`). */
export const MAXIMO_DA_DESCRICAO = 80;
/** Mesmo teto da API (`MAX_TYPED_SALE_CENTS`): o preço unitário e o total. */
export const MAIOR_VALOR_DIGITADO_CENTAVOS = Math.min(MAIOR_PRECO_UNITARIO_CENTAVOS, MAIOR_TOTAL_CENTAVOS);

export type LeituraDoValor = { ok: true; centavos: number } | { ok: false; erro: string };

/** Valor da venda: obrigatório, maior que zero, no máximo duas casas. */
export function lerValorDigitado(texto: string): LeituraDoValor {
  const lido = precoParaCentavos(texto);
  if (!lido.ok) return lido;
  if (lido.centavos === null) return { ok: false, erro: "Informe o valor da venda." };
  if (lido.centavos < 1) return { ok: false, erro: "O valor da venda precisa ser maior que zero." };
  if (lido.centavos > MAIOR_VALOR_DIGITADO_CENTAVOS)
    return {
      ok: false,
      erro: "Valor acima do máximo aceito (R$ 1.000.000,00).",
    };
  return { ok: true, centavos: lido.centavos };
}

/** Descrição como a API grava: espaços juntados; vazia é `null` (a venda
 * fica com "Venda digitada"). */
export function descricaoNormalizada(texto: string): string | null {
  const limpo = texto.trim().replace(/\s+/g, " ");
  return limpo === "" ? null : limpo;
}

export function problemaDaDescricao(texto: string): string | null {
  const d = descricaoNormalizada(texto);
  return d !== null && d.length > MAXIMO_DA_DESCRICAO ? `A descrição aceita até ${MAXIMO_DA_DESCRICAO} caracteres.` : null;
}

/** Corpo do pedido, ou `null` com valor ou descrição inválidos. */
export function corpoDaVendaDigitada(campos: { valor: string; descricao: string; consumerId: string | null }, chave: string): CorpoDaVendaDigitada | null {
  const valor = lerValorDigitado(campos.valor);
  if (!valor.ok || problemaDaDescricao(campos.descricao)) return null;
  return {
    requestKey: chave,
    consumerId: campos.consumerId,
    description: descricaoNormalizada(campos.descricao),
    amountCents: valor.centavos,
  };
}

/** O que a venda vendeu, em uma linha (listas, compras do cliente, venda
 * concluída). A venda digitada não tem produto nem quantidade: só a
 * descrição, identificada como "Venda digitada". */
export function descricaoDosItens(venda: Pick<ResumoDeVenda, "kind" | "items">): string {
  if (venda.kind === "DIGITADA") {
    const descricao = venda.items[0]?.productName ?? ROTULO_VENDA_DIGITADA;
    return descricao === ROTULO_VENDA_DIGITADA ? ROTULO_VENDA_DIGITADA : `${ROTULO_VENDA_DIGITADA} · ${descricao}`;
  }
  return venda.items.map((i) => `${formatarQuantidade(i.quantityMilli, i.unit)} ${i.productName}`).join(", ");
}

/** Linha de um item no detalhe: na venda digitada, só a descrição. */
export function rotuloDoItem(item: Pick<ItemDaVenda, "kind" | "productName" | "quantityMilli" | "unit">): string {
  return item.kind === "DIGITADA" ? item.productName : `${formatarQuantidade(item.quantityMilli, item.unit)} · ${item.productName}`;
}

/** O cancelamento e o estoque: a venda de produtos devolve as quantidades; a
 * venda digitada não tem produto, e nada volta ao estoque. `aviso` completa
 * "A venda de R$ X fica cancelada…". */
export const CANCELAMENTO_NO_ESTOQUE: Record<TipoDeVenda, { aviso: string; feito: string }> = {
  PRODUTOS: {
    aviso: " e as quantidades voltam ao estoque",
    feito: "As quantidades voltaram ao estoque.",
  },
  DIGITADA: {
    aviso: "; nada volta ao estoque, porque a venda digitada não tem produto",
    feito: "Nada voltou ao estoque: a venda digitada não tem produto.",
  },
};
