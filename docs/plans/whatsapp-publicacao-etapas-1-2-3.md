# Publicação do WhatsApp, etapas 1, 2 e 3 (planejamento)

**Situação em 15/12/2026: roteiro aprovado pelo responsável, com as decisões P1 a P3 da seção 9. Kit mesclado (#211). Nada foi publicado. Nenhum backup real, acesso ao banco do piloto, migration real, configuração da Meta ou mensagem real foi feito. O horário da janela (P2) e cada etapa que lê ou muda o piloto ainda dependem de autorização. Estado e próximo passo: seção 12.**

Roteiro para quem opera o piloto. Nenhuma credencial nem URL de banco aparece aqui.

## 1. O que está no ar e o que entra

**No ar** (Render, lido em 15/12/2026, só leitura):

| Serviço | Commit | Desde | Auto-Deploy |
|---|---|---|---|
| API `srv-db8n2scs728c73aaosr0` | `ef4d23c` | 10/12/2026 18:48 UTC | desligado (`no`, gatilho `off`) |
| Web `srv-db8n2scs728c73aaosj0` | `3746771` | 10/12/2026 13:29 UTC | desligado (`no`, gatilho `off`) |

- O web de `3746771` e o de `ef4d23c` são o mesmo código: entre os dois só mudou um arquivo da API. Uma worktree de `ef4d23c` serve às duas versões anteriores.
- Banco do piloto: 41 migrations, pelo log da API de 10/12/2026 ("41 of 41"). A etapa 1 do roteiro confere de novo antes de qualquer passo.

**Candidata:** `f0ddfc7` (`f0ddfc7a93290f19b1976237cd125383a0805104`), o merge do #208 na integração. API e web no mesmo commit. Se a candidata mudar, o ensaio recomeça.

| PR | Etapa | O que muda no que roda |
|---|---|---|
| #201 | 1 | Comando avulso da fila (`notifications:run-queue`) e provedor da Meta. **Nada na API o importa.** Sem migration |
| #203 | 2 | Autorização do WhatsApp na ficha do cliente e no agendamento público (`aceitaWhatsapp`, opcional). Migration 42 |
| #204 | 2 | Telas da autorização (ficha do cliente, agendamento público, histórico no fuso do estabelecimento) |
| #209 | 3 | Painéis e janelas por cima da barra inferior do celular (foco, Esc, rolagem). Só web |
| #207 | 3 | Central de mensagens: abrir, reabrir, declarar envio e liberar. Migration 43 |
| #208 | 3 | Central de mensagens na Agenda (envio manual pelo `wa.me`) |
| #200, #202 | — | Só documentação |

**Não muda:** nenhuma dependência (`package-lock.json` da raiz e do `backend/` iguais aos de `ef4d23c`), nenhuma variável de ambiente nova na API nem no web, `render.yaml` igual, nenhum serviço novo, nenhum Cron Job.

## 2. Migrations 42 e 43

**42 `WhatsappConsentAuditAction1795824000000`:** só `ALTER TYPE audit_action ADD VALUE IF NOT EXISTS 'CONSUMER_WHATSAPP_CONSENT'`.
- Nenhuma tabela, coluna ou linha muda.
- Não pode ser desfeita no PostgreSQL. O `down` deixa o valor, que é inofensivo: a API anterior nunca o grava, e o histórico do portal anterior mostra o nome cru de uma ação que não conhece.
- Fica sozinha porque o PostgreSQL só deixa usar um valor novo de enum depois que a transação que o criou foi confirmada.

**43 `NotificationManualWhatsapp1795910400000`:** só acrescenta.
- Tabela nova `notification_manual_attempts` (tentativas de envio manual), com chaves estrangeiras compostas por estabelecimento.
- Em `notification_jobs`:
  - coluna `manual_attempt_id`, nula;
  - `UNIQUE (tenant_id, id)`;
  - os estados `MANUAL_CLAIMED` e `MANUAL_SENT` somados ao `CHECK` de estado;
  - um `CHECK` de coerência;
  - um índice parcial para a central.
- Nenhuma linha existente muda.
- `ALTER TABLE` em `notification_jobs` trava a tabela por instantes: aplicar num horário de pouco uso, com `lock_timeout`.
- O `down` recusa quando já existe envio manual registrado. Na prática, depois do primeiro uso, não há volta do esquema, e o retorno é só de código (seção 5).

## 3. Compatibilidade com as versões anteriores

| Combinação | Resultado esperado | Por quê |
|---|---|---|
| API `ef4d23c` + banco 43 | Funciona | A conferência de início só recusa migration **faltando**; migration a mais vira aviso no log. As colunas novas são nulas. A API anterior só lê e escreve `SCHEDULED`, `PROCESSING`, `SENDING`, `SENT` e `CANCELED`, e o reaproveitamento de linha só revive `CANCELED` |
| API candidata + web `3746771` | Funciona | O web anterior não chama as rotas novas; `aceitaWhatsapp` é opcional no corpo do agendamento público |
| API candidata + web candidato | Alvo | — |
| Retorno com dados novos | Funciona, com uma ressalva | Autorizações e tentativas gravadas ficam no banco e o código anterior as ignora. **Ressalva:** a API anterior, ao cancelar ou remarcar, não cancela uma tarefa `MANUAL_CLAIMED`. Ela fica parada até o prazo e a candidata, se voltar, confere tudo de novo antes de abrir ou declarar. Nada é enviado |

Isso é o que o ensaio da seção 6 prova numa cópia, janela por janela, antes do piloto.

**Ao publicar, a central começa vazia.** Ela só mostra mensagens de clientes com autorização registrada, e nenhum cliente tem autorização hoje. As tarefas que o piloto já programou (confirmações e lembretes de reservas futuras, nunca enviadas) passam a aparecer quando o cliente autorizar. Uma confirmação de reserva antiga também pode aparecer em Pendentes, até o início do atendimento. Uma mensagem já vencida (prazo nos últimos 7 dias) aparece em Vencidas, só para leitura: abrir é recusado (`FORA_DO_PRAZO`) e nada é enviado. O ensaio do kit comprova os dois casos.

## 4. Envio automático oficial desligado e custo zero

**O envio automático continua desligado, por quatro travas independentes:**
1. A API nunca cria o executor da fila nem o provedor da Meta. Conferido no código da candidata: o módulo da API (`ManualWhatsappModule`) só usa a função pura `motivoParaNaoEnviar` do arquivo do executor. O comando (`executar-fila.ts`) e o provedor (`whatsapp-meta-provider.ts`) só são carregados pelo comando avulso. O executor não tem timer: só roda quando alguém executa o comando.
2. O comando `notifications:run-queue` só roda se alguém o executar. O `render.yaml` tem só os dois serviços web, sem Cron Job, e nenhum será criado.
3. Mesmo executado, o comando fica desligado com `WHATSAPP_SEND_ENABLED` ausente ou `false`, e nesse caso nem lê o banco. Só `true` liga, e ainda exige número, token e modelos da Meta, que não existem.
4. Não há conta, número nem modelo cadastrado na Meta.

A etapa 1 do roteiro confere no painel do Render só os **nomes** das variáveis dos dois serviços: nenhuma `WHATSAPP_*`.

**O envio manual (etapa 3) não é automático.** O funcionário abre o WhatsApp do próprio aparelho pelo link oficial `wa.me` e envia ele mesmo. Depois da publicação, isso vale para qualquer estabelecimento que use a Agenda, com as permissões de ver agendamentos e o contato do cliente (decisão P1, seção 9).

**Custo adicional: zero.**
- Render: os dois serviços continuam no plano gratuito. Nenhum serviço, Cron Job ou mudança de plano.
- Neon: duas migrations pequenas. Nenhuma consulta periódica nova. A central é lida quando alguém abre a Agenda, volta à aba (no máximo uma vez por minuto) ou toca em "Atualizar". Não há polling, nada roda com a aba em segundo plano, e a contagem regressiva é só do navegador.
- Meta: nenhuma conta, número ou modelo. O `wa.me` é gratuito e oficial.
- GitHub Actions: repositório público. O backup automático não muda.
- O ensaio roda numa cópia local, fora do Neon.

## 5. Estratégia de retorno

- **Nunca:** `down` da 43 ou da 42, backup antigo sobre o piloto, `migration:show` (ele escreve), API candidata antes das migrations 42 e 43.
- **Problema só no web:** web de volta a `3746771`. A API candidata continua (janela "retorno 1").
- **Problema na API:** primeiro o web volta a `3746771`, depois a API a `ef4d23c` (janela "retorno 2"). O banco fica na 43.
- **Comando:** `render deploys create <srv> --commit <sha> --wait --confirm`, um serviço por vez, com autorização na hora.
- **Restaurar o backup sobre o piloto** apagaria o que foi gravado depois dele. Fica fora do retorno normal e só com decisão expressa do responsável.

## 6. Kit e testes antes da publicação

**O kit de backup precisa de atualização.** O kit da última publicação (`backend/scripts/publicacao-caixa-obrigatorio/`) aceita só 40 ou 41 migrations e as versões `776aece`/`268056b`. Um kit novo, `backend/scripts/publicacao-whatsapp/`, no mesmo molde e reaproveitando as mesmas peças (`lote-permissoes-pdv/comum.mjs`, `operacao-piloto.mjs`), fixa:
- candidata `f0ddfc7`;
- anterior `ef4d23c` (API e web);
- 41 migrations antes, 43 depois, as duas pendentes por nome, na ordem;
- os objetos que só a 42 e a 43 criam (valor do enum, tabela, coluna, restrições, índice).

Ele precisa de PR, CI e aprovação próprios antes de qualquer uso no piloto.

**Kit construído em 15/12/2026** (branch `ops/publicacao-whatsapp`): `backend/scripts/publicacao-whatsapp/` e o roteiro `docs/runbooks/publicacao-whatsapp.md`, com o ensaio a seco aprovado só com dados fictícios (seção 8 do roteiro). A candidata continua `f0ddfc7`: nenhuma correção de produção foi necessária.

**Backup automático (`backup-piloto-automatico.md`), se estiver ativo:** a tabela nova entra sozinha, pelo `ALTER DEFAULT PRIVILEGES FOR ROLE neondb_owner`, desde que as migrations rodem com esse papel, como nas publicações anteriores.
- A primeira execução depois da 43 precisa ser conferida.
- Se parar com `ERR_PAPEL_NAO_LE_TUDO`, falta `GRANT SELECT` na tabela nova para `agenda_backup`, pela seção 3.4 do runbook. Nunca use o dono.

**Testes, nesta ordem:**
1. **CI verde** no commit candidato: feito. `test-frontend-auth` (com a suíte `whatsapp-semiautomatico`) e `test-migration-lote6b2` passaram nos heads finais; a árvore da candidata é a do head testado.
2. **Kit:** specs do kit no CI e ensaio a seco só com dados fictícios.
3. **Backup novo da 41 e restauração isolada**, com resultado igual ao backup.
4. **Ensaio completo na cópia restaurada:**
   - as janelas abaixo;
   - os dados: só os objetos esperados aparecem, e nenhuma linha existente muda;
   - a ordem: a API candidata, num banco na 41, sai sem responder e nomeia as migrations que faltam;
   - o uso: em estabelecimentos fictícios criados na cópia, rotina do dia, autorização na ficha e no agendamento público, central de mensagens (abrir, reabrir, "Sim, enviei", "Ainda não") e histórico do portal;
   - o retorno com tarefas `MANUAL_*` e auditorias de autorização já gravadas.

| Janela | Banco | API | Web |
|---|---|---|---|
| A | 41 | anterior | anterior |
| logo depois da 42 e da 43 | 43 | anterior, no ar, sem reiniciar | anterior |
| B | 43 | anterior, reiniciada | anterior |
| C | 43 | candidata | anterior |
| D | 43 | candidata | candidata |
| retorno 1 | 43 | candidata | anterior |
| retorno 2 | 43 | anterior | anterior |

**Cuidado do ensaio:** a cópia restaurada tem telefones reais de clientes. O ensaio usa só estabelecimentos fictícios criados na cópia e intercepta o `wa.me` no navegador, como a suíte do CI. Nunca abra um link `wa.me` da cópia num navegador comum. Nenhum e-mail ou push sai da máquina.

5. **Depois da publicação**, pelo responsável, com login:
   - Agenda com a central (vazia sem autorização);
   - autorização na ficha de um cliente de teste;
   - caixa de seleção no agendamento público;
   - histórico do portal;
   - painéis e janelas no celular.

## 7. Sequência no piloto

As etapas 1 a 4 não mudam nada no piloto; a 2 lê o piloto e depende de autorização específica. As etapas 5, 6 e 7 mudam o piloto, e cada uma precisa da autorização do responsável na hora.

1. **Versões reais (só leitura):** os dois serviços `live` nos commits da seção 1, nenhum deploy em andamento, Auto-Deploy desligado, 41 migrations na ordem, nenhuma variável `WHATSAPP_*` (só os nomes, sem copiar valores). Se algo divergir, pare.
2. **Backup novo da 41** (lê o piloto, com autorização específica).
3. **Restauração isolada:** igual ao backup.
4. **Ensaio completo:** só `ENSAIO: APROVADO` libera a etapa 5.
5. **Migrations 42 e 43 no piloto**, num horário de pouco uso:
   - pelo kit, com frase de confirmação, backup recente e ensaio aprovado;
   - cada uma na sua transação, com `lock_timeout`;
   - a API anterior continua no ar.
6. **API candidata:** log com 43 de 43 migrations e sem aviso; `/` e `/health` respondem 200.
7. **Web candidato:** `/login` responde 200.
8. **Conferência final:** o kit lê 43 migrations, e o responsável faz as conferências do item 5 da seção 6.

## 8. Versões fixadas

- Candidata: `f0ddfc7a93290f19b1976237cd125383a0805104` (merge do #208, 15/12/2026). A árvore é idêntica à do head `efea594`, testado no CI. Anterior: API `ef4d23c` e web `3746771`.

## 9. Decisões do responsável (15/12/2026)

- **P1. Alcance: todos os estabelecimentos com Agenda.** A central de mensagens e a autorização do WhatsApp ficam disponíveis para todos, respeitando as permissões existentes e o isolamento entre estabelecimentos. Não há chave por estabelecimento. A central fica vazia até haver autorização, e nada é enviado sozinho.
- **P2. Uma só janela de trabalho, horário a definir.** Backup, restauração, ensaio e publicação (etapas 2 a 7 da seção 7) são feitos na mesma janela, num horário que o responsável ainda vai definir. Nenhuma dessas etapas é feita antes disso. Decidido em 15/12/2026.
- **P3. Kit: autorizado.** O kit `publicacao-whatsapp` é construído em PR próprio, só com dados fictícios, com a candidata fixa em `f0ddfc7`, sem tocar no piloto.

## 10. Pendências conhecidas, fora desta publicação

- **Textos do envio automático oficial** (`notification-messages.ts`, etapa 1, desligado): o lembrete de 2 horas diz "hoje" fixo, e os textos usam "no {estabelecimento}". O envio manual (etapa 3) já usa "com" e decide "hoje" ou "amanhã" pela data no fuso do estabelecimento. Os textos oficiais ficam para a etapa do envio oficial, junto com os modelos da Meta.
- **Chaves VAPID (#205):** ver a seção 11.

## 11. Correção das chaves VAPID (#205)

- **Atualização:** o #205 foi mesclado em 15/12/2026 como `15edb72`, depois da candidata. Os itens abaixo ficam como registro do estado anterior ao merge. Os dois specs que ele mudou em `backend/src` motivaram a correção do kit descrita na seção 12.
- PR #205 (`fix/vapid-chave-32-bytes`, head `f2b6930`) estava aberto e não mesclado quando esta seção foi escrita. Muda só scripts e testes:
  - `generate-vapid-keys.mjs`;
  - o novo `vapid-keys.mjs`;
  - dois specs.
- Nada em `backend/src` de produção muda, então ele não entra nesta publicação e não é pré-requisito dela.
- As chaves do piloto não são tocadas. A API recusa subir com chave inválida, e a API do piloto está no ar, então as chaves atuais têm 32 bytes.
- **Pendências:**
  1. merge, que depende de autorização;
  2. CI: verde nos dois workflows no head `f2b6930`. O `test-migration-lote6b2` tinha falhado por infraestrutura ("the database system is shutting down" ao ligar o TLS do container) e passou ao ser reexecutado em 15/12/2026;
  3. a base do PR (`77923a3`) está atrás da integração, então ele precisa ser atualizado por merge, com CI novo, antes do merge final.
- Enquanto não for mesclado, os testes que geram pares VAPID continuam falhando por acaso em cerca de 0,4% das execuções do CI.

## 12. Estado e retomada

**15/12/2026.**

### Feito

- **#212 mesclado como `e8e2711`.** O timeout do job `test` de `test-frontend-auth.yml` passou de 30 para 45 minutos. O job levava cerca de 29,5 minutos e podia ser cortado depois de todos os testes passarem. Nenhum teste, passo ou critério de aprovação mudou. O runner continua `ubuntu-latest`, gratuito porque o repositório é público. A primeira execução com o novo limite levou 22 minutos.
- **#211 mesclado como `617ff31`:** kit `backend/scripts/publicacao-whatsapp/`, runbook `docs/runbooks/publicacao-whatsapp.md` e estes planos. O conteúdo ficou restrito a scripts, testes e documentação do kit. Os dois workflows passaram no head final `a602b57`, e a árvore mesclada é idêntica à testada.
- **Correção achada na revisão final do kit (`bc3af09`).**
  - **Problema:** o kit compara os caminhos publicados com a candidata e para em qualquer diferença. O #205, mesclado depois da candidata, mudou dois specs em `backend/src`. Rodado da integração, como o runbook pede, o kit pararia com `ERR_CODIGO_DIFERENTE_CANDIDATA` antes do backup.
  - **Correção:** a conferência deixa de fora só `backend/src/**/*spec.ts`, que o build da API (`tsconfig.build.json`) também exclui. Qualquer outra diferença nos caminhos publicados continua parando o kit.
  - **Conferido:** no estado mesclado, `CODIGO_CANDIDATA: f0ddfc7 conferido`; o par anterior `ef4d23c` continua recusado. Um spec novo em `lote.spec.ts` amarra a exclusão ao `tsconfig.build.json`.
- As branches foram preservadas.

### Estado da publicação

- **Candidata fixa:** `f0ddfc7a93290f19b1976237cd125383a0805104`, API e web. Os commits posteriores da integração (#205, #211, #212 e documentação) não entram na publicação. O kit roda da integração (`617ff31` ou posterior) e confere que o código publicado é o da candidata.
- **No ar:** API `ef4d23c`, web `3746771`. Banco do piloto com 41 migrations (passa a 43 na etapa 5).
- **Auto-Deploy:** desligado nos dois serviços.
- **Envio automático oficial:** desligado, sem variável `WHATSAPP_*`, Cron Job ou configuração na Meta.
- **Nenhuma etapa da seção 7 foi feita.** Não houve acesso ao banco real, backup real, migration no piloto, deploy nem mensagem.

### Pendente

Tudo numa só janela de trabalho (decisão P2), com autorização do responsável para cada etapa que lê ou muda o piloto:

1. versões reais (o comando `estado` lê o banco do piloto);
2. backup novo da 41;
3. restauração isolada;
4. ensaio completo na cópia;
5. migrations 42 e 43 no piloto;
6. API e depois web, no mesmo SHA;
7. conferência e registro neste plano.

Tempo estimado das etapas 1 a 4: de 35 a 45 minutos (reservar 1 hora). As etapas 5 a 7 vêm na sequência, dentro da validade do backup.

### Validade do backup: 120 minutos

`migrar` só aceita um backup da 41 com no máximo 120 minutos, restaurado e conferido, e com o ensaio aprovado sobre ele. Por isso as etapas 2 a 5 ficam na mesma janela. Se a janela estourar, as etapas 2 a 4 são refeitas antes da 5.

### Ensaio com a cópia real: nada sai para clientes

A cópia restaurada tem dados reais. Conferido no código da candidata e do par anterior:

- **API do ensaio:** sobe com um ambiente mínimo, sem herdar variáveis do computador.
- **E-mail:** vai para uma caixa local em `127.0.0.1`, que só guarda e nunca encaminha. Isso vale para tudo o que a API enviaria por e-mail, inclusive a fila de redefinição de senha retomada quando a API sobe.
- **Push:** sem chaves VAPID, desligado. O executor só marca como expirados, na cópia, os avisos vencidos.
- **WhatsApp:**
  - a API não alcança o provedor da Meta (spec do kit);
  - o comando da fila imprime `{"envio":"desligado"}`;
  - o ensaio para se houver variável `WHATSAPP_*`.
- **Navegador:** só fala com `127.0.0.1`, e o `wa.me` é respondido por uma página falsa.

Cuidado que permanece: a caixa local pode receber, em memória, e-mails pendentes de pessoas reais que estavam na cópia. Nada sai da máquina. A pasta da cópia é apagada no fim (`Whats43 descartar`), e nenhum conteúdo dela vai para chat, commit ou registro.

### Custo operacional zero

Diretriz permanente. Render no plano gratuito, sem serviço, Cron Job ou mudança de plano. Neon só com o backup (uma leitura) e as duas migrations pequenas. Ensaio local, fora do Neon. Meta sem conta nem número: o `wa.me` é gratuito e oficial. CI em runner padrão do GitHub, gratuito em repositório público.

### Próximo passo

O responsável define o horário da janela (P2) e autoriza as etapas 1 a 4. Se as etapas 1 a 4 forem aprovadas, ele autoriza as etapas 5 a 7 ainda dentro dos 120 minutos do backup.
