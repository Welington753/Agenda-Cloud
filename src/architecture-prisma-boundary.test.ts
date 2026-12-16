// Prisma removido (dezembro de 2026, ver docs/plans/remocao-prisma-legado.md).
// TypeORM (`backend/src/`) é a única fonte do schema e do acesso a banco; o
// Prisma legado (`prisma/`, `prisma.config.ts`, `src/generated/prisma`,
// `src/lib/db/prisma.ts`, `test:db`) saiu do repositório e não volta sem
// decisão nova. Este teste varre o TEXTO dos arquivos (nunca importa nada,
// nunca abre conexão) e falha se o Prisma reaparecer por import, arquivo ou
// dependência.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const esteArquivo = fileURLToPath(import.meta.url);
const srcDir = path.dirname(esteArquivo);
const repoRoot = path.resolve(srcDir, "..");

const PRISMA_IMPORT_PATTERN =
  /(?:from\s+|import\s*\(\s*|require\s*\(\s*)["'](?:@prisma\/[^"']+|prisma(?:\/[^"']*)?|[^"']*\/generated\/prisma[^"']*|[^"']*\/lib\/db\/prisma)["']/;

/** Caminhamento recursivo manual (sem depender de `fs.globSync`, indisponível
 * nos tipos de `@types/node` v20 usados pelo frontend) — lista todo
 * .ts/.tsx/.mjs/.cjs/.js sob `dir`, ignorando `node_modules`. */
function arquivosDeCodigoSob(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const resultado: string[] = [];
  for (const entrada of readdirSync(dir, { withFileTypes: true })) {
    if (entrada.name === "node_modules") continue;
    const caminhoCompleto = path.join(dir, entrada.name);
    if (entrada.isDirectory()) {
      resultado.push(...arquivosDeCodigoSob(caminhoCompleto));
    } else if (/\.(?:tsx?|mjs|cjs|js)$/.test(entrada.name)) {
      resultado.push(caminhoCompleto);
    }
  }
  return resultado;
}

function importaPrisma(caminhoArquivo: string): boolean {
  return PRISMA_IMPORT_PATTERN.test(readFileSync(caminhoArquivo, "utf-8"));
}

function lerPackageJson(caminho: string): Record<string, Record<string, string> | undefined> {
  return JSON.parse(readFileSync(caminho, "utf-8")) as Record<string, Record<string, string> | undefined>;
}

function dependenciasDe(caminho: string): string[] {
  const pacote = lerPackageJson(caminho);
  return ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"].flatMap((campo) =>
    Object.keys(pacote[campo] ?? {}),
  );
}

describe("Prisma removido — nada no repositório volta a depender dele", () => {
  it("nenhum código do web, do backend ou dos testes de navegador importa Prisma", () => {
    const pastas = ["src", "tests", "backend/src", "backend/test", "backend/scripts"].map((p) =>
      path.join(repoRoot, p),
    );
    const ofensores = pastas
      .flatMap(arquivosDeCodigoSob)
      .filter((arquivo) => path.resolve(arquivo) !== path.resolve(esteArquivo))
      .filter(importaPrisma)
      .map((arquivo) => path.relative(repoRoot, arquivo));

    expect(ofensores).toEqual([]);
  });

  it("os arquivos do Prisma legado não existem mais", () => {
    const legados = [
      "prisma",
      "prisma.config.ts",
      "src/generated/prisma",
      "src/lib/db/prisma.ts",
      "vitest.db.config.ts",
    ].filter((p) => existsSync(path.join(repoRoot, p)));

    expect(legados).toEqual([]);
  });

  it("nem o web nem o backend declaram pacote do Prisma, nem o script test:db", () => {
    const deps = [
      ...dependenciasDe(path.join(repoRoot, "package.json")),
      ...dependenciasDe(path.join(repoRoot, "backend", "package.json")),
    ].filter((nome) => nome === "prisma" || nome.startsWith("@prisma/"));
    const scripts = Object.keys(lerPackageJson(path.join(repoRoot, "package.json")).scripts ?? {});

    expect(deps).toEqual([]);
    expect(scripts.filter((nome) => nome === "test:db")).toEqual([]);
  });

  it("o padrão reconhece os imports que o Prisma usava (o teste não está cego)", () => {
    const exemplos = [
      `import { PrismaClient } from "@prisma/client";`,
      `import { PrismaPg } from "@prisma/adapter-pg";`,
      `import { defineConfig } from "prisma/config";`,
      `import { PrismaClient } from "../src/generated/prisma/client";`,
      `import { prisma } from "@/lib/db/prisma";`,
      `const m = await import("@prisma/client");`,
    ];
    expect(exemplos.filter((linha) => !PRISMA_IMPORT_PATTERN.test(linha))).toEqual([]);
    expect(PRISMA_IMPORT_PATTERN.test(`import { Pool } from "pg";`)).toBe(false);
  });
});
