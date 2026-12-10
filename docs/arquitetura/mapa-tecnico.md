# Mapa técnico do Agenda Cloud

Referência de onde cada coisa mora e de onde cada regra vive. Descreve o
código em `integration/nestjs-typeorm-frontend` a partir de `3d0ab1a`
(PR #78). Quando um módulo mudar de responsabilidade, atualize esta página
no mesmo PR.

Os achados da auditoria que gerou esta página estão em
`docs/audits/auditoria-organizacao-2026-10.md`, e o que vem depois está em
`docs/plans/plano-de-expansao.md`.

## 1. Visão de cima

```
navegador ── web Next.js (raiz) ── /agenda_api/* (proxy) ── API NestJS (backend/) ── PostgreSQL (Neon no piloto)
```

- **Web** (`src/`): App Router. Não tem acesso a banco. Fala com a API só
  por `src/lib/api/http-client.ts`. Em produção, o caminho passa pelo proxy
  de mesma origem; em desenvolvimento, vai direto a `http://localhost:3001`.
- **API** (`backend/src/`): um módulo Nest por domínio, TypeORM com
  `snake-naming-strategy`, sessão por cookie `HttpOnly`.
- **Banco**: o schema nasce só das migrations em `backend/src/migrations/`
  (12 aplicadas no piloto; `PlatformPortal1793318400000` ainda não). Prisma (`prisma/`, `src/generated/prisma`) é
  legado congelado e só serve aos testes antigos de `test:db`.

## 2. Backend: módulos

| Módulo | Responsabilidade | Depende de |
|---|---|---|
| `auth/` | Login (e-mail ou usuário interno), sessão, `/auth/me`, troca de senha, rate limit por IP, `SessionGuard`, áreas da sessão (`session-areas.ts`) | `config/` (cookie, IP do cliente), `entities/` |
| `common/` | Prova de vínculo com o estabelecimento (`tenant-authorization.ts`), catálogo de permissões do gerente (`manager-permissions.ts`), `ZodValidationPipe`, filtro de erro de banco, `exclusion-violation`, `linhasDe` (retorno de `manager.query`) | `entities/` |
| `team/` | Equipe e acessos (dono): criar acesso, senha do dono, editar perfil e profissional, permissões, vagas do plano (`seats.ts`), o que impede remover um acesso (`membership-removal.ts`, usado também pelo portal); "Minha agenda" (`my-agenda.service.ts`) | `common/`, `auth/`, `accounts/` (auditoria) |
| `appointments/` | Criar, listar (dia e período), cancelar, remarcar, mudar andamento; pedido público vira `PENDING` aqui | `availability/`, `consumers/`, `notifications/` (agendador), `push/` |
| `availability/` | Motor de horários livres, jornada, fuso (`time-zone.ts`), `STATUS_QUE_OCUPAM` | `common/` |
| `professionals/` | Profissionais, vínculo com serviços, jornada semanal | `common/` |
| `services/` | Catálogo de serviços do estabelecimento | `common/` |
| `consumers/` | Clientes do estabelecimento: busca, página, lista agrupada, ficha, histórico, criação (com chave de pedido e outra pessoa no mesmo telefone), edição, prévia e unificação (só o dono) | `common/`, `auth/phone-normalizer.ts`, `payments/payment-access.ts`, `commercial/` |
| `public-booking/` | Página pública por slug, horários e pedido público com idempotência e rate limit | `appointments/`, `availability/` |
| `payments/` | Recebimentos manuais e estornos dos atendimentos | `appointments/` (política de agenda), `common/` |
| `stock/` | Estoque (adicional ESTOQUE): categorias e subcategorias, produtos, movimentações manuais com estorno e conferência; quantidades em milésimos; histórico só de inserção | `common/`, `accounts/` (auditoria) |
| `dashboard/` | Visão geral do estabelecimento: contagens do período e dinheiro registrado, com o recorte de quem não é dono | `payments/`, `appointments/`, `commercial/`, `common/` |
| `push/` | Web Push: inscrições, alertas de pedido, entregas, retomada ao subir | `common/` |
| `notifications/` | WhatsApp automático: política, agendador na transação da reserva, fila, executor, provedor da Cloud API da Meta (`whatsapp-meta-provider.ts`) e comando avulso da fila (`executar-fila.ts`, envio **desligado** por padrão). O provedor simulado fica em `testing/`, fora do build. Nenhum agendador chama o comando ainda | `appointments/` (chamado por ele) |
| `accounts/` | Administração de contas da plataforma, convites, redefinição de senha, auditoria (`audit_logs`) | `email/`, `auth/` |
| `platform/` | Portal da plataforma (só `MASTER_OWNER`, `platform-access.ts`): estabelecimentos, Ativo/Inativo, validade, sem vencimento (`no-expiry.service.ts`), preços do catálogo e contratados (`pricing.service.ts`), pagamentos das assinaturas | `accounts/`, `commercial/` |
| `second-factor/` | Segundo fator (TOTP) das contas de plataforma: estado da sessão (`second-factor-state.ts`), guard de toda rota `/platform` (`second-factor.guard.ts`), cifra do segredo (`secret-cipher.ts`), códigos de recuperação, liberações e trava de tentativas (`second-factor.service.ts`) | `auth/`, `accounts/` (auditoria, e-mail, reauth) |
| `email/` | Envio de e-mail (opcional; desligado sem variáveis) | — |
| `config/` | Validação de ambiente, cookie, IP do cliente | — |
| `database/` | DataSource de runtime (logger que omite segredos) e de migrations (logger padrão); manifesto das migrations exigidas (`required-migrations.ts`) e conferência de inicialização (`schema-readiness.ts`) | — |
| `health/` | `GET /health`: sonda leve do banco (`SELECT 1`) para o health check da hospedagem. Não confere migrations | — |
| `entities/` | Entidades TypeORM e enums. Várias tabelas novas não têm entidade e são lidas por SQL explícito | — |

### Padrão de cada módulo de estabelecimento

```
<area>.controller.ts   rotas /tenants/:tenantId/..., @UseGuards(SessionGuard), ZodValidationPipe
<area>.dto.ts          schemas zod (corpo estrito)
<area>-access.ts       política PURA: (papel, ajustes) -> pode? + mensagem do 403
<area>.service.ts      resolveAuthorizedTenant(...) primeiro; regra e SQL depois
```

- O `tenantId` que vale é o devolvido por `resolveAuthorizedTenant`, nunca o
  da URL sem prova.
- Sem vínculo ou com estabelecimento inativo, a resposta é 404 (não 403),
  para não revelar que o estabelecimento existe.
- Ajustes (`membership_permission_overrides`): no dono, `DENIED` só tira
  acesso (`algumaNegada`). No gerente, só o `GRANTED` confirmado pelo dono
  dá acesso (`managerCan` e `effectiveOverrides`).

## 3. Frontend

| Pasta | O que tem |
|---|---|
| `src/app/conta/*` | Área real (dono, gerente, profissional): `agendamentos`, `minha-agenda`, `clientes`, `recebimentos`, `visao-geral`, `configuracoes` (serviços, profissionais, equipe, aparência) |
| `src/app/plataforma/*` | Portal da plataforma, layout e menu próprios (`components/administracao/shell-plataforma.tsx`); `/administracao/**` e `/conta/administracao/**` encaminham para cá |
| `src/app/agendar/[slug]` | Agendamento público real. `/agendar/<slug>` é o endereço canônico, o que a tela copia (`linkPublico`). O endereço curto `/<slug>` (`src/app/[slug]/page.tsx`, regra em `src/lib/agendamento-publico/endereco-curto.ts`) é decidido no servidor: 308 para cá quando a API confirma, 404 quando ela responde 404, 307 na dúvida; os slugs da semente da demonstração ficam na demonstração. As colisões com rotas da raiz e com a semente seguem pendentes (R6 da auditoria) |
| `src/app/login`, `convite`, `redefinir-senha`, `esqueci-senha`, `cadastro` | Entrada e ativação de conta |
| `src/app/agenda_api/[...caminho]` | Proxy de mesma origem |
| `src/app/sitemap.ts`, `robots.ts`, `not-found.tsx`, `imagem-de-compartilhamento.png` | Indexação, 404 e imagem de compartilhamento. Regras em `src/lib/site/` (`origem-do-site.ts`, `indexacao.ts`, `metadados-do-site.ts`, `dados-estruturados.ts`, `cabecalhos.ts`) |
| `src/lib/api/*` | Um cliente por área. Cada um valida a forma da resposta (`eh<Coisa>`) e classifica a falha pelo status. `mensagemDoBackend` (em `http-client.ts`) lê o `message` |
| `src/lib/<area>/*` | Regras puras da tela de cada área (`equipe`, `agendamento-publico`, `conta`, `contato`, `administracao`, `push`, `pwa`, `aparencia`) com teste ao lado |
| `src/lib/auth/real-auth-context.tsx` | Sessão real e `RequireRealSession` |
| `src/components/conta`, `agendamento`, `publico`, `ui` | Componentes da área real, do público e de base |

**Demonstração (legado):** `src/app/painel`, `master`, `profissional`,
`onboarding`, `src/app/[slug]`, `src/lib/repositories`, `src/lib/seed*`,
`src/lib/storage`, `src/components/painel` e `master`. São cerca de 11 mil
linhas sobre `localStorage`, sem API. Não misture com a área real:
`src/app/conta/layout.tsx` proíbe importar `@/lib/repositories`.

## 4. Onde mora cada regra (fonte única)

| Regra | Fonte |
|---|---|
| Este usuário opera este estabelecimento | `backend/src/common/tenant-authorization.ts` (`resolveAuthorizedTenant`) |
| Estabelecimento utilizável para sessão | `backend/src/auth/tenant-access.ts` |
| Permissões do gerente e dependências | `backend/src/common/manager-permissions.ts`; a tela recebe o catálogo da API (`team.service.ts`), e `src/lib/equipe/contratos.ts` espelha só o tipo |
| Modelo de acesso por vínculo e cargo (permissões individuais; etapa 3, blocos 1 a 3: avaliação, e escrita só pela Equipe do dono) | Estrutura: migrations `PermissionModelEnumValues1794700800000` (valores novos de `permission` e `APPROVAL`) e `PermissionAccessModel1794787200000` (`memberships.access_model`, padrão `LEGADO`, e `memberships.job_title`). Avaliação: `backend/src/common/access-evaluation.ts` (`AccessSubject` com papel e modelo, `effectiveAccess`, `accessCan`, `requiresConfirmation`, `trimsResponseFields`) e `common/individual-permissions.ts` (catálogo `INDIVIDUAL_GRANTS`, dependências `INDIVIDUAL_PERMISSION_REQUIRES`, equivalências LEGADO `LEGACY_EQUIVALENTS`, `ATENDIMENTO_PROPRIO_VER`); o sujeito sai de `resolveAuthorizedTenant` e dos leitores próprios (sessão, agenda própria, Equipe, contas do portal, avisos). Escrita (bloco 3): só `team/individual-access.service.ts` grava `access_model` e `job_title` (criar acesso individual, editar com versão esperada e converter um LEGADO com confirmação; rotas `team/individual-accounts`, `members/:id/individual-access` e `members/:id/individual-conversion`). A tela do dono cria só por essa rota ("Criar acesso"); `team/staff-accounts` (perfil) segue na API sem tela, só para vínculos LEGADO. A sessão traz `accessModel` só para o rótulo ("Equipe" em vez de "Gerente", `src/lib/auth/role-labels.ts`); o catálogo oferecido, o que o dono pode conceder, a conferência do conjunto, a proposta de conversão, as linhas gravadas (`ESTOQUE_GERENCIAR` só com as quatro operações) e a versão saem de `team/individual-team-access.ts`; travas comuns em `team/staff-membership.ts`. As rotas antigas de Equipe recusam vínculo INDIVIDUAL (409 `PERMISSOES_NO_MODELO_NOVO`, `team/team.service.ts`). Cargo nunca é lido por política, sessão ou autorização (guarda em `backend/src/database/permission-model-guard.spec.ts`). Etapa 4, três níveis e autorização pontual: regra em `common/approval-access.ts` (`actionMode`, `canAuthorize`), verificação de quem autoriza em `approvals/approval-verification.ts` (senha fora da transação, releitura `FOR SHARE` dentro, limite em `approvals/approval-attempts.ts`), lista em `GET approvals/approvers`, colunas de autorizador e gatilhos na migration `ApprovalColumns1794873600000`; telas em `src/components/conta/autorizacao-pontual.tsx` e `src/lib/conta/autorizacao.ts`; testes em `src/common/approval-access.spec.ts`, `test/autorizacao-pontual-postgres.db-e2e-spec.ts` e `tests/browser/autorizacao-pontual-flow.spec.ts` (`test:browser:autorizacao`). Testes: `src/common/individual-access.matrix.spec.ts` (matriz literal), `src/team/individual-team-access.spec.ts`, `test/permissoes-individuais-postgres.db-e2e-spec.ts` (serviços reais), `test/equipe-individual-postgres.db-e2e-spec.ts` (criação, entrada como o funcionário, edição, versão e conversão), navegador `tests/browser/equipe-individual-flow.spec.ts` (`test:browser:equipe-individual`), tela em `src/app/conta/configuracoes/equipe/` (`criar-acesso-individual.tsx`, `acesso-individual.tsx`, `editor-individual.tsx`) com regras em `src/lib/equipe/permissoes-individuais.ts` e contratos em `src/lib/equipe/contratos-individuais.ts`, comparação geral em `test/access-fingerprint/`. Enums TypeScript espelham o banco (`permission.enum.spec.ts`, `test/permission-enum-postgres.db-e2e-spec.ts`). Migração: `test/permission-model-migrations.db-e2e-spec.ts`. Comissões de todos delegadas (`COMISSOES_VISUALIZAR` e `COMISSOES_GERENCIAR`, só no INDIVIDUAL): políticas em `commissions/commission-access.ts`, testes em `test/delegar-comissoes-postgres.db-e2e-spec.ts` e `tests/browser/delegar-comissoes-flow.spec.ts` (`test:browser:delegar-comissoes`), plano em `docs/plans/delegacoes-administrativas.md`. Visão geral delegada (`DASHBOARD_VISUALIZAR`, só no INDIVIDUAL): quem abre e o recorte de cada parte em `dashboard/dashboard-access.ts`, aplicado na consulta por `dashboard/dashboard.service.ts` (parte fora do alcance vem `null`), testes em `test/delegar-visao-geral-postgres.db-e2e-spec.ts` e `tests/browser/delegar-visao-geral-flow.spec.ts` (`test:browser:delegar-visao-geral`), mesmo plano. Modelos de acesso (Gerente, Profissional, Recepcionista; só sugestões, nunca gravadas): conteúdo em `team/access-templates.ts` (`accessTemplates` na visão da Equipe), aplicação e confirmação na tela em `src/lib/equipe/modelos-de-acesso.ts` e `src/app/conta/configuracoes/equipe/seletor-de-modelo.tsx`; testes em `src/team/access-templates.spec.ts`, `test/modelos-de-acesso-postgres.db-e2e-spec.ts` e `tests/browser/modelos-de-acesso-flow.spec.ts` (`test:browser:modelos-de-acesso`); plano em `docs/plans/modelos-de-acesso.md`. Plano: `docs/plans/permissoes-individuais.md` |
| Quem vê e faz o quê em cada área | `backend/src/<area>/<area>-access.ts` |
| Serviços de uma reserva (um ou mais, mesmo profissional) | `appointments/service-selection.ts` (escolha), `AvailabilityService.calcular` (soma e maior intervalo), `appointment-items-sql.ts` (leituras em SQL) |
| Que status ocupam horário | `STATUS_QUE_OCUPAM` em `availability/availability.service.ts`, igual à constraint `appointments_no_overlap_excl` |
| Transições de andamento | `appointments/appointment-status-transitions.ts` |
| Fuso e dia local | `availability/time-zone.ts` (sempre o fuso do estabelecimento) |
| Telefone normalizado | `backend/src/auth/phone-normalizer.ts`; `src/lib/contato/whatsapp.ts` repete a regra, com teste |
| Política de senha | `passwordSchema` no backend; a tela confere o mesmo limite |
| Recuperação de senha ("Esqueci minha senha") | Pedido público e executor: `backend/src/accounts/password-reset-requests.ts` (quem recebe: `contaElegivel`/`decidirPedido`; nova tentativa: `proximoEnvio`; fila persistente em `password_reset_requests` e `password_resets.delivery_due_at`, migration `SelfServicePasswordReset1794441600000`). Link e conclusão: `password-resets.service.ts` (`origin` ADMIN/SELF_SERVICE). Rota `POST password-resets/request` (202 sempre igual; limite por IP em `account-rate-limit.ts`). Telas: `src/app/esqueci-senha`, `src/app/redefinir-senha`; regras em `src/lib/auth/recuperacao-senha.ts`. Plano: `docs/plans/recuperacao-de-senha.md` |
| Quando notificar | `notifications/notification-policy.ts` |
| Envio do WhatsApp: ligado ou não, configuração, limites e classificação das respostas da Meta | Configuração: `notifications/whatsapp-config.ts` (só `WHATSAPP_SEND_ENABLED=true` liga). Recusa, tentativa, incerteza e interrupção: `classificarRespostaDaMeta` em `notifications/whatsapp-meta-provider.ts`. Limites e códigos de saída: `notifications/executar-fila-lib.ts`. Concessão por tarefa e devolução à fila: `notifications/notification-dispatcher.ts`. Testes: `test/whatsapp-meta-postgres.db-e2e-spec.ts`. Plano: `docs/plans/whatsapp-oficial-etapa-1.md` |
| Áreas visíveis na sessão | `auth/session-areas.ts`; a tela lê de `/auth/me` (`src/lib/conta/navegacao.ts`) |
| Invariantes de publicação | `render.yaml` + `src/lib/publicacao/render-blueprint.test.ts` |
| Origem pública do frontend (proxy e endereços canônicos) | `valorDaOrigemPublica` em `src/lib/api/proxy-config.ts`; o site valida em `src/lib/site/origem-do-site.ts` (só HTTPS, nunca de cabeçalho) |
| O que entra na busca (sitemap, robots, `noindex`) | `src/lib/site/indexacao.ts` e `ROTAS_SEM_INDEXACAO` em `src/lib/site/cabecalhos.ts` |
| Título, descrição e JSON-LD da página pública | `src/lib/agendamento-publico/metadados-publicos.ts`, com a leitura no servidor em `pagina-no-servidor.ts` (uma por requisição, `leitura-da-requisicao.ts`) |
| Estabelecimento de teste fora da busca | marca em `tenants.is_test`, gravada só por `setTestFlag` (`platform/establishment-admin.service.ts`, `manageEstablishments`); `indexable` em `GET /public/:slug`; uma decisão por requisição em `src/proxy.ts` (`proxy-da-pagina-publica.ts`, regras em `indexacao-da-pagina.ts`: só a leitura da API na própria requisição, senão 503) vale para o `X-Robots-Tag` e, pelo cabeçalho interno `x-agenda-indexacao`, para o meta robots do layout |
| Clientes x internos/teste no portal | alcance `CLIENTS`/`INTERNAL`/`ALL` pela marca `tenants.is_test`: `matchesScope`/`scopeSql` em `backend/src/platform/portal-overview.ts`, aplicado na lista, na Visão geral, no relatório por período e no extrato (`platform.service.ts`, `pricing.service.ts`); a tela só afirma o alcance que a API devolve (`alcanceConfirmado` em `src/lib/administracao/diretorio.ts`) |
| Segundo fator das contas de plataforma | Estado e validade (12 h na sessão): `secondFactorStatus` em `backend/src/second-factor/second-factor-state.ts`; exigência nas rotas: `PlatformSecondFactorGuard` NA CLASSE de todo controller `@Controller('platform')` (exceções só em `ROTAS_SEM_SEGUNDO_FATOR`, conferidas por `second-factor-architecture.spec.ts` e por `test/second-factor.e2e-spec.ts`); troca de senha de conta master: `changePassword` em `auth.service.ts`; master novo: `second_factor_enrollment_required` (convite em `invites.service.ts`, promoção em `accounts-admin.service.ts`); fase e chaves: `PLATFORM_2FA_ENFORCEMENT`/`PLATFORM_TOTP_KEYS` (`env.validation.ts`). Plano: `docs/plans/2fa-contas-administrativas.md`; publicação e emergência: `docs/runbooks/publicacao-2fa-administrativo.md` |
| Relatório por período do portal (SaaS) | `GET /platform/reports` (`report` em `platform.service.ts`); período: `checkDateRange`/`resolveReportPeriod`/`timestampInRangeSql` em `backend/src/platform/portal-reports.ts` (São Paulo, datas inclusas, até 366 dias, sem padrão no esquema); pagamentos de assinatura: uma regra só, `subscriptionPaymentWhere` em `platform.queries.ts`, usada pela Visão geral, pelo relatório e pelo extrato; tela em `src/lib/administracao/periodo.ts` (mesma validação, só afirma o período devolvido). Plano: `docs/plans/portal-relatorios-por-periodo.md` |
| Migrations que a API exige para subir | Manifesto `REQUIRED_MIGRATIONS` em `backend/src/database/required-migrations.ts` (imports estáticos; o spec ao lado confere contra o diretório). `ensureRequiredMigrations` (`schema-readiness.ts`) roda em `main.ts` antes de `app.listen`, só leitura: falta de qualquer exigida, tabela de controle ausente ou banco indisponível encerram o processo; migration a mais só gera aviso. Disponibilidade do banco com a API no ar é outra regra: `DatabaseProbe` em `backend/src/health/` (`GET /health`). Plano: `docs/plans/publicacao-segura.md` |
| Assinatura modular (essencial + adicionais) | Catálogo e plano modular: `backend/src/commercial/modular-plan.ts` (a linha `plan_modular` nasce na primeira gravação, nunca na migration; disponibilidade, código e recurso de `addon_modules` só mudam por migration); total, motivo do valor negociado e diff: `commercial/subscription.ts`; versão gravada, liberação dos adicionais (`tenant_feature_overrides`, só os recursos dos adicionais) e contrato mensal: `writeSubscriptionVersion` em `platform/subscription.service.ts`; rotas antigas recusam estabelecimento modular com `ASSINATURA_MODULAR` (`modularRefusal`); trava no banco: gatilho `trg_tenants_modular_subscription`. Tela: `src/lib/administracao/assinatura.ts`. Plano: `docs/plans/assinatura-modular-e-limite-equipe.md` |
| Edição do catálogo modular (nome, descrição e preço padrão) | Só em Planos e adicionais (`src/components/administracao/catalogo-modular.tsx`; regra de tela: `src/lib/administracao/catalogo-modular.ts`). API: `PUT platform/catalog/essential` e `PUT platform/catalog/addons/:code` em `backend/src/platform/modular-catalog.service.ts` (só `MASTER_OWNER` com senha confirmada, `lifecycleActor`; trava o essencial e os adicionais; preço é linha nova em `plan_prices`/`addon_module_prices`; histórico `CATALOG_ITEM_CHANGED` com antes e depois). Regras puras (repetição, leitura desatualizada, preço que não volta a pendente, nome repetido): `backend/src/commercial/catalog-edit.ts`. Nome atual do essencial: `loadEssential` (`commercial/modular-plan.ts`). Plano: `docs/plans/edicao-catalogo-modular.md` |
| Limite de usuários da equipe e vagas | `tenants.team_user_limit` (NULL segue `plans.max_professionals`, só nos planos anteriores): `EFFECTIVE_TEAM_USER_LIMIT_SQL` e `staffSeatUsage` em `backend/src/team/seats.ts` (usuário com login e papel diferente de DONO, uma vez; convites válidos, um por e-mail, sem quem já tem vínculo); trava `lockTenantForSeats`; redução abaixo do uso: `assertLimitCoversUsage` (`commercial/subscription.ts`). Limite de profissionais é outro: `plans.max_professionals` (NULL = sem limite, só no modular). Texto da tela: `textoDasVagas` em `src/lib/equipe/contratos.ts` |
| Estoque (adicional ESTOQUE) | Acesso: `backend/src/stock/stock-access.ts` (dono; gerente LEGADO só com `ESTOQUE_VISUALIZAR`/`ESTOQUE_GERENCIAR` concedidos, operar inclui ver; cada rota pede a operação, `canOperateStock` com `ESTOQUE_PRODUTOS`, `ESTOQUE_MOVIMENTAR`, `ESTOQUE_ESTORNAR` ou `ESTOQUE_CONFERIR` em `autorizarOperacao`, e no LEGADO as quatro valem juntas por `ESTOQUE_GERENCIAR`; uma área da sessão por operação, e a tela segue `src/lib/estoque/operacoes.ts`) atrás de `FeatureKey.ESTOQUE` (`stock-common.ts`); concessão só com o adicional: `MANAGER_PERMISSION_FEATURE` (`common/manager-permissions.ts`) aplicado em `team/team-authorization.ts` e `team-permissions.ts` (409 `RECURSO_NAO_CONTRATADO`). Saldo e histórico: `registrarMovimentacao`/`travarProduto` em `stock/stock-ledger.ts` (`FOR UPDATE`, `CHECK balance_milli >= 0`, gatilho só de inserção). Unidades e precisão: `stock/stock-quantity.ts` (milésimos; KG e L com 3 casas, demais inteiras) e `src/lib/estoque/quantidade.ts` na tela. Reenvio: impressão digital em `stock/stock-request-fingerprint.ts` (mesma chave e outros dados: 409 `CHAVE_REUTILIZADA`); na tela, a chave de cada cadastro de produto fica no estado da página (`src/app/conta/estoque/produtos/page.tsx`), e "Cadastrar e continuar" só troca a chave depois do sucesso; "Duplicar cadastro" abre com chave nova e só herda dados de cadastro (`modeloDaCopia` em `src/lib/estoque/atalhos-produto.ts`). Conferência: versão do saldo e unidade por item (`stock-counts.service.ts`, 409 `CONFERENCIA_DESATUALIZADA`); motivo de perda, ajuste e estorno com pelo menos 3 letras: perda e estorno em `stock/stock.dto.ts`, ajuste na conferência em `stock-counts.service.ts` (400 `MOTIVO_OBRIGATORIO`, só quando há diferença) e na tela em `erroDoMotivo` (`src/lib/estoque/conferencia.ts`), com a garantia final em `ck_stock_movements_reason`; rascunho no navegador isolado por usuário e estabelecimento (`src/lib/estoque/rascunho-conferencia.ts`, apagado no logout). Apresentação das telas (situação do produto, resumos, cor da diferença, árvore de categorias, prévia do saldo da movimentação): `src/lib/estoque/apresentacao.ts`, só mostra o que a API devolveu. Vínculo de categoria: FKs `fk_stock_products_category` e `fk_stock_products_subcategory` (migration `StockModule1794096000000`). Plano: `docs/plans/estoque-v1.md` |
| Vendas (adicional VENDAS) | Acesso: `backend/src/sales/sales-access.ts` (dono; gerente e recepcionista só com `VENDAS_*` concedidos; recepcionista só `RECEPTIONIST_PERMISSIONS` em `common/manager-permissions.ts`, via `receptionistCan`; receber venda de outra pessoa pede `VENDAS_RECEBER_OUTRAS`, que no LEGADO vale com `VENDAS_RECEBER` e `VENDAS_VISUALIZAR`; o alcance de receber sai de `receivableScope`, usado pela lista "A receber" (`GET sales/receivable`, `sales/sales-receivable.ts`; tela `src/app/conta/a-receber`, contrato `src/lib/api/a-receber-api.ts`, `test:browser:a-receber`), pelo detalhe limitado (`restricted` e `receivable`) e pelo recebimento; cancelar a venda de outra pessoa exige a consulta geral, `canCancelSale`). Recurso: nova venda `SALES_NEW_SALE_FEATURES` (VENDAS e ESTOQUE, lista aceita por `resolveAuthorizedTenant`/`requireCommercialAccess`); manutenção sem recurso (`SALES_MAINTENANCE_FEATURES`); áreas da sessão em `commercial/feature-areas.ts` (`NEW_SALE_AREAS`, `SALES_MAINTENANCE_AREAS`) e `auth/session-areas.ts`. Dependência VENDAS → ESTOQUE e preço ausente: `ADDON_REQUIRES` e `quoteSubscription` (`commercial/subscription.ts`, 409 `MODULO_DEPENDENTE`/`PRECO_PENDENTE`). Recepcionista em equipe: `TEAM_ROLES`, `team-permissions.ts`, `team.dto.ts` (sem profissional). Integridade no banco (migration `SalesModule1794614400000`): vínculo item ↔ baixa (`fk_sale_items_movement`), soma diferida `ck_sales_consistency`, estorno da baixa só pelo cancelamento (`stock_movements_sale_link`), transições da venda (`sales_guard_update`), recebimento integral (`sale_payments_guard`), cadastro unificado (`sales_consumer_active`, `consumers_move_sales`). Saída manual com VENDAS: 409 `USE_VENDAS` e estorno de baixa de venda 409 `BAIXA_DE_VENDA` em `stock/stock-movements.service.ts`. API (`backend/src/sales/`): cálculo da linha e do total `sale-math.ts` (BigInt, vetores em `sale-math-vectors.json`, lidos também pelo web); corpo `sales.dto.ts`; impressão do pedido `sale-request-fingerprint.ts`; catálogo, busca limitada de cliente, registro, consultas, cancelamento e compras na ficha `sales.service.ts`; recebimento e estorno `sale-payments.service.ts`; leitura `sales-views.ts`; rotas `sales.controller.ts` (`tenants/:tenantId/sales/*` e `tenants/:tenantId/consumers/:consumerId/purchases`). Baixa e devolução com `sale_id`: `stock/stock-ledger.ts` (`saleId`, `devolucaoDeVenda`). Preço sugerido no produto: `stock_products.sale_price_cents` em `stock/stock.dto.ts` e `stock-products.service.ts` (omitido na edição mantém). Testes: `test/sales-integrity-postgres.db-e2e-spec.ts`, `test/sales-migrations.db-e2e-spec.ts`, `test/sales-postgres.db-e2e-spec.ts`, `test/sales-access-postgres.db-e2e-spec.ts`, `test/sales.e2e-spec.ts`, `src/sales/*.spec.ts`. Web: cliente `src/lib/api/vendas-api.ts`; cálculo com os mesmos vetores `src/lib/vendas/calculo.ts`, carrinho `carrinho.ts`, envio sem chave nova para resultado incerto `envio.ts`, abas, ações do detalhe e cliente só por toque `apresentacao.ts`; telas `src/app/conta/vendas/` (Minhas operações, Vendas, Recebimentos de vendas, detalhe com estorno e cancelamento; a nova venda é o Balcão: `src/app/conta/balcao`, `src/components/balcao/`, regras `src/lib/balcao/`, cliente `src/lib/api/balcao-api.ts`; catálogo por categoria e subcategoria em `sales.service.ts`, `GET sales/catalog` com `categoryId`/`subcategoryId`/`withoutSubcategory` e `GET sales/catalog/categories`), compras na ficha `src/app/conta/clientes/[id]/compras-do-cliente.tsx`; menu pelas áreas `VENDAS_NOVA`/`VENDAS_HISTORICO`/`VENDAS_VER_TODAS` (`src/lib/conta/papel.ts`, `navegacao.ts`); recepcionista em Equipe e acessos (`src/lib/equipe/permissoes.ts`, `catalogoDoPerfil`); preço sugerido no produto `src/lib/estoque/preco-sugerido.ts`; recusas `USE_VENDAS`/`BAIXA_DE_VENDA` em `src/lib/estoque/mensagens.ts`. Venda digitada (valor informado, sem produto nem estoque): permissão `VENDAS_DIGITAR` só individual (`canTypeSales` em `sales-access.ts`; no LEGADO só o dono, salvo `DENIED` nela ou em `VENDAS_REGISTRAR`; `INDIVIDUAL_ONLY_OWNER_DENIALS` em `common/individual-permissions.ts`); migrations `TypedSaleEnumValues1795219200000` e `TypedSale1795305600000` (`sales.kind`/`sale_items.kind`, `ck_sale_items_kind_columns`, gatilhos com `ck_sale_items_kind_match`); rota `POST sales/typed` (`createTypedSaleSchema`, `impressaoDaVendaDigitada`, `SalesService.createTyped`); tela `src/app/conta/venda-digitada`, `src/components/balcao/venda-digitada.tsx`, regras `src/lib/vendas/venda-digitada.ts`; testes `test/typed-sale.db-e2e-spec.ts` e `tests/browser/venda-digitada-flow.spec.ts` (`test:browser:venda-digitada`). Venda em espera (carrinho ou venda digitada guardados, sem estoque, recebimento nem caixa): permissão `VENDAS_ESPERA_OUTRAS` só individual (`canHandleSaleDraft`, `canHandleOthersSaleDrafts` em `sales-access.ts`; o dono sempre); migrations `SaleDraftEnumValues1795392000000` e `SaleDrafts1795478400000` (`sale_drafts`, `sale_draft_lines`, `sale_draft_counters`, gatilhos com SQLSTATE `AC021` e `trg_consumers_move_sale_drafts`); rotas `tenants/:tenantId/sales/drafts` (`sales/sale-drafts.service.ts`, travas e consumo na venda em `sales/sale-drafts.ts`, corpos em `sales.dto.ts`, impressão `impressaoDaEspera`); confirmação pela rota da venda com `draft: { id, version }`; pedido de guardar em `sale_draft_requests` (migration `SaleDraftRequests1795651200000`), que sobrevive à espera: só `encerrarEspera` apaga uma espera e grava o que houve, e o reenvio recebe 409 `ESPERA_ENCERRADA` (`test/sale-draft-resend.db-e2e-spec.ts`); tela: barra e lista `src/components/balcao/esperas.tsx` e `use-esperas.ts` (Balcão, Venda digitada e atalho no Meu caixa), regras `src/lib/vendas/espera.ts`, contrato `src/lib/api/esperas-api.ts`; testes `test/sale-drafts.db-e2e-spec.ts` e `tests/browser/venda-espera-flow.spec.ts` (`test:browser:venda-espera`). Disponível no PDV (retirar do Balcão sem arquivar): `stock_products.pdv_available` (migration `ProductPdvAvailability1795564800000`), mudada só por `StockProductsService.setPdvAvailable` (`POST stock/products/:productId/pdv/pause` e `/pdv/resume`, `ESTOQUE_PRODUTOS`); regra do catálogo, da busca, das categorias e das contagens em `CATALOGO_VISIVEL` e `CADASTRO_VENDAVEL` (`sales.service.ts`, usada também na retomada da espera); recusa 409 `PRODUTO_PAUSADO_NO_PDV` na confirmação; tela em `src/app/conta/estoque/produtos/linha-produto.tsx`, regras `acaoDoPdv` e `avisoDaSituacao` em `src/lib/estoque/apresentacao.ts`; testes `test/pdv-disponivel.db-e2e-spec.ts` e `tests/browser/pdv-disponivel-flow.spec.ts` (`test:browser:pdv-disponivel`). Navegador: `tests/browser/vendas-flow.spec.ts` (`test:browser:vendas`) e `tests/browser/balcao-flow.spec.ts` (`test:browser:balcao`). Publicação: `docs/runbooks/publicacao-vendas-v1.md`. Plano: `docs/plans/vendas-v1.md` e `docs/plans/pdv-balcao.md` (seções 3.2 a 3.4) |
| Caixa (etapa 5; parte do adicional VENDAS) | Acesso: `backend/src/cash/cash-access.ts` (`canCash`: dono salvo `DENIED`; INDIVIDUAL com a operação e `CAIXA_ABRIR` em `GRANTED`; LEGADO além do dono nunca; consultar caixas de outras pessoas e fechados, encerrar o de outra pessoa e ativar: só o dono, `isCashOwner`); sangria em três níveis por `actionMode` e a autorização pontual de `approvals/`. Estado do estabelecimento e ordem de travas (estabelecimento `FOR SHARE`, registro, caixa, autorizador): `cash/cash-control.ts` (`controleDeCaixa`, `caixaAbertoDe`, `lancarMovimentoDoRecebimento`; 409 `CAIXA_NAO_ABERTO`). Quem pode ativar: o dono com o adicional Vendas (`CASH_CONTROL_FEATURE`, `cashControlContracted`; 409 `RECURSO_NAO_CONTRATADO`), sem variável de ambiente; não afeta um caixa já ativo (`docs/runbooks/liberacao-caixa-pelo-adicional.md`). Contas e fotografia: `cash/cash-math.ts` (gaveta só dinheiro, troco nunca entra, atendimentos fora do vendido e do ticket médio). Serviço e rotas: `cash.service.ts` (abrir, entrada, sangria, conferência com versão, fechamento `FOR UPDATE`, lista e detalhe do dono), `cash-activation.service.ts` (prévia, ativação com escolha por pessoa, `ATIVACAO_INCOMPLETA`/`EQUIPE_ALTERADA`, desativação `CAIXAS_ABERTOS`), `cash.controller.ts` (`tenants/:tenantId/cash-sessions/*` e `cash-control/*`), áreas da sessão `cash-areas.ts`. Vínculos de caixa nos recebimentos: `sales/sale-payments.service.ts`, `payments/payments.service.ts` e `sales.service.ts` (venda no caixa aberto de quem registra, se houver). Matriz: itens `CAIXA_*` e a dependência condicional `CASH_CONTROL_REQUIRES` em `team/individual-team-access.ts`, só com o controle ativo. Banco: migrations `CashEnumValues1794960000000` e `CashSessions1795046400000` (gatilhos `cash_sessions_guard`, `cash_movements_guard`, `cash_append_only`, `*_cash_guard`; `sale_payments.tendered_cents`). Testes: `src/cash/*.spec.ts`, `test/cash.e2e-spec.ts`, `test/caixa-postgres.db-e2e-spec.ts`, `test/caixa-adicional-postgres.db-e2e-spec.ts` (quem pode ativar). Web: cliente `src/lib/api/caixa-api.ts`, regras `src/lib/caixa/caixa.ts`, telas `src/app/conta/caixa` (Meu caixa), `src/app/conta/caixas` (só o dono) e `src/app/conta/configuracoes/caixa` (ativação), componentes `src/components/caixa/`; troco em `src/app/conta/vendas/receber-venda.tsx`. Navegador: `tests/browser/caixa-flow.spec.ts` (`test:browser:caixa`). Caixa obrigatório no PDV: chave da transição `pdv_cash_requirement` (migration `PdvCashRequirement1795737600000`, nasce desligada, só o roteiro liga), lida por `caixaObrigatorioNoPdv` em `cash/cash-control.ts` com o adicional Vendas; recebimento e estorno de venda 409 `CAIXA_OBRIGATORIO_NO_PDV` com o controle desligado, desativação 409 `CONTROLE_DE_CAIXA_OBRIGATORIO`, matriz `PDV_CASH_REQUIRED_OFFERS` (motivo `CAIXA_DESATIVADO`, recusa `CAIXA_EXIGE_CONTROLE`) e modelo anterior em `team-permissions.ts`; gatilhos `sale_payments_pdv_cash_guard` e `tenants_pdv_cash_guard` (SQLSTATE `AC022`); testes `test/caixa-obrigatorio-no-pdv.db-e2e-spec.ts` e `tests/browser/caixa-obrigatorio-no-pdv-flow.spec.ts` (`test:browser:caixa-obrigatorio-no-pdv`). Plano: `docs/plans/permissoes-individuais.md`, seção 4, e `docs/plans/caixa-obrigatorio-no-pdv.md` |
| Identidade e duplicados de clientes | Identidade: `consumers.id`; telefone e nome só comparam. Chaves: funções do banco `consumer_name_key` e `consumer_phone_match_key` (migration `ConsumerIdentity1794268800000`), colunas geradas `name_key`/`phone_match_key`. Trava por telefone (cadastro, agenda, edição e público): `travarTelefoneDoCliente` em `backend/src/consumers/consumer-rules.ts`; recusas com `code` (`TELEFONE_EM_USO`, `CHAVE_REUTILIZADA`, `CLIENTE_UNIFICADO`, `CLIENTE_ALTERADO`) e impressão do pedido no mesmo arquivo; chave de pedido em `consumer_create_requests` (só inserção). Público: `clienteDoTelefone` em `public-booking/public-booking.repository.ts` (única correspondência de telefone + nome). Lápide: `merged_into_consumer_id`; garantia final no gatilho `trg_appointments_consumer_active` (SQLSTATE `AC001`). Ficha, histórico e grupos: `consumers/consumer-profile.service.ts` (`oQueOHistoricoMostra`). Telefone compartilhado: migration `ConsumerSharedPhone1794355200000` e `outraPessoa`. Telefone e CPF/CNPJ opcionais (cadastro rápido do Balcão): migration `ConsumerOptionalContact1795132800000` (telefone sempre em par, `tax_document` e o índice parcial `uq_consumers_tenant_tax_document_active`); validação `consumers/consumer-tax-document.ts` (CPF e CNPJ, inclusive alfanumérico); trava `travarDocumentoDoCliente` e 409 `DOCUMENTO_EM_USO` em `consumer-rules.ts`; agendar cliente sem telefone: 409 `CLIENTE_SEM_TELEFONE`. Busca por nome sem maiúsculas nem acentos em qualquer locale: `common/busca-sem-acento.ts` (`nomeContemSemAcento`, usada pelas buscas de clientes e pelo catálogo do Balcão). Unificação: `consumers/consumer-merge.service.ts` (travas e versão conferida depois delas) e `consumer-merge-rules.ts` (par sugerido, `versaoDaPrevia`, `PREVIA_DESATUALIZADA`); quem pode: `canMergeConsumers` em `consumer-access.ts`. Telas: `src/app/conta/clientes/` (lista agrupada e `[id]`), regras em `src/lib/clientes/ficha.ts` e `documento.ts`; cadastro rápido no Balcão `src/components/balcao/cadastro-rapido-cliente.tsx` e `src/lib/balcao/cadastro-rapido.ts`. Testes: `test/consumer-optional-contact.db-e2e-spec.ts`. Preferência de mensagem por telefone: `whatsapp_consent_events` e `whatsapp_consent_current` (lida em `notifications/notification-dispatcher.ts`). Plano: `docs/plans/clientes-ficha-e-duplicados.md` |
| Slugs que nenhum cadastro novo recebe | `backend/src/common/reserved-slugs.ts`, aplicado em `resolveSlug` (`auth/slug.ts`, slug gerado do nome); `assertSlugChangeAllowed` (409 `SLUG_RESERVADO`) para uma rota futura que receba slug escolhido; `src/lib/agendamento-publico/slugs-reservados.test.ts` confere contra `src/app` e a semente; `scripts/lib/slugs-reservados-check.ts` copia a lista (conferida por teste) |
| Caixa obrigatório no PDV: aviso e chave da transição | Aviso nas telas do dono, só texto, sem bloquear nada: regra `avisoDoCaixaObrigatorio` em `src/lib/caixa/aviso-caixa-obrigatorio.ts` (teste ao lado), componente `src/components/caixa/aviso-caixa-obrigatorio.tsx`, nas páginas `src/app/conta/configuracoes/caixa`, `src/app/conta/a-receber` e no Balcão (`src/components/balcao/balcao.tsx`). A data vem de `NEXT_PUBLIC_DATA_CAIXA_OBRIGATORIO_NO_PDV`, lida no build; sem ela ou inválida, nenhum aviso. Completo para o dono com PDV e o controle desligado nas três telas; resumido, com o controle ativo, só em Configurações > Caixa; some depois da data. **A data não liga a obrigatoriedade.** A chave `pdv_cash_requirement` (regras na linha do Caixa) só muda por `docs/runbooks/chave-caixa-obrigatorio-no-pdv.md`, com o lançador `docs/runbooks/chave-caixa-obrigatorio/chave.mjs` (TLS exigido e comprovado pelo cliente, `sslmode=verify-full`) e os scripts `psql` da mesma pasta (conferir, ligar, desligar). Plano: `docs/plans/caixa-obrigatorio-no-pdv.md`, seções 4.2 a 4.4 |

## 5. Segurança transversal

- **Sessão:** token aleatório, só o hash (`session-token.ts`) fica no banco,
  com validade fixa de 30 dias (`DEFAULT_SESSION_MAX_AGE_MS`). O guard relê
  sessão, usuário e `must_change_password` a cada requisição.
- **Senhas:** Argon2id em `credentials` (`password-hasher.ts`). Nunca voltam
  na resposta nem vão para log ou auditoria.
- **Segundo fator (contas de plataforma):** TOTP pelo `otpauth` (versão
  fixada); segredo cifrado com AES-256-GCM e chave só no ambiente da API;
  códigos de recuperação só como SHA-256; reutilização barrada pela
  aplicação (contador sob `FOR UPDATE`); trava de 15 minutos só nas
  tentativas de segundo fator. O portal só abre com o código confirmado na
  mesma sessão há menos de 12 horas.
- **Logs:** `safe-typeorm-logger.ts` e `database-error.filter.ts` omitem
  parâmetros, hashes e tokens no runtime.
- **IP do cliente:** `config/client-ip.ts` (ver o runbook do Render, seção 5).
- **Cabeçalhos do web:** CSP sem nonce, `frame-ancestors 'none'`, nosniff,
  Referrer-Policy, Permissions-Policy e HSTS sem `preload`, todos em
  `src/lib/site/cabecalhos.ts`, aplicados pelo `next.config.ts`. A CSP lista
  no `connect-src` só a própria origem e a origem da API do build. Ela
  permite script inline, então não barra um script injetado por XSS.
- **Concorrência:** `FOR UPDATE`/`FOR SHARE` nas linhas decisivas,
  constraints como garantia final (`23P01`/`23505` viram 409) e travas do
  estabelecimento nas filas de equipe e convite.
- **Idempotência:** com chave de pedido (`request_key`/`idempotency_key`):
  pedido público, recebimentos, criação de acesso. Sem chave: criação de
  reserva interna (o cliente confere a lista antes de repetir). Cancelar e
  mudar andamento são idempotentes pelo estado.

## 6. Testes: o que roda onde

| Suíte | Comando | Banco |
|---|---|---|
| Unitários do backend (`src/**/*.spec.ts`, `scripts/**/*.spec.ts`) | `cd backend && npm run test` | nenhum |
| HTTP do backend (`test/*.e2e-spec.ts`) | `npm run test:e2e` | nenhum (DataSource em memória) |
| Banco do backend (`test/*.db-e2e-spec.ts`) | `npm run test:db-e2e` com `DB_E2E_DIRECT_URL` | PostgreSQL descartável com TLS |
| Unitários do web (`src/**/*.test.ts`) | `npm run test` | nenhum |
| Navegador (`tests/browser/*.spec.ts`) | `npm run test:browser:<suite>` | API real + PostgreSQL descartável |
| Proxy de mesma origem | `npm run test:browser:proxy` | idem, com bordas HTTPS locais |

O CI (`.github/workflows/test-frontend-auth.yml`) roda tudo isso, menos
`test:db`, começa pelo `npm run typecheck` do backend (specs e testes não
passam pelo build, e o Vitest só transpila) e é um dos dois checks do
processo de merge (a branch não tem proteção no GitHub; a regra é de
processo). O outro
(`test-migration-lote6b2.yml`) roda `migration:show/run` quando
`backend/src/database/**` ou as migrations mudam.

No CI, as suítes de navegador rodam dentro da imagem oficial do Playwright
(`PLAYWRIGHT_IMAGE` no workflow, fixada por versão e digest), pelo script
`.github/scripts/playwright-na-imagem.sh`: rede do host, mesmo caminho do
checkout, usuário do runner, só as variáveis listadas no script. A versão da
imagem acompanha a do `package-lock.json`; atualizar o Playwright exige trocar
a imagem no mesmo commit (a etapa de conferência reprova a diferença).
Localmente nada muda: `npx playwright install chromium` e
`npm run test:browser:<suite>`.

**Como escolher o que rodar localmente:**

- Política (`*-access.ts`, `common/`): os specs do módulo e de quem importa a
  política (`npx vitest run src/<area>`).
- Serviço com SQL ou transação: o spec do módulo e o `*.db-e2e-spec.ts` da
  área.
- Contrato de rota (DTO, status): o `test/<area>.e2e-spec.ts`.
- Tela: o teste da regra em `src/lib/<area>` e a suíte de navegador da área.
- Migration: o spec estrutural, `migration:run` em banco descartável e o
  workflow de migrations. O DataSource de migrations roda uma transação por
  migration (`migrationsTransactionMode: 'each'`); migration que usa valor
  novo de enum fica separada da que o cria (ver
  `test/stock-migrations.db-e2e-spec.ts`).
- Só documentação: nenhum teste.

## 7. Operação

- Publicação: `render.yaml` e `docs/runbooks/publicacao-piloto-render.md`.
  Deploy manual, primeiro a API e depois o web, no mesmo SHA. A API não
  sobe num banco sem todas as migrations do manifesto: o deploy falha e a
  versão anterior continua no ar (`docs/plans/publicacao-segura.md`).
- Migrations no piloto: um roteiro por lote em `docs/runbooks/`, com os
  scripts em `backend/scripts/` (lançador `.ps1`, aplicador `.mjs`,
  conferência de restauração e conferência do schema em `scripts/lib/`).
  Backup é manual (`pg_dump` no PC de quem opera). Não há monitoramento
  além do health check (ver o plano de expansão, lote O1/O2).
- Chave do caixa obrigatório no PDV: ligar e desligar só por
  `docs/runbooks/chave-caixa-obrigatorio-no-pdv.md` (`psql`, uma transação
  que confere endpoint, TLS, migrations e gatilhos antes de mudar; repetir
  é seguro). A data do aviso não liga a chave.
- Publicação da migration 41 (chave desligada) e da API e do web no mesmo
  SHA: `docs/runbooks/publicacao-caixa-obrigatorio.md`, com os scripts de
  `backend/scripts/publicacao-caixa-obrigatorio/` (backup, restauração,
  ensaio na cópia, aplicação só da pendente, conferência do retorno).
