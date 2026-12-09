# Plano complementar: PDV do Balcão

Data: 26/11/2026, revisão 12 (07/12/2026: #175 a #178 mesclados e estado consolidado das migrations, seção 10). Revisão 11 (07/12/2026: tela "A receber" em PR próprio, sem migration, seções 9 e 10). Revisão 10 (07/12/2026: reenvio de "Guardar em espera" depois de a espera ser concluída ou descartada, em PR próprio com a migration 40, seções 3.4, 6 e 10; pendências separadas em aprovado, adiado e em aberto, seção 10). Revisão 9 (07/12/2026: P5 mesclado; "Disponível no PDV", o que restava do P2 e do P3, em PR próprio com a migration 39, seções 3.2, 6, 7 e 10). Revisão 8 (03/12/2026: P4 mesclado; etapa P5, venda em espera, em PR próprio com as migrations 37 e 38, seções 3.4, 6, 7, 8 e 10). Revisão 7 (03/12/2026: etapa P4, venda digitada, em PR próprio sobre o do P1, seções 3.3, 6, 7 e 10). Revisão 6 (02/12/2026: etapa P1 entregue em PR próprio; na revisão, a busca passou a ignorar maiúsculas e acentos; depois do teste visual, cartões destacados, produto sem preço fora do Balcão e cadastro rápido de cliente, seções 1, 3.6 e 10; por fim, os cartões azul-claro da prévia aprovada, seção 10). Situação: decisões de negócio aprovadas em 26/11/2026 e 02/12/2026. P1 (Balcão no formato do protótipo; migration 34), P4 (venda digitada; migrations 35 e 36), P5 (venda em espera; migrations 37 e 38), "Disponível no PDV" (migration 39), o reenvio da espera (migration 40) e a tela "A receber" mesclados na integração; o troco gravado já veio com o caixa (migration 33, seção 3.5). Nada foi migrado no piloto nem publicado.

Complementa `docs/plans/permissoes-individuais.md`. As permissões, o caixa e a lista "A receber" estão lá; este plano trata do que acontece dentro do Balcão.

Protótipo: `AgendaCloud-operacoes/prototipos/pdv-nova-venda/index.html`, fora do repositório. É o formato definitivo do PDV em layout e navegação (seção 9). Ele simula as telas; em regras de segurança, permissões e persistência, onde diverge deste plano, vale o plano (seção 8).

Código inspecionado: árvore `4e0d841` (igual a `8f71335`, o que está no piloto).

## 1. Decisões aprovadas (26/11/2026, não reabrir)

- **Venda digitada:** um valor, com descrição e cliente opcionais, sem estoque, separada da venda de produtos (nunca na mesma venda). Permissão própria, `VENDAS_DIGITAR`, sem limite de valor nesta versão.
- **Venda em espera:** venda digitada e venda de produtos podem ficar em espera.
  - Cada pessoa vê as próprias esperas; o dono vê todas. Retomar a espera de outra pessoa exige permissão específica (`VENDAS_ESPERA_OUTRAS`), que também permite vê-las.
  - As esperas ficam no servidor, sem expiração automática nesta versão, com data e opção de descarte.
  - A espera não reserva estoque.
  - Ao retomar: os preços sugeridos são atualizados e a tela informa cada mudança. Preços manuais dependem da permissão atual de quem retoma e de nova autorização quando exigida. Saldo e disponibilidade são revalidados antes da confirmação.
- **"Disponível no PDV"** é uma marcação separada de arquivar. Produto pausado bloqueia nova confirmação, inclusive vinda de um carrinho antigo ou de uma espera.
- **Produto sem preço de venda não aparece no Balcão** (02/12/2026, substitui a decisão de 26/11 de mostrá-lo a quem altera preço): só produto com preço de venda maior que zero entra no catálogo, nas categorias e nas contagens, inclusive para quem altera preço. O produto continua no Estoque, onde o preço é cadastrado; o cadastro inicial do Estoque continua aceitando produto sem preço.
- **Troco:** valor entregue e troco são gravados no recebimento em dinheiro. A gaveta aumenta pelo valor do recebimento, que é o entregue menos o troco.
- **Categorias e subcategorias** em ordem alfabética, com busca.
- **Pagamento parcial ou dividido fica fora desta versão.** Continua um recebimento integral por venda.

## 2. O que existe hoje

- **Catálogo do Balcão** (`SalesService.catalog`):
  - mostra o produto não arquivado, com `purpose` VENDA ou AMBOS e com categoria e subcategoria não arquivadas;
  - aceitava produto sem preço sugerido, vendável só com `VENDAS_ALTERAR_PRECO` (até 02/12/2026; seção 1);
  - mostra "disponível" quando o saldo é maior que zero, e o saldo numérico só para quem consulta o estoque;
  - busca só por nome, ordenada por nome. Não há filtro por categoria.
- **Categorias:** `stock_categories` e `stock_subcategories` já existem, cada subcategoria presa a uma categoria. O produto tem `category_id NOT NULL` e `subcategory_id NULL`. As três tabelas têm `archived_at`.
- **Venda:**
  - `sale_items` exige produto (`product_id NOT NULL`) e um movimento de estoque por item (`stock_movement_id NOT NULL`);
  - o gatilho adiado `sales_consistency` confere no commit que a soma dos itens é o total, que há pelo menos um item, uma baixa por item e, na venda cancelada, um estorno por item;
  - `uq_sale_items_product` impede o mesmo produto duas vezes na venda.
- **Recebimento:** um recebimento ativo por venda (`uq_sale_payments_active`), com valor igual ao total (`sale_payments_guard`). Não há troco gravado.
- **Contrato com o web atual:** `src/lib/api/vendas-api.ts` valida `productId` como texto em cada item. Um item sem produto quebra a leitura da venda pelo web atual (importa para o retorno, seção 6).

## 3. Itens

### 3.1 Categorias e subcategorias no Balcão

- **Esquema:** já existe, sem migration.
- **API:**
  - o catálogo aceita `categoryId` e `subcategoryId` opcionais, além da busca por nome;
  - rota nova com as categorias e subcategorias que têm pelo menos um produto visível no Balcão, com a mesma regra do catálogo, para nunca mostrar filtro vazio;
  - produto sem subcategoria aparece no filtro da categoria e em "Sem subcategoria".
- **Ordem:** alfabética.
- **Permissão:** ver o filtro vem com VENDAS_REGISTRAR. Cadastrar categorias continua com a permissão de produtos do estoque.

### 3.2 Produto disponível no PDV

- Coluna `stock_products.pdv_available boolean NOT NULL DEFAULT true`: nenhum produto some do Balcão na migração.
- O catálogo filtra por ela. A confirmação da venda (inclusive a partir de espera) recusa um produto pausado com código próprio, `PRODUTO_PAUSADO_NO_PDV`, para a tela explicar.
- Pausar não arquiva: o produto continua no estoque, nas movimentações e nas conferências.
- Editar a marcação usa a permissão de produtos do estoque.
- **Como ficou (07/12/2026):**
  - **Banco** (migration 39, `ProductPdvAvailability1795564800000`): só a coluna acima. Produto existente e produto novo, inclusive pelo "Duplicar cadastro", ficam disponíveis.
  - **Rotas** `POST tenants/:tenantId/stock/products/:productId/pdv/pause` e `/pdv/resume` (`StockProductsService.setPdvAvailable`), sem corpo, com `ESTOQUE_PRODUTOS` pela mesma política do cadastro de produtos (no LEGADO, `ESTOQUE_GERENCIAR`). Idempotentes pelo estado: repetir não grava nem audita de novo. Auditoria `STOCK_PRODUCT_CHANGED` com o antes e o depois. Produto arquivado: 409 `PRODUTO_ARQUIVADO`; a marcação fica guardada e volta com ele.
  - **Fora da edição do produto, de propósito:** uma edição aberta em outra tela nunca recoloca um produto retirado.
  - **Um filtro só, no servidor:** `CATALOGO_VISIVEL` (`sales/sales.service.ts`) vale para catálogo, busca, categorias, subcategorias e contagens. O preço de venda maior que zero continua exigido à parte: recolocar um produto sem preço não o põe no Balcão, e o aviso da tela diz o que falta.
  - **Confirmação** (carrinho aberto ou espera): com os produtos travados, 409 `PRODUTO_PAUSADO_NO_PDV` com o nome e os `products`, para todos, inclusive o dono. Nada é gravado, os outros itens continuam no carrinho e só a linha retirada fica marcada. A espera continua guardada.
  - **Retomar uma espera:** a mudança `PRODUTO_PAUSADO_NO_PDV` diferencia o retirado do PDV do arquivado ou sem condição de venda (`PRODUTO_INDISPONIVEL`).
  - **Não muda:** vendas antigas (consulta, reenvio, recebimento, estorno e cancelamento), saldo, movimentações e conferências.
  - **Tela:** Estoque > Produtos, menu do produto com "Retirar do PDV" ou "Recolocar no PDV" e a etiqueta "Fora do PDV". Não aparece em produto arquivado nem de consumo interno. O Balcão não mudou de visual.

### 3.3 Venda digitada

- **Permissão:** VENDAS_DIGITAR, com dependência técnica em VENDAS_REGISTRAR. Entra no enum pela migration do PDV.
- **Recurso:** o mesmo da nova venda, VENDAS e ESTOQUE, para não criar um segundo gate.
- **Venda:** coluna `sales.kind varchar(10) NOT NULL DEFAULT 'PRODUTOS'`, com CHECK em PRODUTOS ou DIGITADA. Uma venda DIGITADA tem exatamente uma linha.
- **Linha:** coluna `sale_items.kind` com o mesmo domínio. Na linha DIGITADA, `product_id`, `stock_movement_id` e `suggested_price_cents` ficam NULL, a descrição vai em `product_name` (até 80 caracteres; sem descrição, "Venda digitada"), com quantidade 1 e unidade UN, para manter as constraints atuais de linha. Um CHECK amarra cada tipo às colunas dele.
- **Gatilhos:**
  - `sale_items_movement` confere só as linhas PRODUTO;
  - `sales_consistency` mantém as regras atuais na venda PRODUTOS; na venda DIGITADA, exige exatamente uma linha DIGITADA e nenhum movimento de estoque, ativa ou cancelada;
  - o tipo da linha precisa ser o da venda.
- **Cancelamento e recebimento:** iguais aos atuais. Uma venda digitada não gera estorno de estoque.
- **Contrato da API:** `productId` passa a aceitar nulo, com `kind` na venda e no item.
- **Repetição:** a chave de pedido da venda continua valendo.
- **Como ficou (03/12/2026, etapa P4):**
  - **Rota própria** `POST tenants/:tenantId/sales/typed`, nunca a da venda de produtos. Corpo estrito `{ requestKey, consumerId | null, description?, amountCents }`: valor inteiro positivo até R$ 1.000.000,00 (o menor entre o teto do preço unitário e o do total); descrição até 80 caracteres, com espaços juntados, e vazia vira "Venda digitada". A impressão do pedido (`typed-sale`) usa a mesma chave única das vendas (`uq_sales_request_key`): repetir a mesma chave com o mesmo pedido devolve a venda original (`created: false`); a mesma chave num pedido diferente, inclusive de outro tipo, é 409 `CHAVE_REUTILIZADA`.
  - **Quem pode:** `canTypeSales` (`sales/sales-access.ts`). No modelo INDIVIDUAL, só com `VENDAS_DIGITAR` concedida na matriz (depende de `VENDAS_REGISTRAR`; registrar vendas nunca a inclui). No LEGADO, só o dono, e o `DENIED` dela ou de `VENDAS_REGISTRAR` a tira; gerente e recepcionista do LEGADO nunca a têm. A plataforma pode negá-la ao dono (restrição do portal). Recurso: o da nova venda, VENDAS e ESTOQUE. Área da sessão `VENDAS_DIGITAR`.
  - **Gravação:** cliente travado e conferido como na venda de produtos (`CLIENTE_NAO_ENCONTRADO`, `CLIENTE_UNIFICADO`); com o controle de caixa ativo, a venda fica no caixa aberto de quem registra, se houver, como a de produtos (registrar não exige caixa aberto; receber exige). Auditoria `SALE_RECORDED` com o tipo e a descrição; cancelamento auditado com "nada a devolver ao estoque".
  - **Leitores:** lista, resumo, detalhe, "A receber" (`GET sales/receivable`) e compras na ficha devolvem `kind`; o item digitado tem `productId: null`. Nenhum leitor de vendas da API supõe produto: o painel e as comissões não leem vendas; o resumo do caixa já separa vendas, dinheiro recebido e atendimentos. Venda digitada não gera comissão (vendas de produtos também não geram, `docs/plans/vendas-v1.md`).
  - **Tela** `/conta/venda-digitada` (área `VENDAS_DIGITAR`), item "Venda digitada" no grupo PDV, entre o Balcão e Vendas, também no Meu caixa como atalho. Valor obrigatório em reais, descrição opcional (80), cliente opcional com a mesma escolha por toque e o cadastro rápido do Balcão; envio idempotente ("Enviar de novo" repete a mesma chave e o mesmo corpo); depois de registrada, "Receber agora" como no Balcão. Vendas, detalhe e compras do cliente identificam "Venda digitada" e mostram só a descrição; o cancelamento avisa que nada volta ao estoque. Sem botão de espera no P4 (a espera entrou no P5, seção 3.4).
  - **Recebimento simultâneo** (comportamento de antes, para as duas modalidades): dois pedidos de recebimento ao mesmo tempo com a mesma chave podem terminar com o segundo em 409 `JA_RECEBIDA`, nunca com dois recebimentos; o reenvio depois da resposta devolve o original (`created: false`).

### 3.4 Venda em espera

- **Tabela `sale_drafts`:**
  - `tenant_id`, `id`, `number` (sequência por estabelecimento, para "Espera 3"), `kind` (PRODUTOS ou DIGITADA), `created_by_membership_id`, `consumer_id NULL`, `created_at`, `updated_at` e `request_key`, com UNIQUE `(created_by_membership_id, request_key)`;
  - na espera digitada: `description` e `amount_cents`.
- **Tabela `sale_draft_lines`** (espera de produtos): `product_id`, `quantity_milli`, posição e `manual_price_cents NULL` (preço digitado, nunca o sugerido).
- **Não é venda:** sem número de venda, sem movimento de estoque, sem reserva, fora do caixa, dos relatórios e das comissões. Sem expiração automática.
- **Alcance:** lista, retomada e descarte das próprias esperas com VENDAS_REGISTRAR (ou VENDAS_DIGITAR, na espera digitada); o dono vê todas; outras pessoas com VENDAS_ESPERA_OUTRAS. Fora do alcance, 404.
- **Retomar:**
  - devolve as linhas com o preço sugerido atual de cada produto e a lista de mudanças desde a espera (preço sugerido alterado, produto pausado, arquivado ou sem saldo);
  - um preço manual guardado só volta ao carrinho se quem retoma pode alterar preço agora; com a ação em "com autorização", a autorização é pedida de novo na confirmação. Uma autorização dada antes da espera nunca é reaproveitada;
  - a espera continua gravada até a confirmação ou o descarte.
- **Confirmar a partir da espera:**
  - a rota da venda recebe `draftId`;
  - na mesma transação: trava a espera com `FOR UPDATE`, confere o alcance, revalida saldo, disponibilidade no PDV e preços pelo caminho atual da venda, grava a venda e apaga a espera;
  - repetição: a chave de pedido da venda devolve a venda já gravada; outra chave encontra a espera apagada e recebe 404 `ESPERA_NAO_ENCONTRADA`;
  - duas pessoas confirmando a mesma espera: a trava garante uma venda só.
- **Descartar:** apaga a espera, com a mesma regra de alcance, e registra em `audit_logs` quem descartou a espera de quem.
- **Cliente:** a espera guarda só a referência. A unificação de clientes leva as esperas do secundário para o principal, como faz com as vendas.
- **Como ficou (03/12/2026, etapa P5):**
  - **Tabelas** (migration 38, `SaleDrafts1795478400000`): `sale_draft_counters` (número por estabelecimento, nunca reaproveitado), `sale_drafts` (tipo, quem guardou e quem mudou por último, cliente, descrição e valor da digitada, `version`, chave do pedido de criação com UNIQUE `(created_by_membership_id, request_key)` e a do último pedido de atualização) e `sale_draft_lines` (produto, unidade e quantidade, o preço sugerido visto e o preço digitado, só quando diferente do sugerido). Nenhuma tabela de venda, estoque ou caixa aponta para elas.
  - **Garantias no banco** (SQLSTATE `AC021`, traduzido pela API): só a espera de produtos tem linhas (`ck_sale_draft_lines_kind`); a de produtos tem de 1 a 50 linhas e a digitada nenhuma, conferido no commit (`ck_sale_drafts_consistency`); estabelecimento, número, tipo, autor, criação e chave de criação não mudam (`ck_sale_drafts_immutable`); colunas por tipo (`ck_sale_drafts_kind_columns`); cliente unificado recusado (a mesma função das vendas); a unificação de clientes leva as esperas (`trg_consumers_move_sale_drafts`), também na API anterior, sem mudar a versão.
  - **Rotas** (`tenants/:tenantId/sales/drafts`, `sales/sale-drafts.service.ts`): `GET` (lista do alcance), `POST` (guardar, chave de pedido; o reenvio devolve a mesma espera e a mesma chave com outro conteúdo é 409 `CHAVE_REUTILIZADA`), `GET :draftId` (retomar: preço sugerido atual, saldo e disponibilidade de agora, lista `changes`), `PUT :draftId` (atualizar com `expectedVersion` e chave própria; versão antiga é 409 `ESPERA_ALTERADA` com a versão atual, nunca sobrescrita; o reenvio da mesma atualização devolve a espera atualizada) e `POST :draftId/discard` (`expectedVersion`, auditoria `SALE_DRAFT_DISCARDED` com quem descartou a espera de quem). O tipo da espera não muda.
  - **Quem pode** (`canHandleSaleDraft`, `sales/sales-access.ts`), relido a cada requisição: o tipo exige agora `VENDAS_REGISTRAR` (produtos) ou `VENDAS_DIGITAR` (digitada) e o recurso da nova venda; a espera de outra pessoa exige `VENDAS_ESPERA_OUTRAS`, que o dono sempre tem. No LEGADO só o dono vê as esperas de todos (a permissão não entra em lista de concessão do LEGADO); no INDIVIDUAL, só por concessão explícita na matriz, com a dependência técnica em `VENDAS_REGISTRAR`. Nada é concedido sozinho. Fora do alcance, 404 `ESPERA_NAO_ENCONTRADA`. Revogada a permissão, a espera some da lista na requisição seguinte.
  - **Preço digitado:** guardar um preço diferente do sugerido exige poder alterar o preço, direto ou "somente com autorização" (bloqueado: 403 `PRECO_NAO_AUTORIZADO`). Na retomada, o digitado volta só para quem pode alterar o preço agora (`PRECO_DIGITADO_DESCARTADO` para os outros); com "somente com autorização", volta marcado (`PRECO_DIGITADO_COM_AUTORIZACAO`) e a confirmação pede autorização nova. Nenhuma autorização é guardada na espera.
  - **Confirmar:** a rota da venda (ou da venda digitada) recebe `draft: { id, version }`. Na transação da venda: trava o cliente e depois a espera (`FOR UPDATE`), confere alcance, tipo e versão (409 `ESPERA_ALTERADA`), revalida saldo, disponibilidade e preço pelo caminho atual da venda, grava a venda e apaga a espera e as linhas. Recusa da venda (saldo, preço) mantém a espera. O reenvio com a chave da venda devolve a venda gravada; outra chave encontra a espera apagada (404). Três confirmações simultâneas da mesma espera gravam uma venda. A auditoria `SALE_RECORDED` leva `fromDraft`.
  - **Tela:** barra "Guardar em espera" / "Em espera (n)" no topo do carrinho do Balcão (computador e vista Carrinho do celular) e da Venda digitada (`src/components/balcao/esperas.tsx`, lógica em `use-esperas.ts`, regras em `src/lib/vendas/espera.ts`, contrato em `src/lib/api/esperas-api.ts`). Guardar limpa a tela; com uma espera aberta, o botão vira "Atualizar a Espera N" (PUT com a versão lida). A lista mostra número, hora, quem guardou (na de outra pessoa), cliente, itens ou descrição e total, com Retomar e Descartar (confirmação na linha). Carrinho cheio ao retomar: "Guardar atual e retomar" ou "Cancelar". A espera do outro tipo abre na tela dela (`?espera=<id>`). A faixa da retomada diz qual espera, de quando e quantos produtos mudaram; cada linha mostra a mudança dela. Resposta perdida ao guardar trava a tela e "Guardar de novo" repete a mesma chave e o mesmo corpo. Esvaziar o carrinho não apaga a espera retomada. Atalho "Em espera (n)" no Meu caixa, que abre a lista no Balcão (`?esperas=1`).
- **Reenvio depois de encerrada (07/12/2026, migration 40):**
  - **Problema:** a chave de "Guardar em espera" vivia só na linha da espera, apagada quando ela vira venda ou é descartada. Resposta perdida, espera encerrada por outra pessoa e reenvio com a mesma chave criavam outra espera.
  - **Registro do pedido:** `sale_draft_requests`, uma linha por espera criada: quem guardou, chave, impressão do conteúdo, número, tipo e o que houve depois (`outcome`: `CONCLUIDA` ou `DESCARTADA`, com `closed_at`). Não guarda cliente, produto, preço nem valor. A chave primária (vínculo e chave) é a garantia final: um pedido nunca cria duas esperas.
  - **Resposta do reenvio:** espera ainda guardada, a própria espera, como está agora; encerrada, 409 `ESPERA_ENCERRADA` com `number` e `outcome`, sem criar nem recriar nada. A mesma chave com outro conteúdo continua 409 `CHAVE_REUTILIZADA`. A permissão de vender é conferida antes. A atualização (PUT) de uma espera encerrada responde igual para quem a alcançava; fora do alcance, 404.
  - **Uma saída só:** `encerrarEspera` (`sales/sale-drafts.ts`) é o único ponto que apaga uma espera, na mesma transação que grava o que houve com ela.
  - **Tela:** diz qual espera foi guardada e se virou venda ou foi descartada. O conteúdo continua na tela e o botão de guardar fica desligado. Só "Guardar em nova espera", no aviso, cria outra, com outra chave.
  - **Limite:** esperas encerradas antes da migration 40 não têm mais a chave, e as que já existiam ganham o registro na própria migration.

### 3.5 Troco

- Coluna `sale_payments.tendered_cents bigint NULL`. **Antecipada (02/12/2026):** entrou na migration do caixa (`CashSessions1795046400000`, etapa 5 do plano de permissões), com o CHECK e a imutabilidade abaixo, porque o recebimento em dinheiro do caixa já grava o valor entregue. Sai da migration do PDV; a contagem de retorno dela passa para a seção 6.2 do plano de permissões.
- CHECK: NULL, ou forma DINHEIRO com valor entregue maior ou igual ao valor do recebimento e dentro do teto.
- O troco não é gravado à parte: é sempre entregue menos valor, calculado na leitura.
- O gatilho de imutabilidade passa a cobrir a coluna.
- No caixa (plano de permissões), a gaveta aumenta pelo valor do recebimento; o troco nunca é um movimento. O estorno devolve o valor do recebimento, não o entregue.
- A tela exige o valor entregue na forma Dinheiro e recusa valor menor que o total.

### 3.6 Cadastro rápido de cliente no Balcão (02/12/2026)

- **Onde:** na escolha de cliente do Balcão, "Cadastrar cliente", também quando a busca não acha ninguém. Formulário: nome (obrigatório, sugerido a partir do texto da busca), telefone e CPF/CNPJ opcionais, "Salvar e vincular" e "Cancelar". Sem sair para Clientes.
- **API:** o mesmo `POST tenants/:id/consumers` da tela de Clientes, com a mesma permissão (`CONSUMIDORES_GERENCIAR`, que exige ver clientes; recepcionista e profissional nunca) e a chave de pedido. Telefone e documento opcionais só nesse corpo; a agenda continua exigindo telefone no cliente novo dela. Campo opcional vazio vira ausência, nunca documento ou telefone inválido.
- **Documento:** CPF (11 dígitos) ou CNPJ (14 posições, as 12 primeiras de 0-9 ou A-Z, o CNPJ alfanumérico), gravado sem pontuação, com os dígitos verificadores conferidos (`consumers/consumer-tax-document.ts`; espelho na tela em `src/lib/clientes/documento.ts`).
- **Duplicidade:** nome nunca une cadastros. Telefone de cadastro ativo: a regra de sempre (409 `TELEFONE_EM_USO` com os cadastros, "Usar este" ou "É outra pessoa"). CPF/CNPJ de cadastro ativo: 409 `DOCUMENTO_EM_USO` com o cadastro, só "Usar este" (mesma pessoa), sob a trava do documento (tomada depois da do telefone) e com o índice parcial como garantia final. A tela mostra só nome e final do telefone do existente, para quem já pode ver clientes.
- **Vínculo:** pelo ID devolvido (no reenvio de um cadastro que depois foi unificado, o principal). Carrinho, preços, quantidades e rolagem não mudam. Duplo clique não envia duas vezes; sem resposta, os campos travam e só resta "Enviar de novo" (a mesma chave com os mesmos dados) ou "Cancelar", e nenhum cliente é vinculado sem a confirmação do servidor. "Cancelar" não cria cliente nem confirma a venda.
- **Sem permissão:** o botão não aparece; a pessoa continua escolhendo cliente pela busca da venda ou vendendo sem cliente.
- **Cliente sem telefone no resto do sistema:** listas e ficha mostram "Sem telefone"; a ficha mostra e edita o CPF/CNPJ (vazio apaga) e aceita incluir o telefone; agendar exige telefone (409 `CLIENTE_SEM_TELEFONE`, "inclua na ficha"); nunca agrupa por telefone na lista agrupada; mensagens pelo WhatsApp não têm para onde ir. Na unificação, um cadastro sem telefone não fica como principal de um com telefone (409 `PRINCIPAL_SEM_TELEFONE` na prévia e na confirmação): a unificação não muda o telefone do principal, e os agendamentos transferidos ficariam sem lembretes. A tela de Clientes continua exigindo o telefone no cadastro dela.
- **Busca de clientes:** as buscas do Balcão, da lista, da lista agrupada e do seletor comparam o nome por `consumer_name_key` (`common/busca-sem-acento.ts`), sem maiúsculas nem acentos também com ctype C; o Balcão também acha pelo CPF/CNPJ completo (sem devolvê-lo) e a lista, por 4 dígitos ou mais do telefone ou do documento.
- **Migration `ConsumerOptionalContact1795132800000`** (a 34; só afrouxa e acrescenta): `consumers.whatsapp` e `whatsapp_normalized` aceitam NULL, sempre juntos (`ck_consumers_phone_pair`); `consumers.tax_document varchar(14)` com CHECK de formato; `uq_consumers_tenant_tax_document_active` (estabelecimento + documento, só cadastros ativos). A API desta versão exige a 34. A API anterior funciona sobre o schema novo (sempre grava telefone e não conhece o documento). **Retorno** ao par anterior só com zero clientes sem telefone e zero com documento (o par anterior quebra ao ler telefone nulo); com qualquer um, só para frente.

## 4. Permissões usadas

Todas vêm do plano de permissões:

| Ação | Permissão |
|---|---|
| Ver o Balcão e os filtros, vender produtos, guardar e retomar a própria espera de produtos | VENDAS_REGISTRAR |
| Venda digitada e a própria espera digitada | VENDAS_DIGITAR |
| Preço diferente do sugerido, inclusive na retomada | VENDAS_ALTERAR_PRECO, com três níveis |
| Ver e retomar a espera de outra pessoa | VENDAS_ESPERA_OUTRAS (o dono sempre) |
| Receber no Balcão | VENDAS_RECEBER ou VENDAS_RECEBER_OUTRAS, e caixa aberto se o controle estiver ativo |
| Pausar produto no PDV e cadastrar categorias | permissão de produtos do estoque |
| Cadastro rápido de cliente no Balcão | CONSUMIDORES_GERENCIAR (a mesma da tela de Clientes; não vem com vender) |

Nenhum item do PDV exige o controle de caixa.

## 5. Fora desta versão

- **Pagamento parcial ou dividido.** Se entrar no futuro, muda o gatilho `sale_payments_guard` e o índice `uq_sale_payments_active`; a venda ganha saldo a receber; o cancelamento exige estornar todas as partes; cada parte tem o próprio vínculo de caixa; e a publicação seria só para frente desde o primeiro recebimento parcial. Exigiria plano próprio.
- Expiração automática de esperas, reserva de estoque, limite de valor na venda digitada e ordem manual de categorias.

## 6. Migration e retorno

- **Venda digitada (etapa P4, 03/12/2026):** entregue antes do P2, com as próprias migrations, só aditivas: a 35, `TypedSaleEnumValues1795219200000` (só `VENDAS_DIGITAR` no enum, confirmada sozinha pelo 55P04), e a 36, `TypedSale1795305600000` (`sales.kind`, `sale_items.kind`, `product_id` e `stock_movement_id` aceitando NULL, `ck_sale_items_kind_columns` e os três gatilhos reescritos). A API anterior continua gravando sobre o schema novo (o padrão de `kind` é PRODUTOS). `VENDAS_ESPERA_OUTRAS`, as esperas e `pdv_available` ficam para as migrations das etapas delas. Dependem da 34 (`ConsumerOptionalContact`, P1): o P1 é mesclado e publicado antes.
  - **Retorno:** com zero vendas `DIGITADA` e zero linhas `VENDAS_DIGITAR` em `membership_permission_overrides` (a única coluna do tipo `permission`), o par anterior lê tudo. Com qualquer uma acima de zero, só para frente: o web anterior recusa a venda digitada ao validar `productId` como texto, e a API anterior não conhece o valor do enum. O `down` da 36 recusa nesses casos e só serve a bancos descartáveis; o da 35 não remove o valor do enum (o PostgreSQL não permite).
  - **Essas duas contagens são adicionais** (esclarecido em 03/12/2026). Sozinhas, só liberam a volta ao par imediatamente anterior, o do P1 (banco na 34). Uma versão de destino mais antiga exige também todas as condições de retorno das etapas publicadas entre ela e esta, somadas:
    - par anterior ao P1 (banco na 33): também zero clientes sem telefone e zero com CPF/CNPJ (seção 3.6, migration 34);
    - par anterior ao caixa ou às permissões individuais, até o que está no piloto hoje (`8f71335`, banco na 28): também as contagens das seções 6.1 e 6.2 de `docs/plans/permissoes-individuais.md`, cada uma a partir da etapa em que passa a valer, e o ensaio da seção 5.5 de lá com a aplicação anterior sobre o banco migrado.
  - **Zero é necessário, não suficiente:** o ensaio do par de destino sobre uma cópia restaurada continua no roteiro de cada publicação.
  - **Retorno real é só trocar API e web** para o par de destino, com o banco como está. Nunca se usa `down` em ambiente real (piloto ou produção), nem se restaura backup antigo sobre ele: as colunas, os gatilhos e os valores de enum novos ficam no banco, e o par anterior os tolera.
  - **Consulta das contagens** (somente leitura): `SELECT (SELECT count(*) FROM sales WHERE kind = 'DIGITADA') AS digitadas, (SELECT count(*) FROM membership_permission_overrides WHERE permission::text = 'VENDAS_DIGITAR') AS permissoes;`
- **Venda em espera (etapa P5, 03/12/2026):** migrations próprias, só aditivas, depois das 35 e 36: a 37, `SaleDraftEnumValues1795392000000` (`VENDAS_ESPERA_OUTRAS` em `permission` e `SALE_DRAFT_DISCARDED` em `audit_action`, confirmada sozinha pelo 55P04), e a 38, `SaleDrafts1795478400000` (as três tabelas, os gatilhos e as constraints da seção 3.4). A API desta versão exige a 38. A API anterior funciona sobre o schema novo: não lê nem grava as tabelas novas, e a unificação dela também leva as esperas (gatilho). `pdv_available` continua para o P2.
  - **Retorno:** com zero linhas em `sale_drafts` e zero linhas `VENDAS_ESPERA_OUTRAS` em `membership_permission_overrides`, o par anterior (o do P4, banco na 36) lê tudo. Com qualquer uma acima de zero, só para frente: o par anterior não mostra as esperas (os carrinhos guardados se perderiam) e a API anterior não conhece o valor do enum. Auditorias `SALE_DRAFT_DISCARDED` já gravadas não impedem o retorno (o histórico só mostra o código cru). O `down` da 38 recusa nesses casos e só serve a bancos descartáveis; o da 37 não remove os valores do enum.
  - **Essas contagens são adicionais:** sozinhas, só liberam a volta ao par do P4. Um destino mais antigo exige também as condições do P4 (zero vendas `DIGITADA` e zero `VENDAS_DIGITAR`, acima) e as das etapas anteriores, somadas, com o ensaio do par de destino sobre uma cópia restaurada. Retorno real é só trocar API e web; nunca `down` nem backup antigo sobre o piloto.
  - **Consulta das contagens** (somente leitura): `SELECT (SELECT count(*) FROM sale_drafts) AS esperas, (SELECT count(*) FROM membership_permission_overrides WHERE permission::text = 'VENDAS_ESPERA_OUTRAS') AS permissoes;`
- **Disponível no PDV (07/12/2026):** a 39, `ProductPdvAvailability1795564800000`, só acrescenta `stock_products.pdv_available` com padrão `true`. A API desta versão exige a 39. A API anterior funciona sobre o schema novo, mas não conhece a marcação.
  - **Retorno:** com zero produtos com `pdv_available = false`, o par anterior (o do P5, banco na 38) se comporta igual. Com qualquer um, só para frente: o par anterior voltaria a mostrar e vender o produto retirado. O `down` recusa nesse caso e só serve a bancos descartáveis.
  - **Essa contagem é adicional:** sozinha, só libera a volta ao par do P5. Um destino mais antigo exige também as condições do P5, do P4 e das etapas anteriores (acima e nas seções 6.1 e 6.2 de `docs/plans/permissoes-individuais.md`), somadas, com o ensaio do par de destino sobre uma cópia restaurada. Retorno real é só trocar API e web; nunca `down` nem backup antigo sobre o piloto.
  - **Consulta da contagem** (somente leitura): `SELECT count(*) AS retirados FROM stock_products WHERE NOT pdv_available;`
- **Reenvio da espera (07/12/2026):** a 40, `SaleDraftRequests1795651200000`, só acrescenta `sale_draft_requests` e registra as esperas já guardadas. A API desta versão exige a 40.
  - **Retorno:** a tabela não acrescenta contagem. O par anterior (o de "Disponível no PDV", banco na 39) não a lê nem a grava e continua lendo tudo; volta só o limite do reenvio. Uma espera criada por ele ganha o registro quando esta versão a encerrar.
  - **Para destinos mais antigos,** continuam valendo, somadas, as condições de cada etapa entre o destino e esta versão: "Disponível no PDV" para voltar ao par do P5, mais as do P5 para o do P4, e assim por diante. Retorno real é só trocar API e web; nunca `down` nem backup antigo sobre o piloto.
- **Plano original da migration do PDV** (uma só, antes de cada etapa levar a própria; tudo abaixo já foi entregue nas migrations 33 e 35 a 39), separada das migrations do plano de permissões e só aditiva:
  - enum: VENDAS_DIGITAR e VENDAS_ESPERA_OUTRAS, numa migration própria;
  - `sales.kind`, `sale_items.kind`, as colunas que passam a aceitar NULL, os CHECKs e os gatilhos reescritos;
  - `sale_drafts` e `sale_draft_lines`;
  - `stock_products.pdv_available` e `sale_payments.tendered_cents`.
- **Ensaio:** igual ao de Vendas, com as janelas do par anterior. O par anterior precisa ler as vendas antigas sem mudança.
- **Retorno ao par anterior** somente com todas estas contagens em zero:

| Contagem | Por quê |
|---|---|
| vendas com `kind = 'DIGITADA'` | O web anterior valida `productId` como texto e quebra ao abrir a venda. |
| `sale_drafts` | O par anterior não mostra as esperas, e os carrinhos guardados se perderiam. |
| `stock_products` com `pdv_available = false` | A API anterior volta a vender o produto pausado. |
| `sale_payments` com `tendered_cents` preenchido | O par anterior não mostra entregue e troco. |
| linhas com VENDAS_DIGITAR ou VENDAS_ESPERA_OUTRAS | O par anterior não conhece esses valores. |

- Com qualquer contagem acima de zero, a publicação é só para frente. Nunca se usa `down` e nunca se restaura backup antigo sobre o piloto.

## 7. Etapas

| Etapa | Depende de |
|---|---|
| P1. Filtro por categoria e subcategoria, com busca | Nada; não usa permissão nova nem migration. |
| P2. Migration do PDV (seção 6), com ensaio | Dividida: cada etapa levou as próprias migrations (33 e 35 a 39). O ensaio continua pendente e passa para a preparação da publicação. |
| P3. Disponível no PDV e troco gravado | O troco veio com o caixa (migration 33, seção 3.5). Disponível no PDV mesclado no #175, com a migration 39 (seções 3.2 e 6). |
| P4. Venda digitada | A etapa 3 do plano de permissões (matriz nova) e o P1 (migration 34). Entregue antes do P2, com as migrations 35 e 36 (seção 6). |
| P5. Venda em espera | P4 (a espera digitada usa a venda digitada) e a etapa 4 do plano de permissões (nova autorização de preço na retomada). Entregue antes do P2, com as migrations 37 e 38 (seção 6). |

Cada etapa tem PR próprio, com spec das funções puras, `db-e2e` para gatilhos, travas e repetição (confirmação simultânea da mesma espera, venda digitada cancelada, produto pausado em carrinho antigo), `test/sales.e2e-spec.ts` para as rotas e a suíte de navegador de vendas.

## 8. Diferenças do protótipo

O protótipo não foi alterado.

- A lista de esperas não distingue as próprias, as de outras pessoas e a visão do dono.
- A retomada não lista as mudanças de preço e disponibilidade.
- A venda digitada aparece só com descrição e valor, sem cliente opcional e sem espera.
- Retomar tira a espera da lista e Esvaziar a perde. No produto, a espera continua guardada até a confirmação ou o descarte: na lista ela aparece como "Aberta aqui", guardar de novo atualiza a mesma espera e Esvaziar só limpa o carrinho.

## 9. Referência obrigatória para a próxima entrega (01/12/2026)

O formato definitivo do PDV é o protótipo `AgendaCloud-operacoes/prototipos/pdv-nova-venda/index.html`. A tela "Vendas" atual serve para validar as autorizações do PR #169 (etapa 4 do plano de permissões), mas não é o layout aprovado para a entrega do PDV. O redesenho não entra no #169: tem PR próprio.

O protótipo é referência visual e de navegação. Segurança, permissões e persistência seguem este plano e `docs/plans/permissoes-individuais.md`, porque algumas regras do HTML são simulações antigas (seção 8).

**Menu:**

- Grupo "PDV" no menu, no mesmo padrão do grupo "Estoque" (`src/lib/conta/navegacao.ts`), com os itens: Meu caixa, Balcão, Venda digitada, Histórico e Recebimentos.
- "A receber" (07/12/2026): logo depois de Vendas, para quem recebe, mesmo sem o Balcão e sem a consulta geral (seção 2.5 do plano de permissões). Reúne o que o protótipo mostra em "Recebimentos".
- "Caixas" só para o dono, com os caixas abertos e fechados (decisão do plano de permissões: nenhuma permissão concede essa consulta).
- Cada item só aparece com a permissão e o recurso correspondentes, como os demais itens do menu.

**Balcão no computador:**

- Catálogo à esquerda e carrinho à direita, com rolagens independentes.
- Cliente, total e confirmação sempre acessíveis no painel do carrinho, sem depender da rolagem do catálogo.
- Categorias e subcategorias do estabelecimento para encontrar produtos (seção 3.1). Trocar de categoria preserva o carrinho.

**Balcão no celular:**

- Vistas Catálogo e Carrinho, com um resumo do carrinho que abre a vista Carrinho, conforme o protótipo.

**Regras que valem na tela:**

- Cliente opcional, venda em espera (seção 3.4) e disponibilidade do produto no PDV (seção 3.2), conforme as decisões da seção 1.
- Caixa e venda digitada precisam funcionar de verdade no servidor (seção 3.3 e seção 4 do plano de permissões). Não basta entregar os menus nem copiar as simulações do HTML.

**Visual:**

- Preservar a identidade visual e os quatro temas do sistema; o tema continua só trocando a paleta (`src/app/globals.css`, guarda `src/lib/aparencia/layout-independente-do-tema.test.ts`).
- A barra de controles "PROTÓTIPO" do HTML não entra no produto.

## 10. Estado e retomada

**Avisos do preço de venda publicados em 09/12/2026, só no web:** com autorização do responsável, o #184 foi mesclado como `268056b` e publicado só no web (`dep-dcck1qflot8c73d66nu0`, no ar às 11:55 UTC). A API seguiu em `776aece` (`dep-dcc5kkk9v7es73fa4lgg`), o banco seguiu com 40 migrations e o Auto-Deploy continuou desligado nos dois serviços. Antes do deploy, as versões no ar eram as do relatório: web `96d2ef3`, API `776aece`. Em relação ao web anterior, o que muda na tela são só os três textos; `configuracoes/caixa/page.tsx` mudou só em comentários. O código da API na candidata é idêntico ao de `776aece`, e o CI do #184 rodou todas as suítes de navegador contra ele. Conferência sem login e sem gravar dados: página inicial e `/login` 200, `/health` 200 direto e pelo proxy do web, os três textos novos nos pacotes servidos e os antigos ausentes, sem erro nos logs do web e da API depois do deploy (a API só reiniciou por inatividade, no mesmo deploy). Nenhuma ativação, permissão, preço ou caixa foi alterado. Retorno, se preciso: web de volta a `96d2ef3`, sem tocar na API nem no banco. Conferência com login, no mesmo dia: o responsável confirmou que os textos estão corretos.

**Avisos sobre o preço de venda (08/12/2026, branch `fix/pdv-aviso-preco-de-venda`, só web, sem migration):** no primeiro uso do Balcão no piloto, produtos com saldo não apareciam porque não tinham preço de venda. A regra está certa (seção 1), mas as telas não a diziam: o Balcão vazio citava só a finalidade, a busca dizia só que não achou, e a ajuda do campo no cadastro ainda descrevia a regra anterior a 02/12 ("só quem pode alterar o preço vende"). Os três textos agora dizem que, sem preço, o produto fica só no Estoque. O catálogo, a API e os dados não mudam. Teste: etapa 0 de `tests/browser/pdv-disponivel-flow.spec.ts`. Próximo passo: revisão e, depois do merge, publicação só do web quando o responsável decidir.

Atualizado em 08/12/2026.

**Publicado em 08/12/2026:** API e web em `96d2ef3` (merge do #181), banco com 40 migrations e ativação do caixa desligada. Par anterior: `8f71335`. Evidências, condições de retorno e como voltar: `docs/runbooks/publicacao-permissoes-pdv.md`, seções 5, 6 e 8. **Próximo passo:** o responsável confere as telas com login (etapa 8 do roteiro) e decide quando encerrar a janela de retorno. A liberação do caixa vem depois, separada (seção 7 do roteiro).

**Aprovação do responsável (07/12/2026), nestas palavras:** "Testei as demonstrações de Disponível no PDV e A receber, e deu tudo certo." O registro é só esse. Os cenários dos testes automáticos não são atribuídos a ele, e a validação não incluiu o #178, que entrou pela revisão do código e pelos testes automáticos.

**Merges desta rodada**, todos com commit de merge, branch preservada e Auto-Deploy desligado na API e no web, conferido no Render antes de cada um:

| PR | Head | Merge na integração | CI no head, sobre a base atualizada |
|---|---|---|---|
| #175 Disponível no PDV | `20867e0523fe7490d7c8d03770a6ad3f422291a0` | `18d2ffa33d063759e8aef736456e396e06aa11df` | 47808528270 e 47808528177 (a base não tinha mudado) |
| #176 Reenvio da espera | `1aecede6ffc4c32b3f70b56f6a294377935da16f` | `e69d98ba7d24c1c1bc445b7f363541194e0c325b` | 47838031447 e 47838031299 |
| #177 Tela "A receber" | `b45afc240ac4793aac5d8514ea4ca51f2ed64731` | `f69c8618b02ba921059fe9949bf81c5defdd037e` | 47843351122 e 47843351046 |
| #178 Remover acesso | `9d1650b9daecaeeeb699686ee9d890decb07058e` | `93717b2c8421c907624880b0cdbb04fee7f6dee5` | 47847209706 e 47847209814 |

- Em cada par, o primeiro run é `test-frontend-auth` e o segundo, `test-migration-lote6b2`.
- Do #176 em diante, cada PR foi fechado e reaberto depois do merge anterior, para o CI rodar sobre a base nova sem mudar o head. Antes disso, o diff contra a integração foi comparado com o diff próprio revisado: idêntico, sem alteração repetida dos PRs anteriores.
- **Revisão final:** nenhum defeito encontrado e nenhuma mudança de código nesta rodada, então as baterias locais não foram repetidas. No #178 foram conferidas as recusas pelo dono e pelo portal, a suspensão com a sessão aberta, a preservação de esperas, caixas e autoria, a corrida com uma espera em gravação e a retirada da opção inválida do portal.

**Migrations, estado consolidado:** a integração exige 40 (`required-migrations.ts`). O piloto está na 28, pelo último registro de publicação (26/11/2026); o banco dele não foi consultado nesta rodada. Faltam 12 no piloto, e nenhuma foi aplicada em banco real:

| Migrations | O que trazem | PR |
|---|---|---|
| 29 e 30 | Valores novos de permissão; modelo de acesso e cargo | #165 |
| 31 | Autorização pontual | #169 |
| 32 e 33 | Caixa e valor entregue | #171 |
| 34 | Cliente sem telefone e com CPF ou CNPJ | #172 |
| 35 e 36 | Venda digitada | #173 |
| 37 e 38 | Venda em espera | #174 |
| 39 | Disponível no PDV | #175 |
| 40 | Pedidos de "Guardar em espera" | #176 |

O #177 e o #178 não têm migration. As condições de retorno de cada etapa estão na seção 6 e nas seções 6.1 e 6.2 do plano de permissões, e se somam conforme a versão de destino. As delegações das comissões (#180) e da Visão geral (#181) também não têm migration, mas cada uma acrescenta uma contagem: `docs/plans/delegacoes-administrativas.md`, seções 4.2 e 4.4.

**P5 mesclado:** palavras do responsável, em 07/12/2026: "Testei a demonstração da venda em espera e deu certo." O registro é só esse; os cenários dos testes automáticos abaixo não são atribuídos ao teste manual. O #174 entrou na integração como `7602281` (merge commit em 07/12/2026, branch `feat/venda-em-espera` preservada), no head `dca8163b870928a16f31d9ce8c757af5cdc9f38c`, com o CI verde nele: `test-frontend-auth` (run 47803962708) e `test-migration-lote6b2` (run 47803962705). Auto-Deploy desligado na API e no web, conferido no Render antes do merge. Nada publicado: o piloto segue no par `8f71335`, banco na 28.

**Disponível no PDV (mesclado, #175; branch `feat/pdv-disponivel`, worktree `C:\wt\pdv-disponivel`, base `integration/nestjs-typeorm-frontend` em `7602281`; migration 39, seções 3.2 e 6):**

- **Feito:** API, filtro único do catálogo, recusa na confirmação, aviso na retomada da espera, menu e etiqueta no Estoque, e documentação.
- **Testes executados em 07/12/2026** (cluster PostgreSQL 18 descartável com TLS e locale C, bancos novos migrados até a 39):
  - backend: `npm run test` (2.558), `test:e2e` (229), `typecheck`, `lint` e `tsc -p tsconfig.build.json` limpos;
  - db-e2e novo `test/pdv-disponivel.db-e2e-spec.ts` (9): catálogo, busca, categorias, subcategorias e contagens; preço ainda exigido; permissão e isolamento; repetição, auditoria e arquivado; carrinho; espera; vendas antigas; retirada em andamento no momento da confirmação; migration e `down`;
  - `test:db-e2e` completo num banco novo: 682 aprovados e 1 pulado (62 arquivos aprovados e 1 pulado);
  - web: `npm run test` (1.413), `lint`, `lint:types`, `next typegen` + `tsc` e `build` limpos;
  - navegador, cada suíte em invocação própria: `pdv-disponivel` (nova, passo próprio no CI), `balcao` (2), `venda-espera` e `estoque`, todas verdes;
  - `test:migration-e2e` não roda neste Windows: vale o CI (`test-migration-lote6b2.yml`).
- **Versão local de teste:** `%USERPROFILE%\AgendaCloud-operacoes\teste-pdv-disponivel` (`iniciar.ps1`, `parar.ps1`, `LEIA-ME.txt` com o roteiro curto, fora do repositório). Cópia dos dados de `teste-venda-espera` (que não mudou e segue na 38), migrada até a 39 num PostgreSQL próprio na porta 55457. Portas 3000 e 3001, uma versão local por vez.
- **Só neste computador:** as versões locais de teste e as worktrees.

**Reenvio de "Guardar em espera" (mesclado, #176; branch `fix/espera-reenvio`, worktree `C:\wt\espera-reenvio`, empilhado sobre `feat/pdv-disponivel` em `20867e0`; migration 40, seções 3.4 e 6):**

- **Feito:** registro do pedido, resposta `ESPERA_ENCERRADA`, tela com "Guardar em nova espera" e documentação.
- **Testes executados em 07/12/2026** (PostgreSQL descartável com TLS, bancos novos migrados até a 40):
  - db-e2e novo `test/sale-draft-resend.db-e2e-spec.ts` (11): concluída, descartada e digitada; outra chave; alterada e ainda guardada; atualização reenviada; reenvio junto com o descarte ou a conclusão; pedido original ainda em andamento; sem permissão; migration; remoção do acesso. No código anterior, 8 falham;
  - `test:db-e2e` completo num banco novo: 694 aprovados e 1 pulado (63 arquivos aprovados e 1 pulado);
  - backend: `npm run test` (2.558), `test:e2e` (229), `typecheck` e `lint` limpos;
  - web: `npm run test` (1.416), `lint`, `lint:types`, `tsc` e `build` limpos;
  - navegador: `venda-espera` (passo novo: resposta perdida, descarte por outra pessoa e reenvio) e `balcao`, verdes;
  - `test:migration-e2e` não roda neste Windows: vale o CI (`test-migration-lote6b2.yml`).

**Tela "A receber" (mesclada, #177; branch `feat/a-receber`, worktree `C:\wt\a-receber`, empilhado sobre `fix/espera-reenvio`; sem migration; regras na seção 2.5 do plano de permissões):**

- **Feito:** lista com busca, recebimento na linha, detalhe limitado, recebimentos próprios, menu e rotas, identificador na venda concluída e no detalhe, e documentação.
- **Testes executados em 07/12/2026** (PostgreSQL descartável com TLS, banco na 40):
  - db-e2e `vendas-receber-cancelar-postgres` (busca sem acento, `receivable` e recorte do detalhe), `typed-sale` e `autorizacao-pontual-postgres`: 38 aprovados;
  - backend: `npm run test` (2.558), `test:e2e` (229), `typecheck` e `lint` limpos;
  - web: `npm run test` (1.422), `lint`, `lint:types`, `tsc` e `build` limpos;
  - navegador: suíte nova `a-receber` (passo próprio no CI), com uma funcionária que só recebe vendas de outras pessoas: menu e endereços fechados, lista sem contato do cliente, busca, detalhe limitado, resposta perdida, outra pessoa recebendo antes, estorno e caixa. Também as suítes cujo menu mudou (`vendas`, `venda-digitada`, `equipe-individual`, `caixa` e `layout-por-tema`);
  - `test:db-e2e` completo: vale o CI do PR.
- **Versão local de teste dos PRs #176 e #177:** `%USERPROFILE%\AgendaCloud-operacoes\teste-a-receber` (`iniciar.ps1`, `parar.ps1`, `LEIA-ME.txt` com o roteiro, fora do repositório), em `http://127.0.0.1:3200/login`. Cópia dos dados de `teste-pdv-disponivel` (que não mudou), migrada até a 40 num PostgreSQL próprio na porta 55458. Usa as portas 3200 e 3201 e roda junto com a do #175.

**Remover acesso com espera ou histórico de caixa (mesclado, #178; branch `fix/remover-acesso-com-historico`, worktree `C:\wt\remover-acesso`, empilhado sobre `feat/a-receber` em `b45afc2`; sem migration; regras em `docs/plans/equipe-acessos-e-plano.md`, "Remover ou suspender"):**

- **Defeito confirmado antes da correção** (banco descartável na 40): a remoção pelo dono e pelo portal terminava em erro 500, com a recusa 23001 do banco, para quem guardou uma espera, para quem só alterou a de outra pessoa, para quem teve caixa e para quem só autorizou uma sangria. Nada era apagado.
- **Feito:** recusas `ACESSO_COM_ESPERAS` e `ACESSO_COM_HISTORICO` nas duas remoções, janela da Equipe com a suspensão e o atalho das esperas, e documentação.
- **Retorno:** não grava dado novo nem acrescenta condição.
- **Testes executados em 07/12/2026:**
  - db-e2e novo `test/remover-acesso-postgres.db-e2e-spec.ts` (11): espera guardada e só alterada, histórico de caixa, autorização de sangria, dono sem alcance, portal, corrida, suspensão com a sessão em uso, isolamento e a lista de chaves do banco. No código anterior, 8 falham;
  - `test:db-e2e` completo num banco novo: 705 aprovados e 1 pulado;
  - backend: `npm run test` (2.565; a lista de consumidores das políticas reprovou na primeira rodada, foi atualizada e o arquivo rodou de novo), `test:e2e` (229), `typecheck` e `lint` limpos;
  - web: `npm run test` (1.426), `lint`, `lint:types`, `tsc` e `build` limpos;
  - navegador: suíte nova `remover-acesso` (passo próprio no CI), `equipe-acessos`, `equipe-individual` e `portal-contas-e-acessos`.

**Situação do escopo de permissões e PDV, conferida no código em 07/12/2026.** A lista anterior dava como faltantes a ativação do caixa e os recebimentos da Agenda nele. Estava errada: os dois entraram no #171.

1. **Implementado na integração, sem publicar:**
   - permissões individuais, três níveis e autorização pontual (#154 a #169);
   - caixa por pessoa, "Meu caixa" e "Caixas" do dono (#171);
   - **ativação e desativação do controle de caixa por estabelecimento**, opcional e só pelo dono, com a escolha por pessoa (`cash/cash-activation.service.ts`, `/conta/configuracoes/caixa`);
   - **recebimentos e estornos da Agenda no caixa**, com totais separados dos de vendas (`payments/payments.service.ts`; caso "Agenda no caixa" de `test/caixa-postgres.db-e2e-spec.ts`);
   - valor entregue e troco, só com o controle de caixa ativo;
   - Balcão, venda digitada e venda em espera (#172 a #174);
   - Disponível no PDV (#175), reenvio da espera (#176), tela "A receber" (#177) e recusa ao remover acesso (#178);
   - delegação das comissões de todos, consultar e configurar em separado (#180; `docs/plans/delegacoes-administrativas.md`, seção 4.1).
2. **Também mesclada (#181):** delegação da Visão geral, com cada indicador só para quem já consulta os dados dele (`docs/plans/delegacoes-administrativas.md`, seção 4.3). Sem migration.
3. **Estava pronto e bloqueado, já publicado:**
   - ~~a publicação de todo o lote~~: feita em 08/12/2026 (`docs/runbooks/publicacao-permissoes-pdv.md`, seção 8);
   - ~~a ativação do caixa para todos com Vendas~~: publicada em 08/12/2026, só na API, em `776aece` (#187; `docs/runbooks/liberacao-caixa-pelo-adicional.md`, seção 4).
4. **Aprovado e ainda sem código:** delegação de gestão da equipe, com permissão própria e as travas da seção 7 do plano de permissões (escolha 2). Hoje só o dono tem (`NOT_YET_AVAILABLE` em `team/individual-team-access.ts`). Plano e decisões que faltam: `docs/plans/delegacoes-administrativas.md`. A delegação de configurações está aprovada em princípio, mas depende da decisão do grupo 6.
5. **Adiado de comum acordo:**
   - pagamento parcial ou dividido, expiração automática de esperas, reserva de estoque, limite de valor na venda digitada e ordem manual de categorias (seção 5);
   - número sequencial da venda (decisão de 30/11/2026): a busca usa o identificador;
   - aceitar entregue e troco sem caixa: só depois de encerrada a janela de retorno (pede uma mudança pequena no código, porque hoje a API recusa com `ENTREGUE_SO_COM_CAIXA`).
6. **Em aberto, sem aprovação:**
   - quais configurações podem ser delegadas, e com quantas permissões (dados do estabelecimento, horários, agendamento online, avisos; o que existe hoje de cada uma está na seção 3 de `docs/plans/delegacoes-administrativas.md`). Ativar o caixa, plano, contratação e titularidade ficam fora em qualquer opção;
   - restringir o dono pelo portal em cada código novo (os quatro de estoque, `VENDAS_RECEBER_OUTRAS` e `VENDAS_ESPERA_OUTRAS`). Nenhuma decisão pediu isso; a lista anterior o dava como aprovado. Nos de estoque e em `VENDAS_RECEBER_OUTRAS`, o dono já é barrado pelas ações equivalentes de antes. Para `VENDAS_ESPERA_OUTRAS` não há restrição equivalente: bloquear "Registrar vendas" impede o dono de vender, não só de mexer nas esperas de outras pessoas;
   - ~~o gatilho que torna o caixa obrigatório no banco~~: decidido em 09/12/2026 (opção 1). Receber uma venda pelo PDV passa a exigir o caixa aberto de quem recebe, em todo estabelecimento; registrar continua sem caixa, e desligar o controle não libera receber sem caixa. Diretrizes D1 a D5 aprovadas no mesmo dia (com PDV, o controle não desliga depois da transição; estorno também exige caixa; Agenda sem mudança; proteção no banco). Plano e transição: `docs/plans/caixa-obrigatorio-no-pdv.md`;
   - o fim do modelo LEGADO: depende de o responsável decidir converter as pessoas restantes. Nenhuma migration converte sozinha.

**Opção inválida retirada do portal (07/12/2026, decisão do responsável, no #178):** a ficha do dono oferecia "Bloquear: Retomar esperas de outras pessoas" (desde o #174), mas a API não aceita `VENDAS_ESPERA_OUTRAS` nessa gravação (`EFFECTIVE_TENANT_PERMISSIONS`). Reproduzido pela tela, com API e banco descartável: 400, e nada gravado, nem as restrições válidas marcadas junto.

- **Correção:** a opção saiu de `PERMISSOES_ESTABELECIMENTO` (`src/lib/administracao/rotulos.ts`). A API não mudou, e a permissão continua em Equipe e acessos. `rotulos.test.ts` reprova qualquer opção do portal que a API não aceite.
- **Ajuste já gravado:** a aplicação nunca conseguiu gravar esse `DENIED` num dono; só existiria por SQL direto. Se existir, não tem efeito nas rotas (o dono só é barrado por `VENDAS_REGISTRAR`), aparece na ficha em "Ajustes antigos sem efeito nas rotas" e é mantido quando outras restrições são salvas. O portal não o remove. O banco do piloto não foi consultado.
- **Comissões:** a API aceita restringir `COMISSOES_VISUALIZAR` e `COMISSOES_GERENCIAR`, que o portal nunca ofereceu. Um ajuste desses já gravado tem efeito e é mantido ao salvar, mas não aparece como opção marcada: só no acesso efetivo. Nada mudou nisso.

**Próximo passo:** as decisões da seção 3 de `docs/plans/delegacoes-administrativas.md`, antes de começar a da equipe ou a das configurações. A preparação da publicação (grupo 3) é independente e depende de autorização para o backup novo.

(Registro do P5, de 03 a 07/12/2026.)

**P4 mesclado:** validação do responsável, nestas palavras: "Testei a demonstração da venda digitada e deu certo." O #173 entrou na integração como `e52ec29` (merge commit em 03/12/2026, 14:12 UTC, branch `feat/venda-digitada` preservada), no head aprovado `aebd99ccda19833aa598c5ebbb58081f409c51fb`, com o CI verde nele: `test-frontend-auth` (run 47118225514) e `test-migration-lote6b2` (run 47118225533). Auto-Deploy desligado na API e no web, conferido no Render antes do merge. Nada publicado: o piloto segue no par `8f71335`, banco na 28.

**Etapa P5, venda em espera (branch `feat/venda-em-espera`, PR #174, worktree `C:\wt\venda-espera`, base `integration/nestjs-typeorm-frontend` em `e52ec29`; migrations 37 e 38, seções 3.4 e 6):**

- **Feito:** API (rotas `sales/drafts`, `canHandleSaleDraft`, `VENDAS_ESPERA_OUTRAS` só individual na matriz, consumo da espera na venda e na venda digitada com versão, repetição pela chave, auditoria do descarte), tela (barra e lista no Balcão e na Venda digitada, computador e celular, "Guardar atual e retomar", faixa da retomada com as mudanças, "Abrir a versão atual" no 409, atalho no Meu caixa) e documentação (seções 3.4, 6, 7 e 8; mapa técnico). Pagamento parcial ou dividido continua fora (seção 5).
- **Testes executados em 03/12/2026** (cluster PostgreSQL 18 descartável com TLS, bancos novos migrados até a 38):
  - backend: `npm run test` (2.555), `test:e2e` (229, com as rotas e o corpo estrito da espera e o `draft` nas duas vendas), `typecheck`, `lint` e `tsc -p tsconfig.build.json` limpos;
  - db-e2e novo `test/sale-drafts.db-e2e-spec.ts` (16): guardar sem venda, item, movimento de estoque, saldo, recebimento nem caixa; repetição, inclusive em paralelo, e `CHAVE_REUTILIZADA`; espera digitada só com `VENDAS_DIGITAR`; alcance (próprias, dono, `VENDAS_ESPERA_OUTRAS` no INDIVIDUAL, recepcionista LEGADO só as próprias mesmo com a linha gravada, revogação imediata); retomar com preço alterado, produto indisponível, saldo insuficiente e preço digitado descartado ou pedindo autorização nova (a confirmação sem ela é 403 sem efeito); atualizar com versão, reenvio, corrida entre duas atualizações; confirmar com versão errada, recusa por saldo mantendo a espera, sucesso apagando espera e linhas, `fromDraft` na auditoria, reenvio pela chave e outra chave em 404; confirmação digitada só pela rota dela; três confirmações simultâneas gravam uma venda; descarte auditado; caixa ativo sem movimento; isolamento entre estabelecimentos; recurso desligado; unificação de clientes pelo serviço real; gatilhos;
  - `test:db-e2e` completo num banco novo: 671 aprovados e 1 pulado (61 arquivos aprovados e 1 pulado), com as listas de migrations em 38, a matriz de isolamento com as cinco rotas novas e a recepcionista LEGADO;
  - web: `npm run test` (1.410, com `src/lib/vendas/espera.test.ts` e `src/lib/api/esperas-api.test.ts`), `lint`, `lint:types`, `next typegen` + `tsc` e `build` limpos;
  - `test:migration-e2e` não roda neste Windows; o CI do primeiro head (`c67bf0a`) reprovou só a contagem de tabelas do baseline (70, agora 73 com as três tabelas da espera), corrigida e conferida num banco migrado até a 38;
  - navegador: suíte nova `venda-espera` (passo próprio no CI). Não rodou neste computador: as portas 3000 e 3001 estavam com a versão local da venda digitada, que não foi encerrada; a execução que vale é a do CI do PR. Ela pegou dois defeitos, corrigidos: o passo 6 clicava em "Cabelo" com o catálogo já dentro dessa categoria; e a espera digitada retomada pela lista do Balcão abria a Venda digitada vazia, porque a tela nova renderiza antes de o Next trocar o endereço e lia `?espera=` cedo demais. Agora o endereço é lido no efeito de montagem e limpo com `router.replace`, como o atalho de Agendamentos;
  - CI no head `2f97cb5f941020a5e4c715757dc0f4c93f8081b4`: as duas execuções verdes (47168348866, com `venda-espera` e `venda-digitada`; 47168348773, migration). Uma execução anterior da migration falhou por instabilidade do runner ("database system is shutting down") e passou ao ser repetida.
- **Revisão final (07/12/2026):** conferidos o alcance (próprias e de outras pessoas), a versão na atualização e no descarte, a confirmação única, a ausência de efeito em estoque e caixa, preço e permissão relidos na confirmação, a autorização pontual (nunca gravada na espera), a retomada da digitada pela lista do Balcão, as migrations 37 e 38 e o retorno (seção 6). Um defeito corrigido: a lista cortava em 500 esperas do estabelecimento antes de aplicar o alcance, então muitas esperas de outras pessoas podiam esconder as próprias, e a recém-guardada podia não aparecer. Agora o limite conta só o que a pessoa alcança e, passando dele, ficam as mais novas (`SaleDraftsService.list`; caso novo em `test/sale-drafts.db-e2e-spec.ts`, que com `typed-sale` deu 26 aprovados num banco novo na 38; `typecheck` e `lint` limpos).
- **Limite conhecido na época, corrigido pela migration 40 (seção 3.4):** a chave de "Guardar em espera" vive na própria espera. Se a resposta se perde, outra pessoa conclui ou descarta essa espera e só então a primeira toca "Guardar de novo", nasce outra espera com o mesmo conteúdo. Não é venda nem mexe em estoque ou caixa, e aparece na lista para descarte.
- **Só neste computador:** a versão local de teste da espera e as anteriores (`teste-venda-digitada` continua como estava).

(Registro anterior, de 03/12/2026, fim do dia.)

**P1 mesclado:** o #172 entrou na integração como `7d78cc7` (merge commit, branch `feat/pdv-balcao` preservada) depois da revisão final e do CI verde no head `5c6aa83736adc1b74abf30dd44ef582bd0b0d224`: `test-frontend-auth` (run 46954238059) e `test-migration-lote6b2` (run 46954238545). Entre `ef64007` e `5c6aa83` só mudou a recusa `PRINCIPAL_SEM_TELEFONE` na unificação (seção 3.6). Auto-Deploy desligado na API e no web, conferido no Render antes do merge. Nada publicado: o piloto segue no par `8f71335`, banco na 28.

**Etapa P4, venda digitada (PR #173, branch `feat/venda-digitada`, base `integration/nestjs-typeorm-frontend` desde 03/12/2026; migrations 35 e 36, seção 6):**

- **Feito:** API (`POST sales/typed`, `canTypeSales`, área da sessão, restrição do portal, matriz individual com dependência em `VENDAS_REGISTRAR`), leitores com `kind` e `productId` nulo, tela `/conta/venda-digitada`, menu PDV, Vendas, detalhe, compras do cliente e cancelamento sem estoque (seção 3.3). Nada de espera nem de comissão.
- **Base:** reapontado para a integração depois do merge do #172, sem conflito (a integração é o merge do head do P1, que já era base deste PR). O diff ficou só com os 6 commits da venda digitada, em 70 arquivos.
- **Revisão de ponta a ponta (03/12/2026):** sem pendência de código. O roteiro de retorno da seção 6 deixa explícito que as contagens de `DIGITADA` e `VENDAS_DIGITAR` se somam às das etapas anteriores e que nunca se usa `down` em ambiente real.
- **Levantamento de gerentes:** depois de `test/typed-sale.db-e2e-spec.ts`, num banco novo, nenhum estabelecimento entra no levantamento de `pilot-team-manager-check`: zero com gerente ativo e zero acima do limite. Os vínculos do spec voltam a LEGADO como recepcionista, e a suíte de navegador `venda-digitada` só cria o dono. Rodado duas vezes seguidas, o teste corrigido deixa só os próprios gerentes suspensos.
- **Falta:** a validação visual do responsável. O merge só acontece depois dela.
- **Testes executados em 03/12/2026** (cluster PostgreSQL 18 descartável com TLS e locale C, bancos novos migrados até a 36):
  - backend: `npm run test` (2.552), `test:e2e` (227), `typecheck`, `lint` e `tsc -p tsconfig.build.json` limpos;
  - db-e2e novo `test/typed-sale.db-e2e-spec.ts` (9): registro com uma linha e sem movimento, cliente e descrição, cliente de outro estabelecimento, repetição em paralelo com a mesma chave (uma venda) e `CHAVE_REUTILIZADA` entre os tipos, permissões (LEGADO e INDIVIDUAL, restrição do portal, sem o recurso), histórico, "A receber", detalhe limitado e compras, receber, estornar e cancelar sem mexer no estoque, isolamento, caixa ativo (venda no caixa aberto, entregue e troco, resumo do caixa) e os gatilhos (tipo da linha, colunas por tipo, consistência, baixa de estoque ligada a venda digitada, transição);
  - `test:db-e2e` completo: 654 aprovados e 1 pulado num banco novo; o mesmo resultado no banco das suítes de navegador, rodado depois delas;
  - CI do primeiro head (`b3ef9d1`): só `pilot-team-manager-check` falhou na segunda passada. O levantamento lista no máximo 50 estabelecimentos por data de criação; com o resíduo das 38 suítes de navegador, o estabelecimento recém-criado do teste ficava fora da lista. O teste agora cria o seu com data antiga e suspende os próprios gerentes no fim. Reproduzido num banco descartável com 60 estabelecimentos com gerente: a versão anterior falha com o mesmo erro e a nova passa;
  - web: `npm run test` (1.387), `lint`, `lint:types`, `next typegen` + `tsc` e `build` limpos;
  - navegador, cada suíte em invocação própria: `venda-digitada` (nova, passo próprio no CI), `vendas` (4), `balcao` (2), `autorizacao`, `equipe-individual`, `layout-temas`, `services` (7) e `caixa`, todas verdes.
- **Versão local de teste:** `%USERPROFILE%\AgendaCloud-operacoes\teste-venda-digitada` (`iniciar.ps1`, `parar.ps1`, `LEIA-ME.txt`, `semear-venda-digitada.mjs`, `capturar-venda-digitada.mjs`, capturas `capturas/vd-*.png`, fora do repositório). Cópia dos dados de `teste-pdv-balcao` (que não mudou e segue na 34), migrada até a 36 num PostgreSQL próprio na porta 55455, com backup anterior em `pg/`. Ana (cargo "Caixa") ganhou a venda digitada; Bruno não tem. Três vendas digitadas a receber. Portas 3000 e 3001, uma versão local por vez.
- **Só neste computador:** as duas versões locais e as capturas.
- **Próximo passo:** validação visual do #173 pelo responsável, na versão local de teste; depois, o merge com CI verde no head final. Antes de publicar: roteiro com as contagens da seção 6, somadas às das etapas anteriores ainda não publicadas (29 a 34), e o ensaio do par anterior. Depois, P2/P3 (disponível no PDV) e P5 (espera, não iniciada).

(Registro anterior, de 02/12/2026.)

**Etapa P1, Balcão no formato do protótipo (PR próprio, branch `feat/pdv-balcao`, base `e445bef`; uma migration de clientes, a 34, seção 3.6):**

- **API:** o catálogo aceita `categoryId`, `subcategoryId` e `withoutSubcategory=true` (subcategoria só junto da categoria, nunca as duas escolhas juntas; 400 fora disso) e devolve o caminho de cada produto (`category`, `subcategory`). Rota nova `GET sales/catalog/categories`: só categorias e subcategorias com produto visível, na mesma regra e com a mesma permissão do catálogo, em ordem alfabética, com as contagens e os produtos sem subcategoria.
- **Tela `/conta/balcao`** (área `VENDAS_NOVA`), a única que inicia uma venda de produtos. A aba "Nova venda" saiu de Vendas; o endereço antigo `?aba=nova` leva ao Balcão. Vendas fica com Minhas operações, Vendas e Recebimentos de vendas, e um atalho "Ir ao Balcão".
  - **Computador:** catálogo à esquerda e carrinho à direita, cada um com a própria rolagem; cliente, total e confirmação ficam fixos no rodapé do carrinho. A página não rola.
  - **Navegação:** categorias; na categoria com subcategorias, as subcategorias, "Sem subcategoria" (só quando há produto sem subcategoria) e "Todos de X"; categoria sem subcategorias vai direto aos produtos. Voltar, trilha e busca nunca mexem no carrinho, e cada nível guarda a própria rolagem. A busca vale em todas as categorias, mostra o caminho de cada produto e, ao ser limpa, volta onde a pessoa estava.
  - **Produto sem categoria:** não existe no estoque (`stock_products.category_id NOT NULL`). Produto sem subcategoria aparece na categoria, em "Sem subcategoria" e em "Todos de X". Categoria ou subcategoria arquivada não aparece (regra do catálogo).
  - **Carrinho:** linhas compactas (nome legível em até duas linhas, total da linha, preço, quantidade e remover). Tocar de novo num produto soma uma unidade nas unidades inteiras; em peso e volume a quantidade é digitada. O preço só é editável por quem pode alterar o preço, direto ou com autorização. Produto sem preço de venda não aparece no Balcão (seção 1).
  - **Cliente opcional:** "Sem cliente" com "Vincular cliente"; a busca limitada e a escolha por toque. Com a busca aberta e nada tocado, a venda não confirma; "Cancelar" volta a "Sem cliente". Quem pode cadastrar clientes tem o cadastro rápido (seção 3.6).
  - **Celular:** vistas Catálogo e Carrinho, as duas montadas (categoria, busca, rolagem e foco sobrevivem à troca). O resumo do carrinho fica logo acima da barra de áreas, medida na tela, e abre a vista Carrinho.
  - **Regras preservadas:** subtotal parcial quando uma linha não fecha (preço ou quantidade inválidos; a confirmação fica bloqueada); saldo, preço e cliente conferidos pelo servidor; autorização pontual do preço; envio idempotente ("Enviar de novo" repete a mesma chave); recebimento à parte depois da venda ("Receber agora"), com o caixa quando o controle está ativo.
- **Menu:** o grupo PDV na ordem do protótipo: Meu caixa, Balcão, Vendas e, só para o dono, Caixas. A recepção começa no Balcão quando tem a nova venda.
- **Não entra no P1 e não aparece na tela:** venda digitada, espera e "Disponível no PDV" (P2 a P5, com a migration do PDV). "Histórico" e "Recebimentos" do protótipo continuam como abas de Vendas.
- **Busca sem maiúsculas nem acentos** (correção da revisão do PR): "óleo", "Óleo", "OLEO" e "oleo" acham "Óleo". O `ILIKE` anterior dependia do locale do banco: com ctype C, `lower('Ó')` continua "Ó" e "óleo" não achava "Óleo". A busca do catálogo (`SalesService.catalog`) compara os dois lados pela função imutável do banco `consumer_name_key` (migration ConsumerIdentity, já aplicada no piloto: sem acento por `translate`, minúsculas e espaços repetidos colapsados), pela condição única `nomeContemSemAcento` em `stock/stock-common.ts`. Continua no servidor, com os mesmos filtros, o cursor, `tenant_id` e o catálogo autorizado; curingas digitados (`%`, `_`) continuam literais. Sem migration e sem índice novo: a consulta já percorria os produtos do estabelecimento (`ILIKE '%termo%'` não usa índice).
  - Depois (ajustes do teste visual): as buscas de cliente também passaram à mesma condição, movida para `common/busca-sem-acento.ts` (seção 3.6). Fora: a lista do Estoque (`StockProductsService.list`) segue com `ILIKE`. A ordem alfabética (`lower(p.name)`) num banco com collation C põe nomes com inicial acentuada ("Água") depois do Z; a busca não depende disso.
- **Ajustes do teste visual (02/12/2026):**
  - **Cartões:** a área do catálogo ganhou o fundo `paper-muted` e os cartões de categoria, subcategoria e produto ficaram na superfície `card`, com borda `border-control`, sombra suave (onde o tema tem) e espaçamento único; nome e preço em hierarquia (nome 15 px seminegrito, preço maior em negrito, unidade e disponibilidade discretas). Hover pela borda de acento, foco pelo teclado com contorno no cartão (`has-[button:focus-visible]`), produto já no carrinho com borda e fundo de acento discretos e "No carrinho" no celular. Só tokens, só nos componentes do Balcão: os temas continuam trocando só a paleta e as outras telas não mudam.
  - **Cartões azul-claro (prévia aprovada pelo responsável em 02/12/2026, substitui o fundo `paper-muted` acima):** fundo do catálogo de volta ao de antes (branco nos temas claros, escuro no escuro). Cartões de categoria, subcategoria e produto em azul-claro, derivado do botão "Confirmar venda" do tema Azul e branco (#2563eb): fundo #DFE9FF, borda #B9CEF8, texto escuro e sombra discreta; hover com fundo e borda um pouco mais intensos; foco pelo teclado com contorno azul forte afastado do cartão; produto no carrinho com fundo mais intenso, borda azul forte dupla e selo azul ("No carrinho" no celular, a quantidade no computador). No escuro, azul discreto (#1d2738, borda #33466a) com texto claro. Tudo pelos tokens `--color-balcao-cartao*` e `--shadow-balcao-cartao`, definidos nos quatro temas em `src/app/globals.css` e usados só em `catalogo-do-balcao.tsx`: o tema continua trocando só a paleta e nenhuma outra tela muda. A suíte `balcao` confere as cores no claro e no Azul e branco e a diferença de fundo, borda, hover, foco e carrinho nos três temas, com capturas de computador e celular; `layout-temas` e `vendas` verdes.
  - **Falha do CI em bbd661e (run 46936662320, causa confirmada no trace):** a suíte `balcao` caiu na 3ª volta da troca de temas (Azul e branco, logo depois do Escuro) com `rgb(217, 227, 249)` no lugar de `rgb(223, 233, 255)`. O tema foi confirmado em 12.956 ms e a cor lida em 13.023 ms, cerca de 67 ms depois; os cartões têm `transition-colors` (150 ms), e a cor lida estava cerca de 3% do caminho entre o cartão escuro (#1d2738) e o claro nos três canais. Era leitura no meio da transição, não erro de cor do produto nem das chaves VAPID. Correção só no teste: as cores do cartão (normal e hover, nos três temas) passaram a `toHaveCSS` com o valor exato dos tokens, que espera a cor final antes das comparações seguintes. Sem pausa fixa, sem tolerância e sem mudar o produto.
  - **Revisão final (02/12/2026):** a unificação aceitava um cadastro sem telefone como principal de um com telefone (o padrão da tela quando a ficha aberta é a do cadastro rápido). Os agendamentos do secundário passariam para um cliente sem telefone, e os lembretes sairiam como `TELEFONE_INVALIDO`. Agora a prévia e a confirmação recusam com 409 `PRINCIPAL_SEM_TELEFONE` (`conferirTelefoneDoPrincipal` em `consumers/consumer-merge-rules.ts`); a tela mostra a mensagem do servidor e a pessoa escolhe o outro cadastro como principal. Sem telefone dos dois lados, segue. Testes: unitário da regra e caso novo em `test/consumers-merge-postgres.db-e2e-spec.ts`.
  - **Produto sem preço:** o filtro `p.sale_price_cents > 0` entrou em `CATALOGO_VISIVEL` (catálogo, busca, categorias, subcategorias e contagens, antes da paginação). Preço retirado depois que o produto entrou no carrinho: a confirmação recusa com 409 `PRODUTO_SEM_PRECO` e o nome do produto, a linha fica marcada no carrinho (nunca removida sem aviso), vale para quem altera preço, nada é gravado. Vendas antigas guardam os preços delas (`sale_items`). Nada é apagado nem arquivado.
  - **Cadastro rápido de cliente:** seção 3.6.
- **Versão local de teste:** `%USERPROFILE%\AgendaCloud-operacoes\teste-pdv-balcao` (`iniciar.ps1`, `parar.ps1`, `semear.mjs`, `capturar.mjs`, contas em `contas-teste.txt` e capturas em `capturas/`, fora do repositório). PostgreSQL próprio na porta 55454; portas 3000 e 3001, uma versão local por vez. 35 produtos em 5 categorias, com subcategorias, produto sem subcategoria, sem preço, sem saldo e vendido por kg; controle de caixa ativo só nessa API local.
- **Testes executados em 02/12/2026** (PostgreSQL 18 descartável com TLS, bancos novos migrados até a 33):
  - backend: `npm run test` (2.529), `test:e2e` (com o caso novo de `test/sales.e2e-spec.ts`), `typecheck`, `lint` e `build` limpos;
  - `test:db-e2e` completo num banco novo: 633 passaram, 1 pulado (inclui o caso novo de categorias em `test/sales-access-postgres.db-e2e-spec.ts` e a rota nova no isolamento); segunda passada sobre o banco deixado pelas suítes de navegador: o mesmo resultado;
  - web: `npm run test` (1.367), `lint`, `lint:types`, `next typegen` + `tsc` e `build` limpos;
  - navegador, cada suíte em invocação própria: `balcao` (nova, passo próprio no CI), `vendas` (4), `caixa`, `autorizacao`, `equipe-individual`, `layout-temas` (com o Balcão nos quatro temas) e `services` (7), todas verdes. Uma rodada de `caixa` e `autorizacao` falhou porque as duas usam o celular e o carrinho é a outra vista; os testes passaram a abrir o resumo do carrinho, e as rodadas que valem são as seguintes.

- **Correção da busca, testes de 02/12/2026** (cluster PostgreSQL 18 descartável com TLS e locale C, bancos novos criados com `LC_CTYPE 'C'` e migrados até a 33; nesse banco `'óleo' ILIKE 'Óleo'` é falso):
  - backend: `npm run test` (2.529), `test:e2e` (226), `lint`, `typecheck`, `tsc -p tsconfig.build.json` e `build` limpos;
  - db-e2e das áreas tocadas: `sales-access`, `sales`, `sales-integrity`, `vendas-receber-cancelar`, `stock` e `stock-access` (123 passaram). O caso novo de `test/sales-access-postgres.db-e2e-spec.ts` cobre as cinco grafias, termo sem acento, espaços repetidos, curingas literais, categoria, subcategoria e "sem subcategoria" junto da busca, isolamento entre estabelecimentos e a paginação com a busca (102 produtos, duas páginas); com o `ILIKE` anterior ele reprova;
  - navegador: `balcao` (busca pelas quatro grafias pela API, com os produtos ainda não carregados, e o carrinho intacto ao buscar e limpar), `vendas` (4, inclui o endereço antigo `?aba=nova` levando ao Balcão e o produto sem preço só para quem altera preço), `autorizacao` (autorização pontual do preço na confirmação e as recusas 403) e `caixa`, todas verdes; web `lint` e `lint:types` limpos;
  - a versão local de teste foi atualizada para este código, com os mesmos dados.

- **Ajustes do teste visual, testes de 02/12/2026** (cluster PostgreSQL 18 descartável com TLS e locale C, bancos novos migrados até a 34):
  - backend: `npm run test` (2.538), `test:e2e` (226), `lint`, `typecheck` e `tsc -p tsconfig.build.json` limpos; `npx vitest run scripts/ src/database/` (671) e `build:guarded-migration-scripts` limpos. `test:migration-e2e` não roda neste Windows (`spawn npm ENOENT` ao chamar o CLI); fica para o CI (`test-migration-lote6b2.yml`, que dispara pela migration);
  - `test:db-e2e` completo num banco novo: 643 passaram, 1 pulado e 1 reprovou (`permission-model-migrations`: coletava o alcance real antes da 34, e o código já lê `tax_document`; passou a coletar depois dela, como fez com o caixa), que depois passou (4/4). Casos novos: `test/consumer-optional-contact.db-e2e-spec.ts` (schema, só nome, opcionais, documento inválido, duplicidade por documento e telefone, edição do documento, isolamento, permissão, reenvio pela chave e busca sem acento com ctype C), produto sem preço fora das categorias, contagens e busca e de volta com preço (`sales-access-postgres`), retirada do preço com o item no carrinho para três perfis e a venda antiga intacta (`sales-postgres`) e agendar cliente sem telefone (`appointments-postgres`);
  - web: `npm run test` (1.375), `lint`, `lint:types`, `tsc` e `build` limpos;
  - navegador: `balcao` (2: o fluxo anterior com a toalha fora até receber preço e a recusa com o preço retirado; e o cadastro rápido com só nome, opcionais, documento inválido, duplo clique, CPF e telefone de cadastro existente, cancelar, resposta perdida, celular, a venda com o cliente vinculado pelo ID e os cartões nos temas claro e escuro, computador e celular), `vendas` (4, com a recepcionista sem "Cadastrar cliente"), `clients` (4), `autorizacao`, `whatsapp` e `caixa`, todas verdes. Capturas dos dois temas guardadas na pasta da versão local de teste (`capturas/`).

**Próximo passo:** revisão do PR do P1. Depois, P2 (migration do PDV, com ensaio) e P3 a P5.
