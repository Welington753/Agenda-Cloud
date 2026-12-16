import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CONFIGURACAO_DE_IMAGENS } from "./imagens";

const RAIZ = path.resolve(__dirname, "../../..");

function arquivosDe(pasta: string): string[] {
  return readdirSync(pasta).flatMap((nome) => {
    const caminho = path.join(pasta, nome);
    if (statSync(caminho).isDirectory()) return arquivosDe(caminho);
    return /\.(ts|tsx|js|jsx|mjs)$/.test(nome) ? [caminho] : [];
  });
}

describe("imagens do next.config", () => {
  it("otimizador desligado e sem origem remota", () => {
    expect(CONFIGURACAO_DE_IMAGENS).toEqual({ unoptimized: true });
  });

  it("next.config.ts usa esta configuração", () => {
    const config = readFileSync(path.join(RAIZ, "next.config.ts"), "utf8");
    expect(config).toContain('from "./src/lib/site/imagens"');
    expect(config).toMatch(/^\s*images: CONFIGURACAO_DE_IMAGENS,\r?$/m);
  });

  it("nenhum código do web depende do otimizador", () => {
    const usos = arquivosDe(path.join(RAIZ, "src"))
      .filter((arquivo) => !/[\\/]site[\\/]imagens(\.test)?\.ts$/.test(arquivo))
      .filter((arquivo) => /from ["']next\/(legacy\/)?image["']|\/_next\/image|getImageProps/.test(readFileSync(arquivo, "utf8")));
    expect(usos).toEqual([]);
  });
});
