# WhatsApp oficial — etapa 2: consentimento e retirada

**Situação:** plano, aguardando aprovação. Nada implementado. O envio
continua **desligado** (etapa 1, PR #201, mesclado em `bc7103f`). Esta
etapa não liga o envio, não conecta número e não muda horários, quantidade
nem textos das mensagens.

Base:
- etapa 1: [whatsapp-oficial-etapa-1.md](whatsapp-oficial-etapa-1.md),
  seção 8, item 2;
- Lote E: [agendamento-publico-e-notificacoes.md](agendamento-publico-e-notificacoes.md).

## 1. O que já existe e será reaproveitado

| Peça | Onde | Uso nesta etapa |
|---|---|---|
| `whatsapp_consent_events` (só INSERT; gatilho recusa UPDATE) | migration `1794268800000-ConsumerIdentity` | Única gravação de aceite e retirada. |
| `whatsapp_consent_current(tenant, telefone)` | mesma migration | Decisão de envio: evento mais recente do NÚMERO no estabelecimento; no empate, `OPT_OUT`; sem evento, não envia. Não muda. |
| Conferência no envio | `notification-dispatcher.ts` (`motivoParaNaoEnviar`) | Já lê a preferência na hora do envio, para o telefone ATUAL do cadastro. |
| Trava do telefone | `travarTelefoneDoCliente` (`consumer-rules.ts`), usada pelo cadastro, pela edição e pelo agendamento público | Serializa as gravações de preferência do mesmo número. |
| Chave do pedido público e `payloadHash` | `public-booking.service.ts` | Idempotência do aceite dado no formulário. |
| `consumers.whatsapp_opt_in_at`, `_source`, `whatsapp_opt_out_at` | `consumers` | **Congeladas** para o retorno à API anterior. Não são lidas nem escritas. |

Colunas de `whatsapp_consent_events` usadas:
- `tenant_id`, `whatsapp_normalized`, `kind` (`OPT_IN`/`OPT_OUT`);
- `source` (até 40 caracteres);
- `occurred_at`;
- `consumer_id` (cadastro de onde veio o registro);
- `recorded_by_user_id` (nulo no público).

**Não há migration.** Valores novos de `source` cabem na coluna atual, que
não tem CHECK.

## 2. Regras da Meta (página oficial "Get opt-in", lida em 11/12/2026)

- O aceite é obrigatório antes de mandar mensagem.
- O texto precisa dizer claramente que a pessoa aceita receber comunicação
  da empresa, e **com o nome da empresa**.
- Não precisa citar "WhatsApp", desde que cumpra a lei local. Aqui ele cita,
  por clareza.
- Canais aceitos: site, telefone, pessoalmente ou em papel, entre outros.
- O aceite é dado a uma empresa determinada. A página recomenda separar o
  aceite por categoria de mensagem.
- É preciso explicar como parar de receber e atender o pedido.
- A página não trata caixa pré-marcada, guarda de registros nem aceite dado
  a uma plataforma que atende várias empresas. Aqui a caixa nunca vem
  marcada, e o registro fica em `whatsapp_consent_events`.

A LGPD (base legal, papéis de controlador e operador, política de
privacidade) precisa de revisão do responsável. Este plano não decide isso
(item D9).

## 3. Escopo do aceite e da retirada

**Por número e por estabelecimento.** É o que `whatsapp_consent_current`
já faz:
- o aceite no estabelecimento A não autoriza o B;
- a retirada no A não muda o B;
- nenhuma tela de um estabelecimento mostra a preferência de outro
  (isolamento por `tenant_id`, como todo SQL).

**Mensagens que o aceite cobre:** só as três atuais, isto é, confirmação,
lembrete da véspera e lembrete de 2 h, deste e dos próximos agendamentos no
estabelecimento. Marketing exigiria aceite separado.

**Mesmo número em vários cadastros do estabelecimento** (`outraPessoa`):
- a preferência é do número, então vale para todos os cadastros com ele;
- a ficha avisa: "Vale para os N cadastros com este número";
- o registro grava o `consumer_id` de onde foi feito, para auditoria.

**Número remetente compartilhado:** no piloto, um único número do Agenda
Cloud envia para todos os estabelecimentos. Isso pesa na retirada por
"SAIR" (seção 8).

## 4. Aceite no agendamento público (`/agendar/[slug]`)

**Tela:**
- Caixa **desmarcada**, opcional, abaixo do WhatsApp. Texto proposto:
  > Quero receber pelo WhatsApp a confirmação e os lembretes deste e dos
  > próximos agendamentos no {nome do estabelecimento}. Posso pedir para
  > parar quando quiser.
- O pedido funciona igual sem marcar.
- Regra de tela em `src/lib/agendamento-publico/fluxo-publico.ts`, com
  teste ao lado.

**Contrato** (`public-booking.dto.ts`):
- Campo opcional `aceitaWhatsapp: boolean`.
- O corpo continua estrito.
- O campo é opcional para a API nova aceitar o web antigo. O web novo só
  pode ser publicado **depois** da API, porque a API antiga recusa campo
  desconhecido.

**Gravação**, na mesma transação do pedido e sob a trava do telefone que o
pedido já toma:
- `aceitaWhatsapp: true` grava `OPT_IN`, com:
  - `source = 'AGENDAMENTO_PUBLICO'`;
  - `occurred_at` = instante do servidor;
  - `consumer_id` do cliente encontrado ou criado;
  - `recorded_by_user_id` nulo.
- Desmarcado não grava nada. Um formulário anônimo **nunca grava
  `OPT_OUT`**: senão qualquer pessoa poderia silenciar o número de outra.
- Se o evento atual do número no estabelecimento já é `OPT_IN`, não grava
  outro.
- Se o evento atual é `OPT_OUT`, não grava (decisão D2). O formulário
  anônimo não desfaz uma retirada.
- A resposta continua **igual** em todos os casos (cliente novo ou antigo,
  já autorizado, já retirado). Ela nunca revela a preferência existente.

**Idempotência:**
- O pedido repetido com a mesma chave devolve o mesmo pedido sem passar de
  novo pela gravação. Assim, o evento nunca se repete.
- `aceitaWhatsapp` entra no `payloadHash` **só quando é `true`**: chave
  igual com escolha diferente dá o 409 de chave reutilizada.
- Chaves enviadas antes da publicação (sem o campo) continuam valendo,
  porque o hash sem o campo é o mesmo de hoje.

**Risco aceito:** o formulário é anônimo e o telefone não é verificado.
Alguém pode marcar a caixa com o número de outra pessoa. O que limita o
efeito:
- pedido público nasce `PENDING`, e só reserva `CONFIRMED` gera mensagem.
  Quem confirma é o estabelecimento;
- limites atuais: 3 pedidos por telefone em 24 h e 2 pendentes;
- a retirada vence sempre: o público nunca desfaz um `OPT_OUT`;
- "SAIR" na etapa do webhook.

Alternativa mais restritiva: gravar o aceite só quando o estabelecimento
confirma (decisão D1). Ela exige guardar a escolha no pedido, ou seja, uma
migration em `public_booking_requests`.

## 5. Registro pelo responsável (ficha do cliente)

**Rotas** (`backend/src/consumers/`; serviço novo
`consumer-whatsapp-consent.service.ts`, DTO zod estrito):
- `GET /tenants/:tenantId/consumers/:consumerId/whatsapp-consent`
- `POST /tenants/:tenantId/consumers/:consumerId/whatsapp-consent`

**Resposta do GET:**
- `situacao`: `AUTORIZADO`, `RETIRADO` ou `SEM_REGISTRO`;
- `desde` e `origem` do evento atual;
- se foi registrado por alguém da equipe, o nome de quem registrou;
- `cadastrosComOMesmoNumero`;
- `updatedAt` do cadastro;
- nunca o telefone de novo, nem dado de outro estabelecimento.

**Corpo do POST:**
- `tipo`: `OPT_IN` ou `OPT_OUT`;
- `canal`: `PRESENCIAL`, `TELEFONE` ou `MENSAGEM`, só no `OPT_IN` (decisão
  D4);
- `expectedUpdatedAt` do cadastro;
- `confirmarRetomada?: true`.

**Regras**, todas sob `resolveAuthorizedTenant` (sem vínculo, 404):
- **Permissão:** a mesma da edição do cliente (`canManageConsumers`,
  recurso `CONSUMIDORES`), para aceite e retirada (decisão D6). A tela
  esconde os botões, mas quem recusa é a API.
- **Uma transação:**
  1. trava o telefone (`travarTelefoneDoCliente`), depois o cadastro
     `FOR UPDATE`;
  2. confere a lápide (409 `CLIENTE_UNIFICADO`);
  3. confere a versão (409 `CLIENTE_ALTERADO`, se o telefone ou os dados
     mudaram desde que a tela abriu, para o aceite nunca ir para um número
     que o responsável não viu);
  4. confere se há telefone (409 `CLIENTE_SEM_TELEFONE`).
- **Idempotente pelo estado:** se o evento atual já é o pedido, devolve a
  situação sem gravar. Repetir o clique ou perder a resposta não cria outro
  evento.
- **Retomada depois de uma retirada:** `OPT_IN` com o evento atual `OPT_OUT`
  exige `confirmarRetomada: true`. Sem isso, a resposta é 409
  `RETIRADA_ANTERIOR`, e a tela mostra "O cliente pediu para parar em
  {data}. Confirme que ele pediu para voltar a receber" (decisão D3).
- **Gravação:**
  - `occurred_at` = instante do servidor, sem data retroativa;
  - `source`:
    - `ESTABELECIMENTO_PRESENCIAL`, `ESTABELECIMENTO_TELEFONE` ou
      `ESTABELECIMENTO_MENSAGEM` no aceite;
    - `ESTABELECIMENTO_RETIRADA` na retirada;
  - `recorded_by_user_id` = usuário da sessão;
  - `consumer_id` = o cadastro.
- **Auditoria** (`recordAudit`): ação `CONSUMER_WHATSAPP_CONSENT`, com
  `consumerId`, tipo e canal. Nunca o telefone.
- Toda recusa que a tela distingue leva `code`.

**Tela** (`src/app/conta/clientes/[id]`; regra em
`src/lib/clientes/ficha.ts`; cliente em `src/lib/api/`):
- Bloco "Mensagens automáticas pelo WhatsApp" com a situação, desde quando,
  a origem e quem registrou.
- Botão "Registrar aceite": o responsável escolhe o canal e confirma o texto:
  > Confirmo que o cliente aceitou receber pelo WhatsApp a confirmação e os
  > lembretes de agendamentos do {estabelecimento}.
- Botão "Registrar pedido para parar".
- Nada na tela diz que a mensagem "foi enviada" ou "chega": o envio segue
  desligado.

## 6. Troca de telefone

Já é a regra do backend (`consumers.service.ts`, `update`): a preferência
fica com o número a que foi dada.

- O número novo começa `SEM_REGISTRO`. Depois de salvar um telefone novo, a
  ficha mostra "Número novo sem autorização" e oferece o registro.
- O número antigo guarda os eventos dele. Eles continuam valendo para outro
  cadastro com o mesmo número, ou se o número voltar a este cadastro.
- **Tarefas pendentes:** o executor manda para o telefone ATUAL e confere a
  preferência DESSE número na hora do envio. Depois da troca, uma tarefa
  pendente termina `SKIPPED` (`SEM_AUTORIZACAO`), a menos que o número novo
  seja autorizado antes do horário dela. Nenhuma tarefa é alterada na troca.
- O agendamento público com outro número não altera o cadastro existente
  (regra atual). O aceite vai para o número informado.
- A unificação de cadastros não mexe em preferência, porque ela é do
  número.

## 7. Efeito da retirada sobre tarefas pendentes

- **Nenhuma tarefa é alterada na retirada.** A decisão continua na hora do
  envio. A tarefa programada termina `SKIPPED` quando chega o horário dela.
  Se o cliente voltar a autorizar antes disso, ela sai normalmente.
  - Cancelar na hora (`CANCELED`) impediria essa volta e misturaria o
    motivo com mudança da reserva.
- **Motivo próprio:** `motivoParaNaoEnviar` passa a separar:
  - `AUTORIZACAO_RETIRADA` (evento atual `OPT_OUT`);
  - `SEM_AUTORIZACAO` (sem evento).

  É só o texto de `outcome_reason`: nenhum estado novo, nenhuma migration
  (decisão D7). É a única mudança no executor.
- **Janela residual:** tarefa já em `SENDING` quando a retirada é gravada
  ainda sai. É a mesma janela de milissegundos já aceita para o
  cancelamento da reserva (Lote E, "Gravação e envio", item 4). A retirada
  gravada antes da transação de decisão sempre é vista.
- **Horários e quantidade de mensagens não mudam.**

## 8. Dependência do webhook ("SAIR")

Sem webhook ninguém lê as respostas ao número remetente. Por isso:
- **Nesta etapa** a retirada existe só pelo registro do responsável
  (seção 5).
- **"SAIR" fica para a etapa do webhook** (etapa 1, seção 8, item 3):
  - mensagem recebida com assinatura conferida;
  - texto "SAIR" (sem diferenciar maiúsculas, acento ou espaços) grava
    `OPT_OUT` com `source = 'WHATSAPP_SAIR'`;
  - deduplicação pelo id da mensagem recebida, porque a Meta repete por até
    7 dias.
- **Escopo do "SAIR" com número compartilhado** (decisão D5): a resposta
  chega ao número do Agenda Cloud, nem sempre ligada a uma mensagem. A
  recomendação é:
  - `OPT_OUT` em **todos** os estabelecimentos em que o número tem
    autorização;
  - quem quiser voltar autoriza de novo em cada estabelecimento.

  Alternativa: botão de resposta rápida no template, com um *payload* por
  estabelecimento. Muda os templates (não os horários nem a quantidade) e
  fica para a etapa do webhook.
- **Link de saída:** fora desta etapa. Exige token assinado ou tabela
  própria, e mudança de template.
- **Consequência para a ativação:** o envio real não deve ser ligado antes
  do webhook.
  - O texto atual da confirmação diz "Se precisar mudar, responda esta
    mensagem". Sem webhook nem atendimento no número, essa resposta se
    perde (decisão D8, antes da ativação).
  - Esta etapa pode ser publicada antes: só grava preferências, com o envio
    desligado.

## 9. Testes

- **Unitários do backend:**
  - DTOs, inclusive `aceitaWhatsapp` opcional e o corpo estrito;
  - regra de acesso;
  - montagem do `payloadHash` (sem o campo, igual ao de hoje);
  - `motivoParaNaoEnviar` com `OPT_OUT`, sem evento e `OPT_IN`.
- **db-e2e** (`test/whatsapp-consent-postgres.db-e2e-spec.ts`, PostgreSQL
  descartável com TLS):
  - público com e sem a caixa;
  - repetição com a mesma chave (um evento só);
  - chave igual com escolha diferente (409);
  - público não desfaz `OPT_OUT`;
  - resposta pública idêntica em todos os casos;
  - registro pelo responsável: idempotência, `RETIRADA_ANTERIOR`,
    `CLIENTE_ALTERADO`, lápide, cliente sem telefone, permissão (gerente sem
    a permissão: 403; outro estabelecimento: 404);
  - corrida entre aceite e retirada do mesmo número (ordem definida pela
    trava);
  - isolamento: o mesmo número em dois estabelecimentos;
  - número compartilhado por dois cadastros;
  - troca de telefone: tarefa pendente vira `SKIPPED` (`SEM_AUTORIZACAO`);
  - retirada: tarefa vira `SKIPPED` (`AUTORIZACAO_RETIRADA`); com nova
    autorização antes do horário, sai;
  - auditoria sem telefone.
- **e2e HTTP:** as duas rotas novas e o campo novo do público.
- **Web:**
  - testes de `src/lib/clientes/ficha.ts` e `fluxo-publico.ts`;
  - suítes de navegador de clientes e do agendamento público;
  - a guarda da demonstração continua (nenhum import novo dela).

## 10. Entrega

1. **PR 1 — API:** serviço e rotas da ficha, campo opcional do público,
   motivo `AUTORIZACAO_RETIRADA`. Sem migration.
2. **PR 2 — web:** bloco da ficha e caixa do agendamento público.
3. **Publicação**, quando autorizada, pelo roteiro:
   - API antes do web;
   - envio continua desligado;
   - nenhuma ação na Meta.

## 11. Decisões pendentes

| # | Pergunta | Recomendação |
|---|---|---|
| D1 | Quando o aceite do público vale? | No envio do pedido (sem migration). Alternativa: só quando o estabelecimento confirma (migration em `public_booking_requests`). |
| D2 | O público pode desfazer um `OPT_OUT`? | Não. |
| D3 | O responsável pode registrar aceite depois de uma retirada? | Sim, com confirmação explícita (`RETIRADA_ANTERIOR`). |
| D4 | Registrar o canal do aceite no balcão? | Sim: presencial, telefone ou mensagem. |
| D5 | Escopo do "SAIR" (etapa do webhook) | Todos os estabelecimentos com autorização daquele número. |
| D6 | Quem registra aceite e retirada? | Quem pode editar o cliente (`canManageConsumers`). |
| D7 | Motivo separado para tarefa pulada por retirada? | Sim: `AUTORIZACAO_RETIRADA`. |
| D8 | Texto "responda esta mensagem" da confirmação | Decidir antes da ativação (webhook ou outro texto). Não muda nesta etapa. |
| D9 | LGPD: base legal, papéis e política de privacidade | Com o responsável, antes da ativação. |

## Estado e retomada

**Feito (11/12/2026):** este plano, na branch
`docs/whatsapp-consentimento-plano`, a partir de `bc7103f`.

**Não feito:** implementação (aguarda aprovação e as decisões D1 a D7).

**Próximo passo:** revisão do plano pelo usuário e respostas às decisões.
Depois, a branch do PR 1 a partir de `integration/nestjs-typeorm-frontend`.

**Só neste computador:** nada.
