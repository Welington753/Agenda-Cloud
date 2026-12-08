# Controle de caixa para todo estabelecimento com Vendas (PDV)

Substitui a liberação por lista (`CASH_CONTROL_ACTIVATION_TENANTS`, #186), que serviu só ao teste inicial. **Publicada em 08/12/2026, só na API, em `776aecefc0807a139ada2b8cbfa4ec057b7ffe81`** (registro na seção 4). Uma nova publicação, um retorno ou uma mudança de variável dependem, cada um, de autorização do responsável.

## 1. A regra

O dono de qualquer estabelecimento com o adicional **Vendas** pode ativar o controle de caixa. A regra está em `CASH_CONTROL_FEATURE` e `cashControlContracted` (`backend/src/cash/cash-control.ts`) e usa a mesma conferência de recurso do resto do sistema: plano mais as exceções do estabelecimento.

| Situação | Vê "Controle de caixa" | Pode ativar |
|---|---|---|
| Dono, com Vendas | Sim | Sim, com senha recente e uma escolha para cada pessoa que recebe ou estorna |
| Dono, sem Vendas | Não | Não: 409 `RECURSO_NAO_CONTRATADO`, sem gravar nada |
| Gerente, recepção ou profissional | Não | Não: 403, com qualquer permissão |
| Administrador da plataforma sem vínculo | Não | Não: 404 |
| Administrador da plataforma com vínculo | Como o papel dele no estabelecimento | Como o papel dele no estabelecimento |
| Controle já ativo, Vendas retirado depois | Sim | Opera, fecha e desativa. Para ativar de novo, precisa do adicional |

- **Nada é ativado sozinho.** Publicar ou conceder o adicional só faz a opção aparecer.
- **Adicional concedido depois:** vale na próxima requisição, sem publicar nem cadastrar identificador.
- **Retirada do adicional ao mesmo tempo que a ativação:** as duas travam o estabelecimento. Se a retirada termina antes, a ativação é recusada.
- **Variáveis:** esta versão não lê `CASH_CONTROL_ACTIVATION_TENANTS` nem `CASH_CONTROL_ACTIVATION_ENABLED`. Nenhuma das duas existe no Render.
- **Não há mais chave para desligar as novas ativações.** Para isso, é preciso voltar a API a `3de1cdf` (seção 2).

Ao ativar, ninguém daquele estabelecimento recebe nem estorna, em vendas ou atendimentos, até abrir o próprio caixa.

## 2. Condições de retorno

Sem migration: o banco continua na 40 em qualquer caso.

| | Para `3de1cdf` | Para `96d2ef3` | Para `8f71335` (API e web) |
|---|---|---|---|
| Condição | Nenhuma contagem | Nenhuma contagem | As 21 condições em zero (`consultas/retorno-permissoes-pdv-somente-leitura.sql`), lidas logo antes de cada passo |
| Com caixas ativos ou abertos | Possível | Possível | Proibido |
| Quem já ativou | Opera, fecha e desativa | Opera, fecha e desativa | Não se aplica |
| Novas ativações | Ninguém, porque a lista foi retirada | Ninguém | A função não existe |

**Situação em 08/12/2026, 19:36 UTC: o retorno a `8f71335` está fechado.** Uma ativação feita pela conta dona de um estabelecimento, às 19:34 UTC, converteu um acesso da equipe para o modelo individual, e desativar o caixa não desfaz isso. Os retornos que restam são `3de1cdf` e `96d2ef3`, só da API.

**Como o caixa fecha a janela de `8f71335`:** com a lista, só um estabelecimento podia fechá-la. Com esta versão, o dono de qualquer estabelecimento com Vendas pode, a qualquer momento e sem aviso. O responsável aceitou isso antes da publicação.

- Ativar suspende esse retorno.
- Desativar antes do primeiro caixa só o devolve se ninguém tiver sido convertido nem recebido permissão. Confira pela consulta.
- Abrir o primeiro caixa encerra esse retorno de vez.

**Nunca crie `CASH_CONTROL_ACTIVATION_ENABLED` no Render.** Num retorno a `96d2ef3`, ela liberaria a ativação sem esta versão no ar.

**Prova, com as quatro versões reais no ar sobre o mesmo banco fictício:**

```bash
# em backend/, com a API nova compilada (npm run build)
PUBLICADA_DIR=<worktree de 3de1cdf> ATUAL_DIR=<worktree de 96d2ef3> ANTERIOR_DIR=<worktree de 8f71335> \
  node scripts/lote-permissoes-pdv/retorno-da-liberacao.mjs
```

As três precisam de `npm run build` em `backend/`, e a de `96d2ef3` também de `npm run build:migrations-runtime`. O programa cria e apaga o próprio PostgreSQL 17 e não lê o piloto nem backups. Executado em 08/12/2026: aprovado. Cobre:

- a publicação com a lista ainda criada e sem ela: mesma oferta, ninguém ativo e 21 condições em zero;
- `8f71335` em uso antes da primeira ativação;
- a volta a `3de1cdf` e a `96d2ef3` com um estabelecimento de fora da lista ativo e com caixa aberto: mesmas leituras, recebimento, fechamento e caixa novo; em `3de1cdf`, também entrada, sangria e desativação;
- a volta à API nova, a retirada do adicional com caixas abertos e a nova concessão.

## 3. Publicação, cada passo com autorização própria

Executada em 08/12/2026. O que foi registrado de cada passo está na seção 4.

Só a API muda de comportamento. O web publicado (`96d2ef3`) já mostra a opção pela área que a API devolve e já explica a falta do adicional; no #187, o web só mudou em comentários e testes.

1. **Decisão do responsável:** aceitar que a janela de `8f71335` passa a depender de todos os donos com Vendas (seção 2).
2. **Mesclar** o PR com o CI verde no head final, com `[skip render]`. Conferir que o merge tem a mesma árvore do head testado.
3. **Antes de publicar:**
   - backup novo, com a restauração conferida;
   - leitura das 21 condições;
   - quem passa a ver a opção, só por leitura:

     ```sql
     SELECT t.id, u.name, t.is_test, t.cash_control_enabled_at IS NOT NULL AS caixa_ativo
       FROM tenants t
       LEFT JOIN units u ON u.tenant_id = t.id AND u.is_primary
      WHERE COALESCE(
              (SELECT o.enabled FROM tenant_feature_overrides o JOIN features f ON f.id = o.feature_id
                WHERE o.tenant_id = t.id AND f.key = 'VENDAS'),
              EXISTS (SELECT 1 FROM plan_features pf JOIN features f ON f.id = pf.feature_id
                       WHERE pf.plan_id = t.plan_id AND f.key = 'VENDAS'))
      ORDER BY u.name;
     ```
4. **Publicar só a API,** no SHA completo do merge. Auto-Deploy continua desligado nos dois serviços, o web fica em `96d2ef3` e as variáveis não mudam:

   ```powershell
   render deploys create srv-db8n2scs728c73aaosr0 --commit <sha-completo-do-merge> --wait --confirm
   ```
5. **Conferir sem login:** `/health` 200 direto e pelo web, 40 de 40 migrations no log, nenhum erro na inicialização, e a mesma lista de caixas ativos do passo 3.
6. **Conferir com login, pelo responsável:** "Controle de caixa" aparece em Configurações para os donos com Vendas e não aparece para um dono sem Vendas. Não é preciso ativar.
7. **Depois de confirmada a versão, retirar `CASH_CONTROL_ACTIVATION_TENANTS`.** Não muda nada nesta versão. Não exige publicar de novo. Num retorno a `3de1cdf` sem a lista, ninguém faz uma ativação nova; quem já ativou continua operando.

Se algo divergir no passo 5 ou 6, volte a API a `3de1cdf` pelo mesmo comando, sem desfazer nada no banco.

**Kit do lote:** `operar.mjs` e `ensaio.mjs` exigem o código de `96d2ef3` e param com `ERR_CODIGO_DIFERENTE_CANDIDATA` numa pasta com esta mudança. Faça o backup e a leitura das condições por uma worktree cujo código da aplicação seja o de `96d2ef3`. O backup do esquema com 40 migrations depende do ajuste do #185.

## 4. Registro

- **08/12/2026, liberação restrita (#186):** API publicada em `3de1cdf`, com só o estabelecimento de teste "Administrador" na lista desde 18:06 UTC. O responsável conferiu pela tela que a opção aparecia nele e não aparecia no outro estabelecimento que abriu.
- **08/12/2026, correção de escopo:** o responsável definiu que o controle de caixa é para todos os estabelecimentos com Vendas, atuais e futuros, e que a restrição era só do teste inicial.

**Publicação em 08/12/2026**, com a autorização do responsável (horários em UTC):

| Hora | Passo | Resultado |
|---|---|---|
| Antes do merge | Conferência | Head `e4d073dff65f14df2d084cbc652de98001950b45` com os dois workflows verdes (48136663975 e 48136663705); API em `3de1cdf`, web em `96d2ef3`, Auto-Deploy desligado |
| 19:26 | Merge do #187 | `776aecefc0807a139ada2b8cbfa4ec057b7ffe81`, com a mesma árvore do head; nenhum deploy disparado |
| 19:26 | Backup e restauração | `lote-permissoes-pdv-piloto-2026-12-08T19-26-41Z`, 74 tabelas e 751 linhas, SHA-256 com início `d397ac2e2324a546`; restauração igual, cópia apagada e os 79 arquivos dos backups anteriores iguais |
| 19:27 | Estado antes | 4 estabelecimentos, 3 com Vendas; só o "Administrador" com o caixa ativo, ativado pela conta dona às 18:21; nenhum caixa aberto; das 21 condições, só `estabelecimentos_com_caixa_ativo` acima de zero (1) |
| 19:32 | API `dep-dcc5kkk9v7es73fa4lgg` | No ar em `776aece`; `/health` 200 direto e pelo web; 40 de 40 migrations; nenhum erro na inicialização. Web mantido em `96d2ef3` |
| 19:32 | Estado depois | Igual ao de antes em estabelecimentos, adicionais, caixas ativos, vínculos, permissões e condições: o deploy não ativou ninguém nem mudou acesso |
| 19:34 | Ativação em outro estabelecimento de teste, fora do roteiro | Feita pela conta dona, segundo a auditoria; detalhes abaixo. Fechou o retorno a `8f71335` |
| Depois do deploy | Conferência do responsável | Ao roteiro de conferência das telas, respondeu: "Conferi e está correto". O registro é só esse |
| 19:36 | Retirada de `CASH_CONTROL_ACTIVATION_TENANTS` | Sem deploy, porque a API no ar não lê a variável; as outras 17 ficaram iguais; a variável geral continua ausente; `/health` 200 direto e pelo web |

**O que a auditoria mostra da ativação das 19:34:07 UTC,** em dois registros da mesma conta dona:

- `CASH_CONTROL_ENABLED`: 1 pessoa passa a operar caixa, 0 deixam de receber e estornar, 1 convertida;
- `USER_PERMISSION_CHANGED`: um acesso de gerente passou de `LEGADO` a `INDIVIDUAL`. A escolha foi operar o próprio caixa, com fechamento, entrada e sangria direta. As nove permissões que o acesso já tinha continuaram, e entraram `CAIXA_ABRIR`, `CAIXA_FECHAR`, `CAIXA_ENTRADA` e `CAIXA_SANGRIA`.

A auditoria registra a conta e as escolhas, não o motivo. Nenhuma decisão do responsável sobre essa ativação está registrada aqui.

Na leitura das 19:36, dois estabelecimentos estavam com o caixa ativo e nenhum caixa tinha sido aberto. Neles, recebimentos e estornos são recusados até a pessoa abrir o próprio caixa.

As fotografias de antes e depois ficam só no computador do trabalho, em `AgendaCloud-operacoes/publicacao-caixa-pdv-2026-12-08`.
