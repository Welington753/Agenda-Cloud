# Caixa aberto obrigatório para receber pelo PDV

Plano separado dos modelos de acesso (`docs/plans/modelos-de-acesso.md`). Registra a decisão do responsável de 09/12/2026 e o que ela muda. **Nada aqui foi implementado.** A implementação depende das respostas da seção 6.

## 1. Decisão (09/12/2026, opção 1)

- Registrar uma venda não exige caixa aberto.
- Receber o pagamento de uma venda pelo PDV exige o próprio caixa aberto de quem recebe.
- O vendedor pode registrar, e outra pessoa autorizada recebe no caixa dela.
- Desligar o controle de caixa não pode permitir receber pelo PDV sem caixa.

Limites desta mudança, também do responsável:

- é separada dos modelos de acesso, em outro PR;
- nenhum controle de caixa é ativado automaticamente em produção;
- nenhum acesso é convertido automaticamente em produção.

**O que muda em relação ao que vale hoje:** o controle de caixa é opcional por estabelecimento (decisão de 26/11/2026, `docs/plans/permissoes-individuais.md`, seção 4.1). Sem ele, a venda é recebida sem caixa. Com a opção 1, um estabelecimento com Vendas só recebe pelo PDV com o controle ativo e o caixa de quem recebe aberto. O item "gatilho que torna o caixa obrigatório" da seção 10 de `docs/plans/pdv-balcao.md` (grupo 6) passa a ter decisão: a obrigatoriedade vale para o recebimento de vendas, em todo estabelecimento.

## 2. Como funciona hoje (código em `0b8cc2d`)

| Ponto | Hoje | Onde |
|---|---|---|
| Registrar venda | Nunca exige caixa. Com o controle ativo, a venda fica no caixa aberto de quem registra, se houver | `caixaAbertoOpcional`, `sales/sales.service.ts` |
| Receber venda | Com o controle ativo, exige o caixa aberto de quem recebe (409 `CAIXA_NAO_ABERTO`). Sem ele, recebe sem caixa (`cash_session_id` nulo) | `sales/sale-payments.service.ts` (`controleDeCaixa`, `caixaAbertoDe`) |
| Estornar recebimento de venda | Com o controle ativo, sai do caixa aberto de quem estorna, inclusive com autorização. Sem ele, sem caixa | o mesmo serviço |
| Receber e estornar atendimento (Agenda) | A mesma regra da venda, pelo mesmo controle | `payments/payments.service.ts` |
| Valor entregue e troco | Só com o controle ativo (`ENTREGUE_SO_COM_CAIXA`) | `sale-payments.service.ts` |
| Abrir caixa | Só com o controle ativo. Um gatilho do banco recusa caixa sem controle (`AC017`) | `cash/cash.service.ts`, migration `CashSessions1795046400000` |
| Ativar o controle | Só o dono, com o adicional Vendas e a escolha de cada pessoa que recebe ou estorna. Converte para INDIVIDUAL as pessoas LEGADO que estiverem na lista, só com a escolha do dono | `cash/cash-activation.service.ts` |
| Desativar o controle | Só com todos os caixas fechados (`CAIXAS_ABERTOS`). As concessões de caixa ficam gravadas, sem efeito | o mesmo serviço |
| Matriz da Equipe | Itens do caixa só com o controle ativo. Receber e estornar exigem "abrir o próprio caixa" só com o controle ativo (`CASH_CONTROL_REQUIRES`) | `team/individual-team-access.ts` |
| Quem abre caixa | O dono, ou um vínculo INDIVIDUAL com `CAIXA_ABRIR`. LEGADO além do dono nunca | `cash/cash-access.ts` |

## 3. Proposta

### 3.1 Recebimento de venda

Em todo estabelecimento, receber uma venda exige o caixa aberto de quem recebe, inclusive o dono.

- Com o controle desligado não há caixa possível. O recebimento é recusado com um código próprio, por exemplo 409 `CAIXA_OBRIGATORIO_NO_PDV`, e a mensagem explica que o dono precisa ativar o controle de caixa em Configurações.
- O código fica diferente de `CAIXA_NAO_ABERTO` para a tela distinguir "abra o seu caixa" de "o dono precisa ativar o controle".
- Registrar continua igual. A venda fica em "A receber" até alguém com caixa aberto receber. Nada é perdido.

### 3.2 Estorno de recebimento de venda

**Recomendação:** exigir o caixa aberto de quem estorna em todo estabelecimento, como no recebimento: o estorno sai da gaveta de quem executa, regra já aprovada.

Um recebimento antigo, gravado sem caixa, também passa a sair do caixa de quem estorna. O movimento segue as contas atuais da gaveta: só dinheiro conta na gaveta (`cash/cash-math.ts`).

Com o controle desligado, o estorno é recusado com o mesmo código da seção 3.1. Decisão D3.

### 3.3 Desligar o controle

Desligar continua possível nas condições de hoje (todos os caixas fechados). Pela decisão, isso não libera o recebimento sem caixa: com o controle desligado, o PDV deixa de receber, pela seção 3.1. A tela de desativação passa a avisar: "Sem o controle de caixa, ninguém recebe vendas pelo PDV."

Alternativa: recusar a desativação enquanto o estabelecimento tiver o adicional Vendas. Decisão D2.

### 3.4 Permissões e matriz da Equipe

- Receber as próprias vendas, receber vendas de outras pessoas e estornar recebimento de venda passam a exigir "abrir o próprio caixa" sempre, não só com o controle ativo.
- Com o controle desligado, esses três itens aparecem bloqueados, com o motivo: "Exige o controle de caixa ativo". Eles não desaparecem.
- Para isso, o catálogo passa a explicar o bloqueio em vez de omitir. O motivo novo é `CAIXA_DESATIVADO`, que o servidor já calcula e a tela ainda não recebe.
- **Concessões já gravadas sem caixa:** continuam gravadas. Não são apagadas nem convertidas. Deixam de ter efeito no recebimento até o dono ativar o controle e escolher, na ativação, quem opera caixa. A prévia da ativação já lista essas pessoas.
- **Pessoas LEGADO que recebem:** não podem abrir caixa. Passam a INDIVIDUAL só se o dono escolher isso na ativação, como hoje.
- **Modelos de acesso:** nada muda no conteúdo. Recepcionista e Gerente já sugerem o caixa junto com receber. Com o controle desligado, receber fica de fora, com o motivo.

### 3.5 Recebimentos da Agenda

A decisão fala só do PDV. **Recomendação:** manter a regra aprovada em 26/11/2026. Com o controle ativo, os recebimentos de atendimento também entram no caixa aberto de quem recebe. Sem ele, seguem sem caixa.

**Efeito que o responsável precisa saber:** um estabelecimento com Vendas vai precisar ativar o controle para receber pelo PDV. Ao ativar, os recebimentos da Agenda desse estabelecimento também passam a exigir caixa aberto.

Alternativa: separar os dois. A Agenda entraria no caixa só quando quem recebe tiver caixa aberto, sem exigir. Isso muda a decisão de 26/11/2026 e cria dois comportamentos no mesmo controle. Decisão D4.

### 3.6 Banco

A garantia final fica num gatilho. Um recebimento de venda novo só é gravado com `cash_session_id` preenchido, e um estorno novo só com `refund_cash_session_id`. Linhas antigas não mudam.

O gatilho fecha o retorno ao par anterior: depois dele, uma versão antiga da API, que recebe sem caixa, passa a falhar no banco. Por isso entra numa etapa própria, depois de a regra na aplicação estar publicada e conferida. Decisão D5.

## 4. Estabelecimentos com o controle desligado

Ninguém é ativado nem convertido. A transição proposta tem três etapas.

1. **Levantamento, só leitura, numa cópia restaurada de um backup novo, nunca no piloto** (roteiro em `docs/runbooks/`):
   - estabelecimentos com Vendas e o controle desligado;
   - vendas "A receber" em cada um;
   - recebimentos de venda dos últimos 30 dias sem caixa;
   - pessoas com receber ou estornar venda concedidos, por modelo (LEGADO ou INDIVIDUAL), e se já têm `CAIXA_ABRIR`.

   As consultas ficam em `docs/runbooks/consultas/`. Nada é escrito.
2. **Aviso antes da obrigatoriedade:**
   - nas telas do dono (Configurações > Caixa, A receber e Balcão), um aviso de que, a partir da data combinada, receber pelo PDV exigirá o controle de caixa ativo e o caixa aberto de quem recebe, com o caminho para ativar;
   - a API não muda nesta etapa. A data é decisão D1.
3. **Obrigatoriedade:** a regra das seções 3.1 a 3.4, publicada com API e web no mesmo SHA, pelo roteiro de publicação. Depois de conferida, o gatilho da seção 3.6, se aprovado.

Durante as etapas 2 e 3, um estabelecimento que não ativar continua registrando vendas, que ficam em "A receber". Ninguém perde venda nem histórico.

## 5. Testes previstos

- **Políticas e matriz** (`individual-team-access.spec.ts`): receber e estornar venda exigem `CAIXA_ABRIR` sempre; bloqueio com motivo `CAIXA_DESATIVADO`; concessões antigas preservadas.
- **Banco descartável, por HTTP:**
  - controle desligado: registrar funciona e receber é recusado com o código novo, também para o dono;
  - controle ativo: o vendedor registra e outra pessoa recebe no caixa dela;
  - sem caixa aberto, `CAIXA_NAO_ABERTO`;
  - estorno com e sem autorização sai do caixa de quem executa;
  - desativar e receber de novo é recusado;
  - Agenda: a regra escolhida em D4;
  - isolamento: outro estabelecimento recebe 404;
  - a contagem de linhas novas sem caixa fica em zero.
- **Gatilho** (se aprovado): insert sem caixa recusado e linhas antigas intactas.
- **Navegador:** Balcão e "A receber" com e sem caixa aberto, a mensagem de "ative o controle" para o dono, o aviso na desativação e a matriz com os itens bloqueados e explicados, em 1280, 390 e 360 px, claro e escuro.

## 6. Decisões pendentes do responsável

- **D1.** Data da obrigatoriedade e duração do aviso (etapa 2). Exemplo: aviso publicado hoje, obrigatoriedade em 15 dias.
- **D2.** Desativar o controle com Vendas contratado: continua possível, e o PDV para de receber (recomendado, seção 3.3), ou fica recusado enquanto houver Vendas?
- **D3.** Estorno de recebimento de venda também exige caixa aberto em todo estabelecimento? Recomendado sim (seção 3.2).
- **D4.** Agenda: mantém a regra de hoje, em que com o controle ativo também exige caixa (recomendado), ou passa a entrar no caixa só quando houver um aberto, sem exigir?
- **D5.** Gatilho no banco depois da etapa 3? Fecha o retorno ao par anterior.

## 7. Estado e retomada

- **09/12/2026:** decisão registrada e plano escrito, na branch `docs/caixa-obrigatorio-no-pdv` (worktree `C:/wt/caixa-obrigatorio`), separada do PR dos modelos de acesso. Nenhum código e nenhum levantamento feitos.
- **Próximo passo:** respostas de D1 a D5. Depois, o levantamento numa cópia restaurada de um backup novo, com autorização, e a implementação em PR próprio.
