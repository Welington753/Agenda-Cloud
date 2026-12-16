# Remoção do Prisma legado

Autorizada pelo usuário em 16/12/2026, num PR próprio, depois da publicação das
correções de segurança (`8517c3c`). Base: integração em `4ece443`. Levantamento
anterior: `docs/plans/publicacao-seguranca-dependencias.md`, seção 10.

## Estado e retomada

- **Feito:** remoção na branch `chore/remover-prisma-legado` (worktree
  `C:/wt/remover-prisma`), PR aberto para a integração. Conferências locais
  verdes (seção 4).
- **Não feito:** merge e publicação. Os dois esperam o usuário. A publicação
  não é necessária por si: o Prisma não estava no runtime, então o web
  publicado em `8517c3c` já não o usa. A mudança entra no piloto junto com o
  próximo lote do web.
- **Próximo passo:** acompanhar o CI do PR até o fim e aguardar a decisão do
  merge.
- **Atualização de 16/12/2026:** mesclado com autorização do usuário como
  `87b583b`, sem publicação. Conferido antes: o merge sobre a integração
  nova só diferia do head aprovado no CI em dois arquivos de docs. Entra no
  piloto na publicação consolidada (`encerramento-temporario.md`).
- **Só neste computador:** as saídas do `npm audit` antes e depois, na pasta
  temporária da sessão. Os números estão na seção 3.

## 1. Referências conferidas

| Onde | O que havia | O que acontece |
|---|---|---|
| `package.json` | `@prisma/client` e `@prisma/adapter-pg` em `dependencies`; `prisma`, `tsx` e `@next/env` em `devDependencies`; script `test:db` | saem. `tsx` só rodava `prisma/seed.ts`; `@next/env` só era importado por `prisma.config.ts`, `prisma/seed.ts` e `prisma/db-test-setup.ts` (o Next continua trazendo o pacote como dependência própria) |
| `prisma/` | schema, migration `20260901155542_init`, seed com guarda, seis suítes `*.db.test.ts` e helpers | sai |
| `prisma.config.ts`, `vitest.db.config.ts` | configuração do CLI e da suíte `test:db` | saem |
| `src/generated/prisma/` (33 arquivos) e `src/lib/db/prisma.ts` | cliente gerado e o único ponto que o importava | saem; nenhuma página, rota, componente ou teste importava `src/lib/db/prisma.ts` |
| `vitest.config.ts` | incluía `prisma/*.test.ts` e excluía `*.db.test.ts` | inclui só `src/**/*.test.ts` e `tests/browser/*.test.ts` |
| `eslint.config.mjs` | regra `quality/no-direct-data-access` configurada só para `@/lib/db/prisma`; `src/generated/**` ignorado | as duas entradas saem. A implementação genérica da regra em `eslint-rules/` fica, sem uso, para não misturar limpeza de ferramenta com esta remoção |
| `src/architecture-prisma-boundary.test.ts` | barrava import novo de Prisma fora do cliente legado | passa a barrar qualquer import de Prisma em `src`, `tests` e no backend, a volta dos arquivos legados, pacotes `prisma`/`@prisma/*` no web ou no backend e o script `test:db` |
| `src/lib/servicos/sem-dados-demo*.test.ts` | listavam `@/lib/db/prisma`, `src/lib/db` e `src/generated` como destinos proibidos | as três entradas saem: os caminhos não existem mais e a guarda acima cobre a volta |
| Workflows, `render.yaml`, scripts de CI, `tsconfig.json`, `next.config.ts`, `.gitignore` | nenhum chamava o Prisma ou `test:db` | nada muda |
| `DATABASE_URL` e `DIRECT_URL` | usadas pela API (`render.yaml`) e pelas suítes de navegador | ficam, assim como `.env.example` |
| Backend | só comentários que citam o `schema.prisma` ou a migration do Prisma como origem histórica, inclusive na migration `InitialSchema` | ficam. Migration aplicada não se edita; o texto citado continua no histórico do Git (por exemplo em `4ece443`) |

## 2. O TypeORM já assume tudo

- O schema nasce só das migrations em `backend/src/migrations/` (43 no
  manifesto `required-migrations.ts`, as mesmas aplicadas no piloto).
- Todo acesso a banco do produto passa pela API NestJS. O web não tem acesso a
  banco: fala com a API por `src/lib/api/`.
- As garantias que as antigas suítes `prisma/*.db.test.ts` cobriam (conexão,
  isolamento por estabelecimento, sobreposição de horário, ciclo de vida,
  convites, auditoria, seed idempotente) estão nos `*.db-e2e-spec.ts` do
  backend, que o CI roda contra PostgreSQL descartável com TLS. A suíte
  `test:db` não rodava no CI nem no Render.
- O banco não muda. A migration do Prisma nunca foi aplicada no piloto: a
  tabela `_prisma_migrations` não existe lá (`docs/audits/neon-lote-4-inventario.md`).
  Nenhuma migration, dado ou histórico do banco é tocado.

## 3. `npm audit`

Contagem de alertas, antes e depois. O antes saiu do `package-lock.json`
(`--package-lock-only`); o depois, da árvore instalada do zero com `npm ci`.

| Web | crítica | alta | moderada | total |
|---|---|---|---|---|
| total, antes | 1 | 9 | 10 | 20 |
| total, depois | 1 | 3 | 10 | 14 |
| produção (`--omit=dev`), antes | 1 | 6 | 0 | 7 |
| produção (`--omit=dev`), depois | 0 | 0 | 0 | 0 |

Os 14 alertas que ficam são só de desenvolvimento: `cross-spawn` (crítica),
`brace-expansion`, `vite` e `zod` (altas), `vitest`, `@vitest/mocker`,
`minimatch`, `semver` e a família `typescript-eslint` (moderadas). Eles
entram na pendência D4.

O backend não muda (nem `package.json`, nem lockfile): 12 alertas no total
(5 altos, 7 moderados), 2 altos em produção (`multer`, pendência D3).

O lockfile do web perde 152 entradas e ganha 6. As 6 são cópias que o próprio
`@tailwindcss/oxide-wasm32-wasi` (opcional, só para WebAssembly) já trazia
embutidas. Nenhum pacote que fica mudou de versão: só as marcas `dev` e
`devOptional` foram recalculadas.

## 4. Conferências

| Conferência | Resultado |
|---|---|
| `npm ci` do zero (sem `node_modules`) | instala; `npm ls --all` sem pacote faltando, inválido ou sobrando; nenhum pacote do Prisma na árvore |
| `npm run lint` | sem erro |
| `npm run lint:types` | sem erro |
| `npx next typegen && npx tsc --noEmit` | sem erro |
| `npm run test` | 159 arquivos, 1556 testes verdes |
| `npm run build` | conclui, 83 páginas |
| Backend (`typecheck`, unitários, `test:e2e`, `test:db-e2e`) e suítes de navegador | no CI do PR, que instala com `npm ci` e roda tudo contra PostgreSQL descartável com TLS |

## 5. Volta atrás

Reverter o merge do PR devolve arquivos, pacotes e guardas. Não há estado
fora do repositório para desfazer: nenhum banco, serviço ou variável muda.
