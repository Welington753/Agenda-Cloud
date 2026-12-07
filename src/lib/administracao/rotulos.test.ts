// As restrições que a ficha do dono oferece no portal são um subconjunto das
// que a API aceita (backend/src/accounts/tenant-effective-access.ts). Lida como
// texto: o web não importa código do backend.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { PERMISSOES_ESTABELECIMENTO } from "./rotulos";

const FONTE = readFileSync(path.resolve(__dirname, "../../../backend/src/accounts/tenant-effective-access.ts"), "utf8");
const inicio = FONTE.indexOf("export const EFFECTIVE_TENANT_PERMISSIONS");
const ACEITAS = [...FONTE.slice(inicio, FONTE.indexOf("];", inicio)).matchAll(/Permission\.([A-Z_]+)/g)].map((m) => m[1]);
const OFERECIDAS = Object.keys(PERMISSOES_ESTABELECIMENTO);

describe("restrições do dono no portal", () => {
  it("só oferece o que a API aceita gravar", () => {
    expect(ACEITAS).toContain("VENDAS_DIGITAR");
    expect(OFERECIDAS.filter((p) => !ACEITAS.includes(p))).toEqual([]);
    expect(OFERECIDAS).not.toContain("VENDAS_ESPERA_OUTRAS");
  });

  it("continua oferecendo as demais", () => {
    // Comissões: a API aceita, e o portal nunca ofereceu.
    expect(ACEITAS.filter((p) => !OFERECIDAS.includes(p))).toEqual(["COMISSOES_VISUALIZAR", "COMISSOES_GERENCIAR"]);
  });
});
