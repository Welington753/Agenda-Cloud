// O que a pessoa opera no Estoque, pelas áreas da sessão (as mesmas políticas
// das rotas, calculadas no servidor; docs/plans/permissoes-individuais.md,
// seção 5.3). Só apresentação: a API confere a operação em toda requisição.
//
// - Cadastrar produtos, categorias e subcategorias: `ESTOQUE_PRODUTOS`.
// - Lançar entradas e saídas (e o saldo inicial de um produto novo):
//   `ESTOQUE_MOVIMENTAR`.
// - Estornar uma movimentação: `ESTOQUE_ESTORNAR`.
// - Registrar uma conferência: `ESTOQUE_CONFERIR`.
//
// No modelo atual de cada vínculo (LEGADO) e no dono, as quatro valem juntas,
// como "Operar o estoque" (`ESTOQUE_GERENCIAR`). Uma API anterior manda só
// `ESTOQUE_GERENCIAR`: sem nenhuma das quatro na lista, ele vale como as
// quatro. A API atual sempre manda ao menos uma das quatro junto com ele.
import type { AreaDoEstabelecimento } from "@/lib/conta/papel";

export const OPERACOES_DO_ESTOQUE = ["ESTOQUE_PRODUTOS", "ESTOQUE_MOVIMENTAR", "ESTOQUE_ESTORNAR", "ESTOQUE_CONFERIR"] as const;

export interface OperacoesDoEstoque {
  /** Alguma operação: o item "Operar o estoque". */
  operaAlgo: boolean;
  cadastrar: boolean;
  movimentar: boolean;
  estornar: boolean;
  conferir: boolean;
}

export function operacoesDoEstoque(tem: (area: AreaDoEstabelecimento) => boolean): OperacoesDoEstoque {
  const operaAlgo = tem("ESTOQUE_GERENCIAR");
  const apiAnterior = operaAlgo && !OPERACOES_DO_ESTOQUE.some((op) => tem(op));
  const pode = (op: (typeof OPERACOES_DO_ESTOQUE)[number]) => operaAlgo && (apiAnterior || tem(op));
  return {
    operaAlgo,
    cadastrar: pode("ESTOQUE_PRODUTOS"),
    movimentar: pode("ESTOQUE_MOVIMENTAR"),
    estornar: pode("ESTOQUE_ESTORNAR"),
    conferir: pode("ESTOQUE_CONFERIR"),
  };
}
