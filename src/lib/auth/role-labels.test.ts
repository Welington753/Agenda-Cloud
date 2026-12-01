import { describe, expect, it } from "vitest";
import { rotuloDoVinculo } from "./role-labels";

describe("rotuloDoVinculo", () => {
  it("acesso com permissões individuais (papel interno GERENTE) não aparece como Gerente", () => {
    expect(rotuloDoVinculo({ role: "GERENTE", accessModel: "INDIVIDUAL" })).toBe("Equipe");
  });

  it("modelo anterior e API sem o campo continuam com o nome do perfil", () => {
    expect(rotuloDoVinculo({ role: "GERENTE", accessModel: "LEGADO" })).toBe("Gerente");
    expect(rotuloDoVinculo({ role: "GERENTE" })).toBe("Gerente");
    expect(rotuloDoVinculo({ role: "PROFISSIONAL" })).toBe("Profissional");
    expect(rotuloDoVinculo({ role: "RECEPCIONISTA", accessModel: "LEGADO" })).toBe("Recepcionista");
  });

  it("o dono continua Dono(a)", () => {
    expect(rotuloDoVinculo({ role: "DONO", accessModel: "INDIVIDUAL" })).toBe("Dono(a)");
  });
});
