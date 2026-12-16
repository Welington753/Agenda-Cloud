import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  test: {
    environment: "node",
    // `tests/browser/*.test.ts` são os testes PUROS dos helpers usados pelos
    // fluxos de navegador (ex.: a data de teste derivada) — nada de navegador
    // nem servidor aqui. O sufixo `.test.ts` é o que os separa dos
    // `*.spec.ts` do Playwright, que nunca podem rodar nesta suíte.
    include: ["src/**/*.test.ts", "tests/browser/*.test.ts"],
    // Testes com banco não rodam aqui: os do backend são `*.db-e2e-spec.ts`
    // (`npm run test:db-e2e` em backend/) e os de navegador são `*.spec.ts`
    // do Playwright, contra um PostgreSQL descartável.
    exclude: ["**/node_modules/**"],
  },
});
