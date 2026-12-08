# Plano: permissões individuais, autorização pontual e caixas independentes

Data: 26/11/2026, revisão 4. Situação: decisões de negócio aprovadas em 26/11/2026; etapas 1 a 5 mescladas (#154 a #171), exceto a delegação das áreas administrativas (escolha 2); a tela "A receber" e o detalhe limitado mesclados (#177, seção 2.5); o plano da delegação em `docs/plans/delegacoes-administrativas.md`; itens do PDV no plano complementar (ver "Estado e retomada" no fim). Nada foi migrado no piloto nem publicado.

Protótipo: `AgendaCloud-operacoes/prototipos/pdv-nova-venda/index.html`, fora do repositório (tela "Fluxo e decisões" e cenário de exemplo). A seção 9 lista o que o protótipo ainda mostra diferente desta revisão.

Plano complementar: `docs/plans/pdv-balcao.md` (Balcão, venda digitada, venda em espera, troco e produto disponível).

Código inspecionado: árvore `4e0d841` (igual a `8f71335`, o que está no piloto), em `C:\wt\vendas-pr4`.

## Decisões aprovadas (26/11/2026, não reabrir)

As referências a "escolha N" no texto apontam para a decisão N da lista "Escolhas resolvidas" abaixo.

**Gerais:**
- **O cargo é texto livre e não concede nada.** Permissões são individuais.
- **Cada funcionário tem o próprio caixa.** Os caixas são independentes, e vários podem ficar abertos ao mesmo tempo.
- **Só o dono consulta caixas de outras pessoas e caixas fechados,** inclusive o próprio caixa depois de fechado e inclusive depois de "Liberar tudo". Nenhuma permissão concede essa consulta.
- **Abrir e fechar caixa são permissões separadas,** sem concessão automática. Quem hoje recebe não ganha caixa. As concessões de caixa são escolhidas pelo dono na ativação (seção 4.1), que é explícita, com conferência das pessoas afetadas e sem conceder nem retirar nada por omissão.
- **Unificar clientes é só do dono** (decisão de 19/11).
- **Venda digitada e venda em espera estão aprovadas** (plano do PDV).
- **Pagamento parcial ou dividido fica fora desta versão.** Continua um recebimento integral por venda.

**Escolhas resolvidas:**
1. **Recebimentos da Agenda entram no caixa** quando o controle estiver ativo, identificados como Atendimento. Vendas e atendimentos mantêm indicadores separados; o ticket médio nunca mistura os dois (seção 4.8).
2. **Áreas administrativas delegáveis:** Visão geral, configurações, comissões de todos e gestão da equipe viram permissões concedíveis separadamente. O delegado nunca altera o próprio acesso nem o do dono, e nunca concede o que não tem (seção 7). Titularidade, portal administrativo e contratação continuam fora do estabelecimento. Etapas e situação de cada área: `docs/plans/delegacoes-administrativas.md` (comissões de todos e Visão geral implementadas em 07/12/2026).
3. **Estorno:** sai do caixa aberto de quem executa a devolução, ligado ao recebimento original. Só dinheiro afeta a gaveta. Caixa fechado não muda.
4. **Caixa esquecido:** o dono pode encerrar o caixa de outra pessoa, com o valor realmente contado ou como "Encerrado sem conferência". Sem contagem, a diferença fica desconhecida (NULL), nunca zero por suposição (seção 4.4).
5. **Autorizar** exige a permissão `*_AUTORIZAR` e a ação em GRANTED (permissão direta), respeitando as restrições do dono. Sem limite de valor nesta versão.
6. **Cancelar a própria venda** não exige consultar as vendas de outras pessoas. Continuam o motivo, o histórico e o estorno prévio quando houver recebimento. Vale no modelo INDIVIDUAL; o LEGADO mantém a regra atual.
7. **Própria agenda** é concedível no modelo INDIVIDUAL (`ATENDIMENTO_PROPRIO_VER`); o LEGADO mantém o acesso automático de hoje.
8. **Controle de caixa é opcional por estabelecimento.** Depois de ativado, os recebimentos abrangidos exigem caixa aberto. Para desativar, todos os caixas precisam estar fechados; o histórico permanece.

## 1. Como a autorização funciona hoje

### Papéis e vínculo

- `memberships.role` usa o enum `establishment_role`, com os valores DONO, GERENTE, RECEPCIONISTA e PROFISSIONAL.
- Quando há profissional ligado, ele fica em `memberships.professional_id`, que tem um índice único parcial.
- `memberships.status` (ACTIVE ou SUSPENDED) é relido a cada requisição.

### Ajustes de permissão

Os ajustes ficam em `membership_permission_overrides`, que guarda `permission` e `mode` (GRANTED ou DENIED).

| Papel | Regra efetiva hoje |
|---|---|
| DONO | Tudo, menos o que tiver DENIED na ação ou numa dependência dela (`algumaNegada`). Só ele acessa Visão geral, configurações, agendamento online, avisos, Equipe e acessos, comissões de todos, unificar clientes e plano. |
| GERENTE | Recebe as 24 concessões de `MANAGER_PERMISSIONS`, mais as `STAFF_PERMISSIONS`, cada uma com as dependências (`managerCan`). As concessões só valem depois que o dono confirma (`permissions_confirmed_at`, ver `effectiveOverrides`); antes disso, os GRANTED são descartados e os DENIED ficam. Vê a própria agenda quando tem profissional ligado e as permissões estão confirmadas. |
| RECEPCIONISTA | Só vale `VENDAS_REGISTRAR`, `VENDAS_RECEBER` e `VENDAS_ALTERAR_PRECO` (`receptionistCan`). Qualquer outro GRANTED gravado é ignorado. |
| PROFISSIONAL | Vê a própria agenda automaticamente (`canViewOwnAgenda`), sem precisar de confirmação. Por concessão, recebe só as quatro `STAFF_PERMISSIONS`; qualquer outro GRANTED é ignorado. |

Em todos os papéis que não são DONO, um DENIED vence um GRANTED da mesma permissão.

### Regras que valem para todos

- **Concessão:** `validarConcessoes` recusa nestes casos:
  - permissão fora do papel (`PERMISSAO_NAO_SE_APLICA`);
  - recurso sem o adicional contratado (`RECURSO_NAO_CONTRATADO`);
  - permissão que o próprio dono não tem (`PERMISSAO_NAO_DISPONIVEL`);
  - conjunto sem as dependências (`PERMISSOES_INCOMPLETAS`).
- **Ordem da checagem:** `resolveAuthorizedTenant` confere, nesta ordem:
  1. vínculo (sem vínculo, a resposta é 404);
  2. situação do vínculo;
  3. situação do estabelecimento;
  4. acesso comercial;
  5. recurso do plano.

  Só depois aplica a política pessoal.
- **Manutenção de vendas:** consultar, receber, estornar e cancelar vendas já registradas não exige recurso (`SALES_MAINTENANCE_FEATURES = null`). Uma nova venda exige VENDAS e ESTOQUE. Assim, retirar o adicional VENDAS bloqueia novas vendas sem prender as antigas. As concessões VENDAS_* gravadas continuam valendo para essa manutenção.
- **Vagas:** `team/seats.ts` conta os vínculos que não são DONO mais os convites pendentes, com o estabelecimento travado.
- **Senha recente:** `accounts/reauth.ts` exige a senha confirmada nos últimos 10 minutos para cancelar, estornar e administrar contas. A marca fica na sessão de quem está conectado.
- **Auditoria:** `audit_logs` guarda o autor, o estabelecimento, a pessoa afetada e os dados de antes e depois.

### Vendas e estoque hoje

- **Vendas:**
  - `sales` guarda `recorded_by_user_id` e `request_key` (UNIQUE por autor), e um gatilho impede a mudança de colunas depois da gravação.
  - `sale_payments` tem no máximo um recebimento ativo por venda (`uq_sale_payments_active`), e o gatilho `sale_payments_guard` exige valor igual ao total da venda. O estorno é gravado na mesma linha: `refunded_at`, `refunded_by_user_id` e `refund_reason`.
  - Uma venda só é cancelada sem recebimento ativo, por isso o cancelamento de uma venda recebida tem dois passos.
  - A "venda própria" é a que a pessoa registrou (`recorded_by_user_id`), sem relação com o vínculo de profissional.
- **Como se encontra uma venda para receber hoje** (`canReceiveSale`, `canAccessSalesHistory`):
  - a própria venda: com `VENDAS_RECEBER`, que hoje exige `VENDAS_REGISTRAR`. A pessoa a encontra em "minhas operações", que lista as vendas que ela registrou e os recebimentos que ela gravou;
  - a venda de outra pessoa: só com `VENDAS_RECEBER` e `VENDAS_VISUALIZAR`. Para receber de outras pessoas, a pessoa precisa hoje da consulta geral de todas as vendas, com histórico, cancelamentos e estornos;
  - a consulta geral sozinha não recebe.
- **Estoque:**
  - `canManageStock` usa uma única permissão, `ESTOQUE_GERENCIAR`, para cadastrar produtos e categorias, movimentar, estornar movimentos e confirmar conferências.
  - Categorias e subcategorias já existem: `stock_categories`, `stock_subcategories` (cada uma presa a uma categoria) e, no produto, `category_id NOT NULL` e `subcategory_id NULL`. As três têm `archived_at`.
  - O produto tem `purpose`: VENDA, CONSUMO_INTERNO ou AMBOS.
  - O catálogo do Balcão hoje mostra o produto não arquivado, com `purpose` VENDA ou AMBOS e com categoria e subcategoria não arquivadas. Ele aceita produto sem preço sugerido, que só pode ser vendido por quem tem `VENDAS_ALTERAR_PRECO`. A busca é só por nome, e não há filtro por categoria.
- **Ainda não existem** caixa, turno, movimento de dinheiro, venda digitada, venda em espera nem troco.

## 2. Modelo proposto

### 2.1 Papel interno, modelo de acesso, cargo e vínculo

- **DONO continua igual.** Ele é o titular, tem tudo menos o que estiver em DENIED, e a equipe não pode editá-lo.
- **Modelo de acesso por pessoa.** A coluna nova `memberships.access_model` assume os valores `LEGADO` (padrão de todas as linhas existentes) ou `INDIVIDUAL`.
  - **LEGADO:** as concessões efetivas são calculadas exatamente pelas regras de hoje, incluindo o teto por papel, a confirmação do gerente e a agenda própria automática (seção 5.2).
  - **INDIVIDUAL:** vale só o que está concedido, com as dependências técnicas, e nenhuma permissão pode estar em DENIED. O papel deixa de limitar.
  - **Passagem para INDIVIDUAL:** só acontece quando o dono salva aquela pessoa na tela nova de Equipe e acessos, cria um acesso novo ou confirma a pessoa na ativação do controle de caixa (seção 4.1). Nunca é feita por migration.
- **Uma pergunta só nas políticas:** `staffCan(acesso, permissao)`, em que `acesso` são as concessões efetivas já calculadas para os dois modelos.
- **Os valores do enum não são removidos.** GERENTE, RECEPCIONISTA e PROFISSIONAL continuam nas linhas existentes e no enum.
- **Acessos novos são gravados como GERENTE**, já confirmados e com `access_model = INDIVIDUAL`. GERENTE é o papel que o par anterior da aplicação já lê só por concessões; com isso, nenhum valor novo entra no enum de papéis.
- **Cargo:** coluna nova `memberships.job_title varchar(40) NULL`. Quando o campo está vazio, a tela sugere um rótulo a partir do papel antigo ("Recepcionista", "Gerente" ou o termo do segmento), sem gravar nada.
- **Vínculo com profissional:** é exigido só para o que é do próprio profissional:
  - ver a própria agenda (`ATENDIMENTO_PROPRIO_VER` no modelo INDIVIDUAL; no LEGADO, automática como hoje);
  - iniciar, concluir e marcar falta nos próprios atendimentos;
  - ver as próprias comissões.

  Vender, receber, estornar e operar o próprio caixa não exigem vínculo. Nesses casos, "próprio" é o que a pessoa registrou ou o caixa que ela abriu.

### 2.2 Matriz

A matriz completa está no protótipo. Em resumo:

| Área | Já existe | Muda a forma | Nova |
|---|---|---|---|
| Agenda | AGENDA_*, AGENDAMENTO_*, SOLICITACOES_*, ATENDIMENTO_PROPRIO_INICIAR/CONCLUIR/FALTA | A agenda própria, hoje automática, vira concessão no modelo INDIVIDUAL (escolha 7) | ATENDIMENTO_PROPRIO_VER |
| Clientes | CONSUMIDORES_VISUALIZAR/GERENCIAR | — | — |
| Profissionais e serviços | PROFISSIONAIS_*, SERVICOS_* | — | — |
| Estoque | ESTOQUE_VISUALIZAR | ESTOQUE_GERENCIAR dividido em quatro (seção 5.3) | ESTOQUE_PRODUTOS, ESTOQUE_MOVIMENTAR, ESTOQUE_ESTORNAR, ESTOQUE_CONFERIR |
| Vendas | VENDAS_REGISTRAR, VENDAS_VISUALIZAR, VENDAS_ALTERAR_PRECO, VENDAS_CANCELAR | Preço e cancelamento ganham três níveis | VENDAS_ALTERAR_PRECO_AUTORIZAR, VENDAS_CANCELAR_AUTORIZAR. Com o plano do PDV: VENDAS_DIGITAR e, só se a decisão do PDV pedir, VENDAS_ESPERA_OUTRAS |
| Recebimentos | VENDAS_RECEBER, VENDAS_ESTORNAR_RECEBIMENTO, RECEBIMENTOS_* | VENDAS_RECEBER passa a valer só para a venda própria (seção 2.5). Os dois estornos ganham três níveis | VENDAS_RECEBER_OUTRAS, VENDAS_ESTORNAR_RECEBIMENTO_AUTORIZAR, RECEBIMENTOS_ESTORNAR_AUTORIZAR |
| Caixa | — | — | CAIXA_ABRIR, CAIXA_FECHAR, CAIXA_ENTRADA, CAIXA_SANGRIA, CAIXA_SANGRIA_AUTORIZAR. Só aparecem depois da ativação do controle de caixa (seção 4.1) |
| Comissões | COMISSOES_PROPRIAS_VISUALIZAR | COMISSOES_VISUALIZAR/GERENCIAR passam a ser concedíveis (escolha 2) | — |
| Administração (escolha 2) | EQUIPE_GERENCIAR (hoje só do dono) | Passa a ser concedível, com as travas da seção 7 | Visão geral e configurações (códigos definidos na etapa 3, conferindo o enum) |

- **Ficam fora da matriz e de "Liberar tudo":**
  - consultar caixas de outras pessoas e caixas fechados (decidido);
  - unificar clientes (decidido);
  - CAIXA_*, enquanto o estabelecimento não ativou o controle de caixa.
- **Nunca são do estabelecimento:** titularidade, portal administrativo e contratação de adicionais, plano ou vagas.
- **Sem tela por trás:** `RELATORIOS_VISUALIZAR` e `EQUIPE_VISUALIZAR` existem no enum, mas nenhuma política os usa. Ficam fora da matriz.
- **Caixa e adicional:** o caixa faz parte do adicional Vendas, sem adicional novo e sem preço novo.
  - Ativar o controle de caixa e conceder CAIXA_* exigem o adicional, como VENDAS_*.
  - Operar o caixa segue a regra de manutenção: sem o adicional, quem tem a concessão ainda abre, recebe vendas antigas, estorna, faz sangria e fecha. Assim, retirar o adicional não prende dinheiro em nenhum caixa.

### 2.3 Dependências: técnicas e de conveniência

- **Dependência técnica:** sem ela, a ação não consegue ser executada. Fica em `MANAGER_PERMISSION_REQUIRES`, e o servidor recusa um conjunto incompleto.
- **Dependência técnica condicional:** só vale depois que o estabelecimento ativa o controle de caixa. Fica numa tabela própria (`CASH_CONTROL_REQUIRES`), lida por `validarConcessoes` quando `cash_control_enabled_at` está preenchido.
- **Conveniência:** a ação funciona sem ela. Vira uma sugestão da tela ("costuma vir junto"), que o dono pode desmarcar, e nunca é imposta pelo servidor.

| Permissão | Exige hoje | Classificação proposta |
|---|---|---|
| VENDAS_RECEBER | VENDAS_REGISTRAR | **Conveniência.** A própria venda a receber aparece na lista da seção 2.5, que faz parte da permissão de receber. Quem só recebe no balcão, sem vender, deixa de ganhar "Balcão" junto. **Condicional:** com o controle de caixa ativo, exige CAIXA_ABRIR, porque o recebimento entra no caixa aberto de quem recebe. Antes da ativação, não exige nada de caixa. |
| VENDAS_RECEBER_OUTRAS | — (hoje é VENDAS_RECEBER mais VENDAS_VISUALIZAR) | **Técnica:** exige VENDAS_RECEBER. **Não exige VENDAS_VISUALIZAR.** A tela pode sugerir a consulta geral, e o dono pode desmarcar. |
| VENDAS_ALTERAR_PRECO, VENDAS_DIGITAR | VENDAS_REGISTRAR | Técnica: só existem dentro de uma venda nova. |
| VENDAS_CANCELAR, VENDAS_ESTORNAR_RECEBIMENTO | VENDAS_VISUALIZAR | Técnica para a venda de outra pessoa. Cancelar a própria venda não exige VENDAS_VISUALIZAR no modelo INDIVIDUAL (escolha 6). **Condicional:** com o controle de caixa ativo, o estorno exige CAIXA_ABRIR, porque ele sai do caixa de quem estorna (escolha 3). |
| CAIXA_FECHAR, CAIXA_ENTRADA, CAIXA_SANGRIA | — | Técnica: exigem CAIXA_ABRIR, porque só o próprio funcionário abre o caixa dele. |
| CAIXA_ABRIR | — | Sem dependência. Quem pode abrir mas não fechar depende do dono para encerrar (escolha 4). A tela sugere CAIXA_FECHAR junto e avisa quando ele fica desmarcado. |
| ESTOQUE_PRODUTOS/MOVIMENTAR/ESTORNAR/CONFERIR | — | Técnica: exigem ESTOQUE_VISUALIZAR, porque operar pede ver o produto e o saldo. |
| RECEBIMENTOS_* | RECEBIMENTOS_VISUALIZAR, AGENDA_VISUALIZAR, PROFISSIONAIS_VISUALIZAR | Técnica: o recebimento é lançado sobre um atendimento da agenda. |
| AGENDA_VISUALIZAR | PROFISSIONAIS_VISUALIZAR | Técnica hoje, porque a tela busca as colunas por outra rota. Poderia virar conveniência se a agenda devolvesse os nomes. |
| AGENDAMENTO_CRIAR | serviços, clientes e agenda | Técnica: escolher serviço e cliente. |
| ATENDIMENTO_PROPRIO_VER | — (hoje a agenda própria é automática para o PROFISSIONAL e para o GERENTE confirmado) | Sem dependência de outra permissão. Exige o vínculo com profissional ativo (seção 2.1). |
| ATENDIMENTO_PROPRIO_INICIAR/CONCLUIR/FALTA, COMISSOES_PROPRIAS_VISUALIZAR | a agenda própria (automática) | **Técnica no modelo INDIVIDUAL:** exigem ATENDIMENTO_PROPRIO_VER, porque as três ações e a consulta das próprias comissões ficam na própria agenda (`my-agenda`), que hoje já recusa quem não tem a agenda própria. Decisão técnica de 30/11/2026. |
| *_AUTORIZAR | — | Exige a mesma ação em GRANTED (escolha 5). |
| *_GERENCIAR em geral | o *_VISUALIZAR da área | Técnica. |

**Efeito na migração:** relaxar uma dependência não muda o acesso de ninguém. Os conjuntos gravados já têm todas as dependências atuais, e o modelo LEGADO continua aplicando o cálculo atual. As dependências condicionais só passam a valer na ativação, com as concessões escolhidas pelo dono.

### 2.4 Três níveis

- **Quais ações:**
  - estornar recebimento de venda;
  - estornar recebimento de atendimento;
  - cancelar venda;
  - alterar preço;
  - fazer sangria.
- **Gravação:** um valor novo de `permission_mode`, `APPROVAL`.
  - Linha ausente: bloqueado.
  - `APPROVAL`: somente com autorização.
  - `GRANTED`: permitido diretamente.
- **Leitura pelo par anterior:** a versão atual só procura GRANTED. Por isso, ela lê `APPROVAL` como "não concedido", que é o lado seguro.
- **Liberar tudo:** o servidor calcula o conjunto que o dono pode conceder, com o adicional contratado e fora das áreas da seção 2.2. A tela mostra esse conjunto e o resumo, e o dono pode desmarcar depois.

### 2.5 Como quem só recebe encontra as vendas

O alcance de receber é dado por duas concessões explícitas, e nenhuma delas inclui a consulta geral de vendas.

| Concessão | O que a pessoa recebe | O que a pessoa vê |
|---|---|---|
| VENDAS_RECEBER | Só a venda que ela mesma registrou. | Na lista "A receber", as próprias vendas ativas sem recebimento ativo. Em "Meus recebimentos", os recebimentos que ela gravou. |
| VENDAS_RECEBER_OUTRAS (com VENDAS_RECEBER) | Também a venda registrada por outra pessoa. | Na lista "A receber", também as vendas ativas sem recebimento ativo de outras pessoas. |
| VENDAS_VISUALIZAR (consulta geral) | Nada por si só, como hoje. | Todas as vendas, com histórico, cancelamentos, estornos e recebimentos de todos. |

**Lista "A receber"** (`GET /sales/receivable`, rota nova):
- **Conteúdo:** só vendas `ATIVA` sem recebimento ativo, filtradas pelo alcance acima no SQL, sempre com `tenant_id`.
- **Campos:** número, data e hora, quem registrou, nome do cliente quando houver, itens com quantidade e preço, e total.
- **Fica de fora:** telefone e e-mail do cliente, vendas recebidas, canceladas ou estornadas, recebimentos de outras pessoas e as compras do cliente na ficha.
- **Busca:** pelo nome do cliente ou pelo identificador da venda, só dentro do mesmo alcance. A venda não tem número sequencial; a busca aceita o identificador inteiro ou parte dele, e a tela o chama de "identificador da venda", nunca de "número". **Decidido em 30/11/2026:** sem número sequencial nem migration por enquanto.
- **Ordem:** da mais recente para a mais antiga, paginada como as listas atuais.
- **Depois de receber:** a venda sai da lista. A pessoa continua vendo aquela venda só pelo recebimento que gravou, em "Meus recebimentos", e o detalhe dela fica acessível porque existe um recebimento dela nessa venda, inclusive depois de estornado.
- **Detalhe de uma venda de outra pessoa:** acessível só enquanto ela está na lista "A receber" da pessoa, ou quando a pessoa gravou um recebimento nela. Fora disso, 404, como hoje.
- **Estornar** continua exigindo VENDAS_ESTORNAR_RECEBIMENTO, que é outra concessão.

**Política:**
- `canReceiveSale(acesso, { ownSale })`: venda própria com VENDAS_RECEBER; de outra pessoa com VENDAS_RECEBER_OUTRAS.
- `canListReceivable(acesso)`: VENDAS_RECEBER.
- O alcance da lista vem de uma única função, usada pela lista, pelo detalhe e pelo recebimento, para que a lista nunca mostre uma venda que a pessoa não pode receber.

**Modelo LEGADO:** VENDAS_RECEBER_OUTRAS é efetiva somente quando VENDAS_RECEBER e VENDAS_VISUALIZAR estão efetivas, que é a regra de hoje. Essas pessoas já têm a consulta geral, então a lista "A receber" não lhes mostra nada novo. Quem tem só VENDAS_RECEBER, no LEGADO, também tem VENDAS_REGISTRAR, e a lista mostra só um subconjunto das próprias operações que essa pessoa já consulta.

**Como ficou a tela (07/12/2026, `feat/a-receber`, sem migration):**
- **Entrada:** "A receber" no grupo PDV (`/conta/a-receber`), para quem tem `VENDAS_RECEBER`, no computador e no celular. Quem só recebe começa nela. `/conta/vendas` e o Balcão continuam fechados para essa pessoa; só o detalhe `/conta/vendas/[id]` abre, com o recorte do servidor.
- **Busca:** sem maiúsculas nem acentos (`nomeContemSemAcento`), ou pelo identificador. A tela mostra os 6 últimos caracteres, que a busca aceita; eles aparecem também na venda concluída e no detalhe, para quem vendeu informar a quem recebe.
- **Receber:** o formulário de sempre (`receber-venda.tsx`), na própria linha, com a mesma chave, o caixa e o troco. Com ele aberto, a busca e a lista ficam paradas. Ao receber ou fechar, a lista é lida de novo.
- **Depois:** a venda sai da lista, com o link para o recebimento. Quem não tem "Minhas operações" vê ali mesmo os recebimentos que gravou.
- **Detalhe limitado:** além do que já saía, o servidor tira o preço sugerido e quem autorizou o preço. O campo novo `receivable` diz se a venda ainda está a receber: sem ele, depois de um estorno, a tela ofereceria receber uma venda que outra pessoa já recebeu.
- **Corrigido junto:** em Vendas, o botão Receber na venda de outra pessoa segue `VENDAS_RECEBER_OUTRAS`, não mais a consulta geral.
- **Retorno:** sem migration e sem condição nova. O par anterior só perde a tela.

**Modelo INDIVIDUAL:** o dono pode dar a uma pessoa receber de todos sem a consulta geral. Também pode dar a consulta geral com recebimento só das vendas próprias. As duas combinações são escolha explícita dele.

**Leitura pelo par anterior:** o par anterior não conhece VENDAS_RECEBER_OUTRAS e libera receber de outras pessoas a quem tem VENDAS_RECEBER e VENDAS_VISUALIZAR. Uma pessoa INDIVIDUAL com a consulta geral mas sem VENDAS_RECEBER_OUTRAS ganharia, no par anterior, o recebimento de outras pessoas. Não há sincronia que evite isso sem tirar a consulta geral. Por isso a contagem de pessoas INDIVIDUAL já impede o retorno (seção 6.1).

## 3. Autorização pontual no servidor

### 3.1 Pedido

- A rota da operação aceita, no mesmo corpo estrito, `approval: { approverMembershipId, password }`.
- A senha nunca vai para log, auditoria ou resposta.

### 3.2 Quem pode autorizar

Função pura `canAuthorize(autorizador, acao)`, em `common/approval-access.ts`:

- **Dono:** autoriza só o que ele mesmo pode fazer. Basta um DENIED na ação, numa dependência dela ou no `*_AUTORIZAR` correspondente para o dono não poder autorizar. A autorização do dono não passa por cima de uma restrição gravada pela administração.
- **Demais:** precisa ter `*_AUTORIZAR` nas concessões efetivas e a ação em GRANTED (escolha 5).
- **Recurso:** é o mesmo gate da rota. Estornar e cancelar vendas antigas continuam sem recurso, e com isso a autorização dessas manutenções segue funcionando depois que o adicional VENDAS é retirado. Uma venda nova com preço alterado exige VENDAS e ESTOQUE, como hoje.
- **Situação:** o vínculo do autorizador precisa estar ACTIVE, no mesmo estabelecimento, e o autorizador não pode ser quem executa.

### 3.3 Sequência

1. **Fora da transação:** carregar o autorizador pelo `membershipId` filtrado pelo `tenant_id` da operação.
   - Conferir o limite de tentativas, reaproveitando `account-rate-limit.ts`, com bloqueio temporário por autorizador e por quem executa. A proposta é a mesma política do login. Isso é decisão técnica.
   - Verificar a senha com Argon2id.
   - Se o autorizador não existir, estiver suspenso, for de outro estabelecimento, for quem executa, não tiver permissão ou errar a senha, a resposta é sempre a mesma: 403 `AUTORIZACAO_INVALIDA`, sem dizer qual foi o motivo.
   - A verificação acontece antes das travas, para o Argon2 não segurar linha travada.
2. **Na transação da operação:**
   - travar o registro afetado (seção 4.5);
   - reler o vínculo do autorizador com `FOR SHARE`, e com ele a situação e as concessões efetivas;
   - conferir de novo `canAuthorize`. Se a permissão foi retirada entre o passo 1 e o 2, a operação é recusada.
3. **Conferir quem executa:**
   - com a ação em `APPROVAL`, segue com a autorização;
   - com a ação em GRANTED, segue o caminho atual, com a própria senha recente;
   - com a ação bloqueada, a resposta é 403.
4. **Gravar quem autorizou:**
   - `sale_payments.refund_approved_by_user_id`;
   - `sales.cancel_approved_by_user_id`;
   - `sales.price_approved_by_user_id`;
   - no recebimento de atendimento, a coluna equivalente;
   - `cash_movements.approved_by_membership_id`;
   - em `audit_logs`, o autorizador entra em `new_data`.

   Os gatilhos de imutabilidade de `sales` e `sale_payments` passam a cobrir essas colunas: cada uma só é preenchida junto com a transição correspondente.
5. **Nada de sessão para o autorizador.** Nenhuma sessão é criada e nenhuma senha recente é marcada para ele.

### 3.4 Repetição

- A chave de pedido que a operação já tem continua valendo, e o estorno continua idempotente pelo estado.
- Uma repetição da operação já concluída devolve o resultado gravado, sem conferir a senha de novo e sem efeito duplicado.
- Uma autorização nunca serve para outra operação, porque não existe token separado que possa ser reutilizado.

## 4. Caixas independentes

### 4.1 Implantação separada da migração das permissões

A exigência de caixa aberto não entra junto com a migração das permissões. São três momentos distintos:

| Momento | O que muda | O que não muda |
|---|---|---|
| Publicação das permissões (etapas 1 a 4) | Modelo de acesso, matriz, VENDAS_RECEBER_OUTRAS, três níveis e autorização pontual. | Receber e estornar funcionam como hoje, sem caixa. Nenhuma pessoa ganha CAIXA_*. A comparação de acesso tem diferença zero, sem exceção (seção 5.4). |
| Publicação do caixa (etapa 5) | Tabelas, rotas e telas do caixa passam a existir, desligadas. | Em nenhum estabelecimento muda alguma coisa até o dono ativar. A comparação de acesso continua com diferença zero. |
| Ativação pelo dono (etapa 6, por estabelecimento) | O dono escolhe quem opera caixa. A partir daí, receber e estornar vendas exigem caixa aberto naquele estabelecimento. | Os outros estabelecimentos. Vendas e recebimentos anteriores continuam sem caixa. |

**Estado do estabelecimento:** colunas novas `tenants.cash_control_enabled_at timestamptz NULL` e `tenants.cash_control_enabled_by_user_id NULL`. Sem a ativação, o recebimento grava `cash_session_id` NULL, como hoje, e CAIXA_* não aparecem na matriz.

**Tela de ativação (só o dono, com senha recente):**
- **Pré-requisito:** o adicional Vendas contratado.
- **Lista:** todas as pessoas cujas concessões efetivas, LEGADO ou INDIVIDUAL, incluem receber ou estornar vendas.
- **Escolha por pessoa, sem nenhuma opção pré-marcada:**
  - conceder caixa: CAIXA_ABRIR e, à escolha, CAIXA_FECHAR, CAIXA_ENTRADA e CAIXA_SANGRIA (direto ou com autorização);
  - ou retirar receber e estornar vendas daquela pessoa.
- **Aviso:** a tela diz o que cada escolha faz. Quem fica sem caixa deixa de poder receber e estornar vendas depois da ativação.
- **Resumo antes de confirmar:** quem passa a operar caixa e quem deixa de receber ou estornar.
- **Recusa:** se alguma pessoa da lista ficar sem escolha, a resposta é 409 `ATIVACAO_INCOMPLETA`, com a lista das pendentes. A ativação nunca retira um acesso por omissão.
- **Pessoas LEGADO na lista:** passam a INDIVIDUAL nessa confirmação, com o conjunto efetivo mostrado e confirmado pelo dono (mesma regra da seção 5.2), porque o teto do papel antigo não comporta CAIXA_*. Quem não está na lista continua LEGADO.

**Transação da ativação:**
- trava o estabelecimento com `FOR UPDATE`;
- confere que ainda não está ativado (repetição devolve o estado gravado; chave de pedido com UNIQUE);
- relê as concessões efetivas e recusa com 409 `EQUIPE_ALTERADA` se a lista mudou desde a prévia;
- grava as concessões escolhidas e as remoções;
- preenche `cash_control_enabled_at`;
- registra em `audit_logs` a ativação e, para cada pessoa, o antes e o depois.

**Recebimento durante a ativação:** receber e estornar leem `cash_control_enabled_at` com `FOR SHARE` na linha do estabelecimento, como primeira trava (seção 4.5). Um recebimento que começou antes termina sem caixa; um que começa depois exige caixa aberto.

**Depois da ativação:**
- as dependências condicionais da seção 2.3 passam a valer para aquele estabelecimento;
- "Liberar tudo" passa a incluir CAIXA_*;
- desativar é permitido só com todos os caixas do estabelecimento fechados (escolha 8): a desativação trava o estabelecimento, recusa com 409 `CAIXAS_ABERTOS` se houver caixa aberto, limpa `cash_control_enabled_at` e mantém todo o histórico. As concessões CAIXA_* ficam gravadas, sem efeito, até uma nova ativação.

**Quem pode ativar (definição do responsável, 08/12/2026):** o dono de qualquer estabelecimento com o adicional Vendas, atual ou futuro. A ativação continua opcional, por estabelecimento, com senha e escolha para cada pessoa; nada é ativado sozinho. Ser administrador da plataforma não substitui o adicional nem o vínculo de dono. Um caixa já ativo continua operando e pode ser desativado sem o adicional (seção 4.7). A conferência é feita no servidor, com o estabelecimento travado (`cashControlContracted`), sem variável de ambiente. A lista `CASH_CONTROL_ACTIVATION_TENANTS` (#186) foi só do teste inicial. Publicação e retorno: `docs/runbooks/liberacao-caixa-pelo-adicional.md`.

**Quando a ativação fica disponível:** desde 08/12/2026, com a API em `776aece`. O responsável aceitou que qualquer dono com Vendas possa criar dados que impedem o retorno a `8f71335` (seção 6.2). Esse retorno fechou no mesmo dia, com uma ativação que converteu um acesso da equipe.

### 4.2 Tabelas

**`cash_sessions`** guarda um turno por linha.

- **Identificação:** `tenant_id`, `id`, `number` (sequência por estabelecimento) e `membership_id`, que é o dono do caixa.
- **Abertura:** `opened_at`, `opening_cents` (bigint) e `open_request_key`, com UNIQUE `(membership_id, open_request_key)`.
- **Fechamento:** `closed_at`, `closed_by_membership_id`, `close_request_key` e a fotografia da seção 4.4.
- **Um caixa aberto por pessoa:** índice único parcial `(tenant_id, membership_id) WHERE closed_at IS NULL`.
- **Chaves:** estrangeiras compostas com `tenant_id`.
- **Imutável depois de fechado:** um gatilho recusa qualquer UPDATE numa linha com `closed_at` preenchido.
- **Só com controle ativo:** um gatilho de INSERT recusa abrir caixa num estabelecimento com `cash_control_enabled_at` NULL.

**`cash_movements`** guarda os movimentos e nunca é editada.

- **Colunas:**
  - `tenant_id`, `id`, `cash_session_id` e `kind`, que pode ser RECEBIMENTO, ESTORNO, ENTRADA ou SANGRIA;
  - `amount_cents`, sempre positivo (o sentido vem do tipo), e `method`;
  - `sale_payment_id` (e, no futuro, o recebimento de atendimento);
  - `actor_membership_id`, `approved_by_membership_id`, `note`, `request_key` e `created_at`.
- **Sem duplicidade:**
  - UNIQUE `(tenant_id, sale_payment_id, kind)`: um recebimento gera no máximo um movimento de entrada e um de estorno;
  - UNIQUE `(actor_membership_id, request_key)` para entrada e sangria.
- **Gatilho de consistência:** no INSERT, confere que o caixa está aberto e pertence a quem lança. Quando a autorização vem do caixa de outra pessoa, o movimento continua no caixa de quem executa. Essa é a garantia final, junto com a trava da seção 4.5.

### 4.3 Três vínculos distintos

| Vínculo | Coluna | Quando é preenchida |
|---|---|---|
| Caixa em que a venda foi registrada | `sales.cash_session_id NULL` | Na gravação, com o caixa aberto de quem registra, se houver. Registrar uma venda não exige caixa aberto: o barbeiro pode vender e outra pessoa recebe. |
| Caixa em que o recebimento entrou | `sale_payments.cash_session_id NULL` | Na gravação do recebimento, com o caixa aberto de quem recebe. Com o controle ativo, é obrigatória para todo recebimento novo, de qualquer forma de pagamento. |
| Caixa de onde saiu o estorno | `sale_payments.refund_cash_session_id NULL` | Na transição para estornado, com o caixa definido pela escolha 3, se o controle estiver ativo. |

- **Operações antigas não ganham caixa inventado.** Vendas, recebimentos e estornos anteriores à ativação ficam com essas colunas NULL, e a tela mostra "anterior ao caixa".
- **Estorno de um recebimento antigo:** depois da ativação, o estorno é uma operação nova, por isso tem caixa. O recebimento original continua sem caixa.
- **Imutabilidade:** os gatilhos de imutabilidade passam a cobrir as três colunas. `cash_session_id` só é preenchida no INSERT, e `refund_cash_session_id` só junto com `refunded_at`.
- **Obrigatoriedade:** no início, a obrigatoriedade do caixa no recebimento novo, para estabelecimentos ativados, é garantida pelo serviço. Um gatilho de INSERT que exige `cash_session_id` quando o estabelecimento está ativado só entra em migration depois que a janela de retorno estiver fechada (etapa 8).
- **Recebimento de atendimento:** ganha os vínculos de caixa na etapa da seção 4.8 (escolha 1).

### 4.4 Fotografia do fechamento

No fechamento, os valores daquele momento são gravados e não são recalculados depois.

- **Em `cash_sessions`:**
  - `counted_cents`, o valor informado;
  - `expected_cash_cents`, a gaveta esperada;
  - `difference_cents`;
  - `gross_cents`, `refunded_cents` e `net_cents`;
  - `entries_cents` e `withdrawals_cents`;
  - `sales_count` e `receivable_cents` (vendas registradas naquele caixa que ainda estão a receber);
  - `movements_count` e `last_movement_id`;
  - `closing_note`.
- **Por forma de pagamento:** `cash_session_totals (tenant_id, cash_session_id, method, gross_cents, refunded_cents)`, gravada na mesma transação e imutável.
- **Encerramento pelo dono (escolha 4):** com o valor contado, como qualquer fechamento; ou "Encerrado sem conferência", com `counted_cents` e `difference_cents` NULL e `closed_without_count = true`. Um CHECK impede diferença preenchida sem contagem. `closed_by_membership_id` registra quem encerrou.
- **Consulta do dono:** um caixa fechado mostra a fotografia e a lista de movimentos. Um teste confere que a soma dos movimentos bate com a fotografia. Uma divergência é tratada como defeito, não como dado a corrigir.

### 4.5 Concorrência

**Ordem de travas, sempre a mesma, para evitar impasse:**
1. a linha do estabelecimento, com `FOR SHARE`, para ler `cash_control_enabled_at` (só em receber e estornar; a ativação usa `FOR UPDATE`);
2. venda ou recebimento, com `FOR UPDATE`, como hoje;
3. o caixa;
4. o vínculo do autorizador, com `FOR SHARE`.

**Travas por operação (estabelecimento ativado):**

| Operação | Trava no caixa | Efeito |
|---|---|---|
| Receber, estornar, entrada, sangria | `FOR SHARE` na linha do caixa aberto de quem executa (`WHERE tenant_id, membership_id, closed_at IS NULL`) | Movimentos do mesmo caixa podem correr juntos, e o fechamento espera todos eles. Sem caixa aberto, a resposta é 409 `CAIXA_NAO_ABERTO`. |
| Fechar | `FOR UPDATE` na linha do caixa | Espera os movimentos em andamento. Quem chega depois encontra `closed_at` preenchido e recebe 409 `CAIXA_FECHADO`. Não há movimento que fique fora da fotografia nem que entre num caixa fechado. |
| Abrir | Índice único parcial | Uma segunda abertura simultânea recebe 409 `CAIXA_JA_ABERTO`, ou o caixa já aberto, quando a chave de pedido é a mesma. |

**Conferência antes de fechar:**
- A prévia devolve os totais e uma versão: `movements_count` mais `last_movement_id`.
- A confirmação envia essa versão. Se ela mudou, a resposta é 409 `CONFERENCIA_DESATUALIZADA`, com a conferência nova. Assim, o valor contado é sempre comparado com os totais que a pessoa viu.

**Repetição:**
- Receber: a chave de pedido continua em `sale_payments`, e o movimento é gravado na mesma transação, com UNIQUE por recebimento.
- Estornar: idempotente pelo estado, como hoje, com UNIQUE por recebimento e tipo.
- Entrada e sangria: chave de pedido com UNIQUE e impressão digital do corpo. A mesma chave com outro corpo recebe 409 `CHAVE_REUTILIZADA`, como em vendas.
- Fechar: repetir com a mesma `close_request_key` devolve a fotografia gravada. Outra chave num caixa já fechado recebe 409 `CAIXA_FECHADO`.

### 4.6 Acesso

| Rota | Quem pode |
|---|---|
| `GET /cash-sessions/current` | Só o caixa aberto de quem pede. |
| `GET /cash-sessions` e `/cash-sessions/:id` | O dono vê todos, com filtros de pessoa, período e situação. Para qualquer outra pessoa, um caixa fechado ou de outra pessoa responde 404, mesmo com todas as permissões liberadas e mesmo quando o caixa foi dela. |
| Movimentos de um caixa | A mesma regra da linha anterior. |
| Ativação do controle de caixa | Só o dono. |

- As regras ficam em `cash/cash-access.ts`, como funções puras com teste.
- Um teste `db-e2e` cobre o endereço direto e a API depois do fechamento.

### 4.7 Manutenção sem o adicional

Num estabelecimento já ativado, sem o adicional VENDAS, abrir, receber vendas antigas, estornar, entrada, sangria e fechar seguem a regra de manutenção (seção 2.2). Só a nova venda e a ativação exigem o recurso.

### 4.8 Recebimentos da Agenda

**Entregue junto com o caixa, no #171** (o plano previa uma etapa própria). Entram no caixa quando o controle estiver ativo (escolha 1):
- coluna de caixa no recebimento de atendimento e no estorno dele, com os mesmos vínculos da seção 4.3;
- `cash_movements` ganha a referência ao recebimento de atendimento, com origem "Atendimento" na tela;
- dependência condicional de RECEBIMENTOS_REGISTRAR e RECEBIMENTOS_ESTORNAR em CAIXA_ABRIR;
- a ativação (seção 4.1) passa a listar também quem recebe atendimentos;
- indicadores separados: a fotografia guarda os totais de vendas e de atendimentos separados, e nenhum ticket médio mistura os dois.

Recebimentos de atendimento antigos ficam sem caixa.

## 5. Migração sem ganho nem perda de acesso

### 5.1 O que cada migration faz

As migrations só acrescentam estruturas e não reescrevem permissões existentes. Nenhum `down` no piloto, e nenhum valor de enum é removido.

**Migration das permissões (etapa 2):**
- enum: os valores novos de `permission` das etapas 1 a 4 (quatro de estoque, VENDAS_RECEBER_OUTRAS, os quatro `*_AUTORIZAR` e `ATENDIMENTO_PROPRIO_VER`, da escolha 7) e `APPROVAL` em `permission_mode`, numa migration própria, porque valor novo de enum precisa ser confirmado antes de ser usado;
- `memberships.access_model`, com padrão LEGADO, e `memberships.job_title`.

**Colunas de autorizador (decisão técnica de 30/11/2026):** ficam para a migration da etapa 4. Elas só fazem sentido junto com os gatilhos de imutabilidade que definem quando cada uma é preenchida (seção 3.3, passo 4). Acrescentá-las antes deixaria colunas alteráveis sem regra, ou exigiria uma trava provisória desfeita logo depois. A condição de retorno delas (seção 6.1) passa a valer na publicação da etapa 4.

**`APPROVAL` até a etapa 4:** existe só no enum do banco. Nenhuma rota aceita nem grava esse modo, nenhuma tela o oferece e as políticas o leem como não concedido (bloqueado). A etapa 4 é a primeira a gravá-lo, junto com as colunas de autorizador, os gatilhos e a autorização pontual. Uma guarda em `src/database/permission-model-guard.spec.ts` reprova qualquer uso de `APPROVAL` no código de produção antes disso.

**Migration do caixa (etapa 5):**
- enum: CAIXA_*, também numa migration própria;
- `tenants.cash_control_enabled_at` e `cash_control_enabled_by_user_id`;
- `cash_sessions`, `cash_movements` e `cash_session_totals`;
- as colunas de caixa da seção 4.3 e os gatilhos.

**Migration do PDV:** descrita no plano do PDV. VENDAS_DIGITAR e, se decidido, VENDAS_ESPERA_OUTRAS entram nela.

### 5.2 Modelo LEGADO: o cálculo atual, sem mudança

Para cada linha LEGADO, as concessões efetivas são calculadas pela regra de hoje. Elas viram o conjunto que `staffCan` lê.

- **GERENTE confirmado:** as concessões de gerente e de funcionário que estão GRANTED, com as dependências, sem DENIED. Com profissional ligado e ativo, ganha também a agenda própria.
- **GERENTE não confirmado:** nenhuma concessão. Os GRANTED gravados continuam ignorados, e não ganha agenda própria.
- **RECEPCIONISTA:** só as três de vendas. Os GRANTED fora da lista continuam ignorados.
- **PROFISSIONAL:** só as quatro de funcionário. Com profissional ligado e ativo, ganha a agenda própria mesmo sem confirmação. Os outros GRANTED continuam ignorados.
- **DENIED:** continua vencendo GRANTED.
- **Equivalências do modelo novo que o cálculo LEGADO produz:**
  - `ESTOQUE_GERENCIAR` GRANTED vale como as quatro de estoque;
  - VENDAS_RECEBER e VENDAS_VISUALIZAR efetivas juntas valem também como VENDAS_RECEBER_OUTRAS (seção 2.5);
  - a agenda própria vale como `ATENDIMENTO_PROPRIO_VER` (escolha 7).
- **Nenhuma concessão de caixa é derivada.** Quem recebe ou estorna hoje não ganha CAIXA_* no cálculo LEGADO. As concessões de caixa só existem por escolha do dono na ativação (seção 4.1).
- **Nada é gravado:** a migration não cria GRANTED para refletir isso.

**Ao salvar na tela nova:**
- A tela abre com as concessões efetivas, não com as linhas gravadas.
- O dono vê e confirma esse conjunto.
- O servidor, na mesma transação:
  - grava exatamente o conjunto confirmado;
  - remove as linhas que estavam ignoradas;
  - marca `access_model = INDIVIDUAL` e `permissions_confirmed_at`;
  - registra o antes e o depois em `audit_logs`.
- Qualquer mudança de acesso nesse momento é escolha explícita do dono, não consequência da migração.

### 5.3 Transição de ESTOQUE_GERENCIAR

- **LEGADO:** `ESTOQUE_GERENCIAR` vale como as quatro permissões novas (seção 5.2).
- **INDIVIDUAL:** a política nova lê só os quatro códigos novos. Um teste garante que nenhuma política consulta `ESTOQUE_GERENCIAR` para quem não é DONO. Assim, a permissão antiga nunca libera uma ação que o dono desmarcou na matriz nova.
- **Dono:** o DENIED só restringe. Um DENIED em `ESTOQUE_GERENCIAR` continua bloqueando as quatro ações, e um DENIED num código novo bloqueia só aquela ação.
- **Sincronia para o par anterior:** ao salvar uma pessoa INDIVIDUAL, o servidor mantém `ESTOQUE_GERENCIAR` GRANTED somente se as quatro estiverem concedidas e as remove em qualquer outro caso. No retorno ao par anterior, essa pessoa fica com o mesmo acesso de estoque ou menos, nunca mais.
- **Tela anterior com a API nova (janela de publicação):**
  - Para uma pessoa LEGADO, a gravação continua como hoje.
  - Para uma pessoa INDIVIDUAL, a gravação no formato antigo é recusada com 409 `PERMISSOES_NO_MODELO_NOVO`. A tela anterior não pode apagar as concessões novas que ela não conhece.

### 5.4 Prova de equivalência

A prova compara ações e alcance, não só menus. A diferença precisa ser zero, sem exceção, nas publicações das permissões e do caixa. Mudanças de acesso só acontecem por escolha do dono, ao salvar na tela nova ou na ativação do caixa, e ficam auditadas.

- **Impressão de acesso:** função de teste `accessFingerprint(vinculo, recursos, estabelecimento)`. Ela devolve o conjunto de pares (ação, alcance) para todas as políticas `can*` exportadas pelos `*-access.ts`.
  - Alcance: próprios registros, de outras pessoas, todos ou nenhum. "Próprios" tem três sentidos: venda registrada pela pessoa, atendimento do profissional ligado e comissão do profissional ligado.
  - Receber é registrado com dois alcances: venda própria e venda de outra pessoa. A referência calcula o segundo como VENDAS_RECEBER mais VENDAS_VISUALIZAR, e o código novo como VENDAS_RECEBER_OUTRAS.
  - Pré-condições também entram na impressão. "Receber exige caixa aberto" aparece como diferença, e por isso não pode surgir sem ativação.
  - Uma guarda reprova o teste se aparecer uma política `can*` nova fora do registro da impressão. A lista "A receber" entra registrada como subconjunto da consulta que a pessoa já tem no modelo LEGADO.
- **Referência congelada:** uma cópia das regras atuais (`test/legacy-access-reference.ts`), feita a partir de `4e0d841`, serve de "antes".
- **Casos sintéticos exaustivos:**
  - papéis: DONO, GERENTE, RECEPCIONISTA e PROFISSIONAL;
  - confirmado ou não;
  - sem profissional, com profissional ativo ou com profissional inativo;
  - vínculo ACTIVE ou SUSPENDED;
  - VENDAS e ESTOQUE contratados ou não, separando rota de nova venda e rota de manutenção;
  - estabelecimento com o controle de caixa desligado, que é o único estado possível antes da etapa 6;
  - conjuntos de ajustes:
    - cada permissão sozinha, em GRANTED e em DENIED;
    - GRANTED ignorado pelo papel: recepcionista com estoque, profissional com vendas, gerente não confirmado com tudo;
    - GRANTED e DENIED na mesma permissão;
    - DENIED só numa dependência;
    - `ESTOQUE_GERENCIAR` com e sem `ESTOQUE_VISUALIZAR`;
    - VENDAS_RECEBER com e sem VENDAS_VISUALIZAR, e com DENIED em uma das duas;
  - mais um lote pseudoaleatório com semente fixa.
- **Cópia restaurada do piloto:** para cada vínculo, a impressão antes (código atual sobre a cópia em 28) deve ser igual à impressão depois (código novo sobre a cópia migrada). Diferença vazia é a condição para publicar.
- **Alcance real:** no `db-e2e` sobre a cópia, para cada vínculo, as listas de vendas, agenda própria e comissões próprias devolvem os mesmos IDs antes e depois. A lista "A receber" devolve um subconjunto da lista de vendas que a pessoa já consultava.
- **Ativação:** um teste à parte confere que a ativação muda exatamente o que o dono escolheu, e nada para quem não está na lista.

### 5.5 Ensaio

O ensaio segue o roteiro de Vendas: backup, restauração, janelas com o par anterior e o passo de retorno. Pontos novos:

- O par anterior lê `APPROVAL`, os valores novos de `permission` e `access_model` sem quebrar.
- O caso de estoque: uma pessoa salva como INDIVIDUAL com MOVIMENTAR desmarcado. A API nova recusa movimentar. O par anterior também recusa, porque `ESTOQUE_GERENCIAR` foi removido.
- O caso de recebimento: uma pessoa salva como INDIVIDUAL só com VENDAS_RECEBER e VENDAS_RECEBER_OUTRAS. Ela recebe a venda de outra pessoa pela lista "A receber" e recebe 404 na consulta geral e no detalhe de uma venda já recebida por outra pessoa.
- Na publicação do caixa, sem ativação: receber continua sem caixa, e a impressão de acesso continua igual.
- Na ativação, sobre a cópia: a recusa `ATIVACAO_INCOMPLETA`, uma pessoa com caixa concedido e uma com recebimento retirado. Esse ensaio é feito só na cópia, nunca no piloto.

**Três provas diferentes, que não se substituem** (registrado em 30/11/2026, na revisão do bloco 1 da etapa 3). Cada publicação das etapas 2 a 4 precisa das três:

1. **Preservação dos dados.** As migrations não mudam vínculos, ajustes nem restrições: tudo fica igual byte a byte e LEGADO. Prova: o cenário 1 de `test/permission-model-migrations.db-e2e-spec.ts` (de 28 a 30, com a 29 sozinha e a retomada depois de falha), no CI de cada PR, e o mesmo conferido na cópia restaurada.
2. **Equivalência da aplicação nova.** A API nova, no banco migrado, dá a todo vínculo LEGADO o mesmo alcance do piloto. Prova: a comparação geral com a cópia congelada das políticas (`test/access-fingerprint/`), `test/alcance-real-postgres.db-e2e-spec.ts` (serviços reais, dados fictícios) e o alcance coletado depois da 30 no cenário 1, estável com linhas `APPROVAL` e dos valores novos. Com dados reais, o ensaio de alcance numa cópia de um backup novo (`docs/runbooks/ensaio-alcance-real-permissoes.md`).
3. **Aplicação anterior com o esquema ampliado.** O par em produção antes da publicação (hoje API e web de `8f71335`) rodando sobre o banco migrado até a 29 e até a 30: login, sessão e menus, Equipe e acessos, agenda própria, Vendas, Estoque e as gravações de convite e de acesso novo. **Nenhum teste automático prova isso.** O CI do #165 rodou os serviços da etapa 2 em 28, 29 e 30, mas esse código não é o do piloto; a partir da etapa 3 a API nova exige a 30 e não roda antes dela. Esse ensaio é obrigatório no roteiro de publicação, numa cópia restaurada; sem ele, o retorno ao par anterior não está aprovado, mesmo com as contagens da seção 6.1 em zero.

## 6. Condições de retorno ao par anterior

Cada publicação tem as próprias condições. Se alguma contagem for maior que zero no momento da decisão, a publicação é só para frente. Nunca se usa `down` e nunca se restaura backup antigo sobre o piloto. As consultas dessas contagens entram no runbook de cada publicação. Uma etapa sem migration também pode ter condição: as das comissões de todos e da Visão geral estão em `docs/plans/delegacoes-administrativas.md`, seções 4.2 e 4.4, e se somam às daqui.

### 6.1 Publicação das permissões (etapas 1 a 4)

| Contagem | Por quê |
|---|---|
| vínculos com `access_model = INDIVIDUAL` | O par anterior volta ao teto por papel, e a pessoa perderia acessos dados pelo dono. Também ganharia receber de outras pessoas quando tiver a consulta geral sem VENDAS_RECEBER_OUTRAS (seção 2.5). |
| linhas `APPROVAL` | O par anterior trata como bloqueado. |
| vínculos com `job_title` preenchido | O par anterior não exibe o cargo. |
| linhas com `*_AUTORIZAR`, VENDAS_RECEBER_OUTRAS, `ATENDIMENTO_PROPRIO_VER` ou os quatro códigos de estoque | O par anterior não conhece esses valores. |
| colunas de autorizador preenchidas (a partir da etapa 4) | O par anterior não exibe quem autorizou. |

As contagens em zero são condição necessária, não suficiente. O retorno operacional também depende do ensaio da seção 5.5 com a aplicação anterior sobre o banco migrado, que faz parte do roteiro de cada publicação.

A sincronia de estoque não muda essa regra: ela garante que o par anterior nunca dá mais acesso de estoque do que a matriz nova, mas o par anterior pode dar menos, e isso também é mudança de acesso.

### 6.2 Publicação do caixa (etapa 5)

Retorno ao par da etapa 4 permitido somente com todas estas contagens em zero:

| Contagem | Por quê |
|---|---|
| estabelecimentos com `cash_control_enabled_at` preenchido | O par anterior recebe sem caixa num estabelecimento que exige caixa. |
| `cash_sessions` e `cash_movements` | O par anterior deixaria um caixa aberto sem fechamento e não mostra os caixas. |
| `sale_payments` com `cash_session_id` ou `refund_cash_session_id` (e o mesmo em `appointment_payments`) | Movimentos já ligados a um caixa. |
| `sale_payments` com `tendered_cents` preenchido | O par anterior não mostra entregue e troco (a coluna veio antecipada do plano do PDV). Nesta versão a API só aceita o entregue com o controle de caixa ativo (409 `ENTREGUE_SO_COM_CAIXA`), então esta contagem também fica em zero até a primeira ativação. **É uma limitação temporária, não regra de negócio** (aceita pelo responsável em 02/12/2026): encerrada a janela de retorno, o entregue e o troco passam a ser aceitos também sem caixa. O recebimento sem entregue funciona igual, com ou sem caixa. |
| linhas com CAIXA_* | O par anterior não conhece esses valores. |

Enquanto a ativação estiver desligada pela configuração da plataforma (seção 4.1), essas contagens ficam em zero por construção. O responsável decide quando encerrar essa janela e liberar a ativação.

### 6.3 Depois da primeira ativação

A publicação do caixa passa a ser só para frente. O gatilho de caixa obrigatório no recebimento só entra depois disso (etapa 8).

## 7. Proteções que continuam valendo

- **Isolamento:** todo SQL novo filtra por `tenant_id`, e o autorizador é buscado dentro do estabelecimento da operação. Fora dele, a resposta é 404.
- **Autoampliação:**
  - só o dono ativa o controle de caixa; a equipe pode ser delegada (escolha 2), com as travas abaixo;
  - o servidor recusa alterar o próprio vínculo;
  - ninguém concede o que o próprio dono não pode;
  - quem autoriza é sempre outra pessoa.
  - Quando Equipe e acessos é delegada, o delegado só concede um subconjunto das próprias concessões. Ele nunca concede `*_AUTORIZAR`, gestão de equipe nem o que for exclusivo do dono, e nunca altera o próprio vínculo nem o do dono.
- **Concorrência na equipe:** a troca de permissões mantém `expected` e o estabelecimento travado.
- **Vagas e adicionais:** a contagem de vagas não muda, e `RECURSO_NAO_CONTRATADO` continua valendo. Uma concessão gravada sem o adicional fica guardada, sem efeito, exceto na manutenção, como hoje.
- **Comissões:** o vínculo com profissional e o cálculo das comissões ficam como estão.
- **Histórico:** auditoria do antes e do depois. Movimentos, recebimentos e fechamentos não são editados.
- **Senha recente:** continua exigida para o dono e para quem tem a ação em GRANTED.

## 8. Itens do PDV

Estão no plano complementar `plano-pdv-balcao.md`, com as decisões abertas e as consequências de cada opção. Este plano define só o que eles usam daqui:

| Item | O que vem deste plano |
|---|---|
| Categorias e subcategorias no Balcão | Nada novo: cadastrar continua com ESTOQUE_PRODUTOS. O esquema já existe. |
| Produto disponível no PDV | Nada novo. |
| Venda digitada (aprovada) | VENDAS_DIGITAR, com dependência técnica em VENDAS_REGISTRAR. Com o controle ativo, o caixa recebe a venda digitada como qualquer venda. |
| Venda em espera (aprovada) | A própria espera vem com VENDAS_REGISTRAR. Retomar a de outra pessoa exige VENDAS_ESPERA_OUTRAS; o dono vê todas. A espera não ocupa caixa. |
| Troco | Gravado no recebimento em dinheiro. A gaveta aumenta pelo valor do recebimento (entregue menos troco); o troco nunca é um movimento. |
| Pagamento parcial ou dividido | Fora desta versão. Este plano supõe um recebimento integral por venda. |

## 9. Diferenças do protótipo a ajustar depois

O protótipo ainda mostra a versão anterior destes pontos. Ele não foi alterado nesta revisão.

- "Receber vendas" ainda concede "Balcão" automaticamente. Nesta revisão, isso vira sugestão.
- O caixa ainda é uma permissão única, "abrir, operar e fechar", e aparece sempre ligado. Nesta revisão, são CAIXA_ABRIR e CAIXA_FECHAR, que só aparecem depois da ativação pelo dono.
- Não há tela de ativação do controle de caixa.
- Não há VENDAS_RECEBER_OUTRAS nem a lista "A receber" com alcance próprio ou de outras pessoas.
- Visão geral e configurações aparecem como exclusivas do dono. Agora são concedíveis (escolha 2).
- Não há os três vínculos de caixa por venda, recebimento e estorno, nem a fotografia por forma de pagamento.
- O protótipo não mostra a delegação das áreas administrativas, o encerramento pelo dono (com contagem ou sem conferência) nem os recebimentos de atendimento no caixa.

## 10. Etapas, cada uma com PR próprio

1. **Refatoração sem mudança de comportamento:** criar o cálculo de concessões efetivas (modelo LEGADO) e `staffCan`, e passar as políticas a usá-los. A impressão de acesso e a referência congelada entram aqui, com diferença zero.
2. **Migration das permissões** (seção 5.1), com o ensaio na cópia restaurada. Nenhuma tela muda.
3. **Modelo INDIVIDUAL e tela de Equipe e acessos** (em blocos; o primeiro é a avaliação no servidor, sem conversão, descrito em "Estado e retomada"): cargo, vínculo, áreas administrativas delegáveis (escolha 2), própria agenda concedível (`ATENDIMENTO_PROPRIO_VER`, escolha 7), cancelar a própria venda (escolha 6), matriz com busca, dependências técnicas e sugestões, Liberar tudo e resumo. Inclui VENDAS_RECEBER_OUTRAS, a lista "A receber", a sincronia de estoque e a recusa da tela anterior para pessoas INDIVIDUAL.
4. **Três níveis e autorização pontual** em estorno, cancelamento e preço.
5. **Caixa, desligado:** migration do caixa, tabelas, travas, fotografia, API, "Meu caixa", "Caixas" do dono, sangria com três níveis e ligação dos recebimentos e estornos de vendas. A ativação fica indisponível por configuração da plataforma.
6. **Ativação e desativação do controle de caixa:** tela do dono, transações da seção 4.1 e liberação pela plataforma depois de encerrada a janela de retorno da etapa 5. Em seguida, em PR próprio, os recebimentos da Agenda no caixa (seção 4.8). **Código entregue no #171:** tela, transações e Agenda. Falta só a liberação pela plataforma.
7. **Plano do PDV**, nas etapas que ele define. A maioria dos itens não depende do caixa e pode vir depois da etapa 3.
8. **Depois das janelas de retorno:** o gatilho de caixa obrigatório no recebimento para estabelecimentos ativados, e a remoção do cálculo LEGADO quando não restar nenhuma pessoa nesse modelo. A remoção depende de uma decisão de converter as linhas restantes, que nunca acontece por migration silenciosa.

**Testes por etapa:**
- funções puras com spec ao lado (políticas, alcance de receber, `canAuthorize`, `cash-access`, dependências e dependências condicionais);
- `db-e2e` para:
  - travas e fechamento contra movimento simultâneo;
  - ativação contra recebimento simultâneo;
  - repetição e caixa único por pessoa;
  - autorizador e 404 depois do fechamento;
  - alcance da lista "A receber";
- `test/*.e2e-spec.ts` para as rotas;
- suítes de navegador de equipe e de vendas.

## Estado e retomada

**Publicado em 08/12/2026:** API e web em `96d2ef3` (merge do #181), banco com 40 migrations e ativação do caixa desligada. Par anterior: `8f71335`. Evidências, condições de retorno e como voltar: `docs/runbooks/publicacao-permissoes-pdv.md`, seções 5, 6 e 8. **Próximo passo:** o responsável confere as telas com login (etapa 8 do roteiro) e decide quando encerrar a janela de retorno. A liberação do caixa vem depois, separada (seção 7 do roteiro).

- **Deploys:** API `dep-dcbvldcipgvc738f3q00`, no ar às 12:41:43 UTC; web `dep-dcbvmcuc6qcc73d3oc00`, no ar às 12:45:46 UTC. Auto-Deploy desligado nos dois.
- **Banco:** migrations 29 a 40 aplicadas entre 12:37 e 12:39 UTC, sem divergência de dados. As 21 contagens de retorno estavam em zero às 12:46 UTC.
- **Só no computador do trabalho:** os backups `lote-permissoes-pdv-piloto-2026-12-08T12-05-08Z` (com o ensaio aprovado, exigido pelo comando `retorno`) e `lote-permissoes-pdv-piloto-2026-12-08T12-37-01Z`, feito logo antes das migrations.

Atualizado em 07/12/2026: a etapa 5 (caixa, com a ativação desligada pela plataforma) está mesclada (#171, `e445bef`), e do plano do PDV também o Balcão (#172, `7d78cc7`), a venda digitada (#173, `e52ec29`) e a venda em espera (#174, `7602281`). Também estão mesclados "Disponível no PDV" (#175, `18d2ffa`), o reenvio da espera (#176, `e69d98b`), a tela "A receber" (#177, `f69c861`) e a recusa ao remover acesso (#178, `93717b2`). O estado do PDV e a lista do que falta do escopo, separada em implementação e preparação da publicação, ficam em `docs/plans/pdv-balcao.md`, seção 10. Nada publicado.

A etapa 1 sai em PRs, um por área, sem mudança de comportamento. Cada PR parte da integração depois que o anterior foi mesclado. A única mudança intencional de acesso da etapa é a correção de Serviços, em PR próprio.

| PR | Branch | Situação | Worktree local |
|---|---|---|---|
| #154 Vendas e base comum | `refactor/permissoes-base-vendas` | mesclado em 27/11/2026 como `be267cc` (head `93f7d7b`, CI 45985468550) | `C:/wt/perm-base` |
| #155 Estoque | `refactor/permissoes-base-estoque` | mesclado em 27/11/2026 como `264d31d` (head `0dd86ab`, CI do PR com base na integração 45989781076) | `C:/wt/perm-estoque` |
| #156 Agenda e disponibilidade | `refactor/permissoes-base-agenda` | mesclado em 27/11/2026 como `9c904ea` (head `75eb8fe`, CI 45997938971) | `C:/wt/perm-agenda` |
| #157 Recebimentos | `refactor/permissoes-base-recebimentos` | mesclado em 27/11/2026 como `1a973a9` (head `edd4df4`, CI 46007675376) | `C:/wt/perm-recebimentos` |
| #158 Clientes | `refactor/permissoes-base-clientes` | mesclado em 27/11/2026 como `be1299c` (head `773d248`, CI 46014447370) | `C:/wt/perm-clientes` |
| #159 Serviços e Profissionais | `refactor/permissoes-base-servicos-profissionais` | mesclado em 27/11/2026 como `7fec4f4` (head `c53bc67`, CI 46025123574) | `C:/wt/perm-servicos` |
| #160 Comissões | `refactor/permissoes-base-comissoes` | mesclado em 27/11/2026 como `251dc99` (head `d08df30`, CI 46029077799, verde na segunda tentativa) | `C:/wt/perm-comissoes` |
| #161 Equipe e agenda própria | `refactor/permissoes-base-equipe` | mesclado em 27/11/2026 como `57d692e` (head `31ddcca`) | `C:/wt/perm-equipe` |
| #162 Comparação geral de acessos | `test/permissoes-impressao-geral` | mesclado em 30/11/2026 como `4691e43` (head `83955b8`, CI 46402770862) | `C:/wt/perm-impressao` |
| #163 Confirmação do gerente em Serviços | `fix/servicos-confirmacao-gerente` | mesclado em 30/11/2026 como `b64771a` (head `fa86a45`, CI 46407342628) | `C:/wt/servicos-confirmacao` |
| #164 Enum `Permission` alinhado ao banco | `fix/enum-permission-alinhado` | mesclado em 30/11/2026 como `deb5c1c` (head `0770be9`, CI 46415714397 e 46415714273) | `C:/wt/enum-permission` |
| #165 Etapa 2: migrations das permissões | `feat/permissoes-modelo-base` | mesclado em 30/11/2026 como `50ea7a7` (head `956ea1c`, CI 46429392631, verde na segunda tentativa, e 46429392380) | `C:/wt/perm-modelo` |
| #166 Etapa 3, bloco 1: avaliação LEGADO/INDIVIDUAL | `feat/permissoes-avaliacao-individual` | mesclado em 30/11/2026 como `0a271b5` (head `ffda751`, CI 46466874769 e 46466874904) | `C:/wt/perm-avaliacao` |
| #167 Etapa 3, bloco 2: "A receber", cancelar a própria venda e áreas do estoque | `feat/permissoes-receber-cancelar-estoque` | mesclado em 30/11/2026 como `a3d8bba` (head `2813022`) | `C:/wt/perm-bloco2` |
| #168 Etapa 3, bloco 3: "Equipe e acessos" do dono com permissões individuais | `feat/equipe-acessos-dono` | mesclado em 01/12/2026 como `e560060` (head `5e3c417`, CI 46675478124 e 46675478107; validação manual do responsável) | `C:/wt/equipe-dono` |
| #169 Etapa 4: três níveis e autorização pontual | `feat/autorizacao-pontual` | mesclado em 01/12/2026 como `07b03c7` (conferido no remoto em 02/12/2026); #170 (docs, protótipo como referência de layout) mesclado como `34265e0` | `C:/wt/autorizacao` |
| #171 Etapa 5: caixa, desligado | `feat/caixa` | mesclado em 02/12/2026 como `e445bef` (head `cca5ca6`, CI 46885100397, verde na segunda tentativa por falha de infraestrutura no TLS do container, e 46885100329; Auto-Deploy desligado nos dois serviços, conferido antes) | `C:/wt/caixa` (sem `node_modules`) |
| #172 PDV P1: Balcão no formato do protótipo | `feat/pdv-balcao` | mesclado em 03/12/2026 como `7d78cc7` (head `5c6aa83`, CI 46954238059 e 46954238545) | `C:/wt/pdv-balcao` (`npm ci` próprio nos dois projetos) |

As worktrees têm `node_modules` como junções para `C:/wt/vendas-pr4`, exceto `C:/wt/enum-permission`, com `npm ci` próprio no backend, e `C:/wt/perm-modelo`, `C:/wt/perm-avaliacao` e `C:/wt/perm-bloco2`, cujo `backend/node_modules` é junção para o de `C:/wt/enum-permission` (a raiz das duas últimas aponta para `C:/wt/vendas-pr4`); isso só existe neste computador. As branches dos PRs mesclados continuam no remoto. A referência local `backup/permissoes-base-estoque-450cd2f` (em `C:/wt/perm-estoque`) guarda o head anterior ao rebase do Estoque.

### Mesclados: #154 (base comum e Vendas) e #155 (Estoque)

- `backend/src/common/access-evaluation.ts`: base comum do modelo LEGADO (`effectiveAccess`, `accessCan`, `legacyGrantedPermissions`, `requiredFor`).
- `sales/sales-access.ts` e `stock/stock-access.ts` decidem só pela base comum, com as mesmas assinaturas e mensagens.
- Equivalência: `sales-access.equivalence.spec.ts` (referência congelada de `4e0d841`) e `stock-access.equivalence.spec.ts` (referência de `01a3c86`, igual ao piloto), com casos exaustivos, lote de semente fixa, guarda de política `can*` nova e mutantes.
- A correção do teste lento do lote sorteado (`93f7d7b`) entrou pelo #154; o #155 não a repete.
- O retarget do #155 para a integração não dispara o workflow; o PR foi fechado e reaberto para gerar o run do PR (45989781076) sobre a base nova.

### Mesclado: #156 (Agenda e disponibilidade)

Revisado antes do merge: a separação entre a lista do dono e as dependências do gerente só existe em `accessAllows`; `accessCan`, usada por Vendas e Estoque, não mudou, e `ownerDenials` é obrigatório no tipo (`null` fecha o dono de propósito, nunca por omissão).


- **Feito:**
  - `common/access-evaluation.ts`: `LegacyAction` e `accessAllows`, para ações em que a lista de DENIED do dono difere das dependências exigidas do gerente, ou em que um dos lados não faz a ação. `accessCan` e o resto da base não mudaram;
  - `appointments/appointment-access.ts`: ver, criar, cancelar, remarcar, andamento, ver e tratar solicitações e avisos decidem só por `accessAllows(effectiveAccess(role, overrides), …)`. As listas do dono continuam literais: ver a agenda, cancelar e o andamento não olham `PROFISSIONAIS_VISUALIZAR` no dono, mas o gerente precisa dela concedida. Tratar solicitações continua só do gerente; os avisos, só do dono;
  - `availability/availability-access.ts`: a consulta de horários passa pela base, com as três permissões concedidas para o gerente e nenhuma negada para o dono;
  - o recorte do gerente (contato e preço na agenda, preço na consulta de horários) saiu de `appointments.service.ts` e `availability.service.ts` para `canSeeAppointmentContact`, `canSeeAppointmentPrices` e `canSeeAvailabilityPrices`, pela base. Só o gerente tem recorte; o dono vê tudo, como antes. Na revisão, o cálculo dos preços da consulta de horários saiu do corpo de `consult` para a função pura `precosParaQuemPediu` (`availability.service.ts`), com o mesmo código, para ser testado campo a campo;
  - `appointments/appointment-access.equivalence.spec.ts`: referência congelada das regras em `be267cc` (iguais a `8f71335`, o piloto), só com listas literais. Compara uma impressão de pares (ação, alcance), com alcance "todos", "só solicitações pendentes" (cancelar e confirmar de quem só trata solicitações) e "próprios" (agenda do profissional ligado e as três ações opt-in). Os casos combinam os quatro papéis, o gerente confirmado ou não e o profissional ausente, ativo ou inativo. Há três grupos exaustivos com 4⁶, 4⁶ e 4⁵ combinações, num total de 90.112 casos, e um lote de 10.000 casos de semente fixa com todas as permissões. Uma guarda reprova política `can*` nova sem caso;
  - o mesmo spec roda quinze mutantes, entre eles dono com as dependências do gerente, dono tratando solicitações, gerente com avisos, recepcionista ou funcionário vendo a agenda de todos, gerente não confirmado ou profissional inativo com agenda própria e ação própria sem GRANTED. Também roda a política lida sem `effectiveOverrides`. Todos são apanhados. Uma mutação manual no arquivo real (o dono passa a exigir `PROFISSIONAIS_VISUALIZAR` para ver a agenda) reprovou o spec e foi desfeita;
  - campos devolvidos (acrescentado na revisão): o mesmo spec compara a resposta inteira de `recortarParaQuemPediu` e de `precosParaQuemPediu` com a transformação congelada de `be267cc`, campo a campo (preço total e por serviço, observações, telefone, `hidden`, `totalPriceCents`, `priceHidden`), em todas as combinações de `AGENDA_VISUALIZAR`, `PROFISSIONAIS_VISUALIZAR`, `CONSUMIDORES_VISUALIZAR` e `RECEBIMENTOS_VISUALIZAR` nos quatro papéis, confirmado ou não, com e sem serviço sob consulta. Os quatro desfechos do recorte (nada, só preço, só contato, os dois) aparecem, e a vista original não é alterada. Duas mutações temporárias (preço por serviço sem recorte; `priceHidden` sempre falso) foram apanhadas e desfeitas. Quais registros cada um recebe (só pendentes na lista de solicitações, a agenda do profissional ligado, outro estabelecimento como 404) e os campos com o banco real continuam nos `db-e2e` já existentes (`team-manager-postgres`, `team-access-postgres`, `appointments-postgres`, `isolamento-estabelecimentos-postgres`), que o CI roda.
- **Solicitações, para não confundir os dois acessos:**
  - `canHandleBookingRequests` (`SOLICITACOES_TRATAR`) é só do gerente e dá acesso restrito: em `POST /tenants/:tenantId/appointments/:id/cancel` (`cancel`) recusa, com a reserva travada, qualquer reserva que não esteja `PENDING`; em `POST …/:id/confirm` (`changeStatus`) só confirma, e confirmar só sai de `PENDING` pela tabela de transições. Iniciar, concluir, falta e remarcar continuam fora;
  - o dono não usa essa política. Ele vê a lista por `GET /tenants/:tenantId/booking-requests` (`listPending`, `canViewBookingRequests`, com a lista do dono de ver a agenda), confirma pelo andamento geral (`canManageAppointmentStatus`) e recusa pelo cancelamento geral (`canCancelAppointments`), que valem para qualquer reserva, pendente ou não. O gerente com o andamento ou o cancelamento gerais também age sobre qualquer reserva.
- **Sem mudança:** o motor de horários, as regras de agendamento e as consultas de disponibilidade. Seguem em `resolveAuthorizedTenant`, como antes, o vínculo, a situação do estabelecimento, o acesso comercial, o recurso `AGENDA` e o isolamento por estabelecimento. Nenhuma migration.
- **Não convertido, fica para a etapa de Equipe:** a agenda própria e as permissões de funcionário continuam com as regras antigas, fora da base comum. O spec de Agenda só as congela como guarda (a impressão "próprios" compara o código atual, não convertido, com a referência). São elas:
  - `team/staff-access.ts`: `canViewOwnAgenda` (funcionário sempre, gerente só confirmado), `staffPermissionGranted` e `staffGrantedPermissions` (`ATENDIMENTO_PROPRIO_INICIAR`, `…_CONCLUIR`, `…_FALTA` e `COMISSOES_PROPRIAS_VISUALIZAR`), `canManageTeam`, `grantableStaffPermissions` e `grantableManagerPermissions`;
  - `team/my-agenda.service.ts`: a conferência do profissional ligado e ativo e o filtro da agenda e das ações pelo `professionalId` do vínculo;
  - `auth/session-areas.ts` (área `AGENDA_PROPRIA_VER`) e a linha correspondente de `accounts/tenant-effective-access.ts`.
- **Comportamento antigo questionável, registrado e não corrigido nesta etapa:**
  - a confirmação pelo gerente que só trata solicitações depende só da tabela de transições (confirmar sai apenas de `PENDING`); o cancelamento tem a checagem explícita de `PENDING`, a confirmação não. Se a tabela mudar, esse gerente passaria a confirmar outros estados;
  - o recorte de contato e preço vale só para `GERENTE` (`role !== GERENTE` vê tudo). Hoje recepcionista e funcionário não chegam às rotas da agenda de todos, mas uma etapa que abra a agenda a outros papéis precisa rever o recorte junto;
  - o gerente que só trata solicitações recebe a lista sem o telefone do cliente, salvo com `CONSUMIDORES_VISUALIZAR`;
  - o dono com `AGENDA_GERENCIAR` negada e o cancelamento liberado consegue recusar uma solicitação, mas não confirmá-la, porque não existe caminho de solicitações próprio do dono.
- **Testes executados localmente:**
  - `vitest run` de `src/common`, `appointments`, `availability`, `sales`, `stock`, `team`, `accounts`, `auth`, `payments`, `dashboard` e `push`: 55 arquivos, 770 testes, inclusive as equivalências de Vendas e Estoque;
  - `test:e2e` de agenda, disponibilidade, agendamento público, avisos e equipe: 80 testes;
  - `npm run typecheck`, `tsc -p tsconfig.build.json` e `npm run lint`.

  Tudo passou. Depois da revisão (teste de campos e `precosParaQuemPediu`), a mesma bateria mais `src/public-booking`: 56 arquivos, 777 testes; os 80 e2e, o typecheck, o build e o lint de novo. O `db-e2e` não foi executado localmente, porque nenhum SQL mudou; o CI do PR o roda. O resultado do CI no head fica registrado no PR.

### Mesclado: #157 (Recebimentos)

Revisado antes do merge: a lacuna de registrar e estornar pelo gerente com o banco real foi fechada por `test/payments-manager-postgres.db-e2e-spec.ts`, e o enum `Permission` foi esclarecido (abaixo). Nenhuma regra antiga questionável foi corrigida.


- **Feito:**
  - `payments/payment-access.ts`: `canViewPayments`, `canRecordPayments`, `canRefundPayments` e `canManagePayments` decidem só por `accessAllows(effectiveAccess(role, overrides), …)`, com as mesmas assinaturas e mensagens. A lista do dono é literal e igual à de ver a agenda: só `AGENDA_VISUALIZAR` negada barra o dono, que não confere as permissões de recebimentos nem as dependências do gerente. O gerente precisa da concessão da ação e das dependências (`RECEBIMENTOS_VISUALIZAR`, `AGENDA_VISUALIZAR`, `PROFISSIONAIS_VISUALIZAR`). `canManagePayments` continua só do dono. A base comum não mudou;
  - `payments/payment-access.equivalence.spec.ts`: referência congelada de `264d31d` (igual a `8f71335`, o piloto), com a política de ver a agenda do dono escrita por extenso, só com listas literais. Compara uma impressão de pares (ação, alcance): consultar, registrar, estornar e operar como dono, todos com alcance "todo o estabelecimento". Recebimentos não têm alcance próprio: funcionário e recepcionista não veem nenhum, nem dos próprios atendimentos, mesmo com tudo gravado (teste próprio). Como guarda, entram as decisões não convertidas que dependem de `canViewPayments`: o relatório de comissões e o que o histórico do cliente mostra (preço; recebimentos com o recurso contratado ligado ou não). Os casos combinam os quatro papéis, o gerente confirmado ou não, dois grupos exaustivos (10.240 casos) e 10.000 casos de semente fixa com todas as permissões. Uma guarda reprova política `can*` nova sem caso;
  - treze mutantes apanhados, entre eles dono com as dependências do gerente ou sem a restrição da agenda, gerente registrando sem consultar, estornando com a permissão de registrar ou consultando sem `PROFISSIONAIS_VISUALIZAR`, GRANTED vencendo DENIED, gerente operando como dono, recepcionista ou funcionário com GRANTED, comissões para o gerente e histórico ignorando o recurso. A política lida sem `effectiveOverrides` também é apanhada. O spec passa contra a implementação anterior. Uma mutação manual no arquivo real (o dono passa a ser barrado por `RECEBIMENTOS_VISUALIZAR` negada) reprovou quatro testes e foi desfeita; o `payment-access.spec.ts` antigo não a apanhava;
  - `test/payments-manager-postgres.db-e2e-spec.ts` (acrescentado na revisão): gerente registrando e estornando pela API HTTP real (AppModule inteiro, sessão por cookie) contra PostgreSQL descartável. O acesso é montado só pelo caminho que o sistema oferece: o dono entra, confirma a senha e cria o gerente em "Equipe e acessos" (`POST /tenants/:id/team/staff-accounts`, com a senha escolhida pelo dono, como a tela atual envia) e muda as concessões pela mesma tela (`PUT …/members/:id/permissions`). Nenhuma permissão é gravada direto no banco. Três cenários:
    - com as cinco concessões (`AGENDA_VISUALIZAR`, `PROFISSIONAIS_VISUALIZAR`, `RECEBIMENTOS_VISUALIZAR`, `_REGISTRAR`, `_ESTORNAR`), confirmadas na criação, o gerente registra (linha com estabelecimento, atendimento, valor, forma, data e autor certos; auditoria `PAYMENT_RECORDED` com ele como autor; o mesmo formulário não duplica) e estorna. Sem a senha confirmada na própria sessão, o estorno responde `REAUTENTICACAO_NECESSARIA` sem gravar; depois de `POST /platform/reauth`, estorna (motivo, quem estornou e auditoria `PAYMENT_REFUNDED`), e um segundo estorno responde `JA_ESTORNADO`. A tela recusa conceder registrar sem consultar (`PERMISSOES_INCOMPLETAS`);
    - sem a concessão da ação, 403 com a mensagem de sempre e nada gravado (nenhuma linha, nenhum estorno, nenhuma auditoria): só consultar (vê o recebimento do dono, não registra nem estorna), registrar sem estornar (registra o próprio, não estorna nem o próprio), e só a agenda depois que o dono retira a consulta, na requisição seguinte com a sessão aberta;
    - isolamento: o gerente com tudo de A recebe 404 nas rotas de B (listar, registrar, estornar) e, no caminho de A, com ids de B (estornar o recebimento de B, registrar o atendimento de B); a lista de A não mostra nada de B, e nada muda em B.

    No fim, mesmo com falha, o gerente é suspenso e perde as concessões, e depois todos os dados do spec (estabelecimentos, contas, recebimentos, auditoria e o plano de teste) saem numa transação. Nenhum gerente ativo fica para `pilot-team-manager-check`. Quatro mutações temporárias foram apanhadas e desfeitas: registrar com a concessão de consultar, estornar com a de registrar, gerente sem registrar e o estorno sem o filtro por estabelecimento em `payments.service.ts`.
- **Sem mudança:** `payments.service.ts` inteiro: a senha confirmada há pouco do estorno (`requireRecentReauth`, conferida antes da autorização), as travas, a idempotência, o recurso `PAGAMENTOS` e o isolamento por `tenant_id`. Seguem em `resolveAuthorizedTenant` o vínculo, a situação do estabelecimento e o acesso comercial. Os recebimentos de vendas (`sales/`, com as regras e o recurso deles) não foram tocados. Nenhuma migration.
- **Não convertido, fica para a etapa de cada área:** `commissions/commission-access.ts` (`canViewCommissions` chama `canViewPayments`) e `consumers/consumer-profile.service.ts` (`oQueOHistoricoMostra`: `veDinheiro` por `managerCan` e `veRecebimentos` por `canViewPayments`). O spec só as congela como guarda.
- **Comportamento antigo questionável, registrado e não corrigido nesta etapa:**
  - o dono com `RECEBIMENTOS_VISUALIZAR`, `_REGISTRAR` ou `_ESTORNAR` negada continua consultando, registrando e estornando: só a restrição da agenda conta para ele. Esse estado não é configurável pelo sistema: a restrição do dono pelo portal (`accounts-admin.service.ts`, `setDeniedPermissions`) só aceita a lista `EFFECTIVE_TENANT_PERMISSIONS` (`accounts/tenant-effective-access.ts`), que não tem recebimentos. Só aparece com escrita direta no banco;
  - no estorno, a senha recente é conferida antes da autorização: quem não tem a permissão, ou nem vínculo, e está sem senha recente recebe `REAUTENTICACAO_NECESSARIA` em vez de 403 ou 404;
  - a lista de recebimentos mostra o nome do cliente ao gerente com `RECEBIMENTOS_VISUALIZAR`, mesmo sem `CONSUMIDORES_VISUALIZAR` (na agenda, só o telefone e as observações são recortados);
  - o enum TypeScript `Permission` não descreve todos os valores gravados; ver "`Permission` e as permissões de recebimentos" abaixo;
  - recepcionista e funcionário ficam de fora porque a lista de concessões da recepcionista não tem recebimentos e o funcionário não tem concessões de gerente. A etapa das permissões individuais precisa rever isso junto.
- **Testes executados localmente:**
  - `vitest run` de `src/payments`, `commissions`, `consumers`, `accounts`, `dashboard`, `auth`, `team`, `common`, `appointments`, `sales` e `stock`: 57 arquivos, 845 testes;
  - `test:e2e` de comissões, contas, equipe, agenda e vendas: 90 testes;
  - `npm run typecheck`, `tsc -p tsconfig.build.json` e `npm run lint`.

  Tudo passou. O CI do PR roda o `db-e2e`, inclusive `payments-postgres` (registro, estorno, senha recente, restrição da agenda do dono, isolamento) e `team-manager-postgres` (consulta do gerente concedida e retirada). O resultado do CI no head fica registrado no PR.

  Na revisão: o spec novo `payments-manager-postgres` passou num PostgreSQL 18 descartável com TLS (3 testes), e a bateria `db-e2e` inteira, num banco novo migrado (28 migrations), passou com o spec novo: 48 arquivos, 538 testes, inclusive `pilot-team-manager-check`. O typecheck e o lint passaram de novo.

- **`Permission` e as permissões de recebimentos (esclarecido na revisão):**
  - definição: `backend/src/entities/enums/permission.enum.ts`, `export enum Permission`. Tem os 17 valores originais, comissões, personalização, configurações, estoque e vendas. Não tem os valores que o banco ganhou por TeamAccess (`ATENDIMENTO_PROPRIO_INICIAR`, `…_CONCLUIR`, `…_FALTA`), por TeamManagerAccess (`SOLICITACOES_VISUALIZAR`, `SOLICITACOES_TRATAR`, `RECEBIMENTOS_VISUALIZAR`, `…_REGISTRAR`, `…_ESTORNAR`) e por ProfessionalCommissions (`COMISSOES_PROPRIAS_VISUALIZAR`). Conferido contra o enum `permission` de um banco migrado: são exatamente esses nove;
  - concessão: `team/team.dto.ts` aceita `TEAM_PERMISSIONS` = `STAFF_PERMISSIONS` (`team/staff-access.ts`) + `MANAGER_PERMISSIONS` (`common/manager-permissions.ts`, onde estão os três de recebimentos). O serviço (`team/team-permissions.ts`) confere o papel, o que o dono pode conceder (`grantableManagerPermissions`: para os três de recebimentos, o dono precisa de `canViewPayments`), o adicional contratado e as dependências (`missingManagerRequirements`). Só o dono concede, e só `GRANTED`;
  - gravação: `membership_permission_overrides.permission` é o enum `permission` do PostgreSQL, que tem os valores de recebimentos desde a migration TeamManagerAccess (`MANAGER_NEW_PERMISSIONS`). A equipe grava por SQL com `$4::permission` (`team/team.service.ts` e `team/staff-accounts.service.ts`). O portal só grava `DENIED` no dono, e só da lista `EFFECTIVE_TENANT_PERMISSIONS`;
  - leitura e política: `resolveAuthorizedTenant` lê os ajustes pela entidade `MembershipPermissionOverride`, cuja coluna é tipada `Permission`. O TypeORM não confere o valor lido: `'RECEBIMENTOS_REGISTRAR'` chega como texto, com o tipo `Permission` sem ser membro dele. A política do gerente compara texto com `ManagerPermission` (`managerGranted`, base comum), então funciona. A lista do dono (`algumaNegada`, `ownerDenials`) é tipada `Permission[]` e não pode citar esses valores sem conversão de tipo; hoje nenhuma política do dono precisa deles;
  - web: `src/lib/equipe/contratos.ts` (`PermissaoGerente`) tem os três valores; a sessão traz áreas (`RECEBIMENTOS_VER`, `RECEBIMENTOS_REGISTRAR`, `RECEBIMENTOS_ESTORNAR`, `src/lib/conta/papel.ts`), calculadas no servidor pelas mesmas políticas (`accounts/tenant-effective-access.ts`), não as permissões;
  - conclusão: o gerente com as concessões de recebimentos é um acesso que o sistema atual configura de verdade (o `db-e2e` novo o monta pela tela de equipe). A limitação é só de tipo: `PermissionOverrideLike.permission` declara `Permission`, mais estreito que os valores gravados. Uma referência como `Permission.RECEBIMENTOS_VISUALIZAR` reprova no typecheck, mas no Vitest (sem checagem de tipos) vira `undefined` e passa calada. Não corrigido aqui: ampliar o enum ou o tipo é mudança fora desta etapa.

### Mesclado: #158 (Clientes)

Revisado antes do merge: o histórico consultado pelo gerente ganhou `db-e2e` pela rota real (`test/consumers-history-manager-postgres.db-e2e-spec.ts`, abaixo); a regra anterior do preço (`role !== GERENTE || managerCan(RECEBIMENTOS_VISUALIZAR)`) é a mesma de `canSeeAppointmentPrices`; `history` monta cada item por `itemDoHistoricoParaQuemPediu`; unificar continua só do dono; `sales/` e `common/` não mudaram. Nenhuma regra antiga questionável foi corrigida.


- **Feito:**
  - `consumers/consumer-access.ts`: `canViewConsumers` e `canManageConsumers` decidem só por `accessCan(effectiveAccess(role, overrides), …)`, porque a lista do dono é igual às dependências do gerente (cadastrar exige `CONSUMIDORES_GERENCIAR` e `CONSUMIDORES_VISUALIZAR`; buscar, só `CONSUMIDORES_VISUALIZAR`). `canMergeConsumers` usa `accessAllows` com a lista literal do dono (`CONSUMIDORES_VISUALIZAR` e `CONSUMIDORES_GERENCIAR`) e nenhuma concessão: unificar continua só do dono. Assinaturas e mensagens iguais. A base comum não mudou;
  - recorte de preço do histórico (`consumers/consumer-profile.service.ts`, `oQueOHistoricoMostra`): o preço passa a vir de `canSeeAppointmentPrices` (convertida no #156), a mesma regra que o código já declarava seguir (o preço na agenda), no lugar da cópia com `managerCan`. O recebimento continua com `canViewPayments` (convertida no #157) e o recurso contratado. A montagem de cada item saiu do corpo de `history` para a função pura `itemDoHistoricoParaQuemPediu`, com o mesmo código, para ser testada campo a campo;
  - `consumers/consumer-access.equivalence.spec.ts`: referência congelada das regras em `9c904ea` (iguais a `8f71335`, o piloto), com a consulta de recebimentos que o histórico chamava escrita por extenso, só com listas literais. Compara uma impressão de pares (ação, alcance): buscar, cadastrar e unificar, todos com alcance "todos os cadastros do estabelecimento", e o preço e o recebimento do histórico, com o recurso contratado ligado ou não. Clientes não têm alcance próprio: funcionário e recepcionista não alcançam cliente algum, mesmo com tudo gravado (teste próprio). Como guarda, entram as decisões de outras áreas que dependem das políticas de Clientes: as compras na ficha (`sales.service.ts`, consulta geral de vendas e de clientes) e o que o dono pode conceder ao gerente em clientes (`grantableManagerPermissions`). Os casos combinam os quatro papéis, o gerente confirmado ou não, dois grupos exaustivos (4.096 casos) e 10.000 casos de semente fixa com todas as permissões. Uma guarda reprova política `can*` nova sem caso;
  - campos devolvidos: o mesmo spec compara cada item do histórico (`priceCents`, `payment` presente ou ausente, `hidden` e o resto do atendimento) com a transformação congelada, em 49.152 combinações (papéis, confirmação, `CONSUMIDORES_VISUALIZAR`, `AGENDA_VISUALIZAR`, `PROFISSIONAIS_VISUALIZAR`, `RECEBIMENTOS_VISUALIZAR`, recurso, quatro formas de preço e três de recebimento), com as entradas congeladas (alterar o item lança erro). Aparecem três desfechos: nada escondido, só o recebimento, ou os dois; "só o preço" não acontece, antes nem depois, porque quem vê recebimentos sempre vê o preço;
  - dezesseis mutantes apanhados, entre eles gerente buscando sem concessão, cadastrando sem a dependência ou só com a consulta, dono cadastrando com a consulta negada ou ignorando a restrição de buscar, GRANTED vencendo DENIED, gerente ou dono com regra errada de unificar, recepcionista ou funcionário com GRANTED, histórico com o preço do gerente sem as dependências ou pela consulta de clientes, preço escondido do dono com a agenda negada, recebimentos sem o recurso, compras na ficha sem a consulta de clientes e concessão indevida. A política lida sem `effectiveOverrides` também é apanhada. O spec passa contra a implementação anterior. Quatro mutações manuais nos arquivos reais foram apanhadas e desfeitas: cadastrar com a regra de buscar, gerente unificando com `CONSUMIDORES_GERENCIAR`, o preço do item sem recorte e o preço do histórico pela consulta de recebimentos (que barraria o dono com a agenda negada).
- **Sem mudança:** o SQL e as consultas de `consumers.service.ts`, `consumer-profile.service.ts` e `consumer-merge.service.ts`, o filtro por `tenant_id`, as travas e a prévia da unificação. A busca limitada de clientes da venda (`sales.service.ts`, `searchConsumers`) continua com a política de registrar vendas e não foi tocada; as compras na ficha continuam com a mesma composição. Seguem em `resolveAuthorizedTenant` o vínculo, a situação do estabelecimento e o acesso comercial. Nenhuma migration.
- **Comportamento antigo questionável, registrado e não corrigido nesta etapa:**
  - o preço do histórico é "visível" para qualquer papel que não seja gerente (`role !== GERENTE`). Hoje recepcionista e funcionário não chegam ao histórico (`canViewConsumers` os barra antes), mas uma etapa que abra clientes a outros papéis precisa rever o recorte junto, como na agenda;
  - o dono com `AGENDA_VISUALIZAR` negada continua vendo o preço no histórico (o recorte de preço não olha restrições do dono), mas não vê o recebimento, que segue a consulta de recebimentos;
  - lista, busca e ficha devolvem telefone e e-mail a quem busca clientes, sem recorte por concessão; só o histórico tem recorte.
- **Testes executados localmente:**
  - `vitest run` de `src/consumers`, `sales`, `team`, `accounts`, `auth`, `payments`, `appointments`, `common`, `commissions`, `dashboard`, `stock` e `availability`: 63 arquivos, 951 testes, inclusive as equivalências de Vendas, Estoque, Agenda e Recebimentos;
  - `test:e2e` de contas, equipe, vendas, agenda e comissões: 90 testes;
  - `db-e2e` num PostgreSQL 18 descartável com TLS: `consumers-identity-postgres` (ficha e histórico do dono com preço e recebimento, recurso desligado), `consumers-merge-postgres`, `team-manager-postgres`, `sales-access-postgres` e `isolamento-estabelecimentos-postgres`;
  - `test/consumers-history-manager-postgres.db-e2e-spec.ts` (acrescentado na revisão): o histórico consultado pelo gerente pela API HTTP real (AppModule inteiro, sessão por cookie) contra PostgreSQL descartável, com estabelecimentos e dados só do spec. O gerente é criado pelo dono em "Equipe e acessos" e as concessões mudam pela mesma tela; nenhuma permissão é gravada direto no banco. Não repete a matriz da equivalência: confere o corpo devolvido nos três desfechos que ela encontrou, sobre três atendimentos (dois serviços com recebimento ativo; um sob consulta com recebimento estornado; um sem recebimento):
    - preço e recebimento visíveis: gerente com `CONSUMIDORES_VISUALIZAR`, `AGENDA_VISUALIZAR`, `PROFISSIONAIS_VISUALIZAR` e `RECEBIMENTOS_VISUALIZAR` recebe o mesmo corpo do dono (`payment: null` no atendimento sem recebimento, `priceCents: null` no sob consulta);
    - os dois ocultos: sem `RECEBIMENTOS_VISUALIZAR` (e também só com `CONSUMIDORES_VISUALIZAR`), `priceCents: null` presente, `payment` ausente (não `null`) e `hidden: ['price', 'payment']`, na requisição seguinte com a sessão aberta;
    - preço visível e recebimento oculto: a consulta de recebimentos de volta, com o recurso de pagamentos desligado no estabelecimento (linha de `tenant_feature_overrides`, como a plataforma grava); as concessões continuam gravadas, `payment` ausente e `hidden: ['payment']`, igual ao corpo do dono.

    Também: sem `CONSUMIDORES_VISUALIZAR`, 403 com a mensagem de sempre; e o gerente com tudo de A recebe 404 no histórico pelo caminho de B e, no caminho de A, com o cliente de B. No fim, mesmo com falha, o gerente é suspenso e perde as concessões, e todos os dados do spec saem numa transação. Quatro mutações temporárias em `consumer-profile.service.ts` foram apanhadas e desfeitas: `payment: null` no lugar de ausente, preço do gerente pela consulta de clientes, recebimento sem olhar o recurso e recebimento decidido pela regra do preço;
  - `npm run typecheck`, `tsc -p tsconfig.build.json` e `npm run lint`.

  Tudo passou. Na revisão, o spec novo passou (2 testes) e, junto, os `db-e2e` de clientes, recebimentos, equipe, vendas, isolamento e os levantamentos `pilot-*` num banco novo (14 arquivos, 87 testes, o banco limpo depois, inclusive após as mutações). O resultado do CI no head fica registrado no PR.

### Mesclado: #159 (Serviços e Profissionais)

Revisado antes do merge. A equivalência das quatro funções, as dependências e as restrições do dono foram conferidas. Também foi conferida a diferença entre os ajustes gravados e os efetivos na rota de serviços, que foi registrada como inconsistência de autorização (abaixo). Cadastro, preço, duração, vagas e vínculo ficaram intocados, e os testes de isolamento e dos caminhos reais já existiam, sem lacuna concreta.

A primeira tentativa do CI em `dd178ef` falhou em `tests/browser/same-origin-proxy-flow.spec.ts:474`:
- **O que se observou:** o relé contou o pedido de partida, mas o teste não tinha registrado nenhuma resposta de `/agenda_api/auth/me`.
- **Falha anterior:** a mesma asserção já tinha falhado em 24/11, em outra branch (run 45418114936).
- **Hipótese não comprovada:** uma corrida entre o evento `response` do Playwright e a consulta ao relé.
- **O que a reexecução prova:** a reexecução verde mostra só que a falha é intermitente.

A correção do teste do proxy, se houver, vai em PR próprio.

As duas áreas ficam num PR só: as políticas são espelho uma da outra, o diff é pequeno e o spec de equivalência é um só.

- **Feito:**
  - `services/service-access.ts` e `professionals/professional-access.ts`: `canViewServices`, `canManageServices`, `canViewProfessionals` e `canManageProfessionals` decidem só por `accessCan(effectiveAccess(role, overrides), …)`, porque em cada área a lista do dono é igual às dependências do gerente (gerenciar exige `*_GERENCIAR` e `*_VISUALIZAR`; ver, só `*_VISUALIZAR`). Assinaturas e o padrão `overrides = []` iguais; as mensagens do 403 ficam onde estavam (`services.service.ts` e `professional-tenant-access.ts`). A base comum não mudou;
  - `services/services-professionals-access.equivalence.spec.ts`: referência congelada das regras em `1a973a9` (iguais a `8f71335`, o piloto), só com listas literais. Compara uma impressão de pares (ação, alcance): ver e gerenciar serviços, ver e gerenciar profissionais (inclusive os horários semanais, que usam a mesma política), todos com alcance "todos do estabelecimento". Nenhuma das duas áreas tem alcance próprio, nem recorte de campos por papel. Como a rota de serviços entrega os ajustes gravados sem a confirmação do gerente (abaixo), a impressão avalia serviços também com os ajustes gravados. Como guarda, entram as decisões de outras áreas que dependem destas políticas: as regras de comissão (`canManageCommissionRules`, que exige ver profissionais e serviços) e o que o dono pode conceder ao gerente nas duas áreas (`grantableManagerPermissions`). Os casos combinam os quatro papéis, o gerente confirmado ou não, dois grupos exaustivos de 4⁵ (16.384 casos) e 10.000 casos de semente fixa com todas as permissões. Uma guarda reprova política `can*` nova sem caso;
  - dezesseis mutantes apanhados, entre eles gerente vendo sem concessão, gerenciando sem a dependência ou só com a consulta, dono gerenciando com a consulta negada ou ignorando a restrição de ver, GRANTED vencendo DENIED, serviços decididos pela permissão de profissionais, recepcionista ou funcionário com GRANTED, gerente operando como dono, regras de comissão sem ver serviços e concessão indevida. A política lida sem `effectiveOverrides` também é apanhada. O spec passa contra a implementação anterior. Quatro mutações manuais nos arquivos reais foram apanhadas e desfeitas: gerenciar serviços com a regra de ver, ver profissionais pela permissão de serviços, gerenciar profissionais com a regra de ver e ver serviços ignorando os ajustes.
- **Sem mudança:** `services.service.ts` (inclusive o `resolveAuthorizedTenant` privado, o vínculo suspenso, a situação do estabelecimento e o acesso comercial sem recurso próprio), `professional-tenant-access.ts` (recurso `PROFISSIONAIS`), `professionals.service.ts`, `working-hours.service.ts`, o SQL e o filtro por `tenant_id`. Cadastro, preço, duração, horários, disponibilidade, comissões e vagas não foram tocados. Nenhuma migration.
- **Inconsistência de autorização preexistente, registrada e não corrigida nesta etapa:** a rota de serviços (`services.service.ts`, `resolveAuthorizedTenant` privado) lê os ajustes gravados e os entrega à política sem `effectiveOverrides`. Um gerente não confirmado com `SERVICOS_VISUALIZAR` ou `SERVICOS_GERENCIAR` em `GRANTED` gravado consulta, cadastra, altera, desativa e reativa serviços pela API, embora as concessões dele ainda não valham. Não é só diferença visual: a sessão aplica a confirmação e não mostra a área, mas a API autoriza. Já era assim no piloto (`8f71335`). Profissionais e horários passam por `resolveAuthorizedTenant` comum e não têm essa diferença. O spec registra o comportamento atual com um teste próprio. A correção vai num PR próprio antes da publicação do lote (em "Resto da etapa 1").
- **Comportamento antigo questionável, registrado e não corrigido nesta etapa:**
  - quem vê serviços recebe o preço do serviço, sem o recorte que a agenda e o histórico aplicam ao gerente sem `RECEBIMENTOS_VISUALIZAR`.
- **Testes executados localmente:**
  - `vitest run` de `src/services`, `professionals`, `commissions`, `team`, `accounts`, `auth`, `availability`, `appointments`, `consumers`, `payments`, `sales`, `stock`, `common` e `dashboard`: 73 arquivos, 1.137 testes, inclusive as equivalências das áreas já convertidas;
  - `test:e2e` de serviços, profissionais, horários, equipe, comissões, disponibilidade e contas: 88 testes;
  - `db-e2e` num PostgreSQL 18 descartável com TLS, banco novo: `services-postgres`, `professionals-postgres`, `professional-working-hours-postgres`, `professional-service-link-concurrency`, `multi-services-postgres`, `availability-postgres`, `commissions-postgres`, `team-access-postgres`, `team-manager-postgres`, `isolamento-estabelecimentos-postgres`, `consumers-history-manager-postgres` e os levantamentos `pilot-team-manager-check`, `pilot-comissoes-profissionais-check` e `pilot-portal-multisservicos-check` (14 arquivos, 124 testes);
  - `npm run typecheck`, `tsc -p tsconfig.build.json` e `npm run lint`.

  Tudo passou. O resultado do CI no head fica registrado no PR.

### Mesclado: #160 (Comissões)

Revisado antes do merge. Pontos conferidos:
- **Política das próprias:** com `accessCanOwn`, decide como `staffPermissionGranted` decidia.
- **Ordem em `resolveStaffAccess`:** agenda própria, profissional ligado e ativo, depois `effectiveOverrides`, que aplica a confirmação do gerente.
- **Uso pela rota e pelo menu:** a rota `GET …/my-agenda/commissions` lê `ownCommissions`; a área `AGENDA_PROPRIA_COMISSOES` usa a mesma função na sessão e na ficha da administração.

As validações existentes cobriam o resto, sem lacuna concreta:
- `tests/browser/comissoes-flow.spec.ts`: 403 e nenhum link sem a concessão, 200 e o link com ela, relatório geral 403;
- `isolamento-estabelecimentos-postgres`: 200 no próprio estabelecimento e 404 no outro;
- o `db-e2e` novo do #160, para o gerente.

A primeira tentativa do CI falhou em `tests/browser/estoque-flow.spec.ts:107`:
- **O que se observou:** a captura da página inteira travou até o limite de 300 s do teste.
- **Hipótese não comprovada:** o PR não toca o web nem o estoque, e a causa não foi provada.
- **O que a reexecução prova:** a reexecução verde mostra só que a falha é intermitente.

- **Feito:**
  - `commissions/commission-access.ts`: as políticas decidem pela base comum.
    - `canViewCommissions` (consulta de todos) e `canManageCommissionRules` (regras, configuração e aplicação em massa) usam `accessAllows` com `grants: null`, então só o dono chega a elas. A lista do dono é literal, como estava: a consulta de todos olha `COMISSOES_VISUALIZAR` e `AGENDA_VISUALIZAR` (a consulta de recebimentos do dono); a configuração soma `COMISSOES_GERENCIAR`, `PROFISSIONAIS_VISUALIZAR` e `SERVICOS_VISUALIZAR`.
    - `canViewOwnCommissions` é nova e decide a concessão das próprias por `accessCanOwn`. Ela substitui `staffPermissionGranted(…, 'COMISSOES_PROPRIAS_VISUALIZAR')` nos dois lugares que a usavam: `team/my-agenda.service.ts` (`resolveStaffAccess`) e a área `AGENDA_PROPRIA_COMISSOES` da sessão (`accounts/tenant-effective-access.ts`).
  - Base comum (`common/access-evaluation.ts`), mudança aditiva:
    - `EffectiveAccess` ganha, no lado `GRANTS`, as permissões de funcionário efetivas (`own`, por `legacyOwnPermissions`: só PROFISSIONAL e GERENTE, `GRANTED` sem `DENIED`, como `staffPermissionGranted`);
    - `accessCanOwn(acesso, permissão)` responde pelo alcance próprio, e o dono nunca o tem;
    - `accessCan` e `accessAllows` não mudaram.
  - `common/staff-permissions.ts` (novo): `STAFF_PERMISSIONS`, `StaffPermission` e `OWN_COMMISSIONS_PERMISSION` saíram de `team/staff-access.ts`, que os reexporta. A mudança existe para a base comum poder usar a lista sem importar políticas de área, o que criaria um ciclo de imports.
  - Equivalência: `commissions/commission-access.equivalence.spec.ts`.
    - **Referência:** cópia congelada das regras em `be1299c` (iguais a `8f71335`, o piloto), só com listas literais. Inclui a consulta das próprias como `resolveStaffAccess` decide: agenda própria, profissional ligado e ativo, e a concessão.
    - **Impressão:** compara os pares (ação, alcance) `comissoes.ver:todos`, `comissoes.configurar:todos` e `comissoes.ver:proprias`. Como guarda, entram o que o dono pode conceder (`grantableStaffPermissions`) e as áreas `COMISSOES_VER`, `COMISSOES_CONFIGURAR` e `AGENDA_PROPRIA_COMISSOES` da sessão.
    - **Casos:** os quatro papéis, o gerente confirmado ou não, e a situação do vínculo (sem profissional, inativo, ativo). São dois grupos exaustivos (4⁶ e 4⁴ com os três vínculos; 38.912 casos) e 10.000 casos de semente fixa com todas as permissões.
    - **Mutantes apanhados:** dezesseis, entre eles:
      - consulta de todos liberada ao gerente ou ao funcionário;
      - dono sem olhar a agenda;
      - configuração sem ver serviços ou profissionais;
      - próprias sem a concessão, pela permissão do dono ou com GRANTED vencendo DENIED;
      - recepcionista ou gerente não confirmado com as próprias;
      - profissional inativo;
      - concessão indevida.
    - **Outros testes:** a confirmação deixar de ser aplicada também é apanhada. A base ganhou casos de `accessCanOwn` contra `staffPermissionGranted` nas 256 combinações das permissões de funcionário, em todos os papéis.
  - `test/commissions-postgres.db-e2e-spec.ts`, lacuna fechada: a consulta das próprias pelo GERENTE com profissional ligado não tinha teste com banco. O caso novo cobre:
    - o gerente confirmado, com a concessão, recebe só as comissões, os atendimentos e os totais da profissional ligada a ele. O mesmo estabelecimento tem outra profissional com apuração, e nada dela aparece; o recebimento do cliente também não aparece;
    - a concessão das próprias não dá o relatório de todos;
    - sem a confirmação, a consulta é recusada pela agenda própria;
    - com `DENIED`, é recusada pela concessão;
    - com a profissional inativa, é recusada.

    O gerente é removido no `finally`, porque `pilot-team-manager-check` usa o mesmo banco. A funcionária (PROFISSIONAL) e o isolamento entre estabelecimentos já tinham cobertura no mesmo arquivo. Pela rota HTTP real, `isolamento-estabelecimentos-postgres` cobre `GET /tenants/:tenantId/my-agenda/commissions` com 200 no próprio estabelecimento e 404 no outro.
- **Sem mudança:**
  - `commissions.service.ts`, `commission-report.ts`, `commission-accrual.ts`, `commission-calculation.ts` e `commission-bulk.ts`;
  - o cálculo, os percentuais e valores fixos, a precedência (exceção, regra geral), as apurações, as fotografias e a relação com os recebimentos;
  - o alcance e os campos de cada consulta: a de todos com o recebimento do cliente e a das próprias filtrada pelo profissional do vínculo, sem o recebimento;
  - o recurso `COMISSOES` (e `EQUIPE` nas próprias), o vínculo e o isolamento;
  - nenhuma migration.

  A consulta de todos continua só do dono. A concessão dela a funcionários e gerentes pertence à implantação do modelo INDIVIDUAL (escolha 2).
- **Fica para o bloco de Equipe e agenda própria:** `canViewOwnAgenda`, as três ações sobre os próprios atendimentos (`staffPermissionGranted` com `ATENDIMENTO_PROPRIO_*`), `staffGrantedPermissions`, `canManageTeam`, `grantableStaffPermissions` e `grantableManagerPermissions`.
- **Testes executados localmente:**
  - `vitest run` de `src/services`, `professionals`, `commissions`, `team`, `accounts`, `auth`, `availability`, `appointments`, `consumers`, `payments`, `sales`, `stock`, `common`, `dashboard` e `push`: 77 arquivos, 1.183 testes, inclusive as equivalências das áreas já convertidas (a base comum mudou);
  - o spec de equivalência também passou contra a implementação anterior (com `canViewOwnCommissions` provisória por `staffPermissionGranted`);
  - cinco mutações manuais nos arquivos reais foram apanhadas pelos specs e desfeitas:
    - a consulta de todos sem a agenda;
    - a configuração sem ver serviços;
    - as próprias pela permissão errada;
    - GRANTED vencendo DENIED no alcance próprio;
    - a recepcionista com alcance próprio.
  - duas mutações apanhadas pelo `db-e2e` novo e desfeitas:
    - as próprias sem o filtro do profissional (o total passou a 2.500 em vez de 800);
    - o gerente sempre com as próprias.
  - `test:e2e` de contas, cadastro, sessão, comissões e equipe: 48 testes;
  - `db-e2e` num PostgreSQL 18 descartável com TLS, banco novo: `commissions-postgres`, `team-access-postgres`, `team-manager-postgres`, `isolamento-estabelecimentos-postgres`, `operacao-diaria-postgres`, `senha-do-dono-postgres`, `payments-manager-postgres`, `consumers-history-manager-postgres`, `services-postgres`, `professionals-postgres` e os levantamentos `pilot-team-manager-check`, `pilot-comissoes-profissionais-check`, `pilot-regra-geral-comissoes-check` e `pilot-accounts-check` (14 arquivos, 115 testes). Nenhum gerente do teste novo ficou no banco, nem depois das execuções que falharam durante o ajuste;
  - `npm run typecheck`, `tsc -p tsconfig.build.json` e `npm run lint`.

  Tudo passou. O resultado do CI no head fica registrado no PR.
- **Limitações:**
  - o teste novo chama o serviço (`MyAgendaService.commissions`) contra o banco, como o resto do arquivo. Pela rota HTTP real, a consulta das próprias tem só o 200 e o 404 de `isolamento-estabelecimentos-postgres`;
  - a tabela de ajustes guarda um modo por permissão, então "GRANTED e DENIED juntos" só existe nos testes puros.

### Mesclado: #161 (Equipe e agenda própria)

- **Feito:**
  - `team/staff-access.ts`: as políticas decidem pela base comum, com as mesmas assinaturas e mensagens.
    - `canViewOwnAgenda(role, confirmado)` usa `accessHasOwnAgenda`: o funcionário sempre, o gerente só confirmado, nunca o dono nem a recepcionista. Os ajustes não mudam isso.
    - `staffPermissionGranted` e `staffGrantedPermissions` (as três ações sobre os próprios atendimentos e as próprias comissões) usam `staffCan`, que no alcance próprio é `accessCanOwn`: PROFISSIONAL ou GERENTE, `GRANTED` sem `DENIED`.
    - `canManageTeam` usa `accessAllows` com `grants: null`. Só o dono gerencia a equipe, e só `EQUIPE_GERENCIAR` negada o barra.
    - `grantableStaffPermissions` e `grantableManagerPermissions` não mudaram de forma: continuam compostas pelas políticas do dono em cada área, que já estão na base comum, agora atrás do `canManageTeam` convertido.
  - `team/team.service.ts`: `grantedTeamPermissions`, a lista das concessões que valem, passa a ser `accessGrantedPermissions(effectiveAccess(…))` sobre os ajustes com `effectiveOverrides`. A tela de Equipe mostra essa lista, e a troca de permissões a compara. A ordem é a mesma: as de funcionário e depois as de gerente (ou só as três da recepcionista), cada grupo na ordem do catálogo; o dono, nenhuma.
  - Base comum (`common/access-evaluation.ts`), mudança aditiva:
    - o lado `GRANTS` de `EffectiveAccess` ganha `ownAgenda`, por `legacyOwnAgenda`;
    - `effectiveAccess` aceita `{ permissionsConfirmed }`. A opção só decide a agenda própria: as concessões continuam recebendo os ajustes já filtrados por `effectiveOverrides`;
    - novas: `accessHasOwnAgenda`, `staffCan` (a pergunta única do plano: permissão de funcionário pelo alcance próprio, de gerente por `accessCan`) e `accessGrantedPermissions`;
    - `accessCan`, `accessAllows` e `accessCanOwn` não mudaram. As políticas já convertidas continuam nelas.
  - `common/staff-permissions.ts` ganha `isStaffPermission`, que saiu de `team/team-permissions.ts`; esse arquivo a reexporta.
  - Equivalência: `team/staff-access.equivalence.spec.ts`.
    - **Referência:** cópia congelada das regras em `251dc99`, iguais a `8f71335` (o piloto) salvo a mudança de arquivo da lista das permissões de funcionário. Copia `staff-access.ts`, `grantedTeamPermissions`, `effectiveOverrides` e a agenda própria do menu (`session-areas.ts`). O que o dono pode conceder está escrito como a lista de `DENIED` que barra cada concessão, igual às listas das áreas, conferidas pelos specs delas. Só listas literais; dos catálogos, só a ordem.
    - **Impressão:** compara estes pares (ação, alcance):
      - `agenda.ver:propria`, com agenda própria e profissional ligado e ativo, na ordem de `resolveStaffAccess`;
      - `agenda.iniciar|concluir|falta:propria`;
      - `equipe.gerenciar:estabelecimento`. Vagas, vínculos, convites, senhas e concessões passam todos por `resolveTeamManager`;
      - `equipe.concede:<permissão>`, para as 4 de funcionário e as 24 de gerente;
      - `equipe.efetivas:<lista>` e `funcionario.efetivas:<lista>`, com a ordem.
    - **Guardas:** as áreas `EQUIPE`, `AGENDA_PROPRIA_VER`, `…_INICIAR`, `…_CONCLUIR` e `…_FALTA` da sessão, e a regra da agenda própria no menu.
    - **Casos:**
      - os quatro papéis, o gerente confirmado ou não, e as três situações do vínculo;
      - três grupos exaustivos (agenda própria e ações; gerir a equipe e conceder; concessões efetivas), 65.536 casos;
      - o dono com cada negada e cada par de negadas de todas as permissões, 666 casos;
      - 10.000 casos de semente fixa.

      Uma guarda reprova política nova sem caso, e outra reprova concessão nova fora da referência.
    - **Mutantes apanhados:** 23, entre eles:
      - agenda própria: funcionário sem ela; gerente não confirmado, recepcionista ou dono com ela; profissional inativo;
      - ações próprias: sem a concessão; GRANTED vencendo DENIED; pela concessão de gerente; para a recepcionista;
      - a confirmação deixando de valer;
      - gestão da equipe: dono com `EQUIPE_GERENCIAR` negada; gerente com ela concedida;
      - concessões: as ações sem o andamento, as próprias comissões sem ver comissões, tratar solicitações sem cancelar, recebimentos sem a agenda; gerente concedendo;
      - lista efetiva: sem a confirmação, com áreas de gerente na recepcionista ou no funcionário, fora da ordem;
      - menu: agenda própria sem profissional ligado.
    - **Implementação anterior:** o spec também passa contra ela.
    - **Base:** o spec da base deixou de comparar o alcance próprio com `staffPermissionGranted`, que agora decide pela própria base. Compara com a regra anterior escrita por extenso, e ganhou casos de `staffCan` (alcance próprio e permissões de gerente), da agenda própria e de `accessGrantedPermissions`.
- **Sem mudança:**
  - `team/my-agenda.service.ts`: o vínculo ativo, o estabelecimento utilizável, o recurso `EQUIPE`, o profissional ligado e ativo e a ordem das recusas. Chama as mesmas funções, agora convertidas.
  - `team/team-authorization.ts`: o recurso `EQUIPE`, `COMISSOES` e adicionais no que é concedível.
  - `team/team-permissions.ts` (`validarConcessoes`): o que cada papel pode receber, com o teto por papel do modelo LEGADO.
  - Também sem mudança: `team/seats.ts` e as vagas, `requireRecentReauth` (senha recente do dono), os vínculos, `auth/session-areas.ts`, `accounts/tenant-effective-access.ts`, o SQL e o filtro por `tenant_id`.
  - Nenhuma permissão nova, delegação administrativa, valor novo de enum ou migration.
- **Comportamento antigo registrado, sem correção:** é só de tela, porque a API recusa.
  - As áreas `AGENDA_PROPRIA_INICIAR`, `…_CONCLUIR`, `…_FALTA` e `AGENDA_PROPRIA_COMISSOES` da sessão saem só da concessão, sem olhar o profissional ligado.
  - O menu mostra a agenda própria com profissional ligado mesmo inativo, e a rota recusa com a mensagem de profissional inativo.
- **Testes executados localmente:**
  - `npm run test` do backend: 164 arquivos, 2.402 testes, inclusive as equivalências das áreas já convertidas, porque a base comum mudou;
  - oito mutações manuais nos arquivos reais, todas apanhadas e desfeitas:
    - gerente não confirmado com agenda própria;
    - recepcionista com agenda própria;
    - dono gerenciando a equipe com a negada;
    - gerente gerenciando a equipe;
    - a confirmação não chegando à agenda própria;
    - ação própria pela concessão de gerente;
    - lista fora da ordem;
    - lista sem a confirmação;
  - `test:e2e`: 216 testes;
  - `db-e2e` num PostgreSQL 18 descartável com TLS, banco novo, 13 arquivos e 105 testes:
    - `team-access-postgres` e `team-manager-postgres` (vagas, vínculos, agenda própria, ações liberadas uma a uma, concessões e confirmação);
    - `staff-login-postgres` (criação com senha recente) e `senha-do-dono-postgres`;
    - `isolamento-estabelecimentos-postgres`, `operacao-diaria-postgres`, `commissions-postgres`, `payments-manager-postgres`, `consumers-history-manager-postgres` e `services-postgres`;
    - os levantamentos `pilot-team-manager-check`, `pilot-accounts-check` e `pilot-commercial-access-check`;
  - `npm run typecheck`, `tsc -p tsconfig.build.json` e `npm run lint`.

  Tudo passou. Nenhum teste com banco foi acrescentado: as ações próprias do gerente usam o mesmo caminho de `resolveStaffAccess` que o funcionário, já coberto ação por ação. A recusa do gerente não confirmado está no teste de comissões do #160. O resultado do CI no head fica registrado no PR.

### Mesclado: #162 (comparação geral de acessos)

Só testes e um roteiro; nenhum arquivo de `src/` muda.

- **Revisão (30/11/2026):**
  - a referência é independente do código atual: as 14 cópias de `legacy/` foram conferidas byte a byte com `8f71335`. Do código vivo, a referência só usa os valores dos enums e `commercial/feature-areas.ts`, que não muda desde `8f71335`;
  - a cobertura inclui as 36 ações por rota, o alcance (todos, próprio, nova venda, venda própria ou de outra pessoa), os campos e totais da agenda, da consulta de horários e do histórico, as áreas da sessão, o portal e o que o dono concede ao gerente e ao funcionário;
  - correções feitas antes do merge (`83955b8`): o roteiro do ensaio foi reescrito em português, como os outros. O comentário da cópia parcial `legacy/common/tenant-authorization.ts` agora registra a única diferença de tipo, e o roteiro registra a conferência das saídas.
- **Evidências do ensaio:** as três saídas em `%USERPROFILE%\AgendaCloud-operacoes\ensaio-alcance-permissoes-2026-11-27` têm o mesmo conteúdo. Só o comparador foi reexecutado (as APIs não rodaram de novo): zero diferença entre `8f71335` e `57d692e`, a repetição sai idêntica, e uma mutação sintética numa cópia temporária deu 1 diferença. A mutação do ensaio é anterior à queda de energia e não foi repetida. As saídas não registram o código que as gerou; isso está anotado no roteiro.
- **Merge:** CI 46402770862 verde no head `83955b8`; Auto-Deploy dos dois serviços conferido desligado; commit de merge `4691e43` com `[skip render]`.

- **Feito:**
  - `backend/test/access-fingerprint/`: impressão geral (`accessFingerprint`) de todas as áreas juntas. A referência é a cópia byte a byte das políticas do piloto (`8f71335`) em `legacy/`, conferida por hash; `backend/.prettierignore` impede que a formatação altere essas cópias.
    - **Inventário:** reprova arquivo `*-access.ts`, função exportada das políticas, constante (mensagens do 403, catálogos, áreas, recursos) ou consumidor das políticas em `src/` que fique fora da comparação sem motivo registrado.
    - **Casos:** grupos com os papéis, a confirmação do gerente, o profissional ligado, os ajustes e os recursos, mais 4.000 casos de semente fixa. Cada par da impressão muda de valor em algum caso, e todas as áreas da sessão aparecem.
    - **Mutantes apanhados:** entre eles o dono vendo a agenda com a negada, Serviços aplicando a confirmação (a correção pendente não entra por este PR), receber venda alheia sem a consulta geral, recepcionista com estoque, gerente não confirmado com agenda própria, portal sem a área de Equipe e o menu sem conferir os recursos.
  - `backend/test/alcance-real-postgres.db-e2e-spec.ts`: os serviços reais respondem para cada vínculo semeado (dono, gerentes confirmados, não confirmados, com negada e suspenso, recepcionista, profissional) com dados fictícios. Recusa ou resposta em cada rota de consulta, as áreas da sessão e os campos escondidos são conferidos com a referência congelada. A coleta roda duas vezes e sai idêntica. O `afterAll` suspende os gerentes semeados, para não alterar os levantamentos do piloto na segunda passada do CI.
  - `backend/test/alcance-real/`: o coletor e o comparador do ensaio sobre a cópia restaurada. O spec da cópia só roda com `ALCANCE_SAIDA` e fica desligado no CI.
  - `docs/runbooks/ensaio-alcance-real-permissoes.md`: o roteiro do ensaio e o resultado de 27/11/2026.
- **Ensaio na cópia (27/11/2026):** backup `pre-mig27-26-backup-2026-11-26T15-37-35Z` restaurado em PostgreSQL 17.12 com TLS e levado às 28 migrations. `8f71335` contra `57d692e`: 4 vínculos (3 donos e 1 profissional), 18 consultas por vínculo, zero diferença e nenhuma tabela alterada; a repetição do "depois" saiu idêntica. As saídas ficam em `%USERPROFILE%\AgendaCloud-operacoes\ensaio-alcance-permissoes-2026-11-27`, fora do repositório. A cópia é anterior à publicação de Vendas: não tem gerente, recepcionista nem venda. Para eles a prova é o `db-e2e` com dados fictícios. Um ensaio com dados atuais exige um backup novo, não autorizado nesta rodada; fica com o ensaio da etapa 2.
- **Testes executados localmente** (refeitos depois da queda de energia de 27/11, no mesmo código): `access-fingerprint.spec.ts` (24 testes); `alcance-real-postgres` com `pilot-team-manager-check` num PostgreSQL 18 descartável com TLS e banco novo, duas passadas seguidas no mesmo banco (7 testes cada, o spec da cópia pulado); `npm run typecheck`, `tsc -p tsconfig.build.json` e `npm run lint`. O comparador foi rodado de novo sobre as saídas guardadas do ensaio: zero diferença.

### Mesclado: #163 (confirmação do gerente em Serviços)

A correção da inconsistência registrada no #159. É a única mudança intencional de acesso da etapa 1.

- **Revisão (30/11/2026):** o `resolveAuthorizedTenant` comum mantém a mesma ordem das recusas do resolvedor antigo (vínculo, vínculo suspenso, situação do estabelecimento, validade comercial, política) e as mesmas mensagens; o isolamento continua pelo `tenantId` devolvido. Só o gerente não confirmado com `SERVICOS_*` gravado perde acesso. Os testes pelas rotas cobrem as cinco operações, a recusa sem nada gravado, a confirmação legítima e o isolamento. A comparação geral manteve a referência congelada e aceita só o delta de Serviços. Nada foi corrigido e nenhuma bateria foi repetida.
- **Merge:** CI 46407342628 verde no head `fa86a45` (o `test-migration-lote6b2.yml` não se aplica: sem migration nem `database/`); Auto-Deploy dos dois serviços conferido desligado; commit de merge `b64771a` com `[skip render]`. A branch continua no remoto.

- **Feito:**
  - `services/services.service.ts`: o `resolveAuthorizedTenant` privado delega ao comum (`common/tenant-authorization.ts`), com `canViewServices`/`canManageServices`, a mesma mensagem do 403 (agora exportada como `SERVICES_FORBIDDEN_MESSAGE`) e sem recurso próprio. A ordem das checagens e as mensagens são as mesmas: 404 sem vínculo, 403 com vínculo suspenso, 404 com o estabelecimento inutilizável, depois a validade comercial e a política. O que muda é que a política recebe os ajustes que valem (`effectiveOverrides`). As políticas, o SQL e as buscas por `{ id, tenantId }` não mudaram.
  - O gerente não confirmado com `SERVICOS_*` gravado passa a receber 403 em consultar, cadastrar, alterar, desativar e reativar. Dono, recepcionista, profissional e gerente confirmado ficam como estavam.
  - `test/services-manager-postgres.db-e2e-spec.ts` (novo), pelas rotas HTTP reais:
    - o gerente não confirmado é recusado nas cinco operações, e as linhas de serviço ficam idênticas (md5 de todas as colunas);
    - depois da confirmação do dono pela tela de Equipe, a mesma sessão opera, e as linhas gravadas são conferidas;
    - o gerente confirmado sem a concessão é recusado nas cinco operações; só com a consulta, consulta e não escreve;
    - dono e gerente confirmado com as concessões seguem operando;
    - isolamento: o gerente de A recebe 404 nas rotas de B e com ids de B pelas rotas de A, e o gerente antigo de B recebe 404 em A e 403 em B;
    - o levantamento dos acessos afetados é conferido com a política.

    O gerente não confirmado é o único dado semeado direto no banco, porque a tela atual sempre confirma. No fim, os gerentes são suspensos e perdem as concessões antes da remoção de todos os dados do spec.
  - Comparação geral: **a referência congelada não mudou**.
    - Ela passou a registrar a entrada da rota de serviços do piloto (`ENTRADA_DO_PILOTO`, ajustes gravados).
    - O código atual é comparado com `implementacaoReferenciaCorrigida()`, a referência mais a mudança intencional.
    - Um teste exige que a referência e a corrigida difiram só em `servicos.ver:todos` e `servicos.gerenciar:todos`, só no gerente não confirmado com a concessão gravada, e só de "sim" para "não".
    - O mutante antigo de Serviços deu lugar a dois: a rota lendo de novo os ajustes gravados, e só a escrita lendo assim.
    - Uma guarda nova lista quem lê `membership_permission_overrides` direto, com o motivo; `services/services.service.ts` não pode estar entre eles.
    - `alcance-real-postgres` confere as respostas com a referência corrigida e exige que, contra o piloto, só a consulta de serviços do gerente não confirmado mude.
  - `services.service.spec.ts` ganhou os casos da confirmação. `services-professionals-access.equivalence.spec.ts` perdeu os pares da rota com ajustes gravados, e o teste da regra antiga virou o teste da mudança intencional.
  - O código anterior foi restaurado localmente: 8 testes falharam (2 HTTP, 2 do alcance real, 2 unitários e 2 guardas). Com a correção, passam.
- **Levantamento dos acessos afetados:** a consulta `docs/runbooks/consultas/impacto-servicos-gerente-somente-leitura.sql` é só leitura e lista quem perde a consulta e quem perde a gestão. Ela mostra só ids, slug e marcas, e inclui os vínculos suspensos.
  - **Execução em 30/11/2026:** rodou na cópia local restaurada do backup `pre-mig27-26-backup-2026-11-26T15-37-35Z` (dados até 26/11/2026 15:37 UTC, PostgreSQL 17.12 descartável com TLS, SHA-256 do dump conferido). O resultado foi nenhum gerente e nenhum afetado. A saída ficou em `%USERPROFILE%\AgendaCloud-operacoes\levantamento-servicos-gerente-2026-11-30`, e a cópia foi apagada depois.
  - **Não é leitura do piloto atual:** a cópia é anterior à publicação de Vendas, e pode haver gerentes hoje.
  - **Antes de publicar:** rodar a consulta numa cópia restaurada de um backup novo (não autorizado nesta rodada) e avisar cada dono afetado para confirmar as permissões na tela de Equipe.
- **Testes executados localmente:**
  - `npm run test` do backend: 165 arquivos, 2.434 testes;
  - `test:e2e` de serviços, `npm run typecheck`, `tsc -p tsconfig.build.json` e `npm run lint`;
  - `test:db-e2e` completo num PostgreSQL 18 descartável com TLS e banco novo: 51 arquivos e 552 testes (1 pulado, a coleta da cópia), e uma segunda passada no mesmo banco.

### Mesclado: #164 (enum `Permission` alinhado ao banco)

Só tipos e testes: nenhuma concessão, restrição, política ou lista muda, e não há migration.

- **Revisão (30/11/2026):** os nove valores correspondem ao banco migrado; nenhuma lista de concessão, restrição ou dependência foi ampliada; a coluna da entidade não altera o esquema (`synchronize` e `migrationsRun` desligados nos dois DataSources); a referência do enum é a cópia de `8f71335`; o universo dos casos continua nos 36 valores. Em `tenant-effective-access.spec.ts` e `staff-access.spec.ts`, excluir as do funcionário mantém o cenário "concessões do dono": o PROFISSIONAL continua só com a agenda própria automática, e as concessões ignoradas (do funcionário no DONO, do gerente em quem não é GERENTE) e conflitantes (GRANTED com DENIED) seguem em casos próprios. Sem correções.
- **Merge:** CI verde no head `0770be9` e Auto-Deploy conferido desligado nos dois serviços; commit de merge `deb5c1c`. A branch foi preservada.

- **Os nove valores:** `ATENDIMENTO_PROPRIO_INICIAR`, `…_CONCLUIR`, `…_FALTA` (TeamAccess), `SOLICITACOES_VISUALIZAR`, `SOLICITACOES_TRATAR`, `RECEBIMENTOS_VISUALIZAR`, `…_REGISTRAR`, `…_ESTORNAR` (TeamManagerAccess) e `COMISSOES_PROPRIAS_VISUALIZAR` (ProfessionalCommissions). Conferidos de novo num PostgreSQL 18 descartável migrado: o enum `permission` tem 36 valores, e são exatamente esses nove que faltavam no enum TypeScript (27).
- **Levantamento antes da mudança:**
  - `src/` não enumera o enum em tempo de execução. As listas de concessão (`MANAGER_PERMISSIONS`, `STAFF_PERMISSIONS`, `TEAM_PERMISSIONS` do DTO da equipe), a lista de restrições do dono pelo portal (`EFFECTIVE_TENANT_PERMISSIONS`, também usada pelo DTO do portal e pela listagem de contas) e as dependências (`MANAGER_PERMISSION_REQUIRES`) são explícitas; nenhuma é derivada do enum, e nenhuma mudou;
  - o único consumidor de tempo de execução é a coluna `permission` da entidade `MembershipPermissionOverride` (`enum: Permission`, `enumName: 'permission'`). Com `synchronize` desligado, a lista só serviria a um `migration:generate`, que agora vê o mesmo conjunto do banco. O TypeORM não confere o valor lido nem o gravado;
  - sessão e políticas comparam texto com os catálogos (`managerGranted`, `isStaffPermission`, `algumaNegada`), sem enumerar o enum;
  - `Object.values(Permission)` só aparece em testes. Nos specs de equivalência e na comparação geral, o universo já era a união com os catálogos, que tinham os nove: nada muda. Em `enums.spec.ts` a contagem passa a 36. Em `tenant-effective-access.spec.ts` e `staff-access.spec.ts`, as "permissões do dono" passam a excluir explicitamente as do funcionário (`STAFF_PERMISSIONS`): é o contrato desses casos, e as do funcionário liberam a agenda própria de propósito. Em `access-evaluation.spec.ts` o lote sorteado passa a cobrir os 36 valores e continua igual à regra antiga.
- **Referência histórica:** a cópia `legacy/entities/enums/permission.enum.ts` só reexportava o enum vivo, então ampliar o enum ampliaria também a referência. Ela virou a cópia byte a byte de `8f71335` (27 valores), conferida por hash no manifesto (15 cópias). O universo dos casos (`TODAS_AS_PERMISSOES`) usa essa cópia e os catálogos, e um teste o fixa nos 36 valores. Os outros enums de `legacy/` seguem reexportando os vivos.
- **Prova de que nada mudou:** a impressão de todos os 12.256 casos (grupos mais 4.000 sorteados) foi tirada antes da mudança, só com o enum ampliado e no fim. Os hashes da referência, da referência corrigida e do código atual, e o do conjunto de casos, saíram idênticos nas três.
- **Testes novos:** `src/entities/enums/permission.enum.spec.ts` (o enum é exatamente o das migrations, e só as cinco migrations conhecidas alteram o tipo; catálogos contidos no enum, com tamanhos fixados); `test/permission-enum-postgres.db-e2e-spec.ts` (o enum e a coluna da entidade contra o banco migrado, só leitura); o teste do universo na comparação geral. Contra o enum antigo, 7 testes reprovam; com o novo, passam.
- **Testes executados localmente:**
  - `npm run test` do backend: 166 arquivos, 2.438 testes;
  - `test:e2e` de contas, equipe e plataforma: 3 arquivos, 36 testes;
  - `test:db-e2e` completo num PostgreSQL 18 descartável com TLS e banco novo: 52 arquivos e 554 testes (1 pulado, a coleta da cópia);
  - `npm run typecheck`, `tsc -p tsconfig.build.json` e `npm run lint`.

### Mesclado: #165 (etapa 2, migrations das permissões)

Só a base de banco e o marcador do modelo, conforme a seção 5.1. Nenhuma tela, rota, política ou lista muda, e ninguém passa para INDIVIDUAL.

- **Revisão antes do merge (30/11/2026):** migrations 29 e 30, enums, manifesto e testes conferidos. Vínculos, ajustes e restrições ficam iguais byte a byte, todos LEGADO. A 29 só acrescenta valores e a 30 só acrescenta colunas com padrão e CHECK, sem tocar em linha. Entre as duas e na retomada depois de falha, o alcance real não muda. Nada ativa o modelo novo nem concede algo. O cenário 2 do teste de migração passou a gravar pelos dois INSERTs de produção (acesso criado pelo dono e convite aceito), e os dois dão LEGADO e cargo nulo. O plano ganhou `ATENDIMENTO_PROPRIO_VER` nas listas de 2.1, 2.2 e 2.3, o parágrafo de `APPROVAL` até a etapa 4 (5.1) e a separação entre o que os testes demonstram e o ensaio que ainda falta (abaixo e 6.1).

- **Migration 29, `PermissionModelEnumValues1794700800000`:** só `ADD VALUE IF NOT EXISTS`. Acrescenta a `permission` `ESTOQUE_PRODUTOS`, `ESTOQUE_MOVIMENTAR`, `ESTOQUE_ESTORNAR`, `ESTOQUE_CONFERIR`, `VENDAS_RECEBER_OUTRAS`, `VENDAS_ALTERAR_PRECO_AUTORIZAR`, `VENDAS_CANCELAR_AUTORIZAR`, `VENDAS_ESTORNAR_RECEBIMENTO_AUTORIZAR`, `RECEBIMENTOS_ESTORNAR_AUTORIZAR` e `ATENDIMENTO_PROPRIO_VER`, e `APPROVAL` a `permission_mode`. Os `CAIXA_*` ficam para a etapa 5.
- **Migration 30, `PermissionAccessModel1794787200000`:** `memberships.access_model varchar(20) NOT NULL DEFAULT 'LEGADO'`, com CHECK (`LEGADO` ou `INDIVIDUAL`), e `memberships.job_title varchar(40) NULL`, com CHECK que recusa texto vazio. Não grava, apaga nem atualiza linha nenhuma. O `down` só serve a banco descartável.
- **Colunas de autorizador:** adiadas para a etapa 4 (seção 5.1).
- **Código:** os enums TypeScript `Permission` (46 valores) e `PermissionMode` (`GRANTED`, `DENIED`, `APPROVAL`) espelham o banco, e as duas migrations entram no manifesto (`required-migrations.ts`): esta API recusa subir sem a 30. A entidade `Membership` não ganhou as colunas, como já acontece com `permissions_confirmed_at`; quem passar a ler, na etapa 3, lê por SQL. (A etapa 3 mapeou `access_model` na entidade só para leitura, com `insert: false` e `update: false`; ver o bloco 1 abaixo.)
- **O que ainda não pode ser ativado:** nenhum código lê ou grava `access_model` ou `job_title`, e nenhum usa `APPROVAL` ou os dez valores novos. Uma guarda (`src/database/permission-model-inactive.spec.ts`, renomeada na etapa 3 para `permission-model-guard.spec.ts`) reprovava qualquer uso fora das migrations e dos enums. Acessos novos continuam gravados como hoje e ficam LEGADO pelo padrão da coluna. A passagem para INDIVIDUAL, o cargo na tela e "acesso novo como GERENTE INDIVIDUAL" são da etapa 3, com a avaliação completa do modelo.
- **Compatibilidade com a versão anterior:**
  - **Demonstrado por testes:**
    - políticas: a referência congelada das regras do piloto (`8f71335`) e o código atual leem uma linha `APPROVAL`, ou um dos dez valores em qualquer modo, como não concedida (comparação geral, 480 casos);
    - serviços: o alcance real pelos serviços da etapa 2 (head `956ea1c` do #165) sai idêntico no banco em 28, entre a 29 e a 30 e depois, inclusive com linhas `APPROVAL` e dos valores novos em todos os vínculos. A partir da etapa 3 a API exige a 30, e o cenário só coleta depois dela (ver o bloco 1 e as três provas da seção 5.5);
    - banco: vínculos e ajustes existentes ficam iguais byte a byte e todos LEGADO; os dois INSERTs de produção em `memberships` (`team/staff-accounts.service.ts` e `accounts/invites.service.ts`), que não listam as colunas novas, gravam LEGADO e cargo nulo; a 29 confirmada sozinha e a retomada depois de falha da 30.
  - **Só por leitura do código, sem execução:** a API anterior não mapeia as colunas novas na entidade `Membership`, e a conferência de schema dela (`schema-readiness.ts` em `8f71335`) só recusa migrations ausentes: as migrations a mais aparecem em `extra`, sem recusa.
  - **Ainda exige ensaio (seção 5.5):** a aplicação anterior (API e web de `8f71335`) rodando sobre o banco migrado até a 29 e até a 30, com login, sessão e menus, Equipe e acessos, agenda própria e as gravações de convite e de acesso novo. Esse ensaio faz parte do roteiro de publicação; sem ele, o retorno ao par anterior não está aprovado.
- **Condições de retorno ao par anterior:** depois da 29 e da 30, estas contagens precisam ser zero: vínculos com `access_model <> 'LEGADO'`, vínculos com `job_title` preenchido, linhas `APPROVAL` e linhas com um dos dez valores novos. Nesta etapa elas são zero por construção, porque nada grava esses dados. As contagens são condição necessária, não suficiente: o retorno operacional também depende do ensaio acima (seção 6.1). As colunas e os valores ficam no banco: nunca `down` no piloto.
- **Testes novos:**
  - `src/migrations/1794700800000-PermissionModelEnumValues.spec.ts` e `1794787200000-PermissionAccessModel.spec.ts` (o SQL exato, sem escrita em linhas);
  - `permission.enum.spec.ts` (seis migrations alteram `permission`, uma altera `permission_mode`; os dez valores fora de todas as listas);
  - a guarda `permission-model-inactive.spec.ts` (hoje `permission-model-guard.spec.ts`, ver etapa 3);
  - na comparação geral, "valores e modo da etapa 2": GRANTED, DENIED ou APPROVAL nos dez valores, e APPROVAL em todos, não mudam nenhuma impressão, na referência do piloto nem no código atual (480 casos). O universo dos 12.256 casos continua nos 36 valores; a impressão de controle saiu idêntica à do #164 (hashes em `%USERPROFILE%\AgendaCloud-operacoes\permissoes-modelo-base-2026-11-30`);
  - `test/permission-model-migrations.db-e2e-spec.ts`, em bancos temporários: a partir das 28 com vínculos de todos os papéis, pelo modo `each` e uma por vez, vínculos e ajustes ficam iguais byte a byte, todos LEGADO e sem cargo, e o alcance real (serviços de verdade, por vínculo) sai idêntico antes, entre a 29 e a 30, e depois; linhas APPROVAL e dos valores novos em todos os vínculos também não mudam o alcance; os CHECKs; falha da 30 com retomada; `down` da 30;
  - `permission-enum-postgres.db-e2e-spec.ts` também confere `permission_mode`; `schema-readiness-postgres` ganha o caso 2f (recusa em 28 e 29, aprova em 30); as listas de migrations posteriores aos kits ganham as duas.
- **Testes executados localmente:**
  - `npm run test` do backend: 169 arquivos, 2.451 testes; `npm run test:e2e`: 19 arquivos, 216 testes;
  - `test:db-e2e` completo num PostgreSQL 18 descartável com TLS e banco novo, migrado até a 30: 53 arquivos e 560 testes (1 pulado, a coleta da cópia);
  - `npm run typecheck`, `tsc -p tsconfig.build.json` e `npm run lint` limpos.
- **Pendente antes de publicar a etapa 2:** o ensaio da 29 e da 30 numa cópia restaurada de um backup novo (seção 5.5), com a impressão e o alcance real antes e depois e a aplicação anterior rodando sobre a cópia migrada, e o roteiro de publicação com esse ensaio e as contagens de retorno acima. Backup novo e acesso ao banco real dependem de autorização.

### Mesclado: #166 (etapa 3, bloco 1: avaliação LEGADO/INDIVIDUAL no servidor)

- **Merge (30/11/2026):** commit de merge `0a271b5`, head `ffda751`, CI 46466874769 (navegador e API) e 46466874904 (migrations), verdes no head final. Auto-Deploy conferido desligado nos dois serviços antes do merge. Nada publicado.
- **Itens resolvidos pelo bloco 2 (abaixo):** a lista "A receber", cancelar a própria venda e as áreas da sessão por operação do estoque. O resto da lista "O que falta" continua valendo e está repetido no bloco 2.

A API passa a avaliar cada vínculo pelo modelo dele. Nenhuma rota ou tela converte um vínculo, e nenhuma tela muda. Em produção, todos os vínculos continuam LEGADO, com o mesmo acesso de hoje. O modelo INDIVIDUAL só é exercitado pelos testes, que marcam `access_model` por SQL. **O modelo não está pronto para uso:** a conversão continua bloqueada (ver o bloco 2, abaixo, e o que ainda falta).

- **Revisão antes do merge (30/11/2026):** conferidos o núcleo (`access-evaluation.ts`, `individual-permissions.ts`), `resolveAuthorizedTenant` e cada leitor próprio do modelo, além dos resultados dos testes:
  - todo caminho que decide acesso monta o sujeito a partir de `memberships.access_model`: pela entidade completa em `resolveAuthorizedTenant`, por SQL nos demais. Nenhum lê só o papel, e o valor padrão da entidade só vale para objetos montados em memória;
  - o INDIVIDUAL não volta às regras por papel: `accessCan` recusa o que não está no catálogo, e o LEGADO só é calculado com `accessModel === 'LEGADO'`;
  - permissões, dependências, alcance próprio, recurso contratado e isolamento são conferidos no servidor, antes e independentemente dos menus. `APPROVAL` não concede em nenhum dos dois modelos;
  - nenhuma rota converte ou grava concessões no modelo novo. As escritas de ajustes são: Equipe (`setPermissions` e `changeAccess`, que recusam INDIVIDUAL com 409 depois de travar a linha), acesso novo criado pelo dono (grava LEGADO, e o DTO só aceita a lista antiga, sem os códigos novos; o convite não grava ajuste) e o portal (só `DENIED` no dono, que decide igual nos dois modelos);
  - casts da conversão automática: em produção não há `as never` em chamada de política. Nos testes, cada `as never` em volta de uma política recebe `legacySubject(...)` ou o código do piloto, que ainda pergunta por papel. O único papel cru escondido estava em `services-manager-postgres` e foi corrigido antes da abertura;
  - os serviços reais do db-e2e passam pela montagem do contexto (`resolveAuthorizedTenant` com a entidade lida do banco, `sessionAreas`, agenda própria e Equipe por SQL). As rotas HTTP só repassam o usuário da sessão, sem nada que dependa do modelo, então não ficou lacuna que exigisse teste por HTTP;
  - prazos: os dois testes ampliados só gastam CPU, sem espera nem repetição (cerca de 2 s e 3 s sozinhos), e o prazo deles caiu de 60 s e 30 s para 20 s. Na bateria inteira da revisão, o lote de mutantes de Comissões estourou os 5 s. Ele já levava 4,4 s no #165, e os outros lotes de mutantes ficam entre 0,7 s e 3,6 s sozinhos, também só CPU. Os lotes de Agenda, Comissões, Clientes, Recebimentos e Equipe ganharam o mesmo prazo de 20 s;
  - ajustes feitos na revisão: as constantes de `stock-products.service.ts` foram movidas para depois dos imports, e as três provas da migração foram separadas no plano (seção 5.5) e no roteiro do ensaio.

- **Sujeito da avaliação:** toda política recebe `AccessSubject` (papel e modelo), nunca só o papel. O compilador recusa uma chamada só com o papel. O modelo vem de `memberships.access_model`:
  - em `resolveAuthorizedTenant`, pela entidade `Membership`, que mapeia a coluna só para leitura (`insert: false`, `update: false`);
  - nos leitores próprios, por SQL: áreas da sessão (`auth/session-areas.ts`), agenda própria (`team/my-agenda.service.ts`), Equipe (`team/team.service.ts`), contas do portal (`accounts/accounts-directory.service.ts`) e avisos de reserva (`push/booking-alerts.repository.ts`).

  Um valor desconhecido faz a requisição falhar (`accessSubject`) e não cai em regra nenhuma. O CHECK da migration 30 já impede esse valor.
- **LEGADO:** a regra de hoje, inclusive a correção de Serviços (#163). Os códigos novos derivam das concessões de hoje (`LEGACY_EQUIVALENTS`):
  - cada operação de estoque vale com `ESTOQUE_GERENCIAR`;
  - `VENDAS_RECEBER_OUTRAS` vale com `VENDAS_RECEBER` e `VENDAS_VISUALIZAR`.

  O dono é barrado num código novo pelos `DENIED` das ações equivalentes de hoje.
- **INDIVIDUAL** (`common/individual-permissions.ts` e `common/access-evaluation.ts`):
  - **Concessão:** vale só a concessão do catálogo (`INDIVIDUAL_GRANTS`), em `GRANTED` sem `DENIED`, com as dependências técnicas da seção 2.3 (`INDIVIDUAL_PERMISSION_REQUIRES`). A dependência de conveniência `VENDAS_RECEBER` → `VENDAS_REGISTRAR` não é imposta.
  - **Papel e cargo:** o papel antigo não limita nem amplia nada, sem os tetos de recepcionista, gerente ou profissional. O cargo não é lido.
  - **Confirmação:** exigida para qualquer papel que não seja o dono (`requiresConfirmation`). Sem ela, nada vale.
  - **`APPROVAL`:** não concede (seção 5.1).
  - **Fora do catálogo, nunca concedidos:** `ESTOQUE_GERENCIAR`, os `*_AUTORIZAR`, as áreas administrativas da escolha 2 (Visão geral, configurações, comissões de todos, gestão da equipe e agendamento online) e `CAIXA_*`.
  - **Agenda própria:** é a concessão `ATENDIMENTO_PROPRIO_VER`, mais o profissional ligado e ativo, conferido pela agenda própria e pela sessão. As ações próprias e as próprias comissões também exigem a agenda própria (decisão técnica de 30/11).
  - **Recorte de contato e preço** na agenda e na disponibilidade (`trimsResponseFields`): vale para qualquer papel que não seja o dono.
  - **Dono INDIVIDUAL:** decide exatamente como o dono LEGADO.
- **Estoque dividido nas rotas** (seção 5.3): cada rota pede a operação dela (`autorizarOperacao` em `stock/stock-common.ts`).
  - Categorias, subcategorias e produtos: `ESTOQUE_PRODUTOS`.
  - Movimentação: `ESTOQUE_MOVIMENTAR`.
  - Estorno: `ESTOQUE_ESTORNAR`.
  - Conferência: `ESTOQUE_CONFERIR`.
  - Produto com saldo inicial: `ESTOQUE_PRODUTOS` e `ESTOQUE_MOVIMENTAR`, porque o saldo inicial é uma movimentação (decisão técnica).

  No LEGADO e no dono, as quatro operações valem juntas, então nada muda. O item de menu "Operar o estoque" (`canManageStock`) vale com qualquer uma das quatro.
- **Vendas:** receber a própria venda pede `VENDAS_RECEBER`; a de outra pessoa pede `VENDAS_RECEBER_OUTRAS` (`canReceiveSale`), sem exigir a consulta geral no INDIVIDUAL (seção 2.5).
- **Equipe:** a tela atual não grava no modelo novo. `setPermissions` e `changeAccess` recusam um vínculo INDIVIDUAL com 409 `PERMISSOES_NO_MODELO_NOVO`, depois de travar a linha. A visão de Equipe mostra as concessões que valem no modelo de cada vínculo.
- **Menus e sessão:** saem das mesmas políticas das rotas (`tenantEffectiveAccess`), com o modelo do vínculo e a confirmação.
- **Guarda** (`src/database/permission-model-guard.spec.ts`, antes `permission-model-inactive.spec.ts`):
  - ninguém grava `access_model`, e a entidade não insere nem atualiza a coluna;
  - só a lista de leitores acima nomeia o modelo;
  - nenhum controller ou DTO recebe ou devolve o modelo;
  - `job_title` sem uso;
  - `APPROVAL` e os `*_AUTORIZAR` sem uso;
  - `legacySubject` (papel sem modelo) só na tabela de referência por papel do portal.
- **Testes:**
  - `src/common/individual-access.matrix.spec.ts`: o INDIVIDUAL contra uma tabela literal escrita a partir das seções 2.2, 2.3 e 2.5, pelas políticas públicas. Confere:
    - cada combinação que libera, nos três papéis;
    - a recusa sem cada dependência;
    - o que nenhuma concessão libera, mesmo com as 46 concedidas;
    - amostras sorteadas com `DENIED`, `APPROVAL` e sem confirmação;
    - os códigos fora do catálogo;
    - a ausência dos tetos por papel;
    - receber sem a consulta geral;
    - a agenda própria só pela concessão;
    - o dono INDIVIDUAL igual ao LEGADO;
    - cada área da sessão contra a mesma tabela;
    - a lista de concessões mostrada e o recorte.

    Contraprova: três mutações temporárias (dependência retirada, ação própria sem a agenda própria, INDIVIDUAL avaliado como LEGADO) foram apanhadas e desfeitas.
  - `test/permissoes-individuais-postgres.db-e2e-spec.ts`: serviços reais em banco descartável, com vínculos INDIVIDUAL marcados por SQL. Cobre:
    - as quatro operações de estoque, cada uma pela própria concessão, com a dependência de `ESTOQUE_VISUALIZAR`;
    - `ESTOQUE_GERENCIAR` sem efeito;
    - o adicional retirado (`RECURSO_NAO_CONTRATADO`);
    - receber a própria venda e a de outra pessoa, com e sem a consulta geral, e `APPROVAL` sem efeito;
    - agenda própria com e sem a concessão, sem profissional ligado e sem confirmação;
    - Serviços sem o teto do papel;
    - outro estabelecimento com 404;
    - Equipe com 409 sem mudar o banco;
    - a visão de Equipe.

    Contraprova: duas mutações temporárias (receber sem distinguir a venda própria, Equipe sem a trava) foram apanhadas e desfeitas.
  - **LEGADO:** as equivalências por área e a comparação geral rodam com o modelo LEGADO (`comoLegado`, só em teste). A impressão do estoque ganhou uma chave por operação, comparada ao `canManageStock` do piloto.
  - **Migração (cenário 1 de `test/permission-model-migrations.db-e2e-spec.ts`):** o cenário deixou de coletar o alcance real em 28 e entre a 29 e a 30, porque este código lê `access_model` e só roda com a 30, e o manifesto já recusa subir sem ela. Exigir a 30 é correto, mas tirar essa coleta não prova nada sobre a aplicação anterior. Separando as três provas da seção 5.5:
    - **preservação dos dados:** vínculos e ajustes continuam conferidos byte a byte de 28 a 30;
    - **equivalência da aplicação nova:** o alcance é coletado depois da 30 e não muda com linhas `APPROVAL` e dos valores novos; a igualdade com o piloto segue em `test/alcance-real-postgres.db-e2e-spec.ts` e na comparação geral;
    - **aplicação anterior com o esquema ampliado:** não é provada por este PR nem por nenhum teste. O que o cenário provava para os serviços da etapa 2 fica no #165, e esse código também não é o do piloto. O ensaio com `8f71335` sobre a cópia migrada continua obrigatório no roteiro de publicação.
  - **Impressão de controle** (`%USERPROFILE%\AgendaCloud-operacoes\permissoes-avaliacao-individual-2026-11-30`): mesmo universo e mesmos casos da etapa 2 (36 permissões, 12.256 casos). A referência corrigida e o código atual saem idênticos. Sem as quatro chaves novas, os três hashes são exatamente os da etapa 2. As chaves novas saem iguais entre o piloto e o atual nos 12.256 casos.
- **Testes executados localmente, no head do PR:**
  - `npm run test` do backend: 170 arquivos, 2.470 testes;
  - `npm run test:e2e`: 19 arquivos, 216 testes;
  - `test:db-e2e` completo num PostgreSQL 18 descartável com TLS e banco novo, migrado até a 30: 54 arquivos e 575 testes (1 pulado, a coleta da cópia);
  - `npm run typecheck`, `tsc -p tsconfig.build.json` e `npm run lint` limpos.

  Testes que só gastam CPU ganharam prazo de 20 s, porque estouraram 5 s com a bateria inteira em paralelo: os lotes de mutantes das equivalências e as amostras da matriz.
- **O que falta para o modelo funcionar** (por isso a conversão continua bloqueada):
  - nenhuma rota converte um vínculo nem grava concessões no modelo novo, e não há "Liberar tudo" nem o conjunto concedível do INDIVIDUAL;
  - a lista "A receber" (`GET /sales/receivable`) e o detalhe da venda de outra pessoa para quem só recebe (seção 2.5) não existem. Hoje quem só tem `VENDAS_RECEBER_OUTRAS` recebe pelo identificador da venda, mas não tem onde encontrá-la;
  - cancelar a própria venda sem a consulta geral (escolha 6): o INDIVIDUAL ainda exige `VENDAS_VISUALIZAR`, que é o lado restritivo;
  - as áreas administrativas delegáveis (escolha 2), com as travas da seção 7;
  - restrição do dono nos códigos novos: o portal não oferece `DENIED` nos quatro de estoque nem em `VENDAS_RECEBER_OUTRAS`, e o dono continua barrado pelas ações equivalentes;
  - a sessão e o portal só têm uma área para operar o estoque, que vale com qualquer uma das quatro operações. Falta uma área por operação para a tela esconder o que a API recusa;
  - Equipe: o modelo do vínculo não aparece nas respostas da equipe nem do portal, não há a tela de concessões do INDIVIDUAL e não existe "acesso novo como GERENTE INDIVIDUAL";
  - a sincronia de `ESTOQUE_GERENCIAR` (seção 5.3) e o cargo na tela;
  - a contagem de vínculos INDIVIDUAL já impede o retorno ao par anterior (seção 6.1), e o roteiro de publicação precisa conferir isso antes da primeira conversão.
- **Próximo bloco (2), como previsto na abertura do #166** (o bloco 2 real ficou com "A receber", o cancelamento e as áreas do estoque; a conversão depende também da delegação administrativa):
  - rota de conversão só do dono, com reautenticação: trava o vínculo, grava `access_model = 'INDIVIDUAL'`, a confirmação e o conjunto escolhido, validado pelas dependências e pelos adicionais, com auditoria;
  - escrita das concessões do INDIVIDUAL com versão esperada (409), e o conjunto concedível calculado no servidor;
  - modelo e cargo nas respostas de Equipe e do portal;
  - áreas da sessão por operação de estoque;
  - a lista "A receber" com a função única de alcance da seção 2.5;
  - em seguida, a tela de Equipe e acessos com a matriz.

  A delegação administrativa e o cancelamento da própria venda podem vir em blocos próprios. Nada disso ativa o modelo para estabelecimentos reais sem o roteiro de publicação.

### Mesclado: #167 (etapa 3, bloco 2: "A receber", cancelar a própria venda e áreas do estoque)

Continua sem conversão: nenhuma rota ou tela grava `access_model`, e em produção todos os vínculos seguem LEGADO, com o mesmo acesso de hoje. O INDIVIDUAL só é exercitado pelos testes, que marcam a coluna por SQL. **O modelo continua sem uso real;** a conversão segue bloqueada (lista abaixo).

- **Lista "A receber"** (`GET /tenants/:tenantId/sales/receivable`, seção 2.5):
  - **Alcance:** sai de uma única função, `receivableScope` em `sales/sales-access.ts`, usada pela lista, pelo detalhe e pelo recebimento. As vendas próprias pedem `VENDAS_RECEBER`; as de outras pessoas pedem `VENDAS_RECEBER_OUTRAS`. Nenhuma das duas concede Balcão nem a consulta geral.
  - **Conteúdo:** só vendas `ATIVA` sem recebimento ativo, filtradas pelo alcance no SQL e sempre com `tenant_id` (`sales/sales-receivable.ts`).
  - **Campos:** identificador da venda, data e hora, quem registrou, nome do cliente, itens com quantidade e preço, e total. Telefone e e-mail não saem.
  - **Ordem e páginas:** da mais recente para a mais antiga, paginada como as outras listas.
  - **Recurso:** nenhum, como a manutenção das vendas. Retirar VENDAS não prende o recebimento das vendas já registradas.
  - **Busca:** pelo nome do cliente ou pelo identificador da venda (inteiro ou parte), só dentro do alcance. O rótulo é "identificador da venda": a venda não tem número sequencial, e o responsável decidiu em 30/11/2026 não criar um nem migration agora.
- **Detalhe para quem só recebe** (`GET .../sales/:saleId`):
  - continua inteiro para a própria venda com `VENDAS_REGISTRAR` e para quem tem a consulta geral;
  - quem só recebe vê um detalhe limitado (`restricted: true`) de uma venda no alcance dele, enquanto ela está na lista ou quando ele gravou um recebimento nela, inclusive depois de estornado. O limitado mostra a venda e os itens, só os recebimentos da própria pessoa e nada do cancelamento;
  - fora disso, 404, como hoje;
  - "Meus recebimentos" (`GET .../sales/payments?scope=mine`) também abre para quem só recebe (`canListOwnSalePayments`).

  No LEGADO o detalhe limitado nunca é alcançado: receber exige registrar, e receber de outra pessoa exige a consulta geral.
- **Receber:** o recebimento usa o mesmo alcance da lista. A venda de outra pessoa fora dele continua recusada com 403 `VENDA_DE_OUTRA_PESSOA`, sem gravar nada.
- **Cancelar a própria venda** (escolha 6, `canCancelSale`):
  - no INDIVIDUAL, `VENDAS_CANCELAR` não depende mais de `VENDAS_VISUALIZAR` (`INDIVIDUAL_PERMISSION_REQUIRES`);
  - a rota trava a venda e confere de quem ela é. A de outra pessoa exige a consulta geral; sem ela, 404, e a situação da venda não aparece;
  - continuam o motivo, a senha confirmada há pouco, o estorno prévio (409 `RECEBIMENTO_ATIVO`), a devolução ao estoque, a auditoria (`SALE_CANCELLED`), a repetição pelo motivo e o isolamento;
  - no LEGADO, `VENDAS_CANCELAR` já exige a consulta geral, então nada muda.
- **Áreas da sessão e do portal** (`accounts/tenant-effective-access.ts`), das mesmas políticas das rotas:
  - **Estoque:** uma área por operação: `ESTOQUE_PRODUTOS`, `ESTOQUE_MOVIMENTAR`, `ESTOQUE_ESTORNAR` e `ESTOQUE_CONFERIR`. "Operar o estoque" (`ESTOQUE_GERENCIAR`) continua valendo com qualquer uma.
  - **Vendas:** a área `VENDAS_RECEBER_OUTRAS`, de manutenção (`SALES_MAINTENANCE_AREAS`).
  - **LEGADO e dono:** as quatro de estoque vêm sempre juntas com "Operar o estoque", e `VENDAS_RECEBER_OUTRAS` vem com receber e a consulta geral.
- **Web** (só apresentação; a API recusa do mesmo jeito):
  - **Estoque:** cada botão segue a área da operação (`src/lib/estoque/operacoes.ts`):
    - cadastro de produtos e categorias: `ESTOQUE_PRODUTOS`;
    - nova movimentação: `ESTOQUE_MOVIMENTAR`;
    - estorno: `ESTOQUE_ESTORNAR`;
    - conferência: `ESTOQUE_CONFERIR`;
    - saldo inicial no cadastro: só com `ESTOQUE_MOVIMENTAR`.
  - **API anterior:** se ela manda só `ESTOQUE_GERENCIAR`, a tela trata como as quatro.
  - **Vendas:**
    - receber a venda de outra pessoa segue `VENDAS_RECEBER_OUTRAS`;
    - cancelar a de outra pessoa exige também `VENDAS_VER_TODAS`.
  - **Sem tela nova:** a lista "A receber" e o detalhe limitado ainda não têm tela.
- **Testes:**
  - **`test/vendas-receber-cancelar-postgres.db-e2e-spec.ts`** (16 testes, serviços reais em banco descartável) cobre:
    - a lista: só elegíveis, alcance próprio e alheio, ordem, campos sem telefone, busca pelo nome do cliente e pelo identificador da venda dentro do alcance, 403 sem receber, 404 em outro estabelecimento;
    - nem Balcão nem consulta geral;
    - o detalhe limitado antes e depois de receber, e depois do estorno e de outro recebimento;
    - 404 fora do alcance, e recusa sem efeito no banco;
    - LEGADO sem mudança;
    - cancelamento: o próprio sem consulta geral, com devolução, auditoria e repetição; o alheio com 404 sem efeito, mesmo já cancelado; o alheio com a consulta geral; o estorno prévio; 403 sem a concessão; 404 em outro estabelecimento; o LEGADO ainda exigindo a consulta geral;
    - áreas do estoque por operação no INDIVIDUAL, com a dependência e `ESTOQUE_GERENCIAR` sem efeito; juntas no LEGADO e no dono, inclusive com `DENIED`; sem o adicional, nenhuma.

    Contraprova: seis mutações temporárias foram apanhadas e desfeitas (lista abaixo).

    **Esperados das cinco áreas novas, independentes do código avaliado** (revisão de 30/11/2026):
    - INDIVIDUAL: a matriz literal (`individual-access.matrix.spec.ts`) escreve à mão as concessões que liberam cada área, e a db-e2e compara com listas literais;
    - LEGADO: a comparação geral calcula o esperado pela cópia congelada do piloto (`test/access-fingerprint/legacy/`, conferida por hash), aplicando `AREAS_NOVAS` às áreas dela. O código atual entra só com a própria lista;
    - `paresDeAreas` recusa uma implementação com só parte das áreas novas, para que o lado atual nunca caia na regra derivada, e o alcance real exige o par de cada área;
    - cinco mutantes novos na comparação geral, um por área, liberando-a por uma regra errada (as quatro do estoque por `ESTOQUE_VER`, `VENDAS_RECEBER_OUTRAS` por `VENDAS_RECEBER`): os cinco são apanhados.

    As seis mutações temporárias:
    - o alcance ignorado;
    - o detalhe com recebimentos alheios;
    - o cancelamento sem conferir de quem é a venda;
    - a lista com vendas recebidas;
    - a área de produtos por qualquer operação;
    - o detalhe sem alcance.
  - **Guardas existentes:** `test/isolamento-estabelecimentos-postgres.db-e2e-spec.ts` ganhou o caso da rota nova (outro estabelecimento, 404), e `test/alcance-real-postgres.db-e2e-spec.ts` deriva as áreas novas da referência do piloto.
  - **`test/sales.e2e-spec.ts`:** a rota nova vem antes de `:saleId`, sem cache, com a consulta estrita, e a recusa vira 403.
  - **`src/common/individual-access.matrix.spec.ts`:** a matriz literal ganhou cancelar a própria venda e a de outra pessoa, receber de outras pessoas e os próprios recebimentos, e as áreas novas da sessão.
  - **`src/sales/sales-access.equivalence.spec.ts`:** as políticas novas comparadas com a regra anterior no LEGADO, em todas as combinações.
  - **Comparação geral (`test/access-fingerprint/`):** as áreas novas (`AREAS_NOVAS`) e as três políticas novas de vendas saem em pares próprios, comparados com a regra do piloto que cada uma repete no LEGADO. A lista de áreas sem elas continua idêntica à do piloto.
  - **Web:** `src/lib/estoque/operacoes.test.ts` e os casos novos em `src/lib/vendas/apresentacao.test.ts`.
- **Testes executados localmente:**
  - backend: `npm run test` (170 arquivos, 2.470 testes) e `npm run test:e2e` (19 arquivos, 217 testes);
  - `test:db-e2e` completo num PostgreSQL 18 descartável com TLS e banco novo, migrado até a 30: primeira rodada com 56 arquivos e 592 testes: 589 passaram, 1 pulado (a coleta da cópia) e 2 falharam em guardas de teste, não em código de produção. A guarda de isolamento exige um caso para toda rota de estabelecimento e ganhou o da lista "A receber"; o alcance real compara as áreas da sessão com a referência do piloto e passou a derivar as áreas novas pela mesma regra da comparação geral (`AREAS_NOVAS`). Os dois specs corrigidos foram rodados de novo no mesmo banco (7 testes passaram);
  - `npm run typecheck`, `tsc -p tsconfig.build.json` e `npm run lint` limpos;
  - web: `npm run test` (136 arquivos, 1.306 testes), `npm run lint`, `npm run lint:types`, `npx next typegen && npx tsc --noEmit` limpos;
  - as suítes de navegador ficam com o CI do PR.
- **O que ainda falta para o modelo funcionar** (a conversão continua bloqueada):
  - nenhuma rota converte um vínculo nem grava concessões no modelo novo, e não há "Liberar tudo" nem o conjunto concedível do INDIVIDUAL;
  - as áreas administrativas delegáveis (escolha 2), com as travas da seção 7. Ficam para depois da primeira entrega da tela de Equipe e acessos, que é só do dono (decisão de 30/11/2026, abaixo);
  - a restrição do dono nos códigos novos: o portal não oferece `DENIED` nos quatro de estoque nem em `VENDAS_RECEBER_OUTRAS`, e o dono continua barrado pelas ações equivalentes;
  - Equipe: o modelo e o cargo não aparecem nas respostas da equipe nem do portal, não há a tela de concessões do INDIVIDUAL e não existe "acesso novo como GERENTE INDIVIDUAL";
  - a sincronia de `ESTOQUE_GERENCIAR` (seção 5.3);
  - as telas da lista "A receber" e do detalhe limitado;
  - a contagem de vínculos INDIVIDUAL impede o retorno ao par anterior (seção 6.1), e o roteiro de publicação precisa conferir isso antes da primeira conversão.
- **Próximo bloco (3), prioridade definida em 30/11/2026:** a tela "Equipe e acessos" na conta do dono, com o fluxo completo. Só começa depois da revisão deste PR.
  - O dono cria o login do funcionário, informa o cargo e escolhe as permissões individuais (o vínculo nasce INDIVIDUAL).
  - Servidor: modelo e cargo nas respostas, conjunto concedível calculado no servidor, escrita das concessões com versão esperada (409), dependências e adicionais validados, reautenticação e auditoria.
  - Prova: teste entrando como o funcionário criado, conferindo o que ele vê e o que a API recusa.
  - **Fica para depois:** a delegação da gestão da equipe a outro funcionário (escolha 2). Não é requisito desta primeira entrega.
  - Converter um vínculo LEGADO existente e as telas de "A receber" entram junto só se couberem sem atrasar o fluxo do dono; senão, em bloco próprio.

### Etapa 3, bloco 3: "Equipe e acessos" do dono com permissões individuais (PR #168 aberto)

Primeira entrega que GRAVA `memberships.access_model`: o dono cria o acesso de um funcionário no modelo individual, edita as concessões e converte, com confirmação, um acesso do modelo anterior. Só a tela do dono escreve; a delegação da gestão da equipe (escolha 2) continua para depois. Em produção nada muda até a publicação manual e até um dono usar a tela: os vínculos existentes seguem LEGADO.

O trabalho foi interrompido pelo limite de uso em 30/11/2026, com o computador desligado, e retomado em 01/12/2026 na worktree `C:/wt/equipe-dono` sem reiniciar: o backend e as regras puras do web já estavam escritos e sem commit. Nenhum teste da sessão interrompida foi aproveitado como aprovado; os resultados abaixo são todos de 01/12/2026, no head do PR.

- **Rotas** (só do dono, todas com senha confirmada há pouco nesta sessão, numa transação só, com histórico):
  - `POST /tenants/:tenantId/team/individual-accounts`: login interno, senha definitiva escolhida pelo dono (a pessoa entra sem troca obrigatória), cargo livre, profissional da Agenda opcional e as concessões marcadas. Chave do formulário (`staff_account_requests`): repetir devolve o acesso já criado, sem senha e sem mexer em nada. Vagas do plano, login em uso (409 `USUARIO_EM_USO`) e profissional livre conferidos como na criação por perfil;
  - `PUT .../team/members/:membershipId/individual-access`: cargo, profissional e o conjunto final, com a versão que a tela leu (`expectedVersion`; 409 `ALTERADO_POR_OUTRA_TELA` sem gravar). Trocar só o cargo não muda nenhuma concessão. Num acesso LEGADO: 409 `CONVERSAO_NECESSARIA`;
  - `POST .../team/members/:membershipId/individual-conversion`: só com `confirmConversion: true` e a versão lida; já individual: 409 `JA_INDIVIDUAL`. O profissional ligado não muda.
- **Regras** (`backend/src/team/individual-team-access.ts`, função pura):
  - **Oferecido:** a agenda própria, as ações próprias, as próprias comissões e as concessões de área do catálogo novo. Fica de fora, com o motivo na tela (`notYetAvailable`): autorização pontual (`APPROVAL` e `*_AUTORIZAR`), caixa, gestão da equipe e as demais áreas administrativas, unificar clientes e `ESTOQUE_GERENCIAR`;
  - **Quem concede o quê:** só o que o próprio dono pode fazer (a política da rota aplicada a ele, com os `DENIED` dele), só com o adicional contratado, a agenda própria e o que depende dela só com profissional ligado, sempre com as dependências técnicas. Retirar é sempre possível: a conferência de disponível vale só para o que entra;
  - **Linhas gravadas:** exatamente o conjunto, sem `DENIED`, e `ESTOQUE_GERENCIAR` só com as quatro operações de estoque (seção 5.3);
  - **Papel interno:** GERENTE em todo vínculo individual (seção 2.1); nenhum corpo escolhe papel ou modelo. O cargo nunca é lido por política, sessão ou autorização;
  - **Conversão:** a proposta é o acesso que vale HOJE (`legacyAccessAsIndividual`, das concessões efetivas), nunca as linhas que o papel antigo ignorava; o servidor grava o conjunto confirmado e o histórico guarda o acesso anterior e as linhas;
  - **Versão:** hash do papel, modelo, cargo, profissional, situação, confirmação e linhas (`accessVersion`).
- **Visão da Equipe:** cada acesso traz `accessModel`, `jobTitle`, `accessVersion` e `individualAccess` (no LEGADO, a proposta); a visão traz `individualCatalog` (rótulo, alcance, dependências, sugestões, se ESTE dono pode conceder e por quê) e `notYetAvailable`.
- **Tela** (`src/app/conta/configuracoes/equipe/`):
  - **uma ação só de criação, "Criar acesso"**, no modelo individual (`criar-acesso-individual.tsx`): nome, login, senha e confirmação, cargo livre e opcional, profissional da Agenda opcional e a matriz. O botão "Criar acesso" da linha de cada profissional sem acesso abre o mesmo formulário com o profissional já escolhido. O formulário por perfil (`criar-acesso.tsx`) saiu da tela (decisão do responsável de 01/12/2026, abaixo);
  - matriz com busca por rótulo ou área, dependências trazidas e travadas ("Necessária para"), sugestões que nunca se marcam sozinhas ("Costuma vir junto"), "Liberar todas as disponíveis", "Desmarcar todas", resumo por área e a lista do que ainda não pode ser liberado (`editor-individual.tsx`);
  - no cartão do acesso individual: o cargo, o selo "Permissões individuais", o que vale e "Editar acesso" com as diferenças; no acesso LEGADO: "Passar para permissões individuais", com o que vale hoje já marcado, as diferenças e a confirmação explícita (`acesso-individual.tsx`). As ações antigas de permissões e perfil não aparecem num acesso individual;
  - regras puras em `src/lib/equipe/permissoes-individuais.ts`, contratos em `src/lib/equipe/contratos-individuais.ts` (os da agenda própria saíram para `contratos-agenda-propria.ts`, reexportados por `contratos.ts`, para caber no limite de linhas).
- **Decisão do responsável (01/12/2026):** na conta do dono, "Equipe e acessos" tem uma única ação, "Criar acesso", no modelo individual; a opção paralela por perfil saiu. A decisão não autoriza converter acessos antigos sozinho: os LEGADO continuam com a consulta e a manutenção de sempre no cartão (editar permissões, editar perfil e profissional, senha, suspender, reativar, remover) e só passam ao modelo individual pela conversão explícita, que mostra o que vale hoje e as diferenças antes de confirmar.
- **Rotas antigas (conferido em 01/12/2026):**
  - `POST team/staff-accounts` (criação por perfil) e `POST team/invites` continuam na API, sem tela. Motivos: as suítes que conferem a manutenção dos LEGADO montam o cenário por elas (`criarAcessoDoModeloAnterior` em `tests/browser/support/contas-de-teste.ts`), e uma eventual volta só do web, já usada em publicações anteriores, continua funcionando. Elas criam só vínculos LEGADO, com o teto por papel, a mesma senha recente e as mesmas vagas; não escrevem `access_model` nem `job_title`, então não contornam a conferência individual nem tocam um acesso individual existente (repetir a chave devolve o acesso já criado, sem mudar nada; o aceite de convite recusa conta já vinculada, `uq_memberships_user_tenant`). Retirar a rota de criação por perfil da API é decisão à parte, com as suítes trocadas para um cenário por SQL;
  - `PUT members/:id/permissions` e `PUT members/:id/access` recusam um vínculo INDIVIDUAL antes de qualquer escrita (409 `PERMISSOES_NO_MODELO_NOVO`); nenhuma rota devolve um acesso individual ao modelo anterior (a única escrita do modelo é `individual-access.service.ts`, que só grava `INDIVIDUAL`, e a guarda confere). Senha, suspender, reativar e remover não mudam modelo nem concessões. O portal só restringe o dono (`setDeniedPermissions` recusa outro papel). A suíte nova confere pela API que a rota antiga recusa o Bruno depois da conversão e que o vínculo segue INDIVIDUAL.
- **Papel interno GERENTE fora da tela (01/12/2026):** o cartão mostra o cargo ou "Sem cargo", nunca o perfil; o formulário não tem perfil nem papel; o cargo é opcional e não concede nada. A sessão passou a trazer o modelo do vínculo (`accessModel` no contexto de `/auth/me`, só para o rótulo; o cargo continua fora da sessão), e Perfil e a escolha de estabelecimento mostram "Equipe" para quem tem permissões individuais (`rotuloDoVinculo` em `src/lib/auth/role-labels.ts`). O histórico de suspender, reativar e remover diz "Acesso individual" em vez de "Acesso de gerente". No modelo individual o papel não amplia nada: as políticas leem `effectiveAccess` (só `INDIVIDUAL_GRANTS` e as ações próprias concedidas), `canManageTeam` segue só do dono e as leituras diretas de GERENTE ficam no cálculo LEGADO (`common/access-evaluation.ts`) ou na tela antiga, que recusa o individual.
- **Coleta do alcance real** (`test/alcance-real/coletar-alcance.ts`): a visão da Equipe passou a sair em duas chaves. `equipe.visao` é o corpo sem os campos individuais, comparável byte a byte com a coleta do código do piloto. `equipe.individual` traz modelo, cargo e `individualAccess` de cada vínculo, com o catálogo, e deixa de fora só `accessVersion`, o marcador de concorrência que muda com qualquer linha gravada (as linhas em si são conferidas byte a byte pelas migrations). Motivo: o cenário 1 de `test/permission-model-migrations.db-e2e-spec.ts` falhou no `test:db-e2e` completo porque o hash da visão inteira mudava com as linhas `APPROVAL`; com a separação, a proposta de conversão continua provada igual antes e depois dessas linhas. **No ensaio da cópia** (`comparar-alcance.mjs`), a chave `equipe.individual` aparece como "rota ausente" do lado do piloto: é a diferença esperada deste bloco.
- **Testes:**
  - `src/team/individual-team-access.spec.ts`: catálogo oferecido e o que fica de fora, disponibilidade por dono e por adicional, conferência do conjunto, proposta de conversão (com lote de semente fixa) e linhas gravadas;
  - `test/equipe-individual-postgres.db-e2e-spec.ts` (12 testes, serviços reais): criação com linhas exatas e histórico sem senha; a funcionária entra com o login e faz só o concedido; retirada valendo na próxima requisição da sessão aberta; cargo sem efeito; versão desatualizada (409); "Liberar todas" e a sincronia do estoque; dependências, adicionais, restrição do dono e códigos fora do catálogo recusados sem gravar; profissional opcional e único; senha recente, vagas, login em uso e repetição; conversão e conversão desatualizada; outro estabelecimento (404);
  - `test/team.e2e-spec.ts`: corpo estrito das três rotas, sem papel, modelo nem estabelecimento; guarda `src/database/permission-model-guard.spec.ts`: só `team/individual-access.service.ts` grava `access_model` e `job_title`, só Equipe nomeia o cargo, só as rotas de Equipe falam do modelo individual;
  - web: `src/lib/equipe/permissoes-individuais.test.ts` e casos novos em `contratos.test.ts`;
  - navegador: `tests/browser/equipe-individual-flow.spec.ts` (`npm run test:browser:equipe-individual`, passo próprio no CI): o dono cria Carla (cargo "Caixa", sem profissional) pela matriz; Carla entra e vê só Vendas e Estoque no menu, as páginas não concedidas pelo endereço levam para fora e a API recusa Equipe, Clientes, Recebimentos, Visão geral e Agenda; o dono retira o estoque e troca o cargo, valendo na sessão aberta dela; uma mudança feita por outra tela faz o salvar recusar sem gravar; um acesso por perfil é convertido com a confirmação; sem rolagem horizontal em 1280, 390 e 360 px, claro e escuro.
- **Testes executados localmente em 01/12/2026** (PostgreSQL 18 descartável com TLS, bancos novos migrados até a 30):
  - backend: `npm run test` (171 arquivos, 2.498 testes) e `npm run test:e2e` (19 arquivos, 218 testes); `npm run typecheck`, `tsc -p tsconfig.build.json` e `npm run lint` limpos. A primeira rodada do `npm run test` reprovou 4 guardas da comparação geral (`test/access-fingerprint/access-fingerprint.spec.ts`) que exigem registrar arquivo novo: `team/individual-team-access.ts` entrou como fora da comparação, com motivo; `POLITICA_DO_DONO` (já existia, agora exportada) entrou como constante nova; `team/individual-access.service.ts` e `team/staff-membership.ts` entraram como leitores dos ajustes gravados; e o registro de consumidores das políticas ganhou só acréscimos. Depois disso, 35 de 35 na comparação e a bateria inteira verde;
  - `test:db-e2e` completo num banco novo migrado até a 30: 57 arquivos, 602 passaram, 1 pulado (a coleta da cópia) e 1 falhou, o cenário 1 das migrations (explicado acima, na coleta do alcance real). Corrigido na coleta, esse spec e `test/alcance-real-postgres.db-e2e-spec.ts` passaram (10 testes) no mesmo banco;
  - segunda passada completa do `test:db-e2e`, como no CI, sobre o banco deixado pelas suítes de navegador abaixo (com a funcionária individual e o acesso convertido): 56 arquivos, 603 passaram, 1 pulado;
  - navegador, cada suíte em invocação própria sobre o mesmo banco: `test:browser:equipe-individual` (nova), `test:browser:equipe`, `test:browser:acesso-usuario`, `test:browser:gerente` e `test:browser:vendas` (as quatro usam o formulário por perfil), todas verdes. As duas primeiras rodadas da suíte nova falharam em esperados do próprio teste e numa busca que casava com a explicação dos itens de Vendas ("não dá acesso ao estoque"); a busca passou a olhar só rótulo e área;
  - web: `npm run test` (137 arquivos, 1.323 testes), `npm run lint`, `npm run lint:types`, `npx next typegen && npx tsc --noEmit` e `npm run build` limpos. `contratos.ts` e o cartão do acesso passaram do limite de 350 linhas do lint e foram divididos sem mudar comportamento;
  - as demais suítes de navegador ficam com o CI do PR.
  - **CI do PR no head 9616a50:** a migration 6B.2 passou; o job principal reprovou só na segunda passada do `test:db-e2e` (depois das suítes de navegador), em `test/pilot-team-manager-check.db-e2e-spec.ts` ("expected undefined to match object { limite: 2, … }"). Causa: a suíte nova deixava Carla e Bruno ativos, e todo acesso individual tem papel interno GERENTE; o levantamento lista só os primeiros estabelecimentos com gerente ativo, e o do teste saiu da lista. Localmente a segunda passada tinha passado porque o banco tinha menos estabelecimentos com gerente. Correção como na suíte de vendas: o `finally` da suíte suspende os gerentes ativos do estabelecimento dela. Conferido em 01/12/2026: a suíte passou de novo, os dois acessos terminaram suspensos e `pilot-team-manager-check` passou (2 testes) no mesmo banco. No head seguinte (1e5e3f8) o CI reprovou do mesmo jeito: `test/isolamento-estabelecimentos-postgres.db-e2e-spec.ts` também passou a criar acessos individuais (dois estabelecimentos com gerente ativo a cada passada, quatro nas duas). O `afterAll` dele agora suspende, antes de fechar a aplicação, os gerentes ativos com o login da suíte. Conferido no banco descartável: a contagem de estabelecimentos com gerente ativo ficou igual antes e depois de uma execução do spec (28), que passou. `test/equipe-individual-postgres.db-e2e-spec.ts` já devolvia os seus vínculos a RECEPCIONISTA no fim.
- **Revisão funcional do ajuste (01/12/2026), no código e nas evidências:**
  - **só o dono configura:** as três rotas novas e as antigas de Equipe passam por `resolveTeamManager` (vínculo ativo de DONO, sem `EQUIPE_GERENCIAR` negado, recurso EQUIPE) com senha recente; Carla recebe 403/404 na rota do dono (navegador e db-e2e);
  - **cargo não altera permissões:** nenhuma política, sessão ou autorização lê `job_title` (guarda); trocar só o cargo não muda linha (db-e2e "cargo sem efeito"; navegador, passo 3);
  - **"Liberar todas":** só o que `individualAvailability` marca como concedível por este dono, com o adicional; `APPROVAL`, `*_AUTORIZAR`, `CAIXA_*`, `EQUIPE_GERENCIAR`, as demais áreas administrativas, unificar clientes e `ESTOQUE_GERENCIAR` não estão na oferta (`INDIVIDUAL_OFFER`) e aparecem só em "ainda não pode ser liberado"; a suíte nova confere que `EQUIPE_GERENCIAR`, `VENDAS_CANCELAR_AUTORIZAR` e `ESTOQUE_GERENCIAR` não têm caixa;
  - **validação no servidor:** dependências técnicas, adicional, restrição do dono, profissional para a agenda própria e códigos fora da oferta são conferidos em `validarConcessoesIndividuais` antes de gravar (db-e2e com recusas sem gravar);
  - **atomicidade:** criar, editar e converter fazem conta, vínculo, linhas, chave do pedido e histórico numa transação só;
  - **concorrência:** a versão (`accessVersion`) é conferida com o vínculo travado (`FOR UPDATE`); diferença responde 409 `ALTERADO_POR_OUTRA_TELA` sem gravar (db-e2e e navegador, passo 4);
  - **retirada na sessão aberta:** a autorização relê vínculo e linhas a cada requisição; no navegador, a API recusa o estoque na requisição seguinte e a tela de movimentações deixa de abrir no celular da funcionária;
  - **isolamento:** `resolveAuthorizedTenant` + `tenant_id` em todo SQL; outro estabelecimento responde 404 (db-e2e e `isolamento-estabelecimentos`);
  - **indisponíveis:** `APPROVAL`, caixa e a delegação da gestão da equipe continuam fora (oferta, `NOT_YET_AVAILABLE` e guarda).
- **Limpeza dos testes:** as suítes de navegador e os specs que criam acessos individuais suspendem, no fim, os gerentes ativos do próprio estabelecimento (`equipe-individual`, `acesso-usuario`, que agora cria um acesso individual, `vendas` e `isolamento-estabelecimentos`); `equipe-individual-postgres` devolve os vínculos a RECEPCIONISTA. O levantamento de `pilot-team-manager-check` e o workflow não mudaram.
- **Suítes de navegador depois do ajuste:** `equipe-individual` cria pelo "Criar acesso" único e a funcionária usa um contexto de celular (Pixel 7): entra, lança uma entrada de estoque (saldo 5 → 7), não vê "Novo produto" e recebe 403 no cadastro, é recusada nas outras áreas, o Perfil mostra "Equipe" e não "Gerente"; depois da retirada, a API recusa e a tela some do menu. Capturas de computador (1280, claro) e celular (390, escuro) por passo. `acesso-usuario` cria a profissional pelo botão da linha dela, no formulário individual. `equipe`, `gerente` e `vendas` montam os acessos do modelo anterior pela rota antiga da API e seguem conferindo a manutenção deles pela tela.
- **Testes executados no ajuste (01/12/2026, PostgreSQL 18 descartável com TLS, banco novo migrado até a 30):** backend `npm run test` (171 arquivos, 2.499 testes), `npm run test:e2e` (19, 218), `typecheck`, `tsc -p tsconfig.build.json` e `lint` limpos; a comparação geral e a guarda do modelo pediram o registro de `auth/auth.service.ts` e `auth/session-context.ts` como leitores do modelo (só acréscimos). Web `npm run test` (138 arquivos, 1.325 testes), `lint`, `lint:types`, `next typegen` + `tsc` e `build` limpos. Navegador, cada suíte em invocação própria no mesmo banco: `equipe-individual`, `acesso-usuario`, `equipe`, `gerente` e `vendas`, todas verdes. `test:db-e2e` completo sobre o banco deixado por elas (a segunda passada do CI): 56 arquivos, 603 passaram, 1 pulado. Aproveitado da rodada anterior do mesmo dia: a primeira passada completa do `test:db-e2e` num banco novo (o ajuste não muda SQL nem dados dos specs) e o CI verde no head `801cb5f`.
- **Versão local para o teste visual (só neste computador):** `%USERPROFILE%\AgendaCloud-operacoes\teste-equipe-individual` com PostgreSQL descartável próprio (porta 55452, TLS), `iniciar.ps1` e `parar.ps1` (API 3001 e web 3000 do build da worktree `C:/wt/equipe-dono`), `semear.mjs` (dados fictícios pela API) e as contas em `contas-teste.txt`, fora do repositório.
- **Validação manual do responsável (01/12/2026):** o responsável testou a tela "Equipe e acessos" na versão local acima e informou que deu certo. Registro só o que ele relatou; os cenários detalhados são os das suítes automáticas e da revisão funcional acima, não atribuídos a esse teste.
- **Condição para manter as rotas antigas (aprovada pelo responsável em 01/12/2026):** `team/staff-accounts` e `team/invites` podem permanecer temporariamente na API, por compatibilidade, enquanto preservarem as mesmas validações (dono com senha recente, teto por papel, vagas, login único, chave do pedido) e não alterarem nem reverterem acessos individuais. As rotas antigas de permissões e de perfil continuam recusando o vínculo INDIVIDUAL (409 `PERMISSOES_NO_MODELO_NOVO`). Qualquer mudança que deixe uma delas escrever `access_model`, `job_title` ou linhas de um vínculo individual quebra essa condição; a guarda `src/database/permission-model-guard.spec.ts` e a suíte `equipe-individual` conferem isso.
- **Condição de retorno (seção 6.1), explícita para este bloco:** antes de qualquer volta à versão anterior depois de publicar, contar os vínculos com `access_model = INDIVIDUAL` e as demais contagens da seção 6.1 (`APPROVAL`, `job_title` preenchido, códigos novos). Qualquer contagem acima de zero torna a publicação só para frente; zero é necessário, não suficiente, e o ensaio da seção 5.5 continua obrigatório. Com este bloco, a primeira criação ou conversão feita por um dono já deixa a contagem de INDIVIDUAL acima de zero.
- **O que ainda falta:**
  - a delegação da gestão da equipe e das demais áreas administrativas (escolha 2), com as travas da seção 7;
  - a restrição do dono nos códigos novos no portal (`DENIED` nos quatro de estoque e em `VENDAS_RECEBER_OUTRAS`);
  - as telas de "A receber" e do detalhe limitado;
  - o roteiro de publicação: a contagem de vínculos INDIVIDUAL antes de qualquer retorno ao par anterior (seção 6.1). Depois que um dono criar ou converter um acesso individual, voltar à aplicação anterior deixa essa pessoa com o cálculo LEGADO sobre linhas que ele não conhece; o roteiro precisa conferir isso, e o ensaio da seção 5.5 continua obrigatório.

### Etapa 4: três níveis e autorização pontual (PR #169 aberto)

O dono passa a escolher, no acesso individual, se cancelar venda, estornar recebimento de venda, estornar recebimento de atendimento e vender com preço diferente do sugerido ficam **bloqueados**, **somente com autorização** ou **permitidos diretamente**. Na operação com autorização, a tela de quem executa mostra a ação, o valor, o registro e quem executa; outra pessoa que pode autorizar escolhe o próprio nome e digita a própria senha ali mesmo. A sangria e o caixa continuam fora (etapa 5).

- **Merge do #168 (01/12/2026):** revisão aprovada pelo responsável (teste manual da tela "Equipe e acessos" na versão local, que ele informou ter dado certo), CI verde no head final `5e3c417` e Auto-Deploy desligado nos dois serviços (conferido no Render). Mesclado com commit de merge como `e560060`. Nada publicado: o piloto segue em `8f71335`.
- **Migration 31** (`ApprovalColumns1794873600000`, só em banco descartável): `sales.cancel_approved_by_user_id`, `sales.price_approved_by_user_id`, `sale_payments.refund_approved_by_user_id` e `appointment_payments.refund_approved_by_user_id`, todas opcionais, com FK para `users` e CHECK de que quem autorizou nunca é quem executou. Gatilhos próprios (`*_approval_guard`, SQLSTATE `AC016`) só aceitam a coluna junto com a transição (cancelamento, estorno, gravação da venda) e não deixam mudá-la depois; os gatilhos de antes não mudaram. A API anterior grava NULL nelas e continua funcionando. A API desta versão exige a 31.
- **Regra** (`backend/src/common/approval-access.ts`, função pura): `actionMode` devolve DIRETO exatamente quando a política da rota permite (o caminho de sempre, com a senha recente própria), COM_AUTORIZACAO só no modelo INDIVIDUAL com a linha `APPROVAL` da ação e as dependências em `GRANTED`, e BLOQUEADO no resto. `canAuthorize`: o dono, se pode a ação e não tem `DENIED` no `*_AUTORIZAR`; os demais, só no INDIVIDUAL, com a ação e o `*_AUTORIZAR` em `GRANTED` (escolha 5). No LEGADO só o dono autoriza; uma linha `APPROVAL` nunca é lida no LEGADO.
- **Servidor** (`backend/src/approvals/`): a autorização vai no corpo da própria operação (`approval: { approverMembershipId, password }`), sem token nem janela de tempo.
  - Fora da transação (`verificarAutorizador`): limite de tentativas (5 recusas em 15 minutos por quem executa e por quem foi indicado, conferido antes da senha; 429 `AUTORIZACAO_BLOQUEADA`; a tentativa conta como recusa já na conferência e só sai se for aceita, então pedidos em paralelo não passam do limite, e a chave do pedido não entra na contagem), vínculo buscado só no estabelecimento da operação, Argon2id sempre (hash fictício sem credencial), vínculo e conta ativos, nunca quem executa, e `canAuthorize` com a confirmação do dono aplicada. Qualquer recusa: o mesmo 403 `AUTORIZACAO_INVALIDA`.
  - Na transação, depois de travar o registro: relê o vínculo e a conta do autorizador com `FOR SHARE OF m, u` (a edição do acesso trava o vínculo com `FOR UPDATE`, a suspensão do vínculo o altera e o bloqueio da conta altera a linha de `users`; a operação espera a mudança em andamento e a vê) e confere de novo. Grava executor e autorizador na linha e em `audit_logs` (`approvedBy` com usuário, vínculo e nome; nunca a senha). Nenhuma sessão é criada e nenhuma senha recente é marcada para quem autoriza.
  - Repetição: o mesmo pedido já concluído devolve o registro gravado sem conferir a senha (cancelamento e estorno de venda pelo motivo, venda pela chave; o estorno da Agenda continua respondendo `JA_ESTORNADO`). Autorização para quem não precisa dela (ação direta ou venda sem preço alterado): 409 `AUTORIZACAO_NAO_SE_APLICA`, sem conferir a senha.
  - Estorno e cancelamento são ações separadas, cada uma com o próprio nível e a própria autorização.
  - `GET /tenants/:tenantId/approvals/approvers?action=`: só para quem tem a ação em "somente com autorização"; lista nome e vínculo das outras pessoas ativas daqui que autorizam hoje. A operação confere tudo de novo.
  - Sessão: áreas `*_COM_AUTORIZACAO` para a tela trocar o botão direto pelo pedido de autorização.
- **Tela do dono** (`editor-individual.tsx`): as quatro ações têm três opções; "somente com autorização" traz as dependências como permitidas; os quatro "Autorizar ..." são concessões com a ação permitida como dependência (o cancelamento autorizado exige também consultar todas as vendas, porque a venda é de outra pessoa). "Liberar todas" não mexe no que está em autorização. A conversão de um acesso antigo não oferece o nível do meio. `APPROVAL` e os `*_AUTORIZAR` saíram de "o que ainda não pode ser liberado".
- **Telas de quem executa:** detalhe da venda (cancelar e estornar), Recebimentos (estorno da Agenda) e nova venda (preço alterado) usam `src/components/conta/autorizacao-pontual.tsx` e `src/lib/conta/autorizacao.ts`. A senha sai do campo depois de cada tentativa e nunca entra no pedido guardado para "Enviar de novo". Os registros mostram "Autorizado por" quando houve autorização; sem ela, os corpos das respostas são os de antes (o campo `approvedBy` só aparece quando existe).
- **Guardas:** `permission-model-guard.spec.ts` passou a permitir `APPROVAL` só na regra dos três níveis, na confirmação e em Equipe, e os `*_AUTORIZAR` só na regra; comparação geral com `common/approval-access.ts` fora da comparação (com motivo) e os leitores novos registrados.
- **Testes executados em 01/12/2026** (PostgreSQL 18 descartável com TLS, bancos novos migrados até a 31):
  - backend: `npm run test` (172 arquivos, 2.514 testes), `npm run test:e2e` (19, 219), `typecheck`, `tsc -p tsconfig.build.json` e `lint` limpos;
  - `test/autorizacao-pontual-postgres.db-e2e-spec.ts` (11 testes, serviços reais; 13 depois da revisão abaixo): linhas e áreas, lista de autorizadores, recusas sem gravar (senha errada, sem permissão, autoaprovação, outro estabelecimento), gravação com quem autorizou sem senha nem sessão, repetição, autorizações separadas, preço, estorno da Agenda, autorizador suspenso ou sem o autorizar, limite de tentativas, caminhos diretos e LEGADO, gatilhos do banco;
  - `test:db-e2e` completo num banco novo: 57 arquivos, 615 passaram, 1 pulado; segunda passada sobre o banco deixado pelas suítes de navegador: o mesmo resultado (na primeira tentativa, `isolamento-estabelecimentos` pediu o caso da rota nova; acrescentado). O cenário 1 de `permission-model-migrations` passou a aplicar a 31 antes de coletar o alcance real (o código novo lê as colunas dela);
  - web: `npm run test` (139 arquivos, 1.333 testes), `lint`, `lint:types`, `next typegen` + `tsc` e `build` limpos;
  - navegador, cada suíte em invocação própria no mesmo banco: `test:browser:autorizacao` (nova, passo próprio no CI), `equipe-individual`, `vendas`, `recebimentos`, `equipe`, `gerente` e `acesso-usuario`, todas verdes.
- **Revisão do head `e998c18` (01/12/2026):** duas lacunas encontradas e corrigidas, cada uma com teste que falha no código anterior:
  - limite de tentativas: a conferência do limite e a contagem da recusa ficavam separadas pelo Argon2, e 8 pedidos em paralelo com senhas erradas conferiam as 8 senhas (todos 403). Agora a tentativa é reservada no mesmo passo síncrono da conferência (`ApprovalAttempts.reservar`, como o `skipSuccessfulRequests` do express-rate-limit) e só sai quando a autorização é aceita: dos 8, 5 conferem a senha e 3 recebem 429 sem conferir; outra operação com chave de pedido nova também recebe 429;
  - bloqueio da conta de quem autoriza: o passo 2 travava só o vínculo (`FOR SHARE OF m`), e o bloqueio da conta (`UPDATE users`) em andamento não segurava a operação, que gravava com a conta já bloqueada. Agora trava também a conta (`FOR SHARE OF m, u`). O teste novo roda a operação com a mudança aberta noutra transação: bloqueio da conta gravado, recusada; retirada do "autorizar" desfeita, gravada com a autorizadora; retirada gravada, recusada.
  Conferidos sem mudança: a repetição devolve só o registro de quem executa (venda por `recorded_by_user_id` + chave, com o estabelecimento e a impressão conferidos; cancelamento e estorno de venda pelo estado e pelo motivo, com a política e o `tenant_id` da rota aplicados antes; estorno da Agenda `JA_ESTORNADO`), sem conferir senha e sem gravar; a autorização de preço vale só para os itens e valores daquele corpo, conferidos com os produtos travados (preço sugerido mudado: `PRECO_ALTERADO`; nenhum preço diferente: 409 `AUTORIZACAO_NAO_SE_APLICA`), e o histórico guarda cada item com preço e sugerido; a migration 31 só acrescenta colunas NULL, CHECKs que aceitam NULL e gatilhos de INSERT/UPDATE, sem tocar linha existente, e a API anterior continua gravando NULL. As colunas de autorizador apontam para `users`, como `recorded_by_user_id` e `cancelled_by_user_id`: o estabelecimento de quem autoriza é garantido pela API (vínculo buscado e relido com `tenant_id`), não pelo banco. LEGADO e caminhos diretos seguem a política de antes (`actionMode` é DIRETO exatamente quando ela permite).
  Validação da correção: backend `npm run test` (172 arquivos, 2.515 testes), `typecheck`, `tsc -p tsconfig.build.json` e `lint` limpos; `db-e2e` num banco novo migrado até a 31: autorização, equipe individual, isolamento, recebimentos (2), vendas (4), 9 arquivos, 112 testes.
- **Suíte nova de navegador** (`tests/browser/autorizacao-pontual-flow.spec.ts`): o dono configura Carla na matriz (três níveis); Carla, no celular, vende com preço alterado autorizado pelo dono; cancelamento com senha incorreta, com Gil perdendo o "autorizar" com a janela aberta, autoaprovação pela API (Carla não aparece na lista) e, por fim, executado com o dono; repetição sem efeito novo, outra venda sem autorização recusada, estorno autorizado que não autoriza o cancelamento; estorno da Agenda autorizado; o dono de outro estabelecimento não autoriza aqui e Carla não opera lá. Capturas de computador e celular.
- **Versão local para o teste (só neste computador):** `%USERPROFILE%\AgendaCloud-operacoes\teste-autorizacao-pontual`, com PostgreSQL descartável próprio (porta 55453, TLS), `iniciar.ps1` e `parar.ps1` (API 3001 e web 3000 do build de `C:/wt/autorizacao`; as mesmas portas da versão do #168, então uma de cada vez), `semear.mjs` (já rodado) e as contas em `contas-teste.txt`, fora do repositório. Capturas da suíte em `capturas-navegador`.
- **Condição de retorno (seção 6.1):** com esta etapa entram as contagens das linhas `APPROVAL`, dos `*_AUTORIZAR` e das colunas de autorizador preenchidas, além dos vínculos INDIVIDUAL. Qualquer uma acima de zero torna a publicação só para frente; zero é necessário, não suficiente, e o ensaio da seção 5.5 (a aplicação anterior sobre o banco migrado até a 31) continua obrigatório.

### Etapa 5: caixa, com a ativação desligada (PR #171, mesclado)

Cada pessoa abre, opera e fecha o próprio caixa; o dono consulta todos em Caixas. Recebimentos e estornos de vendas **e de atendimentos** entram no caixa aberto de quem executa, só nos estabelecimentos com o controle ativo. A ativação existe (tela e transação da seção 4.1), mas continua **desligada pela plataforma** (na época, `CASH_CONTROL_ACTIVATION_ENABLED`; a regra atual está na seção 4.1): nenhum estabelecimento real muda até o responsável liberar.

- **Retomada (02/12/2026):** o limite interrompeu a sessão de 01/12 com o servidor quase completo e a tela começada. Nada foi descartado: o trabalho da worktree `C:/wt/caixa` foi relido e completado. Testes interrompidos daquela sessão não foram aproveitados; tudo abaixo foi rodado de novo em 02/12.
- **Migrations 32 e 33** (só em banco descartável): `CashEnumValues1794960000000` (cinco `CAIXA_*` no enum `permission`, ações de auditoria) e `CashSessions1795046400000` (estado do controle em `tenants`, `cash_sessions`, `cash_movements`, `cash_session_totals`, vínculos de caixa em `sales`, `sale_payments` e `appointment_payments`, `sale_payments.tendered_cents` antecipada do plano do PDV). Gatilhos: abrir só com o controle ativo; caixa fechado não muda; movimento só no caixa aberto do autor e preso ao recebimento; vínculos só junto com a operação. Só aditivas; a API anterior grava NULL. A API desta versão exige a 33.
- **Servidor** (`backend/src/cash/`): regras puras em `cash-access.ts` e `cash-math.ts`; travas na ordem da seção 4.5 (`cash-control.ts`); abrir com chave de pedido; entrada e sangria com impressão do corpo (`CHAVE_REUTILIZADA`), sangria nunca maior que a gaveta e em três níveis com a autorização pontual de sempre; conferência com versão (`CONFERENCIA_DESATUALIZADA`); fechamento com `FOR UPDATE` e fotografia gravada (nunca recalculada); o funcionário não consulta o caixa depois de fechado (404, também por endereço direto); o dono lista, consulta e encerra (com contagem ou sem conferência, diferença desconhecida). Ativação e desativação em `cash-activation.service.ts` (escolha por pessoa sem nada pré-marcado, `ATIVACAO_INCOMPLETA`, `EQUIPE_ALTERADA`, conversão do LEGADO, `CAIXAS_ABERTOS`).
- **Recebimentos:** `sale-payments.service.ts` e `payments/payments.service.ts` leem o controle com `FOR SHARE` antes de travar o registro; com o controle ativo, exigem caixa aberto (409 `CAIXA_NAO_ABERTO`) e lançam o movimento na mesma transação. A venda guarda o caixa aberto de quem registra, se houver. Troco: o entregue fica no recebimento e a gaveta sobe só o valor da venda. **O entregue só é aceito com o controle ativo** (409 `ENTREGUE_SO_COM_CAIXA`), para não criar dado que impeça o retorno (seção 6.2).
- **Equipe:** os itens `CAIXA_*` e "Autorizar sangrias" só entram no catálogo com o controle ativo, e aí o catálogo já traz a dependência condicional (receber e estornar exigem abrir caixa). Na tela, a sangria entrou nas ações de três níveis (sem isso, a resposta da equipe seria recusada pela validação do web com o controle ativo).
- **Telas** (layout do protótipo, pdv-balcao seção 9): grupo **PDV** no menu (Vendas, Meu caixa e, só para o dono, Caixas); `/conta/caixa` (Meu caixa: dados do caixa, quatro números, Vendido, Recebido líquido por forma, Dinheiro na gaveta com as ações, painéis de movimento e de conferência, movimentações); `/conta/caixas` (filtros, lista e detalhe com a fotografia, encerramento pelo dono); `/conta/configuracoes/caixa` (estado, ativação quando liberada, desativação). Troco no recebimento da venda (só com o controle ativo); "caixa nº" e entregue/troco no detalhe da venda; recusa sem caixa explicada pelo `code` em Vendas, Recebimentos e autorização pontual. Os quatro temas só trocam a paleta.
- **Ainda não feito (fica para depois deste PR):** Balcão, venda digitada e esperas no formato do protótipo (etapas P1 a P5 do plano do PDV); o roteiro de publicação do caixa com as contagens da seção 6.2 e o ensaio do par anterior sobre o banco migrado até a 33; a liberação da ativação, que é decisão do responsável depois da janela de retorno.
- **Testes executados em 02/12/2026** (PostgreSQL 18 descartável com TLS, cluster próprio no scratchpad, porta 55471, bancos novos migrados até a 33):
  - backend: `npm run test` (173 arquivos, 2.529 testes), `npm run test:e2e` (20 arquivos, com o novo `test/cash.e2e-spec.ts`), `typecheck`, `tsc -p tsconfig.build.json` e `lint` limpos;
  - `test/caixa-postgres.db-e2e-spec.ts`: 14 testes (sem controle nada muda e o entregue é recusado, ativação indisponível e completa, sem caixa recusado, caixas independentes, troco e repetição, estorno, entrada e sangria autorizada, conferência e fotografia, fechamento contra movimento em andamento, Caixas do dono, Agenda no caixa, ativação contra recebimento simultâneo, desativação);
  - `test:db-e2e` completo num banco novo: 59 arquivos, 632 passaram, 1 pulado; segunda passada sobre o banco deixado pelas seis suítes de navegador abaixo: o mesmo resultado (uma rodada anterior falhou só porque o serviço foi editado durante a execução; não foi aproveitada);
  - web: `npm run test`, `lint`, `lint:types`, `next typegen` + `tsc` e `build` limpos;
  - navegador, cada suíte em invocação própria: `test:browser:caixa` (nova, passo próprio no CI, a única com a ativação liberada), `vendas` (4), `recebimentos`, `equipe-individual`, `autorizacao` e `services` (7, inclui a navegação de Configurações), todas verdes.
- **Condição de retorno (seção 6.2):** com a ativação desligada, as contagens ficam em zero por construção (inclusive `tendered_cents`, recusado sem o controle). Zero é necessário, não suficiente: o ensaio do par da etapa 4 sobre o banco migrado até a 33 entra no roteiro de publicação.
- **Revisão de 02/12/2026** (head `9a43847`): conferidos caixas independentes e um aberto por pessoa (índice único parcial), o funcionário sem acesso ao caixa fechado ou de outra pessoa (404), só o dono listando e encerrando, fotografia nunca recalculada, travas na ordem da seção 4.5 contra recebimento, estorno e movimento, repetição sem movimento duplicado, Pix e cartão fora da gaveta, estorno no caixa aberto de quem executa sem tocar o caixa fechado, ativação só com escolha explícita para cada pessoa afetada e nenhum caminho que ative ou conceda sozinho. **Corrigido:** o fechamento do próprio caixa olhava o caixa aberto antes da chave do pedido; repetir um fechamento antigo depois de abrir um caixa novo, com os dois sem movimento, fecharia o novo. Agora a chave é conferida primeiro e a versão da conferência inclui o caixa (`versaoDaConferencia`), com teste no db-e2e. O entregue só com o controle ativo ficou registrado como limitação temporária desta versão (seção 6.2), não como regra de negócio.

### Resto da etapa 1

- **Confirmação do gerente em Serviços:** mesclada no #163 (acima). Os outros leitores dos ajustes sem `effectiveOverrides` foram conferidos e não têm o mesmo problema: `team/team-authorization.ts` e os avisos de reserva (`push/push-dispatcher.ts`) decidem só pelo dono, e a guarda nova da comparação geral registra cada leitor.
- **Dívida do enum `Permission`:** mesclada no #164 (acima). O enum TypeScript passou a ter os 36 valores do banco, sem mudança de acesso.
- **Tempo do CI (diagnóstico de 27/11/2026, sem mudança no workflow):** o `test-frontend-auth.yml` é um job só, em série, de 16 a 22 minutos.
  - **Etapas:** a espera na fila é de 2 s. A preparação (checkout, Node, `npm ci` dos dois projetos e PostgreSQL com TLS) leva de 1 a 1,5 minuto; tipos, lint e testes unitários e HTTP, de 1,5 a 2,3 minutos; o build do backend e do web, de 30 a 45 s.
  - **Testes com banco:** o `db-e2e` roda duas vezes, cerca de 2 minutos cada. A primeira passada roda num banco recém-migrado. A segunda roda no fim, sobre os dados deixados pelas suítes de navegador, e já apanhou um problema real (o gerente deixado por `test:browser:vendas`, `31879da`).
  - **Navegador:** são 37 invocações separadas do Playwright, de 10 a 13 minutos, de 55 a 60% do total. Cada uma sobe API e web novos num container (piso de uns 6 s), por causa dos limites de login e cadastro em memória por IP.
  - **Repetições:** o "Re-run failed jobs" refaz o job inteiro, de 18 a 22 minutos. A falha intermitente do estoque gastou ainda 5 minutos parada até o limite do teste.
  - **O que já existe:** `concurrency` com `cancel-in-progress` por ref e o filtro de caminhos. Falta o cache do npm no `setup-node`.
  - **Propostas, por ordem de ganho:**
    - dividir as suítes de navegador em dois ou três jobs paralelos, cada um com o próprio PostgreSQL e builds, mantendo a passada final do `db-e2e` sobre os dados de navegador em cada job;
    - levar o `db-e2e` inicial e as conferências estáticas para jobs paralelos;
    - `cache: npm` no `setup-node`;
    - um limite de tempo menor nas capturas, para uma captura travada falhar em segundos e não em 5 minutos, sem retry.

    Com jobs separados, a repetição refaz só o job que falhou. Nenhum teste é removido e nenhum retry é aumentado.
- **Próximo passo concreto (07/12/2026):** com o #175 ao #178 mesclados, o responsável decide os pontos da seção 3 de `docs/plans/delegacoes-administrativas.md`, antes de ampliar a delegação administrativa. A lista do que falta, separada em aprovado, adiado e em aberto, fica só na seção 10 de `docs/plans/pdv-balcao.md`: o caixa obrigatório por gatilho, o fim do LEGADO e quais configurações delegar são decisões em aberto. Antes de publicar o lote: o ensaio da seção 5.5 e as contagens das seções 6.1 e 6.2, somadas às do plano do PDV, no roteiro de publicação. **Pendência antes de publicar o lote:** rodar o levantamento dos gerentes afetados pela correção de Serviços (`docs/runbooks/consultas/impacto-servicos-gerente-somente-leitura.sql`) numa cópia restaurada de um backup novo; o resultado do backup de 26/11 não representa o piloto atual. Backup novo e acesso ao banco real dependem de autorização.
- **Só neste computador:** as worktrees `C:/wt/pdv-balcao` (`npm ci` próprio nos dois projetos) e `C:/wt/caixa` (já mesclada; os `node_modules` dela ficaram presos por outro processo e não foram movidos); as versões locais de teste em `%USERPROFILE%\AgendaCloud-operacoes\teste-pdv-balcao` (caixa e Balcão, PostgreSQL próprio na porta 55454, ativação liberada só nessa API local), `teste-equipe-individual` (#168) e `teste-autorizacao-pontual` (etapa 4), cada uma com o próprio PostgreSQL descartável e as contas fictícias; a worktree `C:/wt/autorizacao` (`npm ci` próprio nos dois projetos); as worktrees `C:/wt/perm-impressao`, `C:/wt/servicos-confirmacao` (junções de `node_modules` para `C:/wt/vendas-pr4`), `C:/wt/enum-permission`, `C:/wt/perm-modelo`, `C:/wt/perm-avaliacao`, `C:/wt/perm-bloco2` e `C:/wt/equipe-dono` (esta com `npm ci` próprio nos dois projetos), as saídas do ensaio e do levantamento em `%USERPROFILE%\AgendaCloud-operacoes` e os backups. O cluster descartável desta rodada fica no scratchpad da sessão e se perde com ele.
