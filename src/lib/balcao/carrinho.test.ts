import { describe, expect, it } from "vitest";
import { avaliarCarrinho, novaLinha } from "@/lib/vendas/carrinho";
import { resumoDoTotal, semPrecoDeVenda, somar, textoDoResumo, tocarProduto } from "./carrinho";

const POMADA = { id: "p1", name: "Pomada", unit: "UN" as const, salePriceCents: 2500 };
const CAFE = { id: "p2", name: "Café a granel", unit: "KG" as const, salePriceCents: 8000 };
const SEM_PRECO = { id: "p3", name: "Óleo", unit: "UN" as const, salePriceCents: null };

describe("carrinho do Balcão", () => {
  it("tocar no produto acrescenta; tocar de novo soma uma unidade inteira", () => {
    const a = tocarProduto([], POMADA);
    expect(a.resultado).toBe("adicionado");
    const b = tocarProduto(a.linhas, POMADA);
    expect(b.resultado).toBe("somado");
    expect(b.linhas[0].quantidade).toBe("2");
  });

  it("em peso e volume, tocar de novo não soma: a quantidade é digitada", () => {
    const a = tocarProduto([], CAFE);
    expect(tocarProduto(a.linhas, CAFE).resultado).toBe("ja-no-carrinho");
  });

  it("sem preço de venda (nulo ou zero), ninguém acrescenta: nem quem altera preço", () => {
    expect(semPrecoDeVenda(SEM_PRECO)).toBe(true);
    expect(semPrecoDeVenda({ salePriceCents: 0 })).toBe(true);
    expect(semPrecoDeVenda(POMADA)).toBe(false);
    expect(tocarProduto([], SEM_PRECO)).toEqual({ linhas: [], resultado: "sem-preco" });
    expect(tocarProduto([], { ...POMADA, salePriceCents: 0 }).resultado).toBe("sem-preco");
  });

  it("menos nunca passa de 1 e quantidade inválida não é somada", () => {
    const linhas = [novaLinha(POMADA)];
    expect(somar(linhas, "p1", -1).resultado).toBe("ja-no-carrinho");
    expect(somar(somar(linhas, "p1", 2).linhas, "p1", -1).linhas[0].quantidade).toBe("2");
    expect(somar([{ ...linhas[0], quantidade: "abc" }], "p1", 1).resultado).toBe("ja-no-carrinho");
  });

  it("limite de 50 itens", () => {
    const cheio = Array.from({ length: 50 }, (_, i) => novaLinha({ ...POMADA, id: `x${i}` }));
    expect(tocarProduto(cheio, POMADA).resultado).toBe("limite");
  });

  it("subtotal parcial quando falta preço; total quando todas fecham", () => {
    const linhas = [novaLinha(POMADA), { ...novaLinha(SEM_PRECO), preco: "" }];
    const parcial = resumoDoTotal(avaliarCarrinho(linhas, true));
    expect(parcial).toEqual({ itens: 2, incompletas: 1, valorCentavos: 2500, parcial: true });
    expect(textoDoResumo(parcial)).toBe("2 itens · 1 sem preço ou quantidade");
    const completo = resumoDoTotal(avaliarCarrinho([linhas[0], { ...linhas[1], preco: "10,00" }], true));
    expect(completo).toEqual({ itens: 2, incompletas: 0, valorCentavos: 3500, parcial: false });
    expect(textoDoResumo(completo)).toBe("2 itens");
    expect(textoDoResumo(resumoDoTotal(avaliarCarrinho([], true)))).toBe("Nenhum item");
  });
});
