import { describe, expect, it } from "vitest";
import { ehCatalogoDoBalcao, ehCategoriasDoBalcao, caminhoDoCatalogoDoBalcao, type CategoriaDoBalcao } from "@/lib/api/balcao-api";
import {
  AVISO_SEM_PRODUTO_A_VENDA,
  RAIZ,
  SEM_SUBCATEGORIA,
  TODOS_DA_CATEGORIA,
  avisoDaBuscaVazia,
  caminhoDoProduto,
  caminhoNoCatalogo,
  chaveDaPosicao,
  posicaoValida,
  vistaDoCatalogo,
  voltarUmNivel,
} from "./navegacao";

describe("catálogo vazio: o aviso diz o que falta", () => {
  it("sem produto à venda: finalidade, preço de venda e PDV", () => {
    for (const exigencia of ["finalidade Venda ou Ambos", "preço de venda", "disponíveis no PDV"]) expect(AVISO_SEM_PRODUTO_A_VENDA).toContain(exigencia);
  });

  it("busca sem resultado: o termo digitado e por que um produto do Estoque não aparece", () => {
    expect(avisoDaBuscaVazia("  coca ")).toBe("Nenhum produto com “coca”. Produto sem preço de venda ou retirado do PDV fica só no Estoque.");
  });
});

const CABELO: CategoriaDoBalcao = {
  id: "cab",
  name: "Cabelo",
  productCount: 5,
  withoutSubcategoryCount: 1,
  subcategories: [
    { id: "pom", name: "Pomadas", productCount: 2 },
    { id: "sha", name: "Shampoos", productCount: 2 },
  ],
};
const BEBIDAS: CategoriaDoBalcao = { id: "beb", name: "Bebidas", productCount: 3, withoutSubcategoryCount: 3, subcategories: [] };
const CATEGORIAS = [BEBIDAS, CABELO];

describe("catálogo do Balcão: navegação por categoria e subcategoria", () => {
  it("na raiz, um bloco por categoria, com as subcategorias e os itens do carrinho", () => {
    const v = vistaDoCatalogo(RAIZ, CATEGORIAS, "", [
      { categoriaId: "cab", subcategoriaId: "sha" },
      { categoriaId: "cab", subcategoriaId: null },
    ]);
    expect(v).toEqual({
      tipo: "blocos",
      blocos: [
        { destino: { categoriaId: "beb", subcategoria: null }, nome: "Bebidas", detalhes: [], produtos: 3, noCarrinho: 0, tracejado: false },
        { destino: { categoriaId: "cab", subcategoria: null }, nome: "Cabelo", detalhes: ["Pomadas", "Shampoos"], produtos: 5, noCarrinho: 2, tracejado: false },
      ],
    });
  });

  it("categoria com subcategorias: subcategorias, Sem subcategoria e Todos", () => {
    const v = vistaDoCatalogo({ categoriaId: "cab", subcategoria: null }, CATEGORIAS, "", [{ categoriaId: "cab", subcategoriaId: null }]);
    expect(v.tipo).toBe("blocos");
    if (v.tipo !== "blocos") return;
    expect(v.blocos.map((b) => [b.nome, b.produtos, b.noCarrinho, b.tracejado])).toEqual([
      ["Pomadas", 2, 0, false],
      ["Shampoos", 2, 0, false],
      ["Sem subcategoria", 1, 1, true],
      ["Todos de Cabelo", 5, 1, false],
    ]);
    expect(v.blocos[2].destino).toEqual({ categoriaId: "cab", subcategoria: SEM_SUBCATEGORIA });
  });

  it("sem produto sem subcategoria, o bloco Sem subcategoria não aparece", () => {
    const v = vistaDoCatalogo({ categoriaId: "cab", subcategoria: null }, [{ ...CABELO, withoutSubcategoryCount: 0 }], "");
    expect(v.tipo === "blocos" && v.blocos.map((b) => b.nome)).toEqual(["Pomadas", "Shampoos", "Todos de Cabelo"]);
  });

  it("categoria sem subcategorias vai direto aos produtos", () => {
    expect(vistaDoCatalogo({ categoriaId: "beb", subcategoria: null }, CATEGORIAS, "")).toEqual({
      tipo: "produtos",
      filtro: { q: "", categoryId: "beb", subcategoryId: null, semSubcategoria: false },
    });
  });

  it("filtros de subcategoria, Sem subcategoria e Todos", () => {
    const filtro = (subcategoria: string) => {
      const v = vistaDoCatalogo({ categoriaId: "cab", subcategoria }, CATEGORIAS, "");
      return v.tipo === "produtos" ? v.filtro : null;
    };
    expect(filtro("sha")).toEqual({ q: "", categoryId: "cab", subcategoryId: "sha", semSubcategoria: false });
    expect(filtro(SEM_SUBCATEGORIA)).toEqual({ q: "", categoryId: "cab", subcategoryId: null, semSubcategoria: true });
    expect(filtro(TODOS_DA_CATEGORIA)).toEqual({ q: "", categoryId: "cab", subcategoryId: null, semSubcategoria: false });
  });

  it("a busca vale em todas as categorias e não perde a posição", () => {
    const posicao = { categoriaId: "cab", subcategoria: "sha" };
    expect(vistaDoCatalogo(posicao, CATEGORIAS, "  pomada ")).toEqual({
      tipo: "busca",
      filtro: { q: "pomada", categoryId: null, subcategoryId: null, semSubcategoria: false },
    });
    expect(chaveDaPosicao(posicao, "pomada")).toBe("busca");
    expect(chaveDaPosicao(posicao, "")).toBe("cab:sha");
  });

  it("categoria ou subcategoria que sumiu leva ao nível de cima", () => {
    expect(posicaoValida({ categoriaId: "outra", subcategoria: null }, CATEGORIAS)).toEqual(RAIZ);
    expect(posicaoValida({ categoriaId: "cab", subcategoria: "sumiu" }, CATEGORIAS)).toEqual({ categoriaId: "cab", subcategoria: null });
    expect(posicaoValida({ categoriaId: "cab", subcategoria: SEM_SUBCATEGORIA }, [{ ...CABELO, withoutSubcategoryCount: 0 }])).toEqual({
      categoriaId: "cab",
      subcategoria: null,
    });
  });

  it("voltar sobe um nível; na categoria sem subcategorias, volta às categorias", () => {
    expect(voltarUmNivel({ categoriaId: "cab", subcategoria: "sha" }, CATEGORIAS)).toEqual({ categoriaId: "cab", subcategoria: null });
    expect(voltarUmNivel({ categoriaId: "cab", subcategoria: null }, CATEGORIAS)).toEqual(RAIZ);
    expect(voltarUmNivel({ categoriaId: "beb", subcategoria: null }, CATEGORIAS)).toEqual(RAIZ);
  });

  it("trilha: Categorias › Categoria › Subcategoria, com o último sem link", () => {
    expect(caminhoNoCatalogo(RAIZ, CATEGORIAS)).toEqual([{ rotulo: "Categorias", destino: null }]);
    expect(caminhoNoCatalogo({ categoriaId: "beb", subcategoria: null }, CATEGORIAS)).toEqual([
      { rotulo: "Categorias", destino: RAIZ },
      { rotulo: "Bebidas", destino: null },
    ]);
    expect(caminhoNoCatalogo({ categoriaId: "cab", subcategoria: TODOS_DA_CATEGORIA }, CATEGORIAS).map((p) => p.rotulo)).toEqual([
      "Categorias",
      "Cabelo",
      "Todos de Cabelo",
    ]);
    expect(caminhoNoCatalogo({ categoriaId: "cab", subcategoria: SEM_SUBCATEGORIA }, CATEGORIAS)[2]).toEqual({ rotulo: "Sem subcategoria", destino: null });
  });

  it("caminho do produto na busca", () => {
    expect(caminhoDoProduto({ category: { id: "c", name: "Cabelo" }, subcategory: { id: "s", name: "Shampoos" } })).toBe("Cabelo › Shampoos");
    expect(caminhoDoProduto({ category: { id: "c", name: "Bebidas" }, subcategory: null })).toBe("Bebidas");
  });
});

describe("API do Balcão", () => {
  it("endereço do catálogo com os filtros; subcategoria só junto da categoria", () => {
    const f = { q: "", categoryId: null, subcategoryId: null, semSubcategoria: false };
    expect(caminhoDoCatalogoDoBalcao("t1", f)).toBe("/tenants/t1/sales/catalog");
    expect(caminhoDoCatalogoDoBalcao("t1", { ...f, q: " pente " })).toBe("/tenants/t1/sales/catalog?q=pente");
    expect(caminhoDoCatalogoDoBalcao("t1", { ...f, categoryId: "c1", subcategoryId: "s1" })).toBe("/tenants/t1/sales/catalog?categoryId=c1&subcategoryId=s1");
    expect(caminhoDoCatalogoDoBalcao("t1", { ...f, categoryId: "c1", semSubcategoria: true })).toBe("/tenants/t1/sales/catalog?categoryId=c1&withoutSubcategory=true");
    expect(caminhoDoCatalogoDoBalcao("t1", { ...f, subcategoryId: "s1", semSubcategoria: true })).toBe("/tenants/t1/sales/catalog");
  });

  it("valida a forma das respostas", () => {
    const produto = { id: "p", name: "Pente", unit: "UN", salePriceCents: 1500, available: true, category: { id: "c", name: "Cabelo" }, subcategory: null };
    expect(ehCatalogoDoBalcao({ products: [produto], showsBalance: false, nextCursor: null })).toBe(true);
    expect(ehCatalogoDoBalcao({ products: [{ ...produto, category: null }], showsBalance: false, nextCursor: null })).toBe(false);
    expect(ehCategoriasDoBalcao({ categories: CATEGORIAS })).toBe(true);
    expect(ehCategoriasDoBalcao({ categories: [{ ...CABELO, productCount: -1 }] })).toBe(false);
  });
});
