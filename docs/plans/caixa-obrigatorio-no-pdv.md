# Caixa aberto obrigatório para receber pelo PDV

Plano separado dos modelos de acesso (`docs/plans/modelos-de-acesso.md`). Registra a decisão do responsável de 09/12/2026, as diretrizes D1 a D5 aprovadas no mesmo dia e o que elas mudam.

**Estado:** a implementação fica em PR próprio, com a obrigatoriedade desligada por uma chave no banco (seção 5). Aplicar a obrigatoriedade em produção depende de o responsável aprovar a transição (seção 4). Nenhum controle de caixa é ativado e nenhum acesso é convertido automaticamente. O conteúdo do aviso está aprovado; a data, não. Em 10/12/2026, migration 41, API e web foram publicados no piloto com a chave desligada. O responsável registrou a conferência com login como "feito" (seção 7).

## 1. Decisões

### 1.1 Opção 1 (09/12/2026)

- Registrar uma venda não exige caixa aberto.
- Receber o pagamento de uma venda pelo PDV exige o próprio caixa aberto de quem recebe.
- O vendedor pode registrar, e outra pessoa autorizada recebe no caixa dela.
- Desligar o controle de caixa não pode permitir receber pelo PDV sem caixa.

Limites, também do responsável:

- é separada dos modelos de acesso, em outro PR;
- nenhum controle de caixa é ativado automaticamente em produção;
- nenhum acesso é convertido automaticamente em produção.

### 1.2 Diretrizes D1 a D5 (09/12/2026)

- **D1.** Levantar os estabelecimentos afetados e propor o aviso e a data. Não programar bloqueio nem enviar avisos ainda.
- **D2.** Com Vendas/PDV contratado, o controle de caixa não pode ser desligado depois da transição.
- **D3.** O estorno de recebimento de venda exige o caixa aberto de quem estorna. O histórico e os valores do caixa original ficam como estão.
- **D4.** A Agenda mantém a regra atual: com o controle ativo, recebimento de atendimento exige caixa. Esta mudança não impõe caixa a estabelecimentos sem PDV.
- **D5.** Proteção no banco para as operações novas, preservando dados históricos, isolamento, concorrência e reenvios idempotentes.

**O que muda em relação ao que vale hoje:** o controle de caixa é opcional por estabelecimento (decisão de 26/11/2026, `docs/plans/permissoes-individuais.md`, seção 4.1). Sem ele, a venda é recebida sem caixa. Depois da transição, um estabelecimento com Vendas só recebe pelo PDV com o controle ativo e o caixa de quem recebe aberto, e não pode mais desligar o controle. O item "gatilho que torna o caixa obrigatório" da seção 10 de `docs/plans/pdv-balcao.md` (grupo 6) tem decisão.

## 2. Como funciona hoje (código em `0b8cc2d`)

| Ponto | Hoje | Onde |
|---|---|---|
| Registrar venda | Nunca exige caixa. Com o controle ativo, a venda fica no caixa aberto de quem registra, se houver | `caixaAbertoOpcional`, `sales/sales.service.ts` |
| Receber venda | Com o controle ativo, exige o caixa aberto de quem recebe (409 `CAIXA_NAO_ABERTO`). Sem ele, recebe sem caixa (`cash_session_id` nulo) | `sales/sale-payments.service.ts` (`controleDeCaixa`, `caixaAbertoDe`) |
| Estornar recebimento de venda | Com o controle ativo, sai do caixa aberto de quem estorna, inclusive com autorização (`refund_cash_session_id`, movimento `ESTORNO` nesse caixa). O caixa do recebimento original não é tocado. Sem o controle, sem caixa | o mesmo serviço |
| Reenvio | Receber repetido com a mesma chave devolve o registro (`uq_sale_payments_request_key`). Estorno repetido com o mesmo motivo devolve o registro (idempotente pelo estado) | o mesmo serviço |
| Receber e estornar atendimento (Agenda) | A mesma regra da venda, pelo mesmo controle | `payments/payments.service.ts` |
| Valor entregue e troco | Só com o controle ativo (`ENTREGUE_SO_COM_CAIXA`) | `sale-payments.service.ts` |
| Abrir caixa | Só com o controle ativo. Um gatilho do banco recusa caixa sem controle (`AC017`) | `cash/cash.service.ts`, migration `CashSessions1795046400000` |
| Ativar o controle | Só o dono, com o adicional Vendas e a escolha de cada pessoa que recebe ou estorna. Converte para INDIVIDUAL as pessoas LEGADO que estiverem na lista, só com a escolha do dono | `cash/cash-activation.service.ts` |
| Desativar o controle | Só com todos os caixas fechados (`CAIXAS_ABERTOS`). As concessões de caixa ficam gravadas, sem efeito | o mesmo serviço |
| Matriz da Equipe | Itens do caixa só com o controle ativo. Receber e estornar exigem "abrir o próprio caixa" só com o controle ativo (`CASH_CONTROL_REQUIRES`) | `team/individual-team-access.ts` |
| Quem abre caixa | O dono, ou um vínculo INDIVIDUAL com `CAIXA_ABRIR`. LEGADO além do dono nunca | `cash/cash-access.ts` |

## 3. Regras depois da transição

"Depois da transição" quer dizer: com a chave da seção 5 ligada. Antes dela, tudo segue como na seção 2.

"Estabelecimento com PDV" é o que tem o recurso `VENDAS` liberado, pelo plano ou por ajuste (`featureEnabled`, a mesma regra que libera ativar o controle).

### 3.1 Recebimento de venda

- Estabelecimento com PDV: receber exige o caixa aberto de quem recebe, inclusive o dono.
  - Com o controle desligado não há caixa possível. A recusa é 409 `CAIXA_OBRIGATORIO_NO_PDV`, com a mensagem "Para receber pelo PDV, o dono precisa ativar o controle de caixa em Configurações > Caixa."
  - Com o controle ativo e sem caixa aberto, segue 409 `CAIXA_NAO_ABERTO`.
  - O código fica diferente de `CAIXA_NAO_ABERTO` para a tela distinguir "abra o seu caixa" de "o dono precisa ativar o controle".
- Estabelecimento sem PDV (perdeu o adicional e ainda tem vendas antigas "A receber"): segue a regra da seção 2. Pela D4, a mudança não impõe caixa a quem não tem PDV.
- Registrar continua igual. A venda fica em "A receber" até alguém com caixa aberto receber. Nada é perdido.
- Reenvio: um recebimento já gravado com a mesma chave continua devolvido como está, mesmo que tenha sido gravado sem caixa antes da transição.

### 3.2 Estorno de recebimento de venda (D3)

- Estabelecimento com PDV: o estorno exige o caixa aberto de quem estorna, com ou sem autorização. Com o controle desligado, a recusa é a mesma da seção 3.1.
- O estorno grava `refund_cash_session_id` com o caixa de quem estorna e lança o movimento `ESTORNO` nesse caixa, como hoje com o controle ativo. O recebimento original não muda: `cash_session_id`, valores, totais e movimentos do caixa original (aberto ou fechado) ficam como estão.
- Um recebimento antigo, gravado sem caixa, também sai do caixa de quem estorna. Só dinheiro conta na gaveta (`cash/cash-math.ts`).
- Reenvio: o estorno repetido com o mesmo motivo continua devolvendo o registro, sem novo movimento.

### 3.3 Desligar o controle (D2)

- Estabelecimento com PDV: a desativação é recusada com 409 `CONTROLE_DE_CAIXA_OBRIGATORIO` e a mensagem "Com o PDV contratado, o controle de caixa não pode ser desligado." A tela não oferece o botão.
- Estabelecimento sem PDV com o controle ativo: desliga nas condições de hoje (todos os caixas fechados).
- Ativar continua sendo escolha do dono, com a escolha de cada pessoa. Nada é ativado pela transição.

### 3.4 Permissões e matriz da Equipe

- Estabelecimento com PDV: receber as próprias vendas, receber vendas de outras pessoas e estornar recebimento de venda passam a exigir "abrir o próprio caixa" sempre, não só com o controle ativo.
- Com o controle desligado, esses três itens aparecem bloqueados, com o motivo "Exige o controle de caixa ativo". Eles não desaparecem. O catálogo passa a explicar o bloqueio em vez de omitir, com o motivo `CAIXA_DESATIVADO`, que o servidor já calcula.
- **Concessões já gravadas:** continuam gravadas. Não são apagadas nem convertidas. Sem o controle, deixam de ter efeito no recebimento até o dono ativar o controle e escolher, na ativação, quem opera caixa. A prévia da ativação já lista essas pessoas.
- **Pessoas LEGADO que recebem:** não podem abrir caixa. Passam a INDIVIDUAL só se o dono escolher isso na ativação, como hoje.
- **Modelos de acesso:** nada muda no conteúdo. Recepcionista e Gerente já sugerem o caixa junto com receber.

### 3.5 Recebimentos da Agenda (D4)

Sem mudança. Com o controle ativo, os recebimentos de atendimento entram no caixa aberto de quem recebe e o exigem. Sem o controle, seguem sem caixa.

**Efeito que o responsável já conhece:** um estabelecimento com PDV que ativar o controle para receber vendas passa também a exigir caixa nos recebimentos da Agenda.

### 3.6 Banco (D5)

Um gatilho nas tabelas de recebimento de venda e de estabelecimentos, válido só com a chave ligada:

- `INSERT` em `sale_payments` sem `cash_session_id`, num estabelecimento com PDV, é recusado;
- `UPDATE` que estorna (`refunded_at` de nulo para preenchido) sem `refund_cash_session_id`, num estabelecimento com PDV, é recusado;
- `UPDATE` em `tenants` que desliga o controle (`cash_control_enabled_at` para nulo), num estabelecimento com PDV, é recusado.

O que o gatilho preserva:

- **Histórico:** ele olha só a linha nova ou a mudança feita agora. Linhas antigas sem caixa não são relidas nem alteradas, e as atualizações que não estornam passam.
- **Isolamento:** ele confere o recurso e o caixa do mesmo `tenant_id` da linha. O vínculo do caixa com quem executa já é conferido pelos gatilhos de hoje.
- **Concorrência:** ligar ou desligar a chave trava a linha dela em `FOR UPDATE`. Os recebimentos, os estornos e a desativação a leem em `FOR SHARE` na mesma transação, depois da linha do estabelecimento, que fica primeiro na ordem de travas de `cash/cash-control.ts`. Uma operação que começou antes termina pela regra antiga. Uma que começa depois segue a nova.
- **Reenvio:** a repetição de um recebimento ou estorno já gravado não escreve nada, então não passa pelo gatilho.

## 4. Transição (D1)

### 4.1 Levantamento preliminar (retrato de 08/12/2026, não é o estado atual)

Tudo aqui foi lido sem escrever no piloto. É um retrato de 08/12/2026 até 19:36 UTC. Não há leitura posterior, então o estado atual pode ser outro. O levantamento definitivo, numa cópia de um backup novo, continua obrigatório antes da transição (seção 4.3).

**Evidências, por horário (08/12/2026, UTC):**

| Horário | Evidência | O que mostra |
|---|---|---|
| 18:21:51 | `cash_control_enabled_at` do E1, igual no backup e nas três leituras abaixo | o controle do E1 foi ativado |
| 19:26:41 | backup do piloto, com 40 migrations e soma conferida, restaurado numa cópia local apagada depois da leitura; consulta completa `docs/runbooks/consultas/impacto-caixa-obrigatorio-somente-leitura.sql`, rodada em 09/12/2026 | a tabela abaixo; o único registro de ativação ou desativação do controle na auditoria é a ativação do E1 |
| 19:27:43 | leitura de estado antes da publicação da API `776aece` (19:32 UTC) | E2 e E3 com PDV e o controle desligado |
| 19:32:49 | leitura de estado depois da publicação | sem mudança |
| 19:34:07 | `cash_control_enabled_at` do E2, visto na leitura seguinte | o controle do E2 foi ativado |
| 19:36:16 | leitura de estado depois da retirada da variável de liberação | E2 com o controle ativo; a auditoria do E2 passou de 43 para 45 registros; na ativação, uma pessoa do E2 que recebe na Agenda passou a acesso individual, com operar caixa |

As leituras de estado trazem, por estabelecimento, PDV, controle, caixas e a contagem da auditoria, mas não as vendas e os recebimentos. Essas colunas da tabela vêm só do backup.

| Estabelecimento | Teste | Situação | PDV | Controle no backup (19:26) | Controle na leitura das 19:36 | A receber | Recebimentos de venda (30 dias), sem caixa / com caixa | Estornos sem caixa | Agenda sem caixa (30 dias) | Caixas abertos | Donos | Outros que recebem venda (LEGADO / INDIVIDUAL) |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| E1 | sim | TRIAL | sim | ativo | ativo | 0 | 1 / 0 | 0 | 0 | 0 | 1 | 0 / 0 |
| E2 | sim | ACTIVE | sim | desligado | ativo desde 19:34:07 | 0 | 0 / 0 | 0 | 0 | 0 | 1 | 0 / 0 |
| E3 | não | TRIAL | sim | desligado | desligado | 0 | 0 / 0 | 0 | 0 | 0 | 1 | 0 / 0 |

- No total, o backup tem 4 estabelecimentos, 3 deles de teste. O quarto, de teste, não tem PDV nem vendas e não é afetado.
- O backup inteiro tem 1 venda, 1 recebimento, nenhum estorno e nenhum caixa aberto.
- **Na leitura das 19:36:16 UTC, só o E3 tinha PDV com o controle desligado.** Ele é o único estabelecimento que não é de teste, em avaliação e sem vendas. E1 e E2 já tinham o controle ativo e não perderiam nada. Nas colunas que vêm do backup, ninguém além dos donos tinha receber ou estornar venda concedido, e não havia vendas "A receber" presas.
- **Correção de 09/12/2026:** a primeira versão desta seção dava E2 e E3 como afetados, com base só no backup das 19:26. O controle do E2 foi ativado às 19:34, depois do backup. Não houve desativação: a auditoria do backup não tem nenhuma desativação do controle. O critério também não mudou: controle ativo é `cash_control_enabled_at` preenchido, tanto nas leituras quanto na consulta.

### 4.2 Aviso (conteúdo aprovado) e data (aguarda aprovação)

Nada aqui está programado nem enviado.

- **Aviso, conteúdo aprovado pelo responsável em 09/12/2026.** Uma faixa nas telas do dono de estabelecimento com PDV e controle desligado: Configurações > Caixa, A receber e Balcão. Texto:

  > A partir de [data], receber e estornar vendas pelo PDV exigirá o controle de caixa ativo e o caixa aberto de quem executar a operação. Registrar vendas continuará permitido sem caixa aberto. Com PDV contratado, o controle não poderá mais ser desligado após essa data.
  >
  > Ao ativar o controle, os recebimentos e estornos da Agenda também passarão a exigir caixa aberto. Em Configurações > Caixa, confira quem poderá operar caixa. Cada pessoa que receber ou estornar deverá abrir o próprio caixa.

  Para estabelecimento com o controle já ativo, um aviso resumido, só em Configurações > Caixa:

  > A partir de [data], com o PDV contratado, o controle de caixa não poderá mais ser desligado.

  Sem e-mail e sem mensagem: o aviso fica só nas telas.
- **Data, ainda não aprovada:** a proposta é publicar o aviso num dia combinado e ligar a obrigatoriedade 14 dias depois. Nem a data nem o prazo de 14 dias estão aprovados.
- **A data do aviso não liga a obrigatoriedade.** Ela só decide se o aviso aparece e o que ele diz. Nenhum código lê a data para ligar a chave, e não há tarefa agendada. Se a data chegar sem a chave ligada, nada muda, e o aviso some no dia seguinte. Por isso o responsável decide antes da data se ela será trocada ou se o aviso sairá, nos dois casos por novo build do web.
- **Antes de ligar a chave**, sempre, mesmo com a data aprovada e já chegada:
  - a autorização explícita do responsável para ligar;
  - um backup novo e conferido;
  - o levantamento de novo sobre a cópia desse backup, com a lista confirmada pelo responsável.

  O roteiro é `docs/runbooks/chave-caixa-obrigatorio-no-pdv.md`.

### 4.3 Etapas

1. **Levantamento definitivo**, só leitura, numa cópia restaurada de um backup novo, nunca no piloto. O backup pede a URL do piloto digitada sem eco pelo operador. O backup, e qualquer outra leitura do piloto, depende de autorização específica do responsável. Com essa autorização, o assistente também pode executá-lo, como no backup de 08/12/2026.
2. **Aviso.** O PR do aviso (#193) fica pronto antes, mas sem efeito: o aviso só aparece com a data na variável `NEXT_PUBLIC_DATA_CAIXA_OBRIGATORIO_NO_PDV`, lida no build do web. Sem ela, nenhuma tela muda. A variável só é definida no build publicado depois de o responsável aprovar a data. Depois da data, o aviso some sozinho, e nada é bloqueado por ele.
3. **Publicação do código com a chave desligada:** API e web no mesmo SHA, pelo roteiro de publicação. Com a chave desligada, nada muda para ninguém, e o retorno ao par anterior continua possível (seção 4.4).
4. **Ligar a chave**, a partir da data aprovada, pelo roteiro `docs/runbooks/chave-caixa-obrigatorio-no-pdv.md`, escrito e ensaiado em banco descartável em 09/12/2026. Ligar exige as condições da seção 4.2, nunca acontece sozinho pela data, e o roteiro confere banco e ambiente antes. Desligá-la depois é uma decisão explícita (seção 4.4), não um retorno automático.

Durante as etapas, um estabelecimento que não ativar o controle continua registrando vendas, que ficam em "A receber". Ninguém perde venda nem histórico.

### 4.4 Retorno: ensaio e produção

**Em produção (piloto):**

- **Nunca executar o `down` da migration 41.** A tabela da chave e os gatilhos ficam. Com a chave desligada, eles não recusam nada.
  - A API publicada (`776aece`) foi testada sobre um banco com a migration 41 e a chave desligada: sobe normalmente, só avisa que há 1 migration que ela não conhece.
  - O web publicado (`268056b`) recebe a mesma matriz da Equipe de antes.
- **Retorno com a chave ainda desligada** (etapa 3, antes de ligar): volte API e web ao par anterior pelo roteiro de publicação e mantenha a migration 41. Não é preciso mexer na chave.
- **Retorno com a chave ligada:** nenhuma das duas peças anteriores convive com a chave ligada. Em ensaio num banco descartável, com a chave ligada:
  - **A API anterior**, com qualquer web, não conhece a chave. Ela tenta receber sem caixa e desligar o controle como antes, e o banco recusa (`AC022`). Nada é gravado sem caixa, mas a operação falha com um erro genérico, sem o código que a tela entende. Oito testes da API anterior falharam por isso.
  - **O web anterior com a API nova** (por exemplo, se o web voltar antes da API) não conhece o motivo `CAIXA_DESATIVADO`, que a API nova manda na matriz da Equipe quando a chave está ligada, e rejeita a resposta. A tela Equipe e acessos não carrega num estabelecimento com PDV e controle desligado. Ele também não tem as mensagens próprias de `CAIXA_OBRIGATORIO_NO_PDV` e `CONTROLE_DE_CAIXA_OBRIGATORIO`. Com a chave desligada, a API nova manda a mesma matriz de antes.

  Por isso a ordem é:
  1. O responsável decide, de forma explícita, suspender a obrigatoriedade. Desligar a chave não é um retorno automático, nem depois de uma falha. Ela suspende só a obrigatoriedade global: não desativa o controle de caixa de ninguém, não fecha caixas e não reverte permissões. Nos estabelecimentos com o controle ativo, receber e estornar continuam exigindo o caixa aberto de quem executa. Só onde o controle está desligado voltam a ser aceitos sem caixa, e o dono volta a poder desligar o controle, por decisão dele.
  2. Desligar a chave pelo roteiro (`docs/runbooks/chave-caixa-obrigatorio-no-pdv.md`, seção 7). Conferir que ela ficou `DESLIGADA` antes de seguir.
  3. Só então voltar API e web ao par anterior, no mesmo SHA, pelo roteiro de publicação. A migration 41 continua aplicada.

  Com a chave desligada, as combinações intermediárias da troca também não têm essas falhas. O web anterior com a API nova recebe a mesma matriz de antes. O web novo aceita as respostas da API anterior, que não trazem `pdvCashRequired`; isso foi conferido pela leitura do código, não no navegador. Voltar API ou web antes de desligar a chave deixa o piloto com as falhas acima durante o intervalo.
- **Retorno do código mantendo a obrigatoriedade:** não existe com o par anterior. O caminho é uma correção para frente sobre o código novo.

**Em ensaio (banco descartável, nunca o piloto):** o `down` pode ser exercitado para conferir a reversibilidade. Ele recusa enquanto a chave estiver ligada. Com a chave desligada, remove a tabela, a função e os gatilhos.

## 5. Implementação (PR próprio)

- **Chave da transição:** migration nova com uma tabela de uma linha só (`pdv_cash_requirement`, com `enabled_at`, `changed_at` e `change_note`, a nota de quem mudou, sem nomes). Ela nasce desligada. Só o roteiro a liga ou desliga (`docs/runbooks/chave-caixa-obrigatorio-no-pdv.md`). Nenhuma rota do web a altera, e ninguém a liga por data.
- **API:**
  - o recebimento e o estorno de venda leem a chave e o recurso `VENDAS` na transação e aplicam as seções 3.1 e 3.2;
  - a desativação aplica a seção 3.3;
  - a visão da equipe e a do caixa passam a informar `pdvCashRequired`;
  - a matriz aplica a seção 3.4.
- **Banco:** o gatilho da seção 3.6, na mesma migration, sem efeito com a chave desligada.
- **Web:** mensagem própria para `CAIXA_OBRIGATORIO_NO_PDV` no Balcão e em "A receber", com o caminho para o dono ativar. Sem o botão de desativar quando a desativação é recusada. Itens da matriz bloqueados com o motivo.
- **Fora deste PR:** o aviso da seção 4.2, em PR próprio, e ligar a chave.

## 6. Testes previstos

- **Políticas e matriz** (`individual-team-access.spec.ts`): com a chave e o PDV, receber e estornar venda exigem `CAIXA_ABRIR` sempre; bloqueio com motivo `CAIXA_DESATIVADO`; concessões antigas preservadas. Sem a chave, tudo como hoje.
- **Banco descartável, por HTTP:**
  - chave desligada: comportamento de hoje, inclusive receber sem caixa com o controle desligado;
  - chave ligada, controle desligado: registrar funciona; receber e estornar são recusados com o código novo, também para o dono; desativar não se aplica;
  - chave ligada, controle ativo: o vendedor registra e outra pessoa recebe no caixa dela; sem caixa aberto, `CAIXA_NAO_ABERTO`; estorno com e sem autorização sai do caixa de quem executa, e o caixa original fica com os mesmos totais e movimentos;
  - chave ligada: desativar com PDV é recusado; sem PDV, desativa;
  - reenvio de recebimento e de estorno já gravados devolve o registro, também quando gravados antes de ligar a chave;
  - Agenda sem mudança, com a chave ligada;
  - isolamento: outro estabelecimento recebe 404.
- **Gatilho:** com a chave ligada, `INSERT` sem caixa, estorno sem caixa e desativação com PDV recusados direto no banco; linhas antigas sem caixa intactas e atualizáveis no que não é estorno; com a chave desligada, nada recusado.
- **Concorrência** (no PR #192, sincronizada por `pg_blocking_pids`, sem depender de tempo):
  - ligar a chave enquanto um recebimento espera por ela: o recebimento segue a regra nova e nada é gravado;
  - um recebimento que começou antes termina pela regra antiga, e ligar a chave espera por ele;
  - fechar o caixa enquanto o recebimento espera a venda: o recebimento é recusado e nada entra no caixa fechado;
  - desativar enquanto um recebimento com caixa espera: a desativação é recusada e o recebimento entra no caixa.
- **Navegador:** Balcão e "A receber" com a chave ligada, com e sem caixa aberto; a mensagem para o dono ativar o controle; Configurações > Caixa sem o botão de desativar; a matriz com os itens bloqueados e explicados. Em 1280, 390 e 360 px, claro e escuro.

## 7. Estado e retomada

- **09/12/2026:**
  - decisão e diretrizes D1 a D5 registradas na branch `docs/caixa-obrigatorio-no-pdv` (PR #190, worktree `C:/wt/caixa-obrigatorio`);
  - levantamento preliminar feito numa cópia do backup de 08/12/2026 19:26 UTC, já apagada;
  - aviso e data propostos, aguardando aprovação;
  - implementação no PR #192 (branch `feat/caixa-obrigatorio-no-pdv`, worktree `C:/wt/caixa-pdv-impl`), com a chave desligada; sem merge e sem deploy antes da revisão.
- **09/12/2026, ajustes da revisão:**
  - seção 4.1 corrigida: E2 ativou o controle às 19:34 UTC de 08/12, depois do backup; na leitura das 19:36 UTC, só o E3 estava afetado;
  - seção 4.4 nova: retorno em ensaio e em produção;
  - conteúdo do aviso aprovado; a data e o prazo de 14 dias continuam sem aprovação;
  - aviso implementado no PR #193 (branch `feat/aviso-caixa-obrigatorio`, worktree `C:/wt/aviso-caixa`), sem efeito enquanto a variável da data não for definida;
  - testes de concorrência incluídos no PR #192.
- **09/12/2026, preparação sem merge nem publicação:**
  - roteiro da chave escrito (`docs/runbooks/chave-caixa-obrigatorio-no-pdv.md`, scripts em `docs/runbooks/chave-caixa-obrigatorio/`) e ensaiado num banco descartável com a migration 41. Resultado na seção 9 do roteiro;
  - a data do aviso não liga a chave (seção 4.2). Ligar continua exigindo a autorização do responsável, um levantamento atualizado e um backup conferido;
  - o backup depende de autorização específica do responsável, e não de quem executa (seção 4.3);
  - mapa técnico completado: a linha do aviso e da chave e o item de operação.
- **Integração dos PRs #190 a #193.** Os quatro partem de `0b8cc2d`, ainda o head da integração.
  - **Conferência:** o merge de cada par e o dos quatro juntos não têm conflito. Os quatro juntos, num ensaio local sem push, passaram em:
    - typecheck, build e lint do backend;
    - tipos e lint do web;
    - unitários de `team`, `cash` e `sales` no backend e de `equipe`, `caixa`, `vendas`, `conta` e `servicos` no web.

    Num teste temporário, o modelo de acesso não marcou receber venda bloqueado pelo caixa obrigatório e mostrou o motivo.
  - **Ordem proposta**, cada merge só depois da revisão e com o CI verde no head final:
    1. **#192** (implementação), como está: o CI já passou sobre a base atual.
    2. **#193** (aviso), depois do #192. Atualizar a branch com um merge da integração, sem rebase nem force push, e esperar o CI no head novo. Motivo: os dois mudam `src/app/conta/configuracoes/caixa/page.tsx`.
    3. **#190** (este plano e o roteiro), depois dos dois, porque o mapa técnico e o roteiro citam o código deles. Só documentação: não precisa atualizar a branch nem rodar CI.
    4. **#191** (modelos de acesso), quando o responsável aprovar a revisão visual. Merge com o mesmo cuidado: atualizar a branch com a integração e esperar o CI, porque ele e o #192 mudam a Equipe (`team.service.ts`, contratos e motivos da matriz). Nessa atualização, entra como teste permanente o caso do modelo com o caixa obrigatório. Se o #191 for aprovado antes do merge do #192, ele entra primeiro, sem atualização, e quem atualiza e ganha o teste é o #192.
  - **Testes:** só a atualização de branch com mudança de código na base repete o CI. A entrada de documentação na base não repete nada.
- **10/12/2026, decisões do responsável, sem merge, publicação nem data:**
  - desligar a chave não exige backup novo. Continuam obrigatórios a autorização específica, a conferência do ambiente, a transação e a conferência posterior (roteiro, seção 7);
  - nenhuma falha leva a desligar automaticamente;
  - explicação corrigida no roteiro (seção 7), no `desligar.sql` e na seção 4.4: desligar suspende só a obrigatoriedade global. Não desativa controles, não fecha caixas e não reverte permissões. Com o controle ativo, o caixa aberto continua exigido; conferido no código do PR #192 (`sale-payments.service.ts`: com o controle ativo, `caixaAbertoDe` vale com a chave ligada ou desligada);
  - ordem de integração mantida. O teste permanente da interação entre modelos de acesso e caixa obrigatório entra na atualização do PR que fizer o merge depois (o #191, na ordem proposta);
  - sem nova frente de preparação. Os limites não ensaiados continuam explícitos e são verificados antes da primeira operação real (roteiro, seções 2 e 9);
  - o responsável vai conferir as duas demonstrações (aviso e modelos de acesso).
- **10/12/2026, revisão das demonstrações e merge:**
  - o responsável concluiu a revisão das duas demonstrações: feito;
  - merge autorizado, na ordem #192, #193, #190 e #191. Publicação, migration 41 no piloto, data do aviso e ligar a chave não estão autorizados;
  - #192 mesclado como `bc6e2eb` e #193 como `9ed1532`, cada um com o CI verde no head final. Este PR (#190) é só documentação; o #191 entra por último, com o teste permanente da interação entre modelos e caixa obrigatório.
- **Falha intermitente conhecida, fora destes PRs** (registro principal no plano dos modelos de acesso, `docs/plans/modelos-de-acesso.md`, e no PR #191): `backend/test/caixa-adicional-postgres.db-e2e-spec.ts:246`, neste computador e também no CI.
  - **Comprovado na revisão de 09/12/2026:** o código da API publicada (`776aece`) falhou nesse teste em 4 de 4 execuções num banco descartável com a migration 41, e em 2 de 3 num banco só com a migration 40. A falha não depende da migration 41.
  - **Comprovado antes:** nas falhas, a idade da confirmação de senha fica negativa, com o relógio do Node alguns milissegundos atrás do `now()` do PostgreSQL.
  - **Comprovado em 10/12/2026:** falhou também no CI (Linux), no PR #191, head `25cf1bb` (run 48535667811). A hipótese de diferença de relógios só no Windows está descartada.
  - **Corrigido só no teste, no PR #191:** a confirmação é gravada um minuto no passado, dentro da janela de 10 minutos, como no spec novo do PR #192. A validação da API não mudou.
- **10/12/2026, #191 mesclado e roteiro da migration 41:**
  - teste do relógio corrigido no próprio #191, como o responsável escolheu. A confirmação passou a ser gravada um minuto no passado; os testes de confirmação expirada continuam e a validação da API não mudou;
  - CI verde no head final `a7b670a` (run 48539006937); #191 mesclado como `3746771`, com a branch preservada. Os quatro PRs estão na integração;
  - **SHA candidato, API e web:** `37467710dfb1d6db02e95141890cbe14e1263b0c`. Entre a API publicada (`776aece`) e ele, a única migration nova é a 41;
  - roteiro específico escrito: `docs/runbooks/publicacao-caixa-obrigatorio.md`, com os scripts em `backend/scripts/publicacao-caixa-obrigatorio/`, na branch `ops/publicacao-caixa-obrigatorio` (worktree `C:/wt/pub-caixa-obrigatorio`). Ensaiado só com dados fictícios e aprovado (roteiro, seção 8);
  - não autorizados: backup novo, acesso ao banco real, migration no piloto, deploy, data do aviso e ligar a chave.
- **10/12/2026, kit mesclado e etapas 1 a 4 sobre o piloto:**
  - PR #194 (roteiro e kit) revisado e mesclado como `e22eff3`, com o CI verde no head final `e596ad6` e a branch preservada. A candidata continua `3746771`;
  - etapas 1 a 4 do roteiro feitas e aprovadas, com o piloto só lido. Resultado na seção 9 do roteiro;
  - **Render:** API em `776aece` e web em `268056b`, Auto-Deploy desligado nos dois, sem a variável da data;
  - **Backup:** de 13:03 UTC, com 40 migrations e restauração igual ao backup;
  - **Ensaio na cópia:** aprovado, incluindo o retorno ao par atual sobre a 41. A cópia restaurada foi apagada; o backup ficou;
  - não autorizados: migration no piloto, deploy, data do aviso e ligar a chave.
- **10/12/2026, publicação no piloto com a chave desligada** (autorizada pelo responsável; horários em UTC):
  - backup de 13:03 ainda válido (uns 20 minutos), sem refazer backup, restauração nem ensaio;
  - **migration 41** aplicada pelo kit às 13:23, em 5,4 s: só mudou o que ela declara, 41 de 41 e chave desligada. A API anterior respondeu `/health` com 200 sobre a 41;
  - **API** em `37467710dfb1d6db02e95141890cbe14e1263b0c` (deploy `dep-dcdaghl9el5s73e70lk0`, `live` às 13:26:37), com as 41 migrations confirmadas no log e `/health` com 200;
  - **web** no mesmo SHA (deploy `dep-dcdahauq1p3s73e6hge0`, `live` às 13:29:26), sem `NEXT_PUBLIC_DATA_CAIXA_OBRIGATORIO_NO_PDV`: o aviso não tem data e não aparece;
  - **conferência sem login:** 41 migrations, chave desligada, contagens iguais às de antes, logs sem erro, Auto-Deploy desligado e `RETORNO: PERMITIDO agora` para API `776aece` e web `268056b` com o banco na 41. Nada além da migration foi escrito no piloto. Detalhes na seção 10 do roteiro;
  - **conferência com login:** ficou com o responsável. Nenhuma tela com login foi aberta na publicação;
  - não autorizados: data do aviso e ligar a chave.
- **10/12/2026, conferência com login:** o responsável registrou "feito".
- **10/12/2026, obrigatoriedade ligada no piloto** (horários em UTC; detalhes na seção 11 do roteiro da chave):
  - **decisão do responsável:** ligar sem aviso e sem o prazo de 14 dias, porque não há clientes em operação. Fora da autorização: data do aviso, ativação de controles, conversão de acessos, abertura de caixas, deploy e transações de teste;
  - **backup** de 15:10, com a restauração igual ao backup e o levantamento atualizado na cópia, sem nada que contradissesse a ausência de clientes em operação;
  - **primeira tentativa:** parou na checagem de TLS do lado do banco, que não funciona no Neon. Nada foi gravado;
  - **correção:** TLS exigido e comprovado pelo cliente, com o lançador `chave.mjs`, ensaiado num banco descartável e mesclado no PR #196 (`caf3339`);
  - **ligada às 16:10:07**, com `LIGADA_AGORA`. A conferência posterior mostrou a chave `LIGADA`, o mesmo levantamento e a impressão de controles, acessos, caixas, vendas e recebimentos idêntica à de antes. API e web com 200, mesmos deploys;
  - **efeito:** o E3, único fora de teste com Vendas, não recebe nem estorna venda até o dono ativar o controle e abrir o caixa. E1 e E2 não podem mais desligar o controle;
  - **conferência com login:** feita pelo responsável, que informou em 10/12/2026 que está tudo certo.
- **Par de retorno:** web `268056b` e depois API `776aece`, com o banco na 41, só com `retorno` mostrando `PERMITIDO agora` e com autorização para cada passo. O `down` da 41 nunca é usado. Com a chave ligada, desligar vem antes (seção 4.4 e roteiro da chave, seção 7), e só por decisão do responsável.
- **Só neste computador:** o backup do piloto de 10/12/2026, em `%USERPROFILE%/AgendaCloud-operacoes/publicacao-caixa-obrigatorio-piloto-2026-12-10T13-03-24Z` (dump, manifesto, conferência da restauração e `ensaio.json`; sem cópia restaurada).
- **Só neste computador:** a pasta do ensaio fictício, em `%USERPROFILE%/AgendaCloud-operacoes/publicacao-caixa-obrigatorio-simulado-2026-12-10T12-18-24Z`, e a worktree compilada do par anterior, em `C:/wt/par-268056b`.
- **Só neste computador:** o backup usado, em `%USERPROFILE%/AgendaCloud-operacoes/lote-permissoes-pdv-piloto-2026-12-08T19-26-41Z`, e as leituras de estado de 08/12, em `%USERPROFILE%/AgendaCloud-operacoes/publicacao-caixa-pdv-2026-12-08`.
- **Só neste computador:** o ensaio do roteiro da chave, em `%USERPROFILE%/AgendaCloud-operacoes/teste-chave-caixa` (scripts `testar.ps1` e `testar-funcao.ps1`, resultados e o banco descartável na porta 55487, parado).
- **Só neste computador:** o backup de 15:10 usado para ligar, em `%USERPROFILE%/AgendaCloud-operacoes/publicacao-caixa-obrigatorio-piloto-2026-12-10T15-10-15Z` (dump, manifesto e conferência da restauração; sem cópia restaurada), e os scripts e resultados do ensaio do lançador e das impressões, em `%USERPROFILE%/AgendaCloud-operacoes/chave-caixa-tls-no-cliente-2026-12-10` (sem dados; o banco descartável foi apagado).
- **Data e prazo da transição:** dispensados pelo responsável em 10/12/2026. A variável da data do aviso continua sem valor, e o aviso não aparece.
