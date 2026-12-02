import { describe, expect, it } from "vitest";
import { documentoValido, formatarDocumento, normalizarDocumento } from "./documento";

describe("CPF/CNPJ do cliente (espelho do servidor)", () => {
  it("normaliza e confere os mesmos vetores do servidor", () => {
    expect(normalizarDocumento(" 529.982.247-25 ")).toBe("52998224725");
    expect(normalizarDocumento("12.abc.345/01de-35")).toBe("12ABC34501DE35");
    for (const ok of ["52998224725", "11222333000181", "12ABC34501DE35"]) expect(documentoValido(ok)).toBe(true);
    for (const ruim of ["52998224724", "11222333000182", "12ABC34501DE36", "11111111111", "00000000000000", "5299822472", ""]) {
      expect(documentoValido(ruim)).toBe(false);
    }
  });

  it("formata CPF e CNPJ (inclusive alfanumérico)", () => {
    expect(formatarDocumento("52998224725")).toBe("529.982.247-25");
    expect(formatarDocumento("11222333000181")).toBe("11.222.333/0001-81");
    expect(formatarDocumento("12ABC34501DE35")).toBe("12.ABC.345/01DE-35");
  });
});
