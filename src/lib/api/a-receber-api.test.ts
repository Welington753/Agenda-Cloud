import { describe, expect, it } from "vitest";
import { caminhoAReceber, ehListaAReceber } from "./a-receber-api";

const venda = {
  id: "s1",
  kind: "PRODUTOS",
  totalCents: 4000,
  recordedAt: "2026-12-07T12:00:00.000Z",
  localDate: "2026-12-07",
  recordedBy: { id: "u1", name: "Ana" },
  consumer: null,
  items: [{ productName: "Pomada", unit: "UN", quantityMilli: 2000, unitPriceCents: 2000, lineTotalCents: 4000 }],
};

describe("lista A receber", () => {
  it("aceita só a forma da rota", () => {
    expect(ehListaAReceber({ sales: [venda, { ...venda, consumer: { id: "c1", name: "Bia" } }], nextCursor: null })).toBe(true);
    expect(ehListaAReceber({ sales: [], nextCursor: "x" })).toBe(true);
    expect(ehListaAReceber({ sales: [{ ...venda, totalCents: "4000" }], nextCursor: null })).toBe(false);
    expect(ehListaAReceber({ sales: [{ ...venda, items: [{}] }], nextCursor: null })).toBe(false);
    expect(ehListaAReceber({ sales: [venda] })).toBe(false);
  });

  it("caminho: busca aparada e codificada; vazia não vai", () => {
    expect(caminhoAReceber("t 1")).toBe("/tenants/t%201/sales/receivable");
    expect(caminhoAReceber("t", { q: "  " })).toBe("/tenants/t/sales/receivable");
    expect(caminhoAReceber("t", { q: " José & Ana ", cursor: "abc" })).toBe("/tenants/t/sales/receivable?q=Jos%C3%A9+%26+Ana&cursor=abc");
  });
});
