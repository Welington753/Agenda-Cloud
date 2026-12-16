# Publicação das correções de segurança das dependências (D1, D2, D2b)

Roteiro para publicar no piloto as correções de segurança mescladas em 16/12/2026. **Publicado em 16/12/2026 (registro abaixo), com autorização explícita do responsável.** Este documento não contém endereço, credencial nem dado de estabelecimento.

## Estado e retomada

- **Feito (16/12/2026):** os merges autorizados, na ordem #219, #216, #218 e #217. Antes de cada um foram conferidos o head, o CI, o escopo e os conflitos. Em cada merge, o tree resultante é idêntico ao do merge de teste. O #217 recebeu a integração por merge, sem force push, e o CI completo passou nesse head. O commit de merge do #217 tem o mesmo tree do head que o CI aprovou. O roteiro entrou pelo #220.
- **Publicado (16/12/2026):** API e web em `8517c3c`. Registro na seção 11.
- **Não feito:** nenhuma migration, nenhuma variável alterada, nenhum dado mudado, a chave do caixa não foi tocada e nenhuma mensagem foi enviada. O Auto-Deploy continua desligado.
- **Próximo passo:** o responsável faz as checagens com login (seção 4, itens 5 a 8). Decisões pendentes do responsável: D3, D4 (seção 9) e a remoção do Prisma legado (seção 10).
- **Só neste computador:** o backup de antes da publicação, na pasta de operações (fora do repositório).
- **Atualização de 16/12/2026:**
  - este registro foi mesclado pelo #221 (`a78195e`);
  - a remoção do Prisma legado (seção 10) foi mesclada pelo #222 (`87b583b`), sem publicação;
  - D3, D4 e a publicação consolidada estão planejados em `encerramento-temporario.md`.

## 1. SHA candidato

| Item | Valor |
|---|---|
| Candidato (API e web, o mesmo SHA) | `8517c3c` (`8517c3ce65cbec26d9a2f3951e98be999664ba69`), o merge do #217 em `integration/nestjs-typeorm-frontend`, tree `c69af3d` |
| No ar hoje (retorno) | API e web em `f0ddfc7`, desde 15/12/2026 (registro da publicação das etapas 1-3 do WhatsApp) |
| Banco do piloto | 43 migrations, conferidas na publicação de 15/12. Confira de novo na hora: este roteiro não presume o número. |
| CI do candidato | o run do `test-frontend-auth.yml` no head `43011b7` do #217 (tree `c69af3d`), verde em 16/12/2026. O merge `8517c3c` tem o mesmo tree: o código integrado é idêntico ao aprovado. |
| Merges do lote | #219 `f22d059`, #216 `20179f9`, #218 `6cde866`, #217 `8517c3c` |

## 2. O que muda entre `f0ddfc7` e o candidato

**API (runtime): só `backend/package-lock.json`** (#216):

| Pacote | De | Para | Aviso |
|---|---|---|---|
| `body-parser` | 2.3.0 | 2.4.0 | GHSA-27r3-jxmh-p828 (alta) |
| `proxy-addr` | 2.0.7 | 2.0.8 | GHSA-jqcg-44mw-7w3h (crítica; não alcançável, `trust proxy` desligado) |
| `cross-spawn` | 7.0.6 | 7.1.2 | GHSA-ghv9-86vm-4v8m, GHSA-w3gc-668g-rf8f (só Windows) |
| `zod` | 4.5.4 | 4.6.7 | GHSA-mrhx-c7xc-m3w5 (alta) |
| `ip-address` | 10.7.0 | 10.7.7 | GHSA-rxp7-6hxx-x8q5 (moderada) |
| `qs` | 6.16.0 | 6.16.3 | GHSA-6pq8-jhm2-2vcw (moderada) |

O resto dos arquivos da API que mudaram desde `f0ddfc7` são scripts e testes fora do build (`backend/scripts/*`, `*.spec.ts`, `backend/test/*`): o kit do WhatsApp (#211), as chaves VAPID de 32 bytes (#205, só no gerador; nenhuma chave do piloto muda) e o lançador da chave do caixa (#219, que roda na máquina de quem opera, nunca no Render).

**Web:**

- **#217:** `next`, `@next/env` e `eslint-config-next` de 16.3.4 para 16.4.6, `sharp` 0.35.6 e `source-map-js` 1.2.4. Corrige três críticas (GHSA-2464-fhr4-w9xw, GHSA-vcvr-r3jv-pc5j, GHSA-673q-mjm6-r5xr), duas altas e seis moderadas do Next.
- **#217, regressão da 16.4:** as transições de sessão carregam um documento novo (`src/lib/auth/troca-de-documento.ts`). Isso vale para a guarda sem sessão, a entrada do portal com sessão, o login em `/login` e no portal, o convite aceito e a liberação do 2FA. Sair, trocar senha e a navegação interna continuam sem recarga.
- **#218:** o otimizador de imagens fica desligado (`images.unoptimized`), e `/_next/image` passa a responder 404. Nenhuma tela usa `next/image`.

**Fora do runtime:** o workflow do CI (#215, #219) e a documentação.

## 3. Compatibilidade

- **Nenhuma migration.** `backend/src/database/required-migrations.ts` não mudou desde `f0ddfc7`: o candidato exige as mesmas 43, e o banco não é tocado.
- **Nenhuma variável nova** em nenhum dos dois serviços. `render.yaml` não mudou. As três `WEB_PUSH_*` e as do WhatsApp continuam como estão.
- **Node:** `engines` continua `>=24 <25`. O Next 16.4.6 pede `>=20.9.0`.
- **Contrato API-web:** sem mudança de rota, corpo ou cookie. Por isso as duas combinações mistas (API nova com web `f0ddfc7`, ou web nova com API `f0ddfc7`) são tecnicamente compatíveis. Mesmo assim, o plano publica as duas no mesmo SHA, como manda a regra do projeto. Uma combinação mista só existe por alguns minutos entre os dois deploys, ou numa volta parcial decidida pelo responsável.
- **Chave do caixa:** o lançador do #219 valida o manifesto do SHA publicado (`CHAVE_SHA_PUBLICADO`). Depois desta publicação, o SHA publicado passa a ser o candidato, com as mesmas 43 migrations. **Este roteiro não executa o lançador nem altera a chave.**

## 4. Testes

**Já feitos:**

- CI completo do #217 no head integrado: lint, tipos, unitários, e2e HTTP, db-e2e e as suítes de navegador contra PostgreSQL descartável com TLS. O teste `portal-instalavel-flow.spec.ts` cobre o manifest único e o 404 de `/_next/image`.
- CI de cada PR antes do merge: #219, mais o `test-migration-lote6b2.yml`; #216, mais o `test-backup-agendado.yml`; #218.
- #217, local: 50 suítes de navegador e a medição em 3G lenta com CPU 4x. O login fica cerca de 0,9 s mais lento; nada mais mudou de forma mensurável. O responsável aceitou esse custo em 16/12.

**Na janela, sem login (quem opera):**

1. API: `GET /` responde 200, e o log do deploy não mostra `[SchemaReadiness]`.
2. Web: `/login` abre. Há um só `<link rel="manifest">` no HTML de `/portal` e `/conta`.
3. Web: `/_next/image?url=%2Fnext.svg&w=64&q=75` responde 404.
4. Agendamento público `/agendar/<slug>` de um estabelecimento de teste abre e lista horários.

**Na janela, com login (o responsável, no próprio aparelho):**

5. Login em `/login`: a tela carrega uma vez e chega à Visão geral sem laço de recarga. Depois, sair e entrar de novo.
6. Portal: login e, se pedido, o 2FA. O portal abre com um só manifest, e o ícone de instalar continua aparecendo.
7. Navegar entre Agenda, Clientes e Configurações sem recarga da página inteira.
8. No iPhone, no aplicativo instalado: abrir, entrar e voltar do segundo plano.

## 5. Ordem na janela

1. Confirmar com o responsável a autorização da janela.
2. Conferir no painel que a API e o web estão em `f0ddfc7` e que o Auto-Deploy está desligado.
3. Fazer o backup do banco pelo roteiro vigente. Não há migration, mas o backup antes de qualquer publicação continua sendo a regra.
4. Rodar o `pilot:check-database` só de leitura, que deve mostrar 43 migrations. Se o número for outro, **pare**.
5. Fazer o deploy manual da **API** no candidato e aguardar `GET /` 200 (checagem 1).
6. Fazer o deploy manual do **web** no mesmo SHA e seguir as checagens 2 a 4.
7. O responsável faz as checagens 5 a 8.
8. Registrar a publicação num PR só de documentação (`[skip render]`), sem SHA de banco nem endereço.

O custo adicional é zero: os serviços continuam no plano gratuito e não entra nenhum serviço externo.

## 6. Impactos

- **Login e transições de sessão:** recarga completa (+~0,9 s em rede lenta). A navegação interna não muda.
- **Primeiro acesso depois do deploy:** cada deploy reinicia o serviço, o que zera o rate limit em memória e derruba sessões em andamento só se a requisição estiver em voo. Os cookies de sessão continuam válidos.
- **`/_next/image`:** passa a responder 404. Nenhuma tela usa.
- **Build do web:** o Next 16.4 pode mudar o tempo de build, mas dentro do plano gratuito.

## 7. Condições de retorno

Voltar **os dois serviços a `f0ddfc7`** (primeiro o web, depois a API) se ocorrer qualquer um destes:

- a API não sobe no candidato (o deploy falha, e a versão anterior continua no ar: nesse caso não publique o web);
- laço de recarga no login, na guarda ou no portal, ou a tela não chega à área depois de entrar;
- dois `<link rel="manifest">`, ou o aplicativo instalado deixa de abrir;
- 5xx novo na API, ou erro de corpo (`400`/`413`) em formulário que funcionava;
- qualquer tela que dependa de imagem servida por `/_next/image` (não esperado).

A volta não exige migration nem mudança de variável: `f0ddfc7` e o candidato usam o mesmo banco com 43 migrations. A volta parcial (só o web, ou só a API) também é compatível (seção 3), mas só com decisão do responsável.

## 8. O que este roteiro não autoriza

Deploy, acesso ao banco do piloto, execução do lançador ou alteração da chave do caixa, merge do #214, início do B1, remoção do Prisma e configuração de qualquer serviço externo.

## 9. Pendências do lote de segurança

- **D3 (aberto, não iniciado):** o `multer` 2.2.0 é fixado por `@nestjs/platform-express` 12.0.1, e a correção exige `@nestjs/platform-express` 12.3.0 ou mais nova. Não é alcançável: não há upload nem `FileInterceptor`. São as 2 altas que restam no `npm audit --omit=dev` da API. Exige atualizar a família `@nestjs/*` em PR próprio, com o CI completo.
- **D4 (aberto, não iniciado):** dependências de desenvolvimento. Na API sobram 10 alertas (5 altas e 7 moderadas no total de 12, menos as 2 do D3): `vite`, `vitest`, `@vitest/*`, `@nestjs/cli`, `minimatch`, `brace-expansion`, `fast-uri`, `semver` e `source-map-js`. No web sobram 20 (1 crítica, 9 altas e 10 moderadas). Destes, 6 vêm só do Prisma legado (seção 10), e o resto é desenvolvimento: `vite`, `vitest`, `typescript-eslint`, `minimatch`, `brace-expansion`, `semver`, `zod` e o `cross-spawn` crítico, que também aparece por ferramentas de desenvolvimento. Nenhum deles entra no runtime publicado.

## 10. Levantamento do Prisma legado (16/12/2026, sem remoção)

**Onde está:**

- `package.json` do web: `@prisma/client` 7.10.0 e `@prisma/adapter-pg` 7.10.0 em `dependencies`; `prisma` 7.10.0 em `devDependencies`. O backend não tem Prisma.
- `prisma.config.ts`, `prisma/schema.prisma`, `prisma/migrations/20260901155542_init/` (nunca aplicada no piloto), `prisma/seed.ts` e `seed-guard.ts`, e seis suítes `prisma/*.db.test.ts` com `db-test-helpers.ts` e `db-test-setup.ts`.
- `src/generated/prisma/` (33 arquivos versionados, o cliente gerado) e `src/lib/db/prisma.ts`, o único ponto do web que importa esse cliente.
- Script `test:db` (`vitest.db.config.ts`), que roda só as suítes `prisma/*.db.test.ts`. Ele não é chamado pelo CI nem pelo Render.
- Guardas que citam o caminho: `src/architecture-prisma-boundary.test.ts`, `src/lib/servicos/sem-dados-demo.test.ts` e a regra `no-restricted-imports` em `eslint.config.mjs`. `vitest.config.ts` inclui `prisma/*.test.ts` (o `seed-guard.test.ts`).
- Só em comentários: enums e entidades do backend e a migration `InitialSchema` citam `schema.prisma` como origem histórica.

**Quem usa em runtime:** ninguém. Nenhuma página, rota ou componente importa `src/lib/db/prisma.ts`. O build do Render não roda `prisma generate`, não há `postinstall`, e os workflows não chamam o Prisma.

**Dependências:** a remoção dos três pacotes tira 124 entradas do `package-lock.json` (simulada fora do repositório com `npm uninstall --package-lock-only`). Entre elas estão `@prisma/*`, `effect`, `deepmerge-ts`, `mysql2`, `fast-uri`, `@electric-sql/pglite*` e os pacotes do Prisma Studio (`@visx/*`, `d3-*`, `@radix-ui/*`). O `pg` continua, porque é dependência direta usada pelas suítes de navegador.

**Impacto no `npm audit --package-lock-only` do web:**

| | crítica | alta | moderada | total |
|---|---|---|---|---|
| hoje | 1 | 9 | 10 | 20 |
| sem o Prisma | 1 | 3 | 10 | 14 |
| produção (`--omit=dev`), hoje | 1 | 6 | 0 | 7 |
| produção (`--omit=dev`), sem o Prisma | 0 | 0 | 0 | 0 |

**Possibilidade de remoção definitiva:** sim, num PR só de remoção, com o CI completo. Esse PR apagaria `prisma/`, `prisma.config.ts`, `src/generated/prisma/`, `src/lib/db/prisma.ts`, o script `test:db` e `vitest.db.config.ts`. Também tiraria os três pacotes e ajustaria as guardas: o `architecture-prisma-boundary.test.ts` passaria a exigir que não haja Prisma nenhum, o `sem-dados-demo.test.ts` sairia da lista e a regra do ESLint também. Por fim, atualizaria `CLAUDE.md`, o mapa técnico e `fundacao-postgresql.md`. Os comentários históricos do backend podem ficar. O risco é baixo, porque nada em runtime depende do Prisma. O que se perde são as suítes `test:db` antigas, que hoje não rodam em lugar nenhum: as garantias equivalentes já estão nos `*.db-e2e-spec.ts` do backend. **Não removido: aguarda decisão.**

## 11. Registro da publicação (16/12/2026)

**Antes (12:05–12:17 UTC):**
- API e web estavam `live` em `f0ddfc7` (deploys `dep-dcgoluks728c73dmn7m0` e `dep-dcgomkqfngtc73f1g51g`). Os dois serviços estavam com Auto-Deploy `no`, gatilho `off` e plano gratuito, sem nenhum deploy em andamento.
- A candidata é `8517c3ce65cbec26d9a2f3951e98be999664ba69`, com tree `c69af3d`, o mesmo do head `43011b7` aprovado pelo CI. Entre `f0ddfc7` e a candidata não mudou nada em `backend/src/migrations`, `backend/src/database` nem `render.yaml`.
- Nas variáveis, conferidas só pelo nome, não há `WHATSAPP_*`: o envio automático segue desligado (`WHATSAPP_SEND_ENABLED` ausente).
- O backup novo, só leitura (snapshot `REPEATABLE READ READ ONLY` e `pg_dump` do PostgreSQL 17), foi feito às 12:15 UTC: TLS 1.3, servidor 17.12, 43 migrations iguais, na ordem, ao manifesto `required-migrations.ts` da candidata, e 76 tabelas. A restauração num PostgreSQL 17 descartável local saiu igual (76 tabelas, 0 diferenças), e o cluster descartável foi apagado.

**Publicação:**
- **API:** `dep-dch8312vcj2c73a8b99g`, de 12:18:12 a 12:19:08 UTC. O log mostra `[SchemaReadiness] Migrations exigidas por este código: 43 de 43 registradas no banco.` e `/health` respondeu 200. Não houve `ERROR`, `WARN` nem exceção.
- **Web:** `dep-dch83ruc6qcc73bs3lcg`, de 12:19:59 a 12:22:52 UTC. O log mostra Next.js 16.4.6, `Ready in 1210ms` e nenhum erro.

**Checagens sem login (12:23–12:30 UTC), todas como esperado:**
- `/`, `/login`, `/portal`, `/conta`, `/cadastro` e `/redefinir-senha` responderam 200.
- **Cabeçalhos:** CSP, HSTS, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy` e `Permissions-Policy` saíram iguais aos de antes da publicação.
- **Manifest:** há um só `<link rel="manifest">` por página. A área usa `/manifest.webmanifest` ("TimVix"), e o portal usa `/portal/manifest.webmanifest` ("Portal TimVix"). Os seis ícones e `/sw.js` respondem 200, e os `apple-icon` também.
- **Otimizador de imagens:** `/_next/image` responde 404.
- **Agendamento público:** os dois estabelecimentos com a página ligada responderam 200, e o endereço curto encaminha (308) para `/agendar/<slug>`. A disponibilidade pública lista horários. Os dois estabelecimentos sem página continuam com 404, como antes.
- **Sem laço de recarga (navegador sem sessão):** a guarda da área leva a `/login` com uma única troca de documento. `/portal/visao-geral` leva a `/portal` do mesmo jeito. `/login`, `/portal`, `/convite` e `/portal/liberacao-2fa` ficaram parados por 8 s. Os únicos erros no console são o 401 esperado da sessão ausente.

**Retorno:** web e depois API para `f0ddfc7`, sem migration nem variável, e só com autorização do responsável (seção 7). Não foi necessário.
