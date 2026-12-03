import { describe, expect, it } from "vitest";
import {
  caminhoDaEspera,
  caminhoDescartarEspera,
  caminhoEsperas,
  ehEsperaDescartada,
  ehEsperaGravada,
  ehLeituraDaEspera,
  ehListaDeEsperas,
  ehResumoDaEspera,
} from "./esperas-api";

const resumo = {
  id: "d1",
  number: 1,
  kind: "PRODUTOS",
  version: 1,
  own: true,
  createdBy: { name: "Dina" },
  updatedBy: { name: "Dina" },
  createdAt: "2026-12-03T13:20:00.000Z",
  updatedAt: "2026-12-03T13:20:00.000Z",
  consumer: null,
  itemCount: 1,
  totalCents: 3000,
  description: null,
};

const linha = {
  productId: "p1",
  name: "Pomada",
  unit: "UN",
  quantityMilli: 1000,
  savedSuggestedPriceCents: 3000,
  salePriceCents: 3000,
  manualPriceCents: null,
  visible: true,
  enough: true,
  category: { id: "c", name: "Cabelo" },
  subcategory: null,
};

const espera = { ...resumo, lines: [linha], amountCents: null, changes: [] };

describe("contrato das esperas", () => {
  it("caminhos sob as vendas do estabelecimento", () => {
    expect(caminhoEsperas("t 1")).toBe("/tenants/t%201/sales/drafts");
    expect(caminhoDaEspera("t1", "d/1")).toBe("/tenants/t1/sales/drafts/d%2F1");
    expect(caminhoDescartarEspera("t1", "d1")).toBe("/tenants/t1/sales/drafts/d1/discard");
  });

  it("lista: cada resumo validado", () => {
    expect(ehListaDeEsperas({ drafts: [resumo, { ...resumo, id: "d2", kind: "DIGITADA", consumer: { id: "c", name: "Ana" }, totalCents: null }] })).toBe(true);
    expect(ehListaDeEsperas({ drafts: [{ ...resumo, kind: "OUTRO" }] })).toBe(false);
    expect(ehListaDeEsperas({ drafts: [{ ...resumo, own: "sim" }] })).toBe(false);
    expect(ehResumoDaEspera({ ...resumo, version: 1.5 })).toBe(false);
  });

  it("espera retomada: produtos com linhas; digitada com valor e sem linhas", () => {
    expect(ehLeituraDaEspera({ draft: espera })).toBe(true);
    expect(ehLeituraDaEspera({ draft: { ...espera, lines: [] } })).toBe(false);
    const digitada = { ...espera, kind: "DIGITADA", lines: [], amountCents: 4590, description: "Corte" };
    expect(ehLeituraDaEspera({ draft: digitada })).toBe(true);
    expect(ehLeituraDaEspera({ draft: { ...digitada, amountCents: null } })).toBe(false);
  });

  it("mudanças só com os códigos conhecidos", () => {
    const com = (code: string) => ({ draft: { ...espera, changes: [{ productId: "p1", name: "Pomada", code, fromCents: 3000, toCents: null }] } });
    expect(ehLeituraDaEspera(com("PRECO_ALTERADO"))).toBe(true);
    expect(ehLeituraDaEspera(com("PRECO_DIGITADO_COM_AUTORIZACAO"))).toBe(true);
    expect(ehLeituraDaEspera(com("QUALQUER"))).toBe(false);
  });

  it("guardar devolve created ou updated; descartar devolve o id", () => {
    expect(ehEsperaGravada({ created: true, draft: espera })).toBe(true);
    expect(ehEsperaGravada({ updated: false, draft: espera })).toBe(true);
    expect(ehEsperaGravada({ draft: espera })).toBe(false);
    expect(ehEsperaDescartada({ discarded: true, id: "d1" })).toBe(true);
    expect(ehEsperaDescartada({ discarded: false, id: "d1" })).toBe(false);
  });
});
