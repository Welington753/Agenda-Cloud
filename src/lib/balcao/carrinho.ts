// Carrinho do Balcão: o que muda em relação à nova venda de antes, sobre as
// mesmas regras (lib/vendas/carrinho.ts: uma linha por produto, até 50, preço
// sugerido guardado, preço alterado só para quem pode).
//
// - Tocar num produto que já está no carrinho soma uma unidade nas unidades
//   inteiras (UN, CX, PCT, FR); em peso e volume a quantidade é digitada na
//   linha, e a tela só avisa.
// - Produto sem preço de venda (nulo ou zero) não entra no carrinho de
//   ninguém, nem de quem altera preço: o servidor nem o mostra no catálogo e
//   recusa a venda (`PRODUTO_SEM_PRECO`). A guarda aqui é só defesa.
// - Faltando preço numa linha, a tela mostra o SUBTOTAL PARCIAL das linhas
//   que fecham e quantas faltam; confirmar continua bloqueado.
import type { ProdutoParaVenda } from "@/lib/api/vendas-api";
import { casasDaUnidade, lerQuantidade, quantidadeParaCampo } from "@/lib/estoque/quantidade";
import { MAIOR_QUANTIDADE_MILLI } from "@/lib/vendas/calculo";
import { adicionarProduto, type CarrinhoAvaliado, type LinhaDoCarrinho } from "@/lib/vendas/carrinho";

export type ResultadoDoToque = "adicionado" | "somado" | "ja-no-carrinho" | "limite" | "sem-preco";

/** Sem preço de venda válido (maior que zero): não é vendido no Balcão. */
export const semPrecoDeVenda = (p: Pick<ProdutoParaVenda, "salePriceCents">) => p.salePriceCents === null || p.salePriceCents <= 0;

export function tocarProduto(
  linhas: readonly LinhaDoCarrinho[],
  produto: Pick<ProdutoParaVenda, "id" | "name" | "unit" | "salePriceCents">,
): { linhas: LinhaDoCarrinho[]; resultado: ResultadoDoToque } {
  const existente = linhas.find((l) => l.productId === produto.id);
  if (!existente) {
    if (semPrecoDeVenda(produto)) return { linhas: [...linhas], resultado: "sem-preco" };
    return adicionarProduto(linhas, produto);
  }
  return somar(linhas, produto.id, 1);
}

/** Soma (ou tira) unidades inteiras de uma linha; nunca abaixo de 1 (tirar o
 * produto é pelo botão de remover). */
export function somar(linhas: readonly LinhaDoCarrinho[], productId: string, unidades: number): { linhas: LinhaDoCarrinho[]; resultado: ResultadoDoToque } {
  const l = linhas.find((x) => x.productId === productId);
  if (!l || casasDaUnidade(l.unidade) !== 0) return { linhas: [...linhas], resultado: "ja-no-carrinho" };
  const atual = lerQuantidade(l.quantidade, l.unidade, { maximoMilli: MAIOR_QUANTIDADE_MILLI });
  if (!atual.ok) return { linhas: [...linhas], resultado: "ja-no-carrinho" };
  const nova = atual.milli + unidades * 1000;
  if (nova < 1000 || nova > MAIOR_QUANTIDADE_MILLI) return { linhas: [...linhas], resultado: "ja-no-carrinho" };
  return {
    linhas: linhas.map((x) => (x.productId === productId ? { ...x, quantidade: quantidadeParaCampo(nova), aviso: null } : x)),
    resultado: "somado",
  };
}

export interface ResumoDoTotal {
  itens: number;
  /** Linhas sem total (preço ou quantidade faltando ou inválidos). */
  incompletas: number;
  /** Total, ou o subtotal das linhas que fecham quando alguma não fecha. */
  valorCentavos: number;
  parcial: boolean;
}

export function resumoDoTotal(avaliado: CarrinhoAvaliado): ResumoDoTotal {
  const fechadas = avaliado.linhas.filter((l) => l.totalCentavos !== null);
  return {
    itens: avaliado.linhas.length,
    incompletas: avaliado.linhas.length - fechadas.length,
    valorCentavos: avaliado.totalCentavos ?? fechadas.reduce((s, l) => s + (l.totalCentavos ?? 0), 0),
    parcial: avaliado.totalCentavos === null && avaliado.linhas.length > 0,
  };
}

export function textoDoResumo(r: ResumoDoTotal): string {
  if (r.itens === 0) return "Nenhum item";
  const itens = r.itens === 1 ? "1 item" : `${r.itens} itens`;
  if (!r.incompletas) return itens;
  return `${itens} · ${r.incompletas === 1 ? "1 sem preço ou quantidade" : `${r.incompletas} sem preço ou quantidade`}`;
}
