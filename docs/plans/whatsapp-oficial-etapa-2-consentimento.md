# WhatsApp oficial — etapa 2: consentimento e retirada

**Situação:** em implementação (PR 1 da API aberto; PR 2 do web a seguir). Ver "Estado e retomada".
- D1, D2, D3, D5 e D9 foram respondidas pelo usuário em 11/12/2026.
- D4, D6, D7 e D8, e a equivalência de número (seção 3), foram respondidas
  em 14/12/2026 (seção 12).

O envio continua **desligado** (etapa 1, PR #201, mesclado em `bc7103f`).
Ele permanece bloqueado até existirem a retirada pelo webhook e a
habilitação por estabelecimento. Esta etapa não liga o envio, não conecta
número e não muda horários nem quantidade de mensagens.

Base:
- etapa 1: [whatsapp-oficial-etapa-1.md](whatsapp-oficial-etapa-1.md),
  seção 8, itens 2 e 3;
- Lote E: [agendamento-publico-e-notificacoes.md](agendamento-publico-e-notificacoes.md).

**Nenhuma aprovação jurídica foi registrada.** Nada aqui afirma conformidade
com a LGPD ou com as regras da Meta. Os textos da seção 9 são propostas a
revisar.

## 1. O que já existe e será reaproveitado

| Peça | Onde | Uso |
|---|---|---|
| `whatsapp_consent_events` (só INSERT; gatilho recusa UPDATE) | migration `1794268800000-ConsumerIdentity` | Única gravação de aceite e retirada por estabelecimento. |
| `whatsapp_consent_current(tenant, telefone)` | mesma migration | **Não muda.** A API anterior continua usando. A API nova passa a comparar números equivalentes (seção 3). |
| `consumer_phone_match_key(telefone)` | mesma migration | Chave que iguala as formas de 8 e 9 dígitos do mesmo celular. Base da equivalência de número. |
| Conferência no envio | `notification-dispatcher.ts` (`motivoParaNaoEnviar` e a consulta da decisão) | Já decide na hora do envio, para o telefone ATUAL do cadastro. |
| Trava do telefone | `travarTelefoneDoCliente` (`consumer-rules.ts`) | Já usada pelo cadastro, pela edição e pelo público. Serializa as gravações de preferência. |
| Chave do pedido público e `payloadHash` | `public-booking.service.ts` | Idempotência do aceite dado no formulário. |
| `consumers.whatsapp_opt_in_at`, `_source`, `whatsapp_opt_out_at` | `consumers` | **Congeladas.** Não são lidas nem escritas. |

**Etapa 2 com uma migration só de auditoria** (decisão do usuário em
14/12/2026). Os valores novos de `source` cabem em `varchar(40)`, que não
tem CHECK. Mas `audit_action` é enum do PostgreSQL, e a ação própria
`CONSUMER_WHATSAPP_CONSENT` exige `ALTER TYPE ... ADD VALUE`: migration 42,
`WhatsappConsentAuditAction1795824000000`. Ela não cria tabela nem muda
dado, e a API anterior tolera o valor novo. O bloqueio do "SAIR" exige outra
migration, na etapa do webhook (seção 8).

## 2. Regras da Meta (página oficial "Get opt-in", lida em 11/12/2026)

- O aceite é obrigatório antes de mandar mensagem.
- O texto precisa dizer claramente que a pessoa aceita receber comunicação
  da empresa, **com o nome da empresa**.
- Canais aceitos: site, telefone, pessoalmente ou em papel, entre outros.
- O aceite é dado a uma empresa determinada. A página recomenda separar o
  aceite por categoria de mensagem.
- É preciso explicar como parar de receber e atender o pedido.
- A página não trata caixa pré-marcada, guarda de registros nem aceite dado
  a plataforma que atende várias empresas.

## 3. Escopo e equivalência de número

**Por estabelecimento.**
- O aceite no estabelecimento A não autoriza o B.
- A retirada registrada em A não muda o B.
- A exceção é o "SAIR", que bloqueia todos (seção 8).
- Nenhuma tela de um estabelecimento mostra a preferência dada a outro.

**Mensagens cobertas:** só as três atuais:
- confirmação;
- lembrete da véspera;
- lembrete de 2 h.

Valem para este e para os próximos agendamentos no estabelecimento.
**O aceite não confirma a reserva e não autoriza publicidade** (D1).
Marketing exigiria outro aceite, com outro texto.

**Equivalência de número** (achado desta revisão):
- `normalizePhone` não unifica as formas de 8 e 9 dígitos do mesmo celular.
  `+55 11 9 6xxx-xxxx` e `+55 11 6xxx-xxxx` viram textos diferentes, e
  `whatsapp_consent_current` compara o texto exato.
- Sem tratar isso, uma retirada registrada numa forma seria contornada por
  um cadastro ou pedido com a outra.
- **Regra** (aprovada pelo usuário em 14/12/2026): dentro do
  estabelecimento, eventos de números com a mesma
  `consumer_phone_match_key` contam como do mesmo número. Número sem chave
  (formato inválido) usa só o texto exato.
- **Números distintos não se confundem.** A chave só iguala o celular de 9
  dígitos com 2º dígito de 6 a 9 (`+55 DD 9 6xxx-xxxx`) à forma antiga de 8
  dígitos do mesmo DDD (`+55 DD 6xxx-xxxx`), que não existe como outro
  número desde a migração para o nono dígito. Ficam separados:
  - DDDs diferentes;
  - fixo (8 dígitos começando de 2 a 5) e qualquer celular;
  - celular de 9 dígitos com 2º dígito de 0 a 5 (chave = o próprio número);
  - número estrangeiro (chave = o próprio número);
  - `+55` inválido (sem chave: só o texto exato).

  O teste unitário e o db-e2e cobrem cada uma dessas separações, além da
  junção das duas formas.
- **A retirada não é contornada:** a conferência pela chave vale para o
  público, para o registro pelo responsável e para o executor. Um `OPT_OUT`
  numa forma barra o aceite público e o envio na outra.
- Vale para:
  - a decisão de envio do executor;
  - a situação mostrada na ficha;
  - todas as conferências antes de gravar (seções 4 e 5).
- **Escopo:** a consulta do executor muda na API nova, sem mudar a função
  do banco. `consumer_phone_match_key` já existe e é imutável, então não há
  migration. O volume atual dispensa índice; se precisar, um índice de
  expressão será uma migration própria, decidida à parte.

**Mesmo número em vários cadastros do estabelecimento** (`outraPessoa`):
- a preferência é do número, então vale para todos os cadastros com ele;
- a ficha avisa: "Vale para os N cadastros com este número".

## 4. Aceite no agendamento público (D1, D2)

**Tela (`/agendar/[slug]`):**
- caixa **desmarcada**, opcional, com o texto T1 (seção 9);
- o pedido funciona igual sem marcar.

**Contrato:**
- Campo opcional `aceitaWhatsapp: boolean`.
- O corpo continua estrito.
- O web novo só pode ser publicado depois da API, porque a API antiga recusa
  o campo.

**Gravação**, na transação do pedido e sob a trava do telefone que ele já
toma:
- Só com `aceitaWhatsapp: true`. Grava `OPT_IN` com:
  - `source = 'AGENDAMENTO_PUBLICO'`;
  - `occurred_at` = instante do servidor;
  - `consumer_id` do cliente encontrado ou criado;
  - `recorded_by_user_id` nulo.
- Desmarcado não grava nada. O formulário anônimo **nunca grava `OPT_OUT`**.
- **Não grava** quando:
  - o evento atual do número equivalente já é `OPT_IN`;
  - o evento atual é `OPT_OUT` (D2: o público não desfaz retirada);
  - o número está bloqueado pelo "SAIR", depois da etapa do webhook.
- O aceite não muda o estado da reserva: o pedido continua `PENDING` até o
  estabelecimento confirmar.
- A resposta é **igual** em todos os casos e nunca revela a preferência
  existente.

**Idempotência:**
- O pedido repetido com a mesma chave devolve o mesmo pedido sem gravar de
  novo.
- `aceitaWhatsapp` entra no `payloadHash` **só quando é `true`**. Assim, as
  chaves enviadas antes da publicação continuam valendo, e chave igual com
  escolha diferente dá o 409 atual.

**Risco aceito** (telefone não verificado). Alguém pode marcar a caixa com o
número de outra pessoa. Limites:
- só reserva confirmada pelo estabelecimento gera mensagem;
- limites atuais: 3 pedidos por telefone em 24 h e 2 pendentes;
- retirada e "SAIR" sempre vencem o formulário.

## 5. Registro pelo responsável (D3)

**Rotas** (serviço novo `consumers/consumer-whatsapp-consent.service.ts`,
DTO zod estrito):
- `GET /tenants/:tenantId/consumers/:consumerId/whatsapp-consent`
- `POST /tenants/:tenantId/consumers/:consumerId/whatsapp-consent`

**GET devolve:**
- `situacao`: `AUTORIZADO`, `RETIRADO`, `SEM_REGISTRO` e, depois da etapa
  do webhook, `BLOQUEADO_PELO_NUMERO`;
- `desde`, `origem` e quem registrou;
- `idDoEventoAtual`;
- `cadastrosComOMesmoNumero`;
- `updatedAt` do cadastro.

Nunca devolve o telefone de novo, nem dado de outro estabelecimento.

**POST, três operações:**

| Operação | Corpo | Grava |
|---|---|---|
| Aceite | `tipo: 'OPT_IN'`, `canal`, `declaracao: true`, `expectedUpdatedAt` | `OPT_IN`, `source = ESTABELECIMENTO_<CANAL>` |
| Nova autorização depois de retirada | aceite + `retomada: { idDaRetirada, declaracao: true }` | `OPT_IN`, `source = ESTABELECIMENTO_RETOMADA_<CANAL>` |
| Retirada | `tipo: 'OPT_OUT'`, `declaracao: true`, `expectedUpdatedAt` | `OPT_OUT`, `source = ESTABELECIMENTO_RETIRADA` |

`<CANAL>`: `PRESENCIAL`, `TELEFONE` ou `MENSAGEM`, **obrigatório** no aceite
e na nova autorização (D4). O maior valor
(`ESTABELECIMENTO_RETOMADA_PRESENCIAL`) tem 35 caracteres. A retirada não
pede canal.

**Quem registra (D6):**
- Aceite e nova autorização: quem gerencia clientes (`canManageConsumers`).
- Retirada pedida pelo cliente: quem gerencia **ou** quem só consulta
  clientes (`canViewConsumers`). Para quem só consulta, é a única escrita
  liberada, e só para essa finalidade:
  - a regra fica numa função própria em `consumer-access.ts`
    (`canRecordWhatsappOptOut`), sem ampliar `canViewConsumers`;
  - nenhuma outra rota de Clientes muda de permissão;
  - confirmação explícita: a tela mostra T5 e o corpo exige
    `declaracao: true`;
  - auditoria com o autor, como as outras operações.
- Sem a permissão: 403 com a mensagem da área. O GET exige
  `canViewConsumers`.

**Regras comuns:**
- `resolveAuthorizedTenant` (sem vínculo, 404).
- Uma transação:
  1. trava o telefone (`travarTelefoneDoCliente`);
  2. trava o cadastro `FOR UPDATE`;
  3. confere a lápide (409 `CLIENTE_UNIFICADO`);
  4. confere a versão (409 `CLIENTE_ALTERADO`), para o aceite nunca ir para
     um número que o responsável não viu;
  5. confere se há telefone (409 `CLIENTE_SEM_TELEFONE`).
- **Idempotente pelo estado:** se o evento atual do número equivalente já é
  o pedido, devolve a situação sem gravar.
- Gravação:
  - `occurred_at` = instante do servidor, sem data retroativa;
  - `recorded_by_user_id` = usuário da sessão;
  - `consumer_id` = o cadastro.
- Auditoria `CONSUMER_WHATSAPP_CONSENT`:
  - `consumerId`, operação e canal;
  - na nova autorização, o id da retirada substituída;
  - nunca o telefone.
- Toda recusa que a tela distingue leva `code`.

**Nova autorização depois de uma retirada (D3).** Um clique não basta:
- Com o evento atual `OPT_OUT`, o aceite simples é recusado com 409
  `RETIRADA_ANTERIOR`. A resposta traz a data e a origem da retirada.
- A tela abre um passo próprio:
  - mostra a retirada (data e origem);
  - exige escolher o canal pelo qual o cliente pediu para voltar;
  - exige marcar a declaração T4 (seção 9);
  - o responsável envia de novo.
- `retomada.idDaRetirada` precisa ser o id do `OPT_OUT` **atual**. Se outra
  retirada foi gravada depois que a tela abriu, a resposta é 409
  `RETIRADA_ALTERADA` e o passo recomeça.
- Origem, autor, canal e a retirada substituída ficam no evento e na
  auditoria.
- Com o número bloqueado pelo "SAIR", a nova autorização é gravada, mas
  **não libera envio**: o bloqueio só sai pelo próprio número (seção 8).

**Tela** (`src/app/conta/clientes/[id]`; regra em `src/lib/clientes/ficha.ts`):
- bloco "Mensagens automáticas pelo WhatsApp" com a situação e os botões;
- textos T2 a T6 (seção 9);
- nada diz que uma mensagem "foi enviada" ou "chega".

## 6. Troca de telefone

Já é a regra de `consumers.service.ts` (`update`): a preferência fica com o
número a que foi dada.

- O número novo começa `SEM_REGISTRO`, a menos que seja equivalente a um
  número com eventos no estabelecimento (seção 3). A ficha oferece o
  registro.
- O número antigo guarda os eventos dele.
- **Tarefas pendentes:** o executor manda para o telefone ATUAL e confere a
  preferência DESSE número na hora. Sem autorização do número novo, a
  tarefa termina `SKIPPED` (`SEM_AUTORIZACAO`). Nenhuma tarefa é alterada na
  troca.
- Trocar para um número bloqueado pelo "SAIR" não contorna o bloqueio: ele é
  do número, não do cadastro.

## 7. Efeito da retirada sobre tarefas pendentes

- **Nenhuma tarefa é alterada na retirada.** A decisão continua na hora do
  envio: a tarefa termina `SKIPPED` no horário dela.
- Nova autorização válida antes desse horário faz a tarefa sair
  normalmente.
- Motivo de `SKIPPED` (D7, aprovada em 14/12/2026; só o texto de
  `outcome_reason`, sem migration):
  - `AUTORIZACAO_RETIRADA` quando há retirada no estabelecimento (esta
    etapa);
  - `SEM_AUTORIZACAO` quando não há registro;
  - `BLOQUEADO_PELO_NUMERO` quando há "SAIR", depois da etapa do webhook.
- **Janela residual:** tarefa já em `SENDING` quando a retirada é gravada
  ainda sai. É a mesma janela de milissegundos já aceita para o
  cancelamento da reserva (Lote E, "Gravação e envio", item 4).
- **Horários e quantidade de mensagens não mudam.**

## 8. "SAIR": bloqueio do número único da plataforma (D5)

**Decisão:** "SAIR" interrompe **todas** as mensagens automáticas enviadas
pelo número único da plataforma, de qualquer estabelecimento.

Isso entra na etapa do webhook, **com migration**. Nada disso é implementado
na etapa 2; ela só deixa a decisão do envio numa consulta única, que o
webhook estende.

**Onde fica o bloqueio.** `whatsapp_consent_events` tem `tenant_id`
obrigatório, então não serve para um bloqueio da plataforma. A migration da
etapa do webhook cria:
- **Tabela `whatsapp_platform_blocks`**, só INSERT, sem `tenant_id`:
  - `phone_match_key` (ou o número exato quando não há chave);
  - `kind`: `BLOQUEIO` ou `DESBLOQUEIO`;
  - `inbound_message_id` UNIQUE, que deduplica as repetições da Meta por até
    7 dias;
  - `occurred_at` (horário da mensagem recebida) e `recorded_at`.
- É uma tabela da plataforma, não de um estabelecimento: guarda só a chave
  do número e o id da mensagem recebida, nunca o texto.
- **Função nova `whatsapp_send_allowed(tenant, telefone)`**, que devolve o
  motivo da recusa ou nulo. `whatsapp_consent_current` fica como está, para a
  API anterior.

**Como ninguém contorna o bloqueio:**

| Tentativa | Por que não funciona |
|---|---|
| Outro estabelecimento autoriza o número | O bloqueio não tem estabelecimento. O executor confere antes da preferência de qualquer estabelecimento. |
| Novo agendamento, público ou interno | Só cria tarefas. Na hora do envio, a tarefa termina `SKIPPED` (`BLOQUEADO_PELO_NUMERO`). O formulário público nem grava aceite enquanto houver bloqueio. |
| Cadastro novo, troca de telefone ou outra forma do número (8 ou 9 dígitos) | O bloqueio é pela chave do número (seção 3), não pelo cadastro nem pelo texto exato. |
| Responsável registra nova autorização | Grava (D3), mas não libera envio enquanto o bloqueio vale. Nenhuma rota de estabelecimento escreve em `whatsapp_platform_blocks`. |
| Suporte ou portal da plataforma | Nenhuma rota escreve a tabela. Só o webhook, com assinatura conferida, a partir de mensagem do próprio número. |

**Autorização posterior.** São duas condições, as duas obrigatórias:
1. **O próprio número desfaz o bloqueio.** Ele manda ao número da plataforma
   a palavra de retorno (ex.: "VOLTAR"; palavra a decidir na etapa do
   webhook), o que grava `DESBLOQUEIO`. Mensagem vinda do número é a única
   prova de que é o dono dele. Nem estabelecimento nem formulário anônimo
   têm essa prova.
2. **Cada estabelecimento precisa de autorização nova**, com `occurred_at`
   posterior ao último `BLOQUEIO`. A palavra de retorno não cita
   estabelecimento, então não serve de aceite (a Meta exige o nome da
   empresa). Pode ser:
   - registrada pelo responsável (seção 5, inclusive durante o bloqueio);
   - dada no formulário público depois do desbloqueio.

   Autorizações anteriores ao "SAIR" **não voltam sozinhas**.

**Regra de envio completa**, depois da etapa do webhook:
- o último evento de plataforma do número não é `BLOQUEIO`;
- o último evento do número equivalente no estabelecimento é `OPT_IN`;
- esse `OPT_IN` é posterior ao último `BLOQUEIO`, se houver.

**Texto da confirmação (D8, aprovada em 14/12/2026).** Antes da ativação,
a frase final da confirmação ("Se precisar mudar, responda esta mensagem.",
em `notification-messages.ts`) passa a ser:

> Para alterar seu agendamento, fale com {estabelecimento}. Para não
> receber mais mensagens automáticas do TimVix, responda SAIR.

- Entra com a etapa do webhook, porque o "SAIR" só é atendido depois dela.
- Muda o texto e o template da Meta, não horários nem quantidade de
  mensagens.
- **Nada muda nesta etapa.**

**Decisões que ficam para a etapa do webhook:**
- palavras aceitas: "SAIR" e variações, palavra de retorno;
- se haverá resposta automática confirmando o bloqueio. Seria uma mensagem
  a mais, dentro da janela de 24 h, e precisa de aprovação própria;
- botão de resposta rápida no template;
- link de saída.

**Envio bloqueado** até existirem o webhook com "SAIR" e a habilitação por
estabelecimento (etapa 1, seção 8, item 4).

## 9. Textos (D9)

São propostas, sem revisão jurídica. `{estabelecimento}` é o nome exibido
da unidade. Revisados pelo usuário em 14/12/2026, depois de testar a
demonstração (ver "Estado e retomada").

**Regra de redação:** o nome do estabelecimento entra só depois de "com",
que não depende do gênero do nome. Nunca "no", "na", "do", "da", "pelo" ou
"pela" antes do nome. "Pediu para parar" não aparece mais: o termo é
"retirada de autorização".

- **T1, caixa do agendamento público** (desmarcada, opcional):
  > Quero receber confirmações e lembretes pelo WhatsApp.

  Texto complementar, abaixo:
  > Mensagens sobre meus agendamentos com {estabelecimento}, sem
  > publicidade. Posso cancelar a autorização quando quiser.

  Aviso temporário, enquanto o envio estiver desligado:
  > O envio automático ainda não está disponível. Esta opção não confirma o
  > agendamento.

  Na revisão do pedido, só com a caixa marcada: "Mensagens: Desejo receber
  confirmações e lembretes pelo WhatsApp". Nunca "Autorizados": se o número
  tinha retirado a autorização, o público não a reativa (D2).

  Com a política de privacidade pronta, entra também: "Saiba como usamos
  seus dados na Política de privacidade" (decisão P3).
- **T2, situação na ficha.** O cartão "Confirmações e lembretes pelo
  WhatsApp" mostra quatro campos separados:
  - **Situação:** "Autorizado", "Autorização retirada", "Sem autorização" ou
    "Sem telefone" (este com "Inclua o telefone para registrar a
    autorização.").
  - **Data:** dd/mm/aaaa do registro atual.
  - **Canal:** "Agendamento online", "Pessoalmente", "Por telefone", "Por
    mensagem", "Ficha do cliente" (retirada registrada pelo estabelecimento),
    "Registro anterior" ou "Outra origem".
  - **Responsável pelo registro:** o nome de quem registrou; "Próprio
    cliente" no agendamento online; "Não informado" sem autor.

  Data, canal e responsável só aparecem quando há registro.
  - Número compartilhado: "Vale para os {N} cadastros com este número."
  - Envio desligado, em nota no fim do cartão: "O envio automático ainda não
    está disponível. As autorizações ficam registradas."
  - Histórico: data e hora ("dd/mm/aaaa às hh:mm") no fuso do
    estabelecimento (`fusoHorario` na resposta da API), "Autorização registrada", "Nova autorização" ou
    "Autorização retirada", e "{canal} · {responsável}".
  - `BLOQUEADO_PELO_NUMERO` (etapa do webhook): texto a definir com a
    decisão P5, na mesma forma.
- **Botões:** "Registrar autorização", "Registrar nova autorização" e
  "Registrar retirada de autorização".
- **T3, declaração da autorização pelo responsável:**
  > Confirmo que o cliente autorizou, {canal}, receber confirmações e
  > lembretes pelo WhatsApp sobre agendamentos com {estabelecimento}.
- **T4, nova autorização depois de retirada.** Aviso no passo:
  > Autorização retirada em {data da retirada}. Registre só se o cliente
  > pediu para voltar depois disso.

  Declaração:
  > Confirmo que, depois da retirada, o cliente pediu, {canal}, para voltar
  > a receber confirmações e lembretes pelo WhatsApp sobre agendamentos com
  > {estabelecimento}.
- **T5, retirada pelo responsável** (passo "Retirada de autorização"):
  > Registrar que o cliente retirou a autorização para confirmações e
  > lembretes pelo WhatsApp?

  Declaração: "Confirmo que o próprio cliente pediu a retirada." Depois:
  "Retirada de autorização registrada."
- **T6, número novo após edição:**
  > Número novo, sem autorização registrada.

## 10. Decisões de privacidade ainda necessárias (D9)

Nenhuma está decidida, e nada aqui afirma conformidade.

| # | Decisão | Por que importa |
|---|---|---|
| P1 | Papéis: o estabelecimento como controlador dos dados do cliente e o TimVix como operador? E no bloqueio "SAIR", que vale para todos, quem responde? | O bloqueio da plataforma é uma decisão do TimVix, não de um estabelecimento. |
| P2 | Base legal das mensagens de agendamento: consentimento ou execução do contrato do atendimento? | A Meta exige o aceite de qualquer forma. A base legal define o que a retirada significa fora do WhatsApp. |
| P3 | Política de privacidade: conteúdo, responsável e link | Não existe página na área real. T1 cita a política só depois que ela existir. |
| P4 | Guarda dos eventos de preferência: por quanto tempo, e o que fazer num pedido de exclusão | As tabelas são só de inserção e a FK do cadastro é RESTRICT. Hoje não há exclusão. |
| P5 | Mostrar ao estabelecimento que o número fez "SAIR" | É informação vinda da relação do número com a plataforma. Sem isso, o responsável não entende por que nada sai. Alternativa: texto genérico, sem data. |
| P6 | Transferência para a Meta (processamento fora do país) | Telefone, nome e dados do horário vão para a Meta em cada envio. |
| P7 | Termos de uso do estabelecimento | Ele declara que os aceites registrados foram de fato recebidos. |
| P8 | Menor de idade ou cadastro de outra pessoa com o telefone do responsável legal | Quem aceita é o dono do número, que pode não ser o cliente atendido. |

## 11. Testes

- **Unitários do backend:**
  - DTOs (campo opcional do público, corpo estrito, as três operações);
  - regra de acesso;
  - `payloadHash` (sem o campo, igual ao de hoje);
  - `motivoParaNaoEnviar` com os motivos novos.
- **db-e2e** (`test/whatsapp-consent-postgres.db-e2e-spec.ts`, banco
  descartável com TLS):
  - público com e sem a caixa;
  - mesma chave (um evento só);
  - chave igual com escolha diferente (409);
  - público não desfaz retirada, inclusive na outra forma do número;
  - resposta pública idêntica em todos os casos;
  - aceite idempotente;
  - `RETIRADA_ANTERIOR` e `RETIRADA_ALTERADA`;
  - nova autorização com origem, autor e retirada substituída;
  - `CLIENTE_ALTERADO`, lápide e cliente sem telefone;
  - permissões (403 sem permissão; 404 de outro estabelecimento; quem só
    consulta registra a retirada e recebe 403 no aceite e na nova
    autorização);
  - canal obrigatório no aceite e na nova autorização;
  - corrida entre aceite e retirada;
  - isolamento entre estabelecimentos;
  - número compartilhado;
  - equivalência 8/9 dígitos no executor e na ficha;
  - troca de telefone;
  - `SKIPPED` com `AUTORIZACAO_RETIRADA`, e saída normal depois de nova
    autorização;
  - auditoria sem telefone.
- **e2e HTTP:** rotas novas e o campo do público.
- **Web:**
  - `ficha.ts` e `fluxo-publico.ts`;
  - suítes de navegador de clientes e do agendamento público;
  - guarda da demonstração.

## 12. Decisões

Todas respondidas pelo usuário. Nenhuma pendente.

| # | Data | Escolha do usuário |
|---|---|---|
| D1 | 11/12/2026 | Aceite gravado no envio do pedido, só com a caixa marcada. Não confirma a reserva nem autoriza publicidade. |
| D2 | 11/12/2026 | O formulário público não desfaz retirada. |
| D3 | 11/12/2026 | Nova autorização só se efetivamente recebida, com origem, autor e confirmação explícita. Não basta um clique para ignorar a retirada. |
| D4 | 14/12/2026 | Canal obrigatório (`PRESENCIAL`, `TELEFONE` ou `MENSAGEM`) para registrar o aceite e a nova autorização. |
| D5 | 11/12/2026 | "SAIR" interrompe todas as mensagens automáticas do número único da plataforma (seção 8). |
| D6 | 14/12/2026 | Quem gerencia clientes registra aceite e nova autorização. Quem só consulta clientes registra apenas a retirada pedida pelo cliente, exclusivamente para essa finalidade, com confirmação e auditoria (seção 5). |
| D7 | 14/12/2026 | Motivos separados: `AUTORIZACAO_RETIRADA` nesta etapa e `BLOQUEADO_PELO_NUMERO` na do webhook. |
| D8 | 14/12/2026 | Alteração futura da confirmação para "Para alterar seu agendamento, fale com {estabelecimento}. Para não receber mais mensagens automáticas do TimVix, responda SAIR." Entra com a etapa do webhook, antes da ativação (seção 8); nada muda nesta etapa. |
| D9 | 11/12/2026 | Textos propostos (seção 9) e decisões de privacidade em aberto (seção 10). Sem aprovação jurídica registrada. |
| Equivalência | 14/12/2026 | As formas com e sem o nono dígito são tratadas pela chave existente (`consumer_phone_match_key`), sem confundir números distintos e sem permitir contornar a retirada (seção 3). |

## 13. Escopo e migrations

- **Etapa 2:** só a migration 42 (`WhatsappConsentAuditAction1795824000000`,
  valor novo de `audit_action`).
- **Acréscimo em relação à versão anterior deste plano:** a equivalência de
  número (seção 3) muda a consulta de decisão do executor na API nova. A
  função do banco não muda.
- **D5** exige migration (`whatsapp_platform_blocks` e
  `whatsapp_send_allowed`) e amplia a etapa do webhook:
  - palavra de retorno;
  - bloqueio por chave do número;
  - nova regra de envio.
- **D9/P3** (política de privacidade) é uma página nova, fora desta etapa,
  cujo conteúdo depende do responsável.

## Estado e retomada

**Feito (11/12/2026):** plano, na branch `docs/whatsapp-consentimento-plano`
(PR #202), a partir de `bc7103f`. D1, D2, D3, D5 e D9 incorporadas.

**Não feito:** implementação.

**Pausa em 11/12/2026:** etapa 1 mesclada em `bc7103f`, sem publicação,
com o envio desligado; D4, D6, D7 e D8 aguardavam o usuário.

**Retomada em 14/12/2026:** D4, D6, D7, D8 e a equivalência de número
respondidas e incorporadas. Plano fechado. O usuário autorizou o merge do
PR #202 se a revisão confirmasse mudança só de documentação.

**Implementação (14/12/2026)**, com o plano aprovado pelo usuário e as
condições dele:
- custo zero;
- envio desligado;
- nenhuma consulta periódica;
- nenhum dado pessoal em log;
- retirada nunca contornada;
- demonstração só com dados fictícios;
- nenhuma promessa de envio enquanto desligado;
- sem merge antes da validação visual.

- **PR 1 (API)**, branch `feat/whatsapp-consentimento-api`, worktree
  `C:/wt/whatsapp-consentimento`:
  - migration 42;
  - `whatsapp-consent-rules.ts`;
  - executor pela equivalência;
  - campo `aceitaWhatsapp` no público;
  - rotas da ficha;
  - `canRecordWhatsappOptOut`.
- **Testes:** unitários, e2e HTTP e `test/whatsapp-consent-postgres.db-e2e-spec.ts`
  (16 casos, PG18 descartável com TLS). Mutações conferidas: público
  desfazendo retirada e trava pelo texto exato são apanhados.
- **Suíte db-e2e completa** num banco novo (PG18 descartável com TLS): passou
  depois de incluir as rotas novas em `isolamento-estabelecimentos` e de
  acertar a contagem de `schema-readiness`.
- **Ajuste de implementação:** o evento novo da ficha usa o instante do
  servidor. Se coincidir com o evento atual, avança 1 ms
  (`instanteDoNovoEvento`), para que a nova autorização não perca o empate
  para a retirada.
- **GET e POST da ficha** devolvem `envioAutomaticoAtivo: false` (sempre, nesta
  etapa). A tela usa isso para não prometer envio.

**PRs abertos (14/12/2026), sem merge:**
- **#203 (API)**, `feat/whatsapp-consentimento-api`. O primeiro CI achou um problema: a auditoria usava o relógio do serviço (2027 nos testes) e passava à frente no histórico do portal. Corrigido em `da478fa`: a auditoria usa a hora real e o evento continua com o relógio do serviço.
- **#204 (web)**, `feat/whatsapp-consentimento-web`, empilhado no #203:
  - cartão na ficha e caixa opcional no público;
  - testes unitários e as suítes `clients-flow` e `agendamento-publico-flow`, que passaram localmente;
  - CI disparado por `workflow_dispatch`.

**Demonstração local:** `C:\Users\User\AgendaCloud-operacoes\teste-whatsapp-consentimento`.
- PostgreSQL próprio na porta 55460, migration 42.
- Web em http://127.0.0.6:3700, API na 3701.
- Dados fictícios de `semear.mjs`; roteiro no `LEIA-ME.txt`.
- Envio desligado.

**Revisão visual (14/12/2026).** O usuário testou na demonstração a
autorização, a retirada e a nova autorização na ficha, e a tela do
agendamento público. Antes do merge, pediu uma experiência visual melhor,
sem mudar regra de negócio nem permissão:
- público: textos T1 novos e mais curtos; nome do estabelecimento só depois
  de "com", sem depender do gênero; caixa continua desmarcada e opcional;
- ficha: situação, data, canal e responsável em campos separados; textos
  curtos; "Pediu para parar" virou "Autorização retirada" e "Registrar
  pedido para parar" virou "Registrar retirada de autorização"; histórico e
  regras de consentimento preservados;
- mesma identidade visual, só tokens de cor (quatro temas), sem rolagem
  lateral no celular.

Feito: seção 9 reescrita; `fluxo-publico.ts`, `aceite-whatsapp.tsx`,
`lib/clientes/whatsapp-consentimento.ts` e o cartão da ficha; testes
unitários e as suítes `clients-flow` e `agendamento-publico-flow`
atualizados. Vitest completo (1501), lint, `lint:types` e `tsc` passam; as
duas suítes de navegador passaram localmente num PostgreSQL 18 descartável
com TLS (6 testes; "gerente sem Unificar" falhou uma vez no login por
esgotar o limite de logins da API na mesma execução e passou isolado, sem
relação com esta mudança). No #203, só a mensagem `RETIRADA_ANTERIOR_MESSAGE` mudou de
texto (a tela não a mostra: usa o `code`). Demonstração refeita com o
build novo.

**Aprovação e ajustes finais (14/12/2026).** O usuário aprovou o visual da
ficha e pediu dois ajustes, feitos: histórico com data e hora no fuso do
estabelecimento (a API devolve `fusoHorario`) e, na revisão do público,
"Desejo receber confirmações e lembretes pelo WhatsApp" no lugar de
"Autorizados". Revisão final do #203 e do #204 sem defeitos; db-e2e de
consentimento, isolamento, prontidão do schema e Meta (56 casos) passaram
num PostgreSQL 18 descartável com TLS. O usuário autorizou o merge do #203
e depois do #204 com o CI verde nos heads finais, preservando as branches.

**Merges (14/12/2026).** Com o CI verde nos heads finais:
- #203 (head `073db5d`) mesclado na integração como `ba3e4e9`;
- #204 (head `99d138d`) passou a apontar para a integração e foi mesclado como
  `877ce64`. A árvore do merge é idêntica à do head testado.
- As duas branches foram mantidas. Nada publicado; migration 42 não aplicada no
  banco real.

**Correção separada:** PR #205 (`fix/vapid-chave-32-bytes`) corrige o gerador
de chaves VAPID que, em cerca de 1 a cada 256 chaves, gerava a privada com 31
bytes. Chaves existentes não mudam.

**Próximo passo:**
1. Publicação só por pedido explícito, nesta ordem: migration 42 pelo runbook, API, web.
2. Próxima etapa em planejamento: WhatsApp semiautomático gratuito integrado à Agenda (sem implementação).

Fora desta etapa, para a do webhook: "SAIR" global, palavra de retorno,
`whatsapp_platform_blocks` e o texto D8. O envio continua desligado.

**Só neste computador:**
- a demonstração (pasta acima), com contas e senhas fictícias em `contas-teste.txt`;
- as worktrees `C:/wt/whatsapp-consentimento` e `C:/wt/vapid`.
