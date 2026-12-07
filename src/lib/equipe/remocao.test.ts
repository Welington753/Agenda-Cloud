import { describe, expect, it } from "vitest";
import { recusaDaRemocao } from "./remocao";

const conflito = (codigo: string | null, dados: unknown = {}) => ({ tipo: "conflito" as const, codigo, mensagem: "texto do servidor", dados });

describe("recusa da remoção de acesso", () => {
  it("esperas que o dono alcança: mostra o atalho", () => {
    expect(recusaDaRemocao(conflito("ACESSO_COM_ESPERAS", { heldSales: { count: 1, numbers: [3], canResolve: true } }))).toEqual({
      titulo: "Há vendas em espera desta pessoa",
      mensagem: "texto do servidor",
      verEsperas: true,
    });
  });

  it("esperas fora do alcance, ou corpo sem essa informação: sem atalho", () => {
    for (const dados of [{ heldSales: { count: 1, canResolve: false } }, { heldSales: null }, {}, null]) {
      expect(recusaDaRemocao(conflito("ACESSO_COM_ESPERAS", dados))?.verEsperas).toBe(false);
    }
  });

  it("histórico permanente nunca manda resolver esperas, mesmo havendo", () => {
    expect(recusaDaRemocao(conflito("ACESSO_COM_HISTORICO", { heldSales: { count: 2, canResolve: true } }))).toMatchObject({
      titulo: "Este acesso não pode ser removido",
      verEsperas: false,
    });
  });

  it("outros resultados seguem o caminho comum", () => {
    expect(recusaDaRemocao(conflito("JA_SUSPENSO"))).toBeNull();
    expect(recusaDaRemocao(conflito(null))).toBeNull();
    expect(recusaDaRemocao({ tipo: "ok", dados: null })).toBeNull();
    expect(recusaDaRemocao({ tipo: "rede" })).toBeNull();
  });
});
