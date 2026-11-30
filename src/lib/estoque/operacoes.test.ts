import { describe, expect, it } from "vitest";
import type { AreaDoEstabelecimento } from "@/lib/conta/papel";
import { operacoesDoEstoque } from "./operacoes";

const com = (...areas: AreaDoEstabelecimento[]) => operacoesDoEstoque((a) => areas.includes(a));

describe("operacoesDoEstoque", () => {
  it("dono ou gerente no modelo atual: as quatro áreas vêm juntas com Operar o estoque", () => {
    expect(com("ESTOQUE_VER", "ESTOQUE_GERENCIAR", "ESTOQUE_PRODUTOS", "ESTOQUE_MOVIMENTAR", "ESTOQUE_ESTORNAR", "ESTOQUE_CONFERIR")).toEqual({
      operaAlgo: true,
      cadastrar: true,
      movimentar: true,
      estornar: true,
      conferir: true,
    });
  });

  it("cada operação só com a área dela", () => {
    expect(com("ESTOQUE_VER", "ESTOQUE_GERENCIAR", "ESTOQUE_MOVIMENTAR")).toEqual({
      operaAlgo: true,
      cadastrar: false,
      movimentar: true,
      estornar: false,
      conferir: false,
    });
    expect(com("ESTOQUE_VER", "ESTOQUE_GERENCIAR", "ESTOQUE_ESTORNAR", "ESTOQUE_CONFERIR")).toMatchObject({
      cadastrar: false,
      movimentar: false,
      estornar: true,
      conferir: true,
    });
  });

  it("só consulta: nenhuma operação", () => {
    expect(com("ESTOQUE_VER")).toEqual({ operaAlgo: false, cadastrar: false, movimentar: false, estornar: false, conferir: false });
  });

  it("API anterior (só Operar o estoque, sem as quatro): vale como as quatro", () => {
    expect(com("ESTOQUE_VER", "ESTOQUE_GERENCIAR")).toEqual({ operaAlgo: true, cadastrar: true, movimentar: true, estornar: true, conferir: true });
  });

  it("uma área de operação sem Operar o estoque não vale (a API sempre manda os dois)", () => {
    expect(com("ESTOQUE_PRODUTOS").cadastrar).toBe(false);
  });
});
