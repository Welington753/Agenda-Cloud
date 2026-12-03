import { describe, expect, it } from "vitest";
import {
  CANCELAMENTO_NO_ESTOQUE,
  MAIOR_VALOR_DIGITADO_CENTAVOS,
  corpoDaVendaDigitada,
  descricaoDosItens,
  descricaoNormalizada,
  lerValorDigitado,
  problemaDaDescricao,
  rotuloDoItem,
} from "./venda-digitada";

describe("valor da venda digitada", () => {
  it("aceita reais com vírgula ou ponto e até duas casas", () => {
    expect(lerValorDigitado("45")).toEqual({ ok: true, centavos: 4500 });
    expect(lerValorDigitado(" 45,9 ")).toEqual({ ok: true, centavos: 4590 });
    expect(lerValorDigitado("0.01")).toEqual({ ok: true, centavos: 1 });
  });

  it("recusa vazio, zero, negativo, três casas e acima do teto da API", () => {
    expect(lerValorDigitado("")).toEqual({ ok: false, erro: "Informe o valor da venda." });
    expect(lerValorDigitado("0,00")).toEqual({ ok: false, erro: "O valor da venda precisa ser maior que zero." });
    expect(lerValorDigitado("-5").ok).toBe(false);
    expect(lerValorDigitado("1,999").ok).toBe(false);
    expect(lerValorDigitado("1.500,00").ok).toBe(false);
    expect(MAIOR_VALOR_DIGITADO_CENTAVOS).toBe(100_000_000);
    expect(lerValorDigitado("1000000")).toEqual({ ok: true, centavos: 100_000_000 });
    expect(lerValorDigitado("1000000,01").ok).toBe(false);
  });
});

describe("descrição da venda digitada", () => {
  it("junta espaços como a API; vazia vira null", () => {
    expect(descricaoNormalizada("  Corte   avulso ")).toBe("Corte avulso");
    expect(descricaoNormalizada("   ")).toBeNull();
  });

  it("até 80 caracteres depois de normalizada", () => {
    expect(problemaDaDescricao("a".repeat(80))).toBeNull();
    expect(problemaDaDescricao(` ${"a".repeat(80)}  `)).toBeNull();
    expect(problemaDaDescricao("a".repeat(81))).toBe("A descrição aceita até 80 caracteres.");
  });
});

describe("corpo do pedido", () => {
  it("leva a chave, o valor em centavos, a descrição normalizada e o cliente", () => {
    expect(corpoDaVendaDigitada({ valor: "45,90", descricao: " Taxa  extra ", consumerId: "c1" }, "k1")).toEqual({
      requestKey: "k1",
      consumerId: "c1",
      description: "Taxa extra",
      amountCents: 4590,
    });
    expect(corpoDaVendaDigitada({ valor: "10", descricao: "", consumerId: null }, "k2")).toEqual({
      requestKey: "k2",
      consumerId: null,
      description: null,
      amountCents: 1000,
    });
  });

  it("nada é enviado com valor ou descrição inválidos", () => {
    expect(corpoDaVendaDigitada({ valor: "", descricao: "", consumerId: null }, "k")).toBeNull();
    expect(corpoDaVendaDigitada({ valor: "10", descricao: "a".repeat(81), consumerId: null }, "k")).toBeNull();
  });
});

describe("como as telas mostram a venda digitada", () => {
  const produtos = { kind: "PRODUTOS" as const, items: [{ productName: "Xampu", quantityMilli: 2000, unit: "UN" as const }] };

  it("lista: produtos com quantidade; digitada só com a descrição, identificada", () => {
    expect(descricaoDosItens(produtos)).toBe("2 UN Xampu");
    expect(descricaoDosItens({ kind: "DIGITADA", items: [{ productName: "Venda digitada", quantityMilli: 1000, unit: "UN" }] })).toBe("Venda digitada");
    expect(descricaoDosItens({ kind: "DIGITADA", items: [{ productName: "Taxa extra", quantityMilli: 1000, unit: "UN" }] })).toBe(
      "Venda digitada · Taxa extra",
    );
    expect(descricaoDosItens({ kind: "DIGITADA", items: [] })).toBe("Venda digitada");
  });

  it("detalhe: item digitado sem quantidade nem unidade", () => {
    expect(rotuloDoItem({ kind: "DIGITADA", productName: "Taxa extra", quantityMilli: 1000, unit: "UN" })).toBe("Taxa extra");
    expect(rotuloDoItem({ kind: "PRODUTOS", productName: "Xampu", quantityMilli: 1000, unit: "UN" })).toBe("1 UN · Xampu");
  });

  it("cancelamento: só a venda de produtos fala em devolver ao estoque", () => {
    expect(CANCELAMENTO_NO_ESTOQUE.PRODUTOS.feito).toContain("voltaram ao estoque");
    expect(CANCELAMENTO_NO_ESTOQUE.DIGITADA.feito).toContain("Nada voltou ao estoque");
    expect(CANCELAMENTO_NO_ESTOQUE.DIGITADA.aviso).not.toContain("voltam ao estoque");
  });
});
