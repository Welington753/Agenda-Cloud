// Guarda: toda camada que cobre a tela inteira (`fixed inset-0`) na área real
// passa por `NoTopoDaPagina` (desenho no <body>). Até 15/12/2026 o painel e a
// janela eram desenhados dentro da página: o `space-y-*` de `PaginaConta` dava
// margem ao fundo, que ficava mais curto que a tela, e no celular a barra
// inferior de navegação aparecia por baixo do painel. Uma camada nova que
// cubra a tela usa `PainelLateral`, `Modal` ou o próprio `NoTopoDaPagina`.
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SRC = path.resolve(__dirname, "../..");
/** Área real: /conta, /portal, login e os componentes que elas usam. */
const PASTAS = [
  "app/conta",
  "app/portal",
  "app/login",
  "app/cadastro",
  "app/convite",
  "app/esqueci-senha",
  "app/redefinir-senha",
  "app/agendar",
  "components/ui",
  "components/conta",
  "components/administracao",
  "components/estoque",
];

function arquivos(pasta: string): string[] {
  return readdirSync(pasta).flatMap((nome) => {
    const caminho = path.join(pasta, nome);
    if (statSync(caminho).isDirectory()) return arquivos(caminho);
    return /\.tsx$/.test(nome) ? [caminho] : [];
  });
}

const codigo = PASTAS.flatMap((p) => arquivos(path.join(SRC, p))).map((caminho) => ({
  relativo: path.relative(SRC, caminho).replaceAll("\\", "/"),
  texto: readFileSync(caminho, "utf-8").replace(/^\s*(\/\/|\*|\/\*).*$/gm, ""),
}));

describe("camadas que cobrem a tela", () => {
  it("varre o painel e a janela comuns", () => {
    const relativos = codigo.map((c) => c.relativo);
    expect(relativos).toContain("components/ui/painel-lateral.tsx");
    expect(relativos).toContain("components/ui/modal.tsx");
  });

  it("todo `fixed inset-0` da área real é desenhado no <body>", () => {
    const cobreATela = /\bfixed\b[^"'`]*\binset-0\b|\binset-0\b[^"'`]*\bfixed\b/;
    const fora = codigo.filter((c) => cobreATela.test(c.texto) && !c.texto.includes("<NoTopoDaPagina>"));
    expect(fora.map((c) => c.relativo)).toEqual([]);
  });
});
