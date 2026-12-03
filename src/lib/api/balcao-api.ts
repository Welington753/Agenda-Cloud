// Catálogo do Balcão (docs/plans/pdv-balcao.md, seção 3.1): produtos com o
// caminho no estoque (categoria e subcategoria) e as categorias que têm
// produto visível, com a mesma regra e a mesma permissão do catálogo. A venda,
// o recebimento e a busca de clientes continuam em vendas-api.ts.
import { caminhoVendas, ehProdutoParaVenda, type ProdutoParaVenda } from "./vendas-api";

export interface Lugar {
  id: string;
  name: string;
}

export interface ProdutoDoBalcao extends ProdutoParaVenda {
  category: Lugar;
  /** `null`: produto sem subcategoria ("Sem subcategoria" na categoria). */
  subcategory: Lugar | null;
}

export interface CatalogoDoBalcao {
  products: ProdutoDoBalcao[];
  showsBalance: boolean;
  nextCursor: string | null;
}

export interface CategoriaDoBalcao extends Lugar {
  productCount: number;
  withoutSubcategoryCount: number;
  subcategories: (Lugar & { productCount: number })[];
}

/** Filtro do catálogo: busca pelo nome e, à parte ou junto, a categoria e a
 * subcategoria (ou "sem subcategoria"). */
export interface FiltroDoCatalogo {
  q: string;
  categoryId: string | null;
  subcategoryId: string | null;
  semSubcategoria: boolean;
}

const objeto = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const texto = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const contagem = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const ehLugar = (v: unknown): v is Lugar => objeto(v) && texto(v.id) && texto(v.name);

export function ehProdutoDoBalcao(v: unknown): v is ProdutoDoBalcao {
  return ehProdutoParaVenda(v) && objeto(v) && ehLugar(v.category) && (v.subcategory === null || ehLugar(v.subcategory));
}

export function ehCatalogoDoBalcao(v: unknown): v is CatalogoDoBalcao {
  return (
    objeto(v) &&
    Array.isArray(v.products) &&
    v.products.every(ehProdutoDoBalcao) &&
    typeof v.showsBalance === "boolean" &&
    (v.nextCursor === null || texto(v.nextCursor))
  );
}

export function ehCategoriaDoBalcao(v: unknown): v is CategoriaDoBalcao {
  return (
    ehLugar(v) &&
    objeto(v) &&
    contagem(v.productCount) &&
    contagem(v.withoutSubcategoryCount) &&
    Array.isArray(v.subcategories) &&
    v.subcategories.every((s) => ehLugar(s) && objeto(s) && contagem(s.productCount))
  );
}

export function ehCategoriasDoBalcao(v: unknown): v is { categories: CategoriaDoBalcao[] } {
  return objeto(v) && Array.isArray(v.categories) && v.categories.every(ehCategoriaDoBalcao);
}

export function caminhoDoCatalogoDoBalcao(tenantId: string, filtro: FiltroDoCatalogo): string {
  const p = new URLSearchParams();
  const q = filtro.q.trim();
  if (q) p.set("q", q);
  if (filtro.categoryId) {
    p.set("categoryId", filtro.categoryId);
    if (filtro.subcategoryId) p.set("subcategoryId", filtro.subcategoryId);
    else if (filtro.semSubcategoria) p.set("withoutSubcategory", "true");
  }
  const s = p.toString();
  return `${caminhoVendas(tenantId)}/catalog${s ? `?${s}` : ""}`;
}

export const caminhoDasCategoriasDoBalcao = (tenantId: string) => `${caminhoVendas(tenantId)}/catalog/categories`;
