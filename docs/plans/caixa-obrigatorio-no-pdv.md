# Caixa aberto obrigatório para receber pelo PDV

Plano separado dos modelos de acesso (`docs/plans/modelos-de-acesso.md`). Registra a decisão do responsável de 09/12/2026, as diretrizes D1 a D5 aprovadas no mesmo dia e o que elas mudam.

**Estado:** a implementação fica em PR próprio, com a obrigatoriedade desligada por uma chave no banco (seção 5). Aplicar a obrigatoriedade em produção depende de o responsável aprovar a transição (seção 4). Nenhum controle de caixa é ativado e nenhum acesso é convertido automaticamente.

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

### 4.1 Levantamento preliminar

- **Feito em 09/12/2026**, só leitura, com `docs/runbooks/consultas/impacto-caixa-obrigatorio-somente-leitura.sql`.
- Rodou numa cópia local restaurada do backup do piloto de 08/12/2026 19:26 UTC, com 40 migrations e soma conferida. A cópia foi apagada depois da leitura.
- Esse backup é anterior à publicação da API `776aece`, de 08/12/2026 19:32 UTC, que liberou a ativação do caixa para todo estabelecimento com Vendas. O estado atual pode ser outro: o levantamento definitivo precisa de um backup novo (seção 4.3).

| Estabelecimento | Teste | Situação | PDV | Controle | A receber | Recebimentos de venda (30 dias), sem caixa / com caixa | Estornos sem caixa | Agenda sem caixa (30 dias) | Caixas abertos | Donos | Outros que recebem (LEGADO / INDIVIDUAL) |
|---|---|---|---|---|---|---|---|---|---|---|---|
| E1 | sim | TRIAL | sim | ativo | 0 | 1 / 0 | 0 | 0 | 0 | 1 | 0 / 0 |
| E2 | sim | ACTIVE | sim | desligado | 0 | 0 / 0 | 0 | 0 | 0 | 1 | 0 / 0 |
| E3 | não | TRIAL | sim | desligado | 0 | 0 / 0 | 0 | 0 | 0 | 1 | 0 / 0 |

- No total, a cópia tem 4 estabelecimentos, 3 deles de teste. O quarto, de teste, não tem PDV nem vendas e não é afetado.
- Toda a cópia tem 1 venda, 1 recebimento, nenhum estorno e nenhum caixa aberto.
- **Afetados de fato:** E2 e E3 perdem o recebimento pelo PDV até o dono ativar o controle. E1 já tem o controle ativo e não perde nada. Ninguém além dos donos tem receber ou estornar concedido. Não há vendas "A receber" presas nem pessoas para converter.

### 4.2 Aviso e data propostos (aguardam aprovação)

Nada aqui está programado nem enviado.

- **Aviso:** uma faixa nas telas do dono de estabelecimento com PDV e controle desligado: Configurações > Caixa, A receber e Balcão. Texto proposto:

  > A partir de [data], receber vendas pelo PDV vai exigir o controle de caixa ativo e o caixa aberto de quem recebe. Registrar vendas continua igual. Ative o controle em Configurações > Caixa.

  Para estabelecimento com o controle ativo, uma linha em Configurações > Caixa:

  > A partir de [data], com o PDV contratado, o controle de caixa não poderá mais ser desligado.

  Sem e-mail e sem mensagem: o aviso fica só nas telas.
- **Data proposta:** aviso publicado num dia combinado e obrigatoriedade 14 dias depois. O impacto medido é pequeno: um estabelecimento real, em avaliação e sem vendas. Mesmo assim, 14 dias dão ao dono duas semanas de uso normal para ver o aviso e ativar o controle.
- **Antes de ligar a chave:** um backup novo, o levantamento de novo sobre a cópia, e o responsável confirma a lista e a data.

### 4.3 Etapas

1. **Levantamento definitivo**, só leitura, numa cópia restaurada de um backup novo, nunca no piloto. O backup pede a URL do piloto digitada sem eco pelo operador.
2. **Aviso**, só depois da aprovação da data. Pelo texto da seção 4.2, ele exige um ajuste pequeno no web, em PR próprio.
3. **Publicação do código com a chave desligada:** API e web no mesmo SHA, pelo roteiro de publicação. Com a chave desligada, nada muda para ninguém, e o retorno ao par anterior continua possível.
4. **Ligar a chave**, na data aprovada, por um passo de roteiro com backup antes. Desligá-la volta à regra da seção 2, sem perder nada do que foi gravado.

Durante as etapas, um estabelecimento que não ativar o controle continua registrando vendas, que ficam em "A receber". Ninguém perde venda nem histórico.

## 5. Implementação (PR próprio)

- **Chave da transição:** migration nova com uma tabela de uma linha só (`pdv_cash_requirement`, com `enabled_at`, quem ligou e a chave do pedido). Ela nasce desligada. Só o passo de roteiro a liga ou desliga. Nenhuma rota do web a altera, e ninguém a liga por data.
- **API:**
  - o recebimento e o estorno de venda leem a chave e o recurso `VENDAS` na transação e aplicam as seções 3.1 e 3.2;
  - a desativação aplica a seção 3.3;
  - a visão da equipe e a do caixa passam a informar `pdvCashRequired`;
  - a matriz aplica a seção 3.4.
- **Banco:** o gatilho da seção 3.6, na mesma migration, sem efeito com a chave desligada.
- **Web:** mensagem própria para `CAIXA_OBRIGATORIO_NO_PDV` no Balcão e em "A receber", com o caminho para o dono ativar. Sem o botão de desativar quando a desativação é recusada. Itens da matriz bloqueados com o motivo.
- **Fora deste PR:** o aviso da seção 4.2 e ligar a chave.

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
- **Gatilho:** com a chave ligada, `INSERT` sem caixa, estorno sem caixa e desativação com PDV recusados direto no banco; linhas antigas sem caixa intactas e atualizáveis no que não é estorno; com a chave desligada, nada recusado; ligar a chave em paralelo com um recebimento segue a ordem de travas.
- **Navegador:** Balcão e "A receber" com a chave ligada, com e sem caixa aberto; a mensagem para o dono ativar o controle; Configurações > Caixa sem o botão de desativar; a matriz com os itens bloqueados e explicados. Em 1280, 390 e 360 px, claro e escuro.

## 7. Estado e retomada

- **09/12/2026:**
  - decisão e diretrizes D1 a D5 registradas na branch `docs/caixa-obrigatorio-no-pdv` (PR #190, worktree `C:/wt/caixa-obrigatorio`);
  - levantamento preliminar feito numa cópia do backup de 08/12/2026 19:26 UTC, já apagada;
  - aviso e data propostos, aguardando aprovação;
  - implementação no PR #192 (branch `feat/caixa-obrigatorio-no-pdv`, worktree `C:/wt/caixa-pdv-impl`), com a chave desligada; sem merge e sem deploy antes da revisão.
- **Só neste computador:** o backup usado, em `%USERPROFILE%/AgendaCloud-operacoes/lote-permissoes-pdv-piloto-2026-12-08T19-26-41Z`.
- **Próximo passo:** o responsável aprova o aviso e a data (seção 4.2) e revisa o PR #192. Depois, backup novo e levantamento definitivo antes de ligar a chave.
