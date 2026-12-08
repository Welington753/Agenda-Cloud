// Navegação no catálogo do Balcão (docs/plans/pdv-balcao.md, seções 3.1 e 9):
// regras puras, sem React.
//
// - Sem busca: categorias; numa categoria com subcategorias, as subcategorias,
//   "Sem subcategoria" (quando há produto sem subcategoria) e "Todos de X";
//   numa categoria sem subcategorias, direto os produtos.
// - Com busca: produtos de todas as categorias, com o caminho de cada um. A
//   categoria escolhida fica guardada e volta quando a busca é limpa.
// - Só aparecem categorias e subcategorias com produto visível (o servidor já
//   as filtra). Todo produto tem categoria no estoque; sem subcategoria, ele
//   fica na categoria, em "Sem subcategoria" e em "Todos de X".
// - Trocar de categoria, voltar ou buscar nunca mexe no carrinho.
import type { CategoriaDoBalcao, FiltroDoCatalogo, ProdutoDoBalcao } from "@/lib/api/balcao-api";

export const SEM_SUBCATEGORIA = "SEM_SUBCATEGORIA";
export const TODOS_DA_CATEGORIA = "TODOS_DA_CATEGORIA";

export interface PosicaoNoCatalogo {
  categoriaId: string | null;
  /** Id de subcategoria, `SEM_SUBCATEGORIA`, `TODOS_DA_CATEGORIA` ou `null`. */
  subcategoria: string | null;
}

export const RAIZ: PosicaoNoCatalogo = { categoriaId: null, subcategoria: null };

export interface Bloco {
  /** Para onde o bloco leva. */
  destino: PosicaoNoCatalogo;
  nome: string;
  /** Nomes das subcategorias (só nos blocos de categoria). */
  detalhes: string[];
  produtos: number;
  /** Itens do carrinho que estão neste bloco. */
  noCarrinho: number;
  tracejado: boolean;
}

export type VistaDoCatalogo =
  | { tipo: "busca"; filtro: FiltroDoCatalogo }
  | { tipo: "blocos"; blocos: Bloco[] }
  | { tipo: "produtos"; filtro: FiltroDoCatalogo };

/** Onde estão os produtos do carrinho (para contar "no carrinho" nos blocos). */
export type LugarNoCarrinho = { categoriaId: string; subcategoriaId: string | null };

function categoriaDe(categorias: readonly CategoriaDoBalcao[], id: string | null) {
  return id ? (categorias.find((c) => c.id === id) ?? null) : null;
}

/** A posição ainda existe? Uma categoria (ou subcategoria) que sumiu do
 * catálogo leva de volta ao nível de cima. */
export function posicaoValida(posicao: PosicaoNoCatalogo, categorias: readonly CategoriaDoBalcao[]): PosicaoNoCatalogo {
  const c = categoriaDe(categorias, posicao.categoriaId);
  if (!c) return RAIZ;
  const s = posicao.subcategoria;
  if (s === null || s === TODOS_DA_CATEGORIA) return { categoriaId: c.id, subcategoria: s };
  if (s === SEM_SUBCATEGORIA) return c.withoutSubcategoryCount > 0 ? posicao : { categoriaId: c.id, subcategoria: null };
  return c.subcategories.some((x) => x.id === s) ? posicao : { categoriaId: c.id, subcategoria: null };
}

const contar = (lugares: readonly LugarNoCarrinho[], f: (l: LugarNoCarrinho) => boolean) => lugares.filter(f).length;

export function vistaDoCatalogo(
  posicao: PosicaoNoCatalogo,
  categorias: readonly CategoriaDoBalcao[],
  busca: string,
  noCarrinho: readonly LugarNoCarrinho[] = [],
): VistaDoCatalogo {
  const q = busca.trim();
  if (q) return { tipo: "busca", filtro: { q, categoryId: null, subcategoryId: null, semSubcategoria: false } };
  const p = posicaoValida(posicao, categorias);
  const c = categoriaDe(categorias, p.categoriaId);
  if (!c) {
    return {
      tipo: "blocos",
      blocos: categorias.map((x) => ({
        destino: { categoriaId: x.id, subcategoria: null },
        nome: x.name,
        detalhes: x.subcategories.map((s) => s.name),
        produtos: x.productCount,
        noCarrinho: contar(noCarrinho, (l) => l.categoriaId === x.id),
        tracejado: false,
      })),
    };
  }
  const temSubcategorias = c.subcategories.length > 0;
  if (p.subcategoria === null && temSubcategorias) {
    const daCategoria = (l: LugarNoCarrinho) => l.categoriaId === c.id;
    const blocos: Bloco[] = c.subcategories.map((s) => ({
      destino: { categoriaId: c.id, subcategoria: s.id },
      nome: s.name,
      detalhes: [],
      produtos: s.productCount,
      noCarrinho: contar(noCarrinho, (l) => daCategoria(l) && l.subcategoriaId === s.id),
      tracejado: false,
    }));
    if (c.withoutSubcategoryCount > 0) {
      blocos.push({
        destino: { categoriaId: c.id, subcategoria: SEM_SUBCATEGORIA },
        nome: "Sem subcategoria",
        detalhes: [],
        produtos: c.withoutSubcategoryCount,
        noCarrinho: contar(noCarrinho, (l) => daCategoria(l) && l.subcategoriaId === null),
        tracejado: true,
      });
    }
    blocos.push({
      destino: { categoriaId: c.id, subcategoria: TODOS_DA_CATEGORIA },
      nome: `Todos de ${c.name}`,
      detalhes: [],
      produtos: c.productCount,
      noCarrinho: contar(noCarrinho, daCategoria),
      tracejado: false,
    });
    return { tipo: "blocos", blocos };
  }
  const sub = p.subcategoria;
  return {
    tipo: "produtos",
    filtro: {
      q: "",
      categoryId: c.id,
      subcategoryId: sub && sub !== SEM_SUBCATEGORIA && sub !== TODOS_DA_CATEGORIA ? sub : null,
      semSubcategoria: sub === SEM_SUBCATEGORIA,
    },
  };
}

/** Um nível acima. */
export function voltarUmNivel(posicao: PosicaoNoCatalogo, categorias: readonly CategoriaDoBalcao[]): PosicaoNoCatalogo {
  const p = posicaoValida(posicao, categorias);
  if (p.subcategoria !== null) {
    const c = categoriaDe(categorias, p.categoriaId);
    return c && c.subcategories.length > 0 ? { categoriaId: p.categoriaId, subcategoria: null } : RAIZ;
  }
  return RAIZ;
}

export interface PassoDoCaminho {
  rotulo: string;
  /** `null`: onde a pessoa está (sem link). */
  destino: PosicaoNoCatalogo | null;
}

/** Trilha do catálogo: Categorias › Categoria › Subcategoria. */
export function caminhoNoCatalogo(posicao: PosicaoNoCatalogo, categorias: readonly CategoriaDoBalcao[]): PassoDoCaminho[] {
  const p = posicaoValida(posicao, categorias);
  const c = categoriaDe(categorias, p.categoriaId);
  if (!c) return [{ rotulo: "Categorias", destino: null }];
  const passos: PassoDoCaminho[] = [{ rotulo: "Categorias", destino: RAIZ }];
  const s = p.subcategoria;
  if (s === null || c.subcategories.length === 0) return [...passos, { rotulo: c.name, destino: null }];
  const rotulo =
    s === TODOS_DA_CATEGORIA ? `Todos de ${c.name}` : s === SEM_SUBCATEGORIA ? "Sem subcategoria" : (c.subcategories.find((x) => x.id === s)?.name ?? "");
  return [...passos, { rotulo: c.name, destino: { categoriaId: c.id, subcategoria: null } }, { rotulo, destino: null }];
}

/** Onde o produto está ("Cabelo › Shampoos"), mostrado na busca. */
export function caminhoDoProduto(p: Pick<ProdutoDoBalcao, "category" | "subcategory">): string {
  return p.subcategory ? `${p.category.name} › ${p.subcategory.name}` : p.category.name;
}

/** Catálogo sem nenhum produto: diz tudo o que o servidor exige
 * (`CATALOGO_VISIVEL`, backend/src/sales/sales.service.ts), inclusive o preço. */
export const AVISO_SEM_PRODUTO_A_VENDA =
  "Nenhum produto à venda. O Balcão mostra os produtos do Estoque com finalidade Venda ou Ambos, preço de venda cadastrado e disponíveis no PDV.";

/** Busca sem resultado: o produto pode existir só no Estoque. */
export function avisoDaBuscaVazia(busca: string): string {
  return `Nenhum produto com “${busca.trim()}”. Produto sem preço de venda ou retirado do PDV fica só no Estoque.`;
}

/** Chave da posição (para guardar a rolagem de cada nível). */
export function chaveDaPosicao(posicao: PosicaoNoCatalogo, busca: string): string {
  return busca.trim() ? "busca" : `${posicao.categoriaId ?? "raiz"}:${posicao.subcategoria ?? ""}`;
}
