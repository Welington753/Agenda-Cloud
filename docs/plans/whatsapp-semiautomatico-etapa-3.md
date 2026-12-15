# WhatsApp semiautomático gratuito integrado à Agenda (etapa 3)

## Contexto

A etapa 2 (consentimento) foi mesclada em 14/12/2026:
- #203 virou `ba3e4e9` e #204 virou `877ce64`;
- nada foi publicado e o envio automático continua desligado.

A Cloud API cobra lembretes iniciados pela empresa, o que conflita com o custo de R$ 0. Por isso, o TimVix prepara cada mensagem no horário que a política já define, e o funcionário envia pelo próprio WhatsApp, pelo link oficial `wa.me`. Não há API paga, número da plataforma nem configuração na Meta.

**Decisões do usuário (14/12/2026):**
- **Textos novos**, só com "com" antes do estabelecimento. Os modelos oficiais da Meta não mudam.
- **Acesso:** `canViewAppointments` + `canSeeAppointmentContact`. Não há permissão nova. Quem só tem a própria agenda fica de fora.
- **Marcação:** "Sim, enviei" e "Ainda não"; só "Sim" grava.
- **Horários e quantidade** de mensagens não mudam.
- **Autorização:** só número com autorização recebe, e a retirada é sempre respeitada.
- **Servidor:** nenhum timer, nenhum polling e nenhum dado pessoal em log.
- **Tela:** central compacta com 4 grupos e selo de pendências, nos temas atuais.
- **Reserva de envio:**
  - tem identificador próprio;
  - não é liberada no `pagehide`;
  - quando expira sem resposta, gera um alerta para a próxima pessoa;
  - uma resposta tardia nunca sobrescreve a reserva atual e nunca se perde;
  - o envio feito ao número anterior nunca é atribuído ao número novo.
- **Autorização para seguir:** implementar, testar, fazer commits, push e abrir os 2 PRs, e preparar a demonstração. Sem merge, deploy, piloto, migration real, contratação ou mensagem real.

## 1. Fonte única: `notification_jobs` (etapas 1 e 2 preservadas)

O agendador da etapa 1 já grava a confirmação, a véspera (09:00 local) e o aviso de 2 h na transação da reserva, inclusive com o envio desligado. A remarcação e o cancelamento já invalidam essas tarefas.

A etapa 3 só reserva, marca e lê essas linhas:
- **Conferência única:** `motivoParaNaoEnviar` (do executor, com a D7 da etapa 2) vale para o caminho manual e para o oficial.
- **Executor oficial:** fica igual e ignora os estados manuais.

## 2. Tentativas de envio (reserva com identificador próprio)

**Tabela nova `notification_manual_attempts`.** Cada abertura é uma tentativa, e o id dela é o identificador da reserva.

| Coluna | Conteúdo |
|---|---|
| `id` | uuid, PK |
| `tenant_id` | FK composta `(tenant_id, job_id)` para `notification_jobs` |
| `job_id` | tarefa da fila |
| `user_id` | FK para `users` |
| `phone_normalized` | número para o qual o link foi gerado |
| `opened_at` | abertura |
| `expires_at` | `opened_at + 5 min` |
| `outcome` | NULL (em aberto), `DECLARED_SENT`, `RELEASED`, `LATE_DECLARED_SENT` ou `SENT_TO_PREVIOUS_PHONE` |
| `outcome_at` | momento do desfecho |

A tabela tem um CHECK sobre os valores de `outcome`.

**Na tarefa:**
- novos status `MANUAL_CLAIMED` e `MANUAL_SENT`;
- coluna `manual_attempt_id` (FK), que aponta a tentativa vigente;
- CHECK: um status `MANUAL_*` exige `manual_attempt_id`.

**Estado derivado sem timer:** uma tentativa `outcome IS NULL AND expires_at < agora` está **expirada sem resposta**. Toda leitura compara com `agora`, e ninguém "solta" nada.

**`POST .../whatsapp-manual/:jobId/abrir`** roda em uma transação curta, com a tarefa travada (`FOR UPDATE`):
1. Faz a validação completa da seção 3.
2. Se a tarefa estiver `MANUAL_CLAIMED` com tentativa vigente não expirada:
   - **de outra pessoa:** 409 `EM_ENVIO_POR_OUTRA_PESSOA`, com o nome e a hora;
   - **da mesma pessoa:** 409 `EM_ENVIO_POR_VOCE` ("Você abriu esta mensagem às 10:10, em outra aba ou antes"). A tela oferece "Enviei", "Ainda não" ou "Abrir de novo". "Abrir de novo" manda `substituirTentativa: <id>` e só funciona se esse id ainda for o vigente.
3. Se houver tentativa anterior expirada sem resposta, ou `LATE_DECLARED_SENT` ou `SENT_TO_PREVIOUS_PHONE` desta tarefa:
   - 409 `ABERTA_ANTES_SEM_CONFIRMACAO`, com o texto "Esta mensagem foi aberta anteriormente, mas o envio não foi confirmado. Verifique antes de enviar novamente.";
   - a pessoa reenvia com `cienteDaAberturaAnterior: true`;
   - nada é marcado como enviado automaticamente.
4. Cria a tentativa nova, aponta `manual_attempt_id`, grava `MANUAL_CLAIMED` e devolve `{tentativaId, telefone, dados do texto}`.

**Declaração e liberação** exigem `tentativaId`:
- **`POST .../enviada`** com tentativa vigente:
  - valida as regras e o telefone (seção 4);
  - grava `DECLARED_SENT` na tentativa e `MANUAL_SENT` na tarefa.
- **`POST .../enviada` tardia:** a tentativa não é mais a vigente (outra pessoa ou outra aba abriu depois) ou a tarefa já está `MANUAL_SENT`.
  - grava `LATE_DECLARED_SENT` só na tentativa, sem tocar a reserva atual;
  - responde 200 com `situacao: 'TARDIA'` e quem está com a tarefa;
  - quem tem a reserva vigente vê "Ana declarou ter enviado às 10:15 por uma abertura anterior. Confira antes de enviar." Nada é silencioso nem perdido.
  - Caso particular: a tentativa expirou e ninguém abriu depois, com a tarefa ainda livre e a validação ok. Aí ela ainda é a vigente, e o "Sim" vale normalmente.
- **`POST .../liberar` ("Ainda não"):**
  - só a tentativa vigente da mesma pessoa;
  - grava `RELEASED` e a tarefa volta para `SCHEDULED`;
  - com uma tentativa antiga, nada muda (200, idempotente).
- **Sem `pagehide`:** a reserva fica até a declaração, a liberação ou o vencimento.

**`POST .../reabrir` ("Reabrir WhatsApp", pedido do usuário em 15/12/2026).** Nenhum link anterior é reaproveitado, nem na aba que abriu: todo "Reabrir" pede ao servidor, que confere tudo de novo na mesma transação e com as mesmas travas de `abrir`:
- permissões atuais do funcionário (`resolveAuthorizedTenant`, ver agenda e ver contato);
- situação e horário da reserva (cancelada ou remarcada: `TAREFA_INVALIDADA`);
- autorização atual do número atual (`AUTORIZACAO_RETIRADA` ou `SEM_AUTORIZACAO`);
- telefone atual: número diferente do da tentativa dá `TELEFONE_ALTERADO` (o equivalente de 8 e 9 dígitos continua valendo);
- tentativa: precisa ser da pessoa (senão 404), a vigente da tarefa, sem desfecho e dentro dos 5 minutos (`ABERTURA_ENCERRADA`); tarefa já enviada dá `JA_ENVIADA`;
- outra declaração de envio desta tarefa feita depois desta abertura (tardia ou ao número anterior): `OUTRA_DECLARACAO_DE_ENVIO`.

Passando, devolve **a mesma tentativa, com o mesmo vencimento**: os 5 minutos não recomeçam e nada é gravado. Uma segunda aba da mesma pessoa reabre a mesma tentativa. Com a abertura encerrada, a pessoa volta a "Abrir no WhatsApp", que segue as regras acima (inclusive o aviso de abertura anterior). A regra pura é `decidirReabertura` em `manual-whatsapp-rules.ts`.

**Retorno do WhatsApp no celular:** o navegador pode descartar a aba. Na volta, a central recarrega do servidor e mostra as tentativas em aberto da pessoa: "Você abriu às 10:10. Enviou?", com "Sim, enviei" e "Ainda não". Isso não depende de `focus` nem de `visibilitychange`, e é também a confirmação manual de reserva.

**Limites, explicados na tela e no plano:**
- O TimVix impede duas aberturas simultâneas pela central.
- Não impede escrever direto no WhatsApp nem reenviar depois de um alerta ignorado.
- O WhatsApp e a Meta não confirmam envio manual: "Enviada" é sempre uma declaração do funcionário.

## 3. Validação no servidor antes de entregar o link (e de novo na declaração)

A validação roda na mesma transação, com a reserva e o consumidor travados (`FOR SHARE`):
1. **Acesso:** `resolveAuthorizedTenant`, depois `canViewAppointments` e `canSeeAppointmentContact`, relidos a cada requisição.
2. **Escopo:** quem só tem a própria agenda recebe 403 na central. A tarefa de outro estabelecimento dá 404.
3. **Estabelecimento** ACTIVE ou TRIAL.
4. **Reserva** CONFIRMED, não remarcada (`start_at = appointment_start_at`) e não iniciada.
5. **Prazo:** `scheduled_for <= agora < not_after`.
6. **Autorização atual** do número atual: `eventoAtualDoNumero` + `motivoDaPreferencia`, pela equivalência de 8 e 9 dígitos.
7. **Telefone atual** do cliente, não o retrato da reserva.
8. **Tarefa disponível** (seção 2).

Cada recusa tem `code`: `TAREFA_INVALIDADA`, `AUTORIZACAO_RETIRADA`, `SEM_AUTORIZACAO`, `FORA_DO_PRAZO` e os da seção 2.

## 4. Troca de telefone

O telefone da tentativa é comparado na declaração com o telefone atual, pela chave de equivalência:
- **Se mudou**, mesmo que o número novo também esteja autorizado:
  - a tentativa recebe `SENT_TO_PREVIOUS_PHONE`;
  - a tarefa volta para `SCHEDULED`, porque o número novo não recebeu nada;
  - a resposta é 409 `TELEFONE_ALTERADO`: "O envio foi para o número anterior. O cliente tem um número novo; confira antes de enviar de novo.";
  - a próxima abertura mostra o alerta da seção 2.
- **Se mudou e o número novo não está autorizado:** o mesmo registro na tentativa, e a tarefa sai das Pendentes pela conferência.

## 5. Central de mensagens

**Na Agenda:**
- um botão "Mensagens" no cabeçalho, com um selo numérico das Pendentes, abre um painel lateral compacto;
- no celular (360 px), o painel ocupa a tela inteira;
- só tokens de cor (4 temas), sem rolagem lateral e sem bloco fixo na Agenda.

**Quatro abas:**
- **Pendentes:** pela hora de envio, independentemente do dia aberto na Agenda e da data do atendimento. Mostram:
  - alertas de abertura anterior ou de declaração tardia;
  - o estado "em envio por Ana desde 10:12";
  - "Você abriu às 10:10. Enviou?".
- **Próximas:** próximos 7 dias, sem link ("a partir de 09:00 de 15/12").
- **Enviadas manualmente:** últimos 7 dias. Mostram "Envio declarado por Ana em 15/12 às 10:12. O WhatsApp não confirma o recebimento."
- **Vencidas:** últimos 7 dias, sem link. Mostram "Aberta, sem confirmação" quando houve tentativa.

**Endpoint:** `GET .../whatsapp-manual` devolve os 4 grupos, com limite de 50 cada, as minhas tentativas em aberto e `proximoVencimento`.

**Atualização sem polling:**
- **Temporizador local:** um `setTimeout` até o próximo `scheduled_for`, `not_after` ou `expires_at`. Move os itens entre as abas sem chamar o servidor. O servidor confere de novo no `abrir`.
- **Retorno à tela:** uma leitura, se a última tiver mais de 60 s.
- **Botão "Atualizar".**
- **Aba em segundo plano:** nenhuma requisição. Render e Neon não são acordados.

## 6. Migration 43 (aditiva) e compatibilidade

**`NotificationManualWhatsapp1795910400000`:**
- cria `notification_manual_attempts`, com o índice `(tenant_id, job_id, opened_at)`;
- o CHECK de status da tarefa passa a aceitar `MANUAL_CLAIMED` e `MANUAL_SENT`;
- cria a coluna `manual_attempt_id`, nula, com FK;
- cria o CHECK de coerência;
- cria o índice parcial `(tenant_id, scheduled_for)` para a central;
- entra em `required-migrations.ts`.

**API anterior com linhas `MANUAL_*` existentes:** `claim`, `reapontarConfirmacao`, `programarTarefas` (revive só `CANCELED`) e `marcarEntregue` não as leem nem escrevem.
- **Diferença aceita:** na API anterior, remarcar não invalida `MANUAL_CLAIMED`.
- A API nova recusa a declaração pela conferência e a tarefa expira.
- Isso é provado em teste.

**API nova:**
- `PENDENTES` inclui `MANUAL_CLAIMED`;
- reviver uma linha `CANCELED` limpa `manual_attempt_id`;
- o executor ignora `MANUAL_*`.

**Down:**
- recusa se houver tentativas ou linhas `MANUAL_*`, para preservar o registro;
- sem dados manuais, desfaz tudo.

## 7. Textos (wa.me)

- **Confirmação:** "Olá, {nome}! Seu agendamento com {estabelecimento} está confirmado para {data} às {hora}. Se precisar mudar, é só responder esta mensagem."
- **Véspera:** "Olá, {nome}! Lembrete: seu agendamento com {estabelecimento} é amanhã, {data}, às {hora}."
- **2 h:** "Olá, {nome}! Lembrete: seu agendamento com {estabelecimento} é hoje, às {hora}."

Os textos usam só o primeiro nome e não citam serviço, preço nem profissional.

**"Hoje" e "amanhã" (revisão de 15/12/2026):** os dois lembretes comparam a data do atendimento com a data em que o servidor conferiu a abertura (ou a reabertura), as duas no fuso do estabelecimento. A API devolve esse instante em `conferidoEm`; o relógio do aparelho não decide.
- Mesmo dia: "é hoje, às {hora}". Dia seguinte: "é amanhã, {data}, às {hora}". Outro dia: "é no dia {data}, às {hora}".
- Virada do dia: o lembrete de 2 horas de um atendimento às 00:30 fica disponível das 22:30 às 00:00 da véspera e diz "amanhã, {data}, às 00:30". Reaberto depois da meia-noite local, diz "hoje".
- O lembrete da véspera só abre entre 09:00 e 15:00 locais da véspera (prazo da política), então diz sempre "amanhã". "No dia" só aparece na demonstração, que adianta o horário de envio.
- Os textos do envio automático oficial (`notification-messages.ts`, etapa 1, desligado) ainda dizem "hoje" fixo no lembrete de 2 horas e "no {estabelecimento}". Ficam para a etapa do envio oficial, junto com os modelos da Meta.

## 8. Futuro: envio oficial

O caminho oficial reaproveita as mesmas linhas, a mesma política, a mesma conferência e o mesmo consentimento:
- o modo por estabelecimento (manual ou oficial) entra depois como configuração;
- o executor pula `MANUAL_*`;
- o provedor Meta, o comando da fila e as etapas 1 e 2 ficam intactos.

## Arquivos

**Backend:**
- `backend/src/notifications/`:
  - `manual-whatsapp.service.ts`, `.controller.ts`, `.dto.ts` e `manual-whatsapp-access.ts` (novos);
  - `manual-whatsapp-rules.ts` (novo), com as regras puras de tentativa, os grupos e a troca de telefone;
  - `notification-jobs.repository.ts`: `PENDENTES` e o revive.
- `notification-dispatcher.ts`: exporta `motivoParaNaoEnviar`.
- Módulo registrado em `app.module.ts`.
- Migration nova, mais `required-migrations.ts`.

**Web:**
- `src/lib/api/whatsapp-manual-api.ts` (novo);
- `src/lib/contato/whatsapp.ts`, com os textos;
- `src/lib/contato/central-de-mensagens.ts` (novo);
- `src/components/conta/central-de-mensagens.tsx` (novo), mais o botão em `src/app/conta/agendamentos/agenda-do-dia.tsx`.

**Docs:** `docs/plans/whatsapp-semiautomatico-etapa-3.md`, com "Estado e retomada".

**PRs:**
- API: `feat/whatsapp-semiautomatico-api`;
- web: `feat/whatsapp-semiautomatico-web`, empilhado no PR da API.

**Demonstração:** `AgendaCloud-operacoes/teste-whatsapp-semiautomatico`, com PG descartável com TLS, dados fictícios e tarefas em todos os grupos.

## Testes

**Unitários:**
- grupos e transições nos limites, inclusive horário de verão;
- expiração derivada;
- resposta tardia;
- troca de telefone;
- textos sem "no/na/do/da/pelo/pela";
- acesso.

**e2e HTTP:**
- 403 sem contato e para quem só tem a própria agenda;
- 404 para outro estabelecimento;
- corpo estrito;
- `code` de cada recusa.

**db-e2e (`test/whatsapp-manual-postgres.db-e2e-spec.ts`):**
- **Concorrência:** abertura simultânea de duas pessoas, e de duas abas da mesma pessoa (`EM_ENVIO_POR_VOCE` e `substituirTentativa` com id antigo recusado).
- **Abandono:** reserva expirada pelo relógio injetado, seguida do alerta `ABERTA_ANTES_SEM_CONFIRMACAO` e da abertura com ciência.
- **Respostas tardias:**
  - "Sim" de aba antiga depois de uma tentativa nova da mesma pessoa vira `LATE_DECLARED_SENT`, sem mudar a vigente;
  - "Ainda não" de tentativa antiga não libera a vigente.
- **Retirada de autorização:** entre listar e abrir, e entre abrir e declarar.
- **Troca de telefone** entre abrir e declarar, com o número novo autorizado e não autorizado.
- **Remarcação e cancelamento** com tarefa reservada.
- **Vencimento.**
- **Equivalência** de 8 e 9 dígitos.
- **Isolamento** entre estabelecimentos.
- **Executor** ignora `MANUAL_*`.

**Compatibilidade:**
- linhas `MANUAL_*` com as funções da versão anterior;
- down recusa com dados manuais;
- workflow de migration.

**Navegador:**
- selo, 4 abas, abrir (sem seguir o link) e "Sim"/"Ainda não";
- retorno do celular simulado por recarga da página com tentativa em aberto;
- duas abas da mesma conta;
- alerta de expirada;
- temporizador com relógio falso;
- contagem da reserva sem chamada à central e "Reabrir WhatsApp" (inclusive depois de recarregar);
- 4 temas a 320, 360, 390 e 430 px e no computador.

**CI verde** nos heads finais.

## Impacto e consumo

- **Migration:** uma, aditiva: 1 tabela nova, 1 coluna nula, CHECKs e 2 índices. Não regrava dados.
- **Complexidade:** média para alta.
  - A parte delicada é a máquina de tentativas (vigente, tardia e telefone).
  - Ela fica em regras puras testadas e numa transação curta por ação.
  - Estimativa: 2 PRs.
- **Recursos:**
  - Requisições só por ação humana.
  - Zero requisições em segundo plano e nenhum job no servidor.
  - Uma consulta indexada por abertura da central.
  - Custo R$ 0.

## Fora desta etapa

- Webhook, "SAIR" global e envio oficial.
- Push para a equipe.
- Envio em lote.
- Acesso de quem só tem a própria agenda.

## Estado e retomada

**Plano aprovado em 14/12/2026**, depois de duas rodadas de ajustes do usuário:
- reserva por tentativa;
- validação antes do link;
- central com 4 grupos;
- atualização sem polling;
- sem `pagehide`;
- alerta de reserva expirada;
- telefone trocado.

O usuário autorizou implementar, testar, fazer commits, push e abrir os 2 PRs. Sem merge, deploy, piloto, migration real, contratação ou mensagem real.

**PR 1 (API)**, branch `feat/whatsapp-semiautomatico-api`, worktree `C:/wt/semiauto`:
- migration 43 (`NotificationManualWhatsapp1795910400000`);
- `manual-whatsapp-rules.ts`, `manual-whatsapp.service.ts`, controller, DTO, acesso e módulo;
- `tiposAtuaisDosNumeros` e `mesmoNumero` em `whatsapp-consent-rules.ts`;
- `PENDENTES` inclui `MANUAL_CLAIMED`;
- reapontar e reviver limpam a tentativa.

**Testes do PR 1:**
- unitários: regras (24), acesso (6), migration (5), e a impressão de acesso registrada;
- e2e HTTP: 4;
- `test/whatsapp-manual-postgres.db-e2e-spec.ts`: 13;
- isolamento, prontidão (43), consentimento, notificações, Meta e listas de migrations: 9 arquivos, 91 testes, num PostgreSQL 18 descartável com TLS (cluster da demonstração da etapa 2, porta 55460, banco `teste_manual`).

**PR 1 aberto:** #207, para `integration/nestjs-typeorm-frontend`.
- A primeira rodada do CI falhou em dois testes antigos, corrigidos em 63311f0:
  - a contagem de tabelas do teste da migration (75 para 76);
  - a ordem dos eventos no db-e2e de consentimento, que ordenava o id como texto.
- Na segunda rodada, o workflow da migration passou.

**PR 2 (web):** #208, empilhado no #207 (branch `feat/whatsapp-semiautomatico-web`, que recebeu o #207 por merge, sem force push). O CI roda por `workflow_dispatch`.
- `src/lib/api/whatsapp-manual-api.ts` e `src/lib/contato/central-de-mensagens.ts` (regras puras), com testes.
- Os três textos em `src/lib/contato/whatsapp.ts` (`mensagemManual`).
- O componente `src/components/conta/central-de-mensagens.tsx` (e o item), com o botão Mensagens em `src/app/conta/agendamentos/page.tsx`, logo abaixo das abas da Agenda, na lista e no calendário.
- O teste de navegador `tests/browser/whatsapp-semiautomatico-flow.spec.ts` (`npm run test:browser:whatsapp-semiautomatico`, com passo próprio no CI). Passou localmente.

**Barra inferior sobre os painéis (corrigida no PR #209, separado):**
- Causa: o painel era desenhado dentro de `PaginaConta`, cujo `space-y-6` dá 24 px de margem a quem não é o último filho. O fundo `fixed inset-0` ficava 24 px mais curto e a barra aparecia por baixo.
- Correção: `NoTopoDaPagina` (portal no `<body>`) em `PainelLateral` e `Modal`, com guarda `src/components/ui/camadas-no-topo.test.ts` e checagem de navegador em estoque ("Arquivar") e "Novo agendamento".
- Nova reserva não reproduziu em Chromium nem WebKit (lá o painel é o último filho). O usuário confirmou em 15/12/2026 que não viu o problema: era só uma observação do relatório anterior. Fica registrado como não reproduzido.
- O #208 tirou a folga no fim da lista e depende do #209: **mesclar o #209 antes**.

**Refinamentos pedidos pelo usuário em 15/12/2026** (commit df1a0d9, no #208), com as escolhas dele:
- Ícone do WhatsApp (Simple Icons, CC0) no verde discreto `--color-whatsapp`, definido nos 4 temas. Aparece no botão Mensagens, no aviso e nos botões de abrir, que ficam contornados; o laranja fica em "Sim, enviei".
- Selos neutros do tipo: Confirmação, Lembrete de amanhã, Lembrete de 2 horas.
- Contagem da reserva ("Reserva termina em 4:32"), de segundo em segundo, só no navegador e corrigida pelo desvio do relógio. Vale para reserva sua e de outra pessoa.
- "Reabrir WhatsApp" em toda mensagem já aberta (reserva vigente ou alerta de abertura anterior). A confirmação vira "Verifiquei, reabrir WhatsApp". Na revisão final, o "Reabrir" passou a pedir sempre ao servidor (`POST .../reabrir`, seção 2), mesmo na aba que abriu.
- Aviso curto "O envio é manual. Confirme aqui após enviar pelo WhatsApp.", com a explicação em "Por que confirmar?" (`<details>`).
- Os refinamentos visuais não mudaram regra do servidor; o `reabrir` da revisão final é rota nova do #207.
- Conferido na demonstração: 4 temas, 320 a 430 px e computador. As 36 medições deram fundo cobrindo a tela, no `<body>`, sem barra por baixo e sem rolagem lateral.

**Revisão final pedida pelo usuário em 15/12/2026, antes dos merges:**
- Reabrir com validação completa no servidor (seção 2): commit 0bc6c09 no #207 e e1327ac no #208.
  - db-e2e novo: entre abrir e reabrir, retirada da autorização, cancelamento, remarcação, troca de telefone, permissão negada e declaração tardia de outra pessoa; mais a mesma tentativa sem gravar nada, tentativa alheia (404), segunda aba, vencida, substituída e liberada.
  - Navegador: o "Reabrir" devolve a mesma tentativa e o mesmo vencimento (conferido no banco), a contagem não volta a 5:00, recarregar não cria tentativa, a segunda aba reaproveita a tentativa e é recusada depois do "Sim" da primeira, e a reserva vencida mostra "Esta abertura já terminou".
  - Isso também resolveu a falha do CI do #208 em 54af8cf: o "Reabrir" depois de recarregar usava `substituirTentativa`, e a tentativa substituída sem resposta disparava o aviso de abertura anterior na abertura seguinte.
- Ordenação dos ids: o problema existia só no teste. Lá, `ORDER BY id` pegava o apelido `id::text` e ordenava como texto; a produção (`whatsapp-consent-rules.ts`) ordena por `occurred_at`, tipo do evento e `e.id` bigint. Uma busca nos SQL do backend achou só `portal-directory.ts` ordenando por apelido convertido em texto (`billing_cycle::text`), sem efeito: enum para texto é 1 para 1 e a ordem só agrupa.
- #209 revisado: com o desenho no `<body>`, foco, Escape e rolagem passaram para um hook comum (`src/components/ui/camada-modal.ts`, commit 7d9994a).
  - Foco entra na camada (ou fica no campo com `autoFocus`), Tab circula dentro e volta a quem abriu. Antes, o `Modal` não cuidava do foco.
  - Escape fecha só a camada de cima. Antes, uma janela sobre um painel fechava os dois.
  - A rolagem do fundo fica travada enquanto houver camada aberta. Antes, fechar a janela destravava o fundo com o painel ainda aberto.
  - Hoje nenhuma tela abre janela sobre painel. O empilhamento foi conferido numa página temporária (não enviada): 45 verificações em Chromium 1280 e 320 px e WebKit (iPhone 13), com Esc, Cancelar, X, Sim e o X do painel.
  - Suítes de navegador de estoque e da agenda passaram localmente, com foco, Tab, Esc, X e rolagem conferidos.

**Demonstração:** `AgendaCloud-operacoes/teste-whatsapp-semiautomatico`.
- Endereço `http://127.0.0.7:3710`, API na porta 3711.
- Banco `teste_semiauto` no PostgreSQL da demonstração da etapa 2 (porta 55460).
- Build da worktree `C:/wt/semiauto-demo`, destacada em `efea594` (head final do #208, árvore igual à da integração em `f0ddfc7`). Recriada em 15/12/2026 com dados novos.
- Roteiro em `LEIA-ME.txt`.

**"Hoje" e "amanhã" (15/12/2026, antes dos merges):** o lembrete de 2 horas dizia "hoje" fixo, errado para atendimento entre 00:00 e 01:59 (o lembrete sai entre 22:00 e 23:59 da véspera). Corrigido (seção 7):
- `a15fdbd` no #207: `abrir` e `reabrir` devolvem `conferidoEm`;
- `88d64a6` no #208: o texto compara as datas no fuso do estabelecimento.

**Merges (15/12/2026, autorizados pelo usuário depois da revisão visual):** merge commits, branches preservadas e nada publicado. Auto-Deploy continua desligado nos dois serviços.
- #209: head `7d9994a`, mesclado como `b8017a3`.
- #207: atualizado com a integração por merge (`58a55e7`), com CI verde nos dois workflows, e mesclado como `1a0e99b`.
- #208: recebeu o #207 novo por merge (`efea594`), com CI verde por `workflow_dispatch`. Foi redirecionado para a integração e mesclado como `f0ddfc7`; a árvore é idêntica à do head testado.

**Publicação (15/12/2026):** roteiro aprovado com as decisões P1 a P3 (#210, mesclado como `11b5a75`). Kit `publicacao-whatsapp` construído e ensaiado só com dados fictícios (`ENSAIO: APROVADO`), em PR próprio.

**Próximo passo:** autorização do responsável para as etapas 1 a 4 do roteiro `docs/runbooks/publicacao-whatsapp.md` (versões, backup real, restauração e ensaio na cópia) e, depois, para as etapas 5 a 7 no horário decidido (P2). Sem deploy, backup real, piloto, migration real, Meta ou mensagem real antes disso.

**Só neste computador:**
- as worktrees `C:/wt/semiauto` (#208), `C:/wt/semiauto-api` (#207), `C:/wt/semiauto-demo` e `C:/wt/paineis` (#209). `semiauto-api` e `paineis` usam `node_modules` em junção para `C:/wt/semiauto`. O build do Next (Turbopack) recusa a junção, por isso os builds web do #209 e da demonstração rodam em `semiauto-demo`, que tem `node_modules` próprio;
- os bancos descartáveis `teste_suites`, `teste_reabrir`, `teste_paineis` e `teste_semiauto`;
- a pasta da demonstração.
