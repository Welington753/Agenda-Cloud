# WhatsApp oficial — etapa 1: comando da fila e provedor da Cloud API

**Situação:** implementado na branch `feat/whatsapp-cloud-api-etapa-1`, com o
envio **desligado** por padrão. Não há número conectado, template criado,
agendador configurado nem mensagem enviada. Nada foi publicado.

Base reaproveitada: o Lote E de
[agendamento-publico-e-notificacoes.md](agendamento-publico-e-notificacoes.md),
ou seja, a política, o agendador na transação da reserva, a fila
`notification_jobs` e o executor. Esta etapa não muda quantidade, horários
nem textos das mensagens. Não há migration.

## 1. O que esta etapa entrega

- **Comando avulso da fila:** `backend/src/notifications/executar-fila.ts`,
  compilado em `dist/notifications/executar-fila.js` e chamado por
  `npm run notifications:run-queue -- [--max-mensagens N] [--tempo-maximo-s N]`.
  Cada execução termina sozinha. Um agendador externo vai chamá-lo, mas
  ainda não está configurado.
- **Provedor da Cloud API da Meta:**
  `backend/src/notifications/whatsapp-meta-provider.ts`, com a
  configuração validada em `whatsapp-config.ts`.
- **Ajustes no executor** (`notification-dispatcher.ts`) e no repositório
  (`notification-jobs.repository.ts`):
  - a concessão de cada tarefa é conferida antes do envio;
  - o que o executor reservou e não começou volta à fila;
  - o lote é interrompido ou pausado conforme a resposta da Meta;
  - a exceção do provedor nunca vai para o banco.
- **O provedor simulado foi para `notifications/testing/`.** O
  `tsconfig.build.json` não compila essa pasta, então nenhum caminho de
  produção consegue instanciá-lo nem marcar uma mensagem real como aceita
  ou entregue.

## 2. Contratos oficiais (documentação da Meta, lida em 10/12/2026)

Páginas lidas:
- [Messages](https://developers.facebook.com/docs/whatsapp/cloud-api/reference/messages/)
- [Send messages](https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages)
- [Templates](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview)
- [Error codes](https://developers.facebook.com/documentation/business-messaging/whatsapp/support/error-codes)
- [Status webhook](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/status)
- [About the platform](https://developers.facebook.com/documentation/business-messaging/whatsapp/about-the-platform)
- [Time-to-live](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/time-to-live)
- [Graph API changelog](https://developers.facebook.com/docs/graph-api/changelog)

O que elas dizem:

- **Envio:** `POST https://graph.facebook.com/v27.0/{PHONE_NUMBER_ID}/messages`
  com `Authorization: Bearer`.
  - Corpo: `messaging_product: "whatsapp"`, `recipient_type: "individual"`,
    `to`, `type: "template"`, `template.name`, `template.language.code` e
    `components[{type: "body", parameters[{type: "text", parameter_name, text}]}]`.
  - A v27.0 aparece nos exemplos atuais do WhatsApp e no changelog da Graph,
    desde 04/11/2026. A versão é fixada por variável obrigatória.
- **Resposta de sucesso:** traz `messages[0].id`. A documentação diz que a
  resposta "only indicates that the API successfully accepted your request —
  it does not indicate successful delivery". `message_status` (`accepted`,
  `held_for_quality_assessment`, `paused`) só vem para template sob
  *pacing*.
- **Idempotência:** nenhuma chave de idempotência documentada para o envio.
  Por isso o provedor é `idempotente = false`.
- **`biz_opaque_callback_data`:** campo de até 512 caracteres que volta no
  webhook de status. Leva o id da tarefa (`notification_jobs.id`).
- **Formato do erro:** `{error: {message, type, code, error_data.details, fbtrace_id}}`.
  - `error_subcode` está obsoleto.
  - Não há mapeamento oficial de HTTP status para os erros da Cloud API.
- **Síncrono ou assíncrono:** os erros chegam "either synchronously as a
  Graph API response, asynchronously via Webhook, or sometimes through both
  methods", sem lista de quais. Esta etapa trata só a recusa **síncrona**,
  isto é, a resposta do `POST`. Falha depois de aceita (status `failed` no
  webhook) fica para a etapa do webhook: até lá, a tarefa continua `SENT`.
- **Limites:**
  - 80 mensagens por segundo por número;
  - 1 mensagem a cada 6 s para o mesmo usuário (código 131056);
  - 200 requisições por hora por app e conta, por padrão (5000 com número
    registrado).
- **TTL:** o template *utility* tem TTL padrão de **30 dias**, configurável
  entre 30 s e 12 h (`message_send_ttl_seconds`). Ver as pendências na
  seção 8.

## 3. Decisões do usuário

Foram tomadas no questionário de 10/12/2026 e ajustadas na revisão do plano
no mesmo dia. Não existe aprovação anterior a essa data.

1. **Parâmetros nomeados:** `nome`, `estabelecimento`, `data`, `hora`. O
   lembrete de 2 h usa só `nome`, `estabelecimento` e `hora`. A lista de
   cada modelo fica em `PARAMETROS_DO_MODELO`
   (`notification-messages.ts`), ao lado dos textos.
2. **Recusa que não é do destinatário:** conta, token, permissão, template,
   pagamento ou código que ninguém classificou. O lote é interrompido, a
   tarefa volta à fila **sem gastar tentativa** e as reservas não iniciadas
   são devolvidas. Resultado ambíguo vira `UNCERTAIN`, sem reenvio
   automático.
3. **Limites:**
   - padrão de 50 mensagens e 120 s;
   - teto de 200 mensagens (o limite padrão de 200 requisições por hora do
     app) e de 180 s;
   - piso de 60 s, porque abaixo disso nenhum envio caberia (20 s de
     chamada mais 30 s de gravação).
4. **Versão da API:** `v27.0`, fixada em variável obrigatória.
5. **`SENT` significa "aceita pela Meta", não entregue.** Mensagem retida
   ou pausada também vira `SENT`, com o motivo (`RETIDA_PELA_META`,
   `PAUSADA_PELA_META`) e o `provider_message_id` preservados para a
   reconciliação futura. Nunca é apresentada como entregue e nunca é
   reenviada automaticamente. `DELIVERED` continua exclusivo do retorno de
   entrega (`registrarEntrega`, webhook futuro).

## 4. Configuração (`whatsapp-config.ts`)

**`WHATSAPP_SEND_ENABLED`:** ausente ou `"false"` significa desligado, e
**nenhuma outra variável é lida**, nem a do banco. Só `"true"` liga.
Qualquer outro valor (`"1"`, `"yes"`, `"TRUE"`, `""`) é inválido.

Com o envio ligado, estas variáveis são obrigatórias:

| Variável | Regra |
|---|---|
| `DATABASE_URL` | `postgres(ql)://`, sem desligar a verificação TLS (mesma regra da API) |
| `WHATSAPP_GRAPH_API_VERSION` | `vNN.0` (hoje `v27.0`) |
| `WHATSAPP_PHONE_NUMBER_ID` | só dígitos |
| `WHATSAPP_ACCESS_TOKEN` | sem espaços, tamanho mínimo |
| `WHATSAPP_TEMPLATE_CONFIRMATION`, `WHATSAPP_TEMPLATE_REMINDER_DAY_BEFORE`, `WHATSAPP_TEMPLATE_REMINDER_2H` | nome de template (`a-z0-9_`) |

Variáveis opcionais:
- `WHATSAPP_TEMPLATE_LANGUAGE`: padrão `pt_BR`.
- `WHATSAPP_HTTP_TIMEOUT_MS`: padrão 10000, de 1000 a 20000.
- `WHATSAPP_API_BASE_URL`: **só para o servidor falso dos testes**. Aceita
  apenas `http://127.0.0.1:<porta>` ou `http://localhost:<porta>` e é
  proibida em production.

Não existe opção de provedor simulado. Os erros citam só o nome do campo,
nunca o valor.

## 5. Classificação da resposta (`classificarRespostaDaMeta`)

| Situação | Resultado |
|---|---|
| 2xx com `messages[0].id` | `aceita`, que vira `SENT`. Retida, pausada ou com status desconhecido leva motivo |
| 2xx sem id utilizável; 5xx sem corpo de erro da Meta; tempo esgotado; conexão caída depois do pedido; erro de rede desconhecido | `incerta`, que vira `UNCERTAIN` sem reenvio |
| Falha antes de conectar (`ECONNREFUSED`, `ENOTFOUND`, `EAI_AGAIN`) | recusa temporária: comprovadamente não saiu |
| 2, 131000, 131016, 133004 (texto oficial: temporário ou "Try again") | recusa temporária (espera de 1, 5, 30 e 120 min) |
| 4, 80007, 130429 (limite da conta ou do app) | recusa temporária **e o lote pausa** |
| 131056 (limite por destinatário) | recusa temporária, sem pausar |
| 130403, 131050 ("Do not retry"), 131049 (esperar 24 h), 131026, 131021 | recusa definitiva do destinatário: `FAILED` só dessa tarefa |
| Qualquer outro código da Meta, inclusive desconhecido; 4xx sem corpo da Graph API; 3xx | `interromper`: a tarefa volta à fila sem gastar tentativa e o lote para |

- Redirecionamento nunca é seguido (`redirect: 'manual'`): o token não
  viaja para outro destino.
- `last_error` e a saída do comando levam só códigos (`META_<código>`,
  `HTTP_<status>`, `REDE_<código>`, `TEMPO_ESGOTADO`). Nunca a `message` ou
  os `details` da Meta, nem telefone, texto ou token.

## 6. Comando avulso (`executar-fila-lib.ts`)

- **Desligado:** imprime `{"envio":"desligado"}` e sai com 0, **sem abrir
  conexão com o banco**, sem chamar a Meta e sem tocar em tarefa.
- **Limites:** lotes de até 10 tarefas, até atingir o limite de mensagens,
  acabar o tempo, esvaziar a fila, interromper, pausar ou receber um sinal.
- **Antes de cada envio, duas conferências:**
  1. O envio inteiro (timeout HTTP mais 30 s de margem para gravar) precisa
     caber no tempo restante do comando.
  2. A concessão **daquela tarefa** (`locked_until`) precisa comportar o
     mesmo intervalo. A condição também está no `UPDATE` que grava
     `SENDING`.
- **Devolução:** o que foi reservado e não começou volta a `SCHEDULED` e
  recupera a tentativa. Só linhas `PROCESSING` com `locked_by` deste
  executor são devolvidas; nunca linha de outro executor nem `SENDING`.
- **`SIGTERM` e `SIGINT`:** terminam a tarefa em andamento, devolvem o resto
  e fecham a conexão.
- **Códigos de saída:**

| Código | Significado |
|---|---|
| 0 | normal, ou envio desligado |
| 1 | erro inesperado; só a classe e o código, nunca a mensagem |
| 2 | configuração ou argumento inválido, sem conectar |
| 3 | lote interrompido por recusa explícita |
| 4 | lote pausado por limite da Meta |

- **Saída:** uma linha JSON só com contagens e `{código: quantidade}`.

## 7. Testes

**Unitários** (`backend/src/notifications/*.spec.ts`):
- configuração, inclusive a prova de que nenhuma outra variável é lida com
  o envio desligado;
- provedor contra um servidor HTTP falso em `127.0.0.1`
  (`testing/servidor-meta-falso.ts`);
- classificação das respostas;
- argumentos, orquestração e comando;
- mensagens: os textos não mudaram e cada modelo declara exatamente os
  parâmetros que o seu texto usa.

**Banco** (`backend/test/whatsapp-meta-postgres.db-e2e-spec.ts`): provedor
real contra o servidor falso e PostgreSQL descartável com TLS. Cobre:
- consentimento (sem autorização e `OPT_OUT` mais recente);
- cancelamento, remarcação (a confirmação pendente fala do horário novo) e
  expiração;
- isolamento entre estabelecimentos;
- tempo esgotado (`UNCERTAIN`, sem reenvio na execução seguinte);
- 190, código desconhecido e 404, que interrompem sem nenhuma `FAILED`;
- 130429, que pausa;
- 131026, que é `FAILED` só da tarefa;
- mensagem retida (`SENT` com motivo, nunca entregue);
- `SENDING` abandonado (`UNCERTAIN`);
- lote lento com concessão curta: nenhum envio sem caber na concessão, e
  devolução só das próprias reservas, com o outro executor intocado;
- dois executores simultâneos e lentos;
- **o comando compilado num processo separado:**
  - desligado, ausente ou `"false"` com o banco numa porta fechada: tabela
    idêntica e 0 pedidos;
  - códigos 0, 2, 3 e 4;
  - varredura da saída atrás de telefone, nome, texto, token e senha do
    banco.

O comando é compilado só com o próprio grafo, por `tsconfig.fila-e2e.json`,
para `backend/dist-fila-e2e/` (ignorado pelo git). A pasta `testing/` fica
de fora, como no build de produção.

**Como rodar** (de `backend/`, com o banco descartável já migrado):

```bash
npx vitest run src/notifications
DB_E2E_DIRECT_URL=... NODE_EXTRA_CA_CERTS=... npx vitest run --config ./vitest.config.db-e2e.ts test/whatsapp-meta-postgres.db-e2e-spec.ts test/notifications-postgres.db-e2e-spec.ts
```

## 8. O que falta antes de envios reais

Cada item precisa de aprovação própria.

1. **Meta:**
   - verificação da empresa, conta do WhatsApp Business, número registrado
     e forma de pagamento;
   - token permanente de usuário do sistema e segredo do app;
   - 3 templates *utility* em `pt_BR` aprovados, com os parâmetros
     nomeados da seção 3 e **`message_send_ttl_seconds` curto**: o padrão de
     30 dias permitiria entrega depois do atendimento;
   - preço em BRL a confirmar na tabela oficial.
2. **Consentimento** (plano em
   [whatsapp-oficial-etapa-2-consentimento.md](whatsapp-oficial-etapa-2-consentimento.md)):
   - agendamento público: caixa explícita;
   - balcão: o responsável registra o aceite, com origem e autor, em
     `whatsapp_consent_events`;
   - saída por "SAIR" ou link;
   - aviso da LGPD;
   - situação visível na ficha do cliente.
   - Hoje nenhum cliente tem autorização, então tudo terminaria `SKIPPED`.
3. **Webhook:**
   - verificação do endereço (`hub.mode`, `hub.verify_token`,
     `hub.challenge`);
   - assinatura HMAC-SHA256 em `X-Hub-Signature-256`, calculada sobre o
     corpo cru com o segredo do app;
   - status só avança (sent, delivered, read), sem regredir;
   - `failed` depois de aceita exige estado novo, ou seja, migration;
   - deduplicação, porque a Meta repete por até 7 dias;
   - reconciliação de `UNCERTAIN` por `biz_opaque_callback_data`, e de
     retidas ou pausadas pelo `provider_message_id`;
   - "SAIR" vira evento `OPT_OUT`.
4. **Habilitação por estabelecimento:** recurso do plano ou exceção por
   estabelecimento (`commercial-gate`), limite mensal, quem paga e ativação
   explícita pelo dono. Sem isso, ligar o envio alcançaria qualquer
   estabelecimento com consentimento registrado.
5. **Agendador:** Render Cron Job ou GitHub Actions; frequência compatível
   com o orçamento do Neon e com o limite de requisições do app; segredos;
   alerta nos códigos de saída 1, 3 e 4.
6. **Operação:** roteiro para revisar `UNCERTAIN` e tarefas interrompidas,
   troca de token, chave para desligar tudo e reação a template pausado.
7. **Ativação:**
   - antes de ligar, avaliar a fila existente no piloto. O destino de cada
     tarefa (`SKIPPED`, `CANCELED` ou envio) depende do prazo, do
     consentimento e do estado da reserva no momento da execução;
   - depois, teste com um número interno e publicação pelo roteiro.

## Estado e retomada

**Feito (10/12/2026, PC do trabalho)**

- Branch `feat/whatsapp-cloud-api-etapa-1`, criada a partir de
  `integration/nestjs-typeorm-frontend` em `75c8dda`.
- Código, testes e documentação acima.
- **Testes locais** contra PostgreSQL 17.12 descartável com TLS
  (`sslmode=verify-full`, certificado autoassinado confiado por
  `NODE_EXTRA_CA_CERTS`, porta 55451, no scratchpad da sessão, migrations
  compiladas aplicadas):
  - unitários do backend (2716) e e2e HTTP (229);
  - db-e2e completo num banco novo: 763 aprovados, 1 ignorado (já
    ignorado antes), inclusive o de notificações e o novo do WhatsApp;
  - lint e os dois typechecks.

- PR #201 para `integration/nestjs-typeorm-frontend`. CI verde em
  `1320875` (frontend auth, Lote 6B.2 e backup agendado); o head final,
  só com esta atualização de documentação, repete o CI.

- CI verde também no head final `bc2598d`.
- **Revisão final e merge (11/12/2026):** revisão contra este plano sem
  defeito. Mesclado com autorização do usuário em
  `integration/nestjs-typeorm-frontend` como `bc7103f`. Árvore idêntica a
  `bc2598d`; branch preservada. **Não publicado.**
  - Observações sem bloqueio, para as próximas etapas:
    - o comando importa `database/runtime-data-source.ts`, que lê
      `DATABASE_URL` ao carregar e constrói um `DataSource` sem conectar.
      Com o envio desligado, `lerConfiguracaoDoWhatsapp` não lê a variável,
      e o teste do processo compilado comprova que não há conexão nem
      alteração da fila;
    - `NODE_ENV` ausente vale `development`, como na API. O serviço do
      agendador precisa de `NODE_ENV=production` para recusar
      `WHATSAPP_API_BASE_URL`, que já só aceita `127.0.0.1` ou `localhost`;
    - o resumo conta `aceitas` mesmo quando a gravação de `SENT` não
      encontra mais a linha. Isso só acontece com a concessão vencida,
      impossível dentro dos limites do comando, e afeta só a contagem;
    - pelo plano aprovado (seção 5), limite da conta (4, 80007, 130429) e
      falha antes de conectar gastam a tentativa da tarefa atingida. As
      demais tarefas voltam sem gastar.

**Não feito (fora do escopo):** número, templates, agendador, envio real e
publicação.

**Próximo passo:** decidir a ordem das pendências da seção 8. O plano do
consentimento está em
[whatsapp-oficial-etapa-2-consentimento.md](whatsapp-oficial-etapa-2-consentimento.md).

**Só neste computador:** o cluster PostgreSQL descartável do scratchpad. É
apagável; recriar conforme `CLAUDE.md` (seção Bancos).
