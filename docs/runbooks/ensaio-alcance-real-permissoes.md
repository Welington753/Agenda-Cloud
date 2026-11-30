# Ensaio do alcance real das permissões numa cópia restaurada

Este ensaio faz parte da etapa 1 de `docs/plans/permissoes-individuais.md` (seção 5.4). Numa cópia descartável do piloto, compara as respostas do código do piloto com as do código atual, vínculo a vínculo: quais pedidos são recusados, os IDs devolvidos, os totais e os campos escondidos.

É a contraparte com dados reais de dois testes automáticos:

- `backend/test/access-fingerprint/access-fingerprint.spec.ts`: a comparação pura com a cópia congelada das políticas do piloto;
- `backend/test/alcance-real-postgres.db-e2e-spec.ts`: respostas reais com dados fictícios, conferidas com a mesma cópia congelada.

**O que este ensaio não prova.** Ele compara o código do piloto com o código novo, os dois lendo a mesma cópia. Não roda a aplicação anterior sobre o banco migrado pelas migrations 29 e 30 (etapa 2 em diante). Esse é um ensaio separado e obrigatório no roteiro de publicação, descrito nas "três provas" da seção 5.5 do plano: preservação dos dados, equivalência da aplicação nova e aplicação anterior com o esquema ampliado.

## Regras

- **Nunca o piloto.** O ensaio roda só num PostgreSQL local descartável com TLS, restaurado de um backup que já existe neste computador. Não conecta ao piloto, não busca credenciais de produção e não faz backup novo.
- **O backup original não é tocado.** O roteiro só lê o dump, depois de conferir o SHA-256 dele com `piloto.dump.sha256`.
- **Mesma versão do PostgreSQL.** O piloto usa PostgreSQL 17. A restauração usa PostgreSQL 17.12 (`%USERPROFILE%\AgendaCloud-ferramentas\pg17x`), como no ensaio de Vendas.
- **Sem integrações externas.** O coletor chama os serviços diretamente, sem servidor HTTP, então nenhum e-mail ou aviso é enviado. A execução usa `IGNORE_DOTENV_FILE=true`.
- **Sem escrita.** O coletor só chama métodos de leitura. O roteiro registra o md5 de cada tabela antes e depois da execução e reprova se alguma tabela mudar.
- **Saídas fora do repositório.** As saídas vão para `%USERPROFILE%\AgendaCloud-operacoes\ensaio-alcance-permissoes-<data>`. Elas têm IDs, valores em centavos, contagens, marcas de campo escondido e o SHA-256 de cada resposta. Não têm nomes, telefones, e-mails nem texto livre. Mesmo assim, nunca entram em commit.

## Passos

1. **Restaurar.**
   - Criar um cluster PostgreSQL 17 com TLS numa porta livre, com senha aleatória e certificado autoassinado (SAN `localhost` e `127.0.0.1`).
   - Conferir o SHA-256 do dump.
   - Rodar `pg_restore --no-owner --no-acl --single-transaction --exit-on-error` num banco novo.
   - O procedimento é o mesmo de `ensaio-vendas-2026-11-26/ops/backup-e-restauracao.mjs`, passo 4.
2. **Migrations até o estado do piloto.**
   - Em `backend/` da worktree atual, rodar `npm run build:migrations-runtime && npm run migration:run:compiled` com `DIRECT_URL` apontando para a cópia.
   - Entre `8f71335` e a refatoração da etapa 1 não há migration nova, então a cópia termina com as 28 migrations do piloto.
3. **Código do piloto ("antes").**
   - Criar uma worktree destacada em `8f71335`.
   - Copiar para ela `backend/test/alcance-real/coletar-alcance.ts` e `coletar-copia.db-e2e-spec.ts`. O coletor importa só o que existe sem mudança nas duas versões.
   - Apontar `node_modules` para uma worktree com os mesmos lockfiles.
4. **Coletar.** Em cada worktree (antes, depois), rodar com `DB_E2E_DIRECT_URL`, `NODE_EXTRA_CA_CERTS` e `ALCANCE_SAIDA=<arquivo de saída>`:

   ```
   npx vitest run --config ./vitest.config.db-e2e.ts test/alcance-real/coletar-copia.db-e2e-spec.ts
   ```

   - O instante e o período são fixos: `ALCANCE_AGORA`, `ALCANCE_DE`, `ALCANCE_ATE` e `ALCANCE_DIA`, com padrões definidos no roteiro.
   - Os dois lados precisam usar os mesmos valores.
   - O arquivo de saída não registra qual código o gerou: o nome do arquivo deve levar o SHA (por exemplo `antes-8f71335.json`), e a coleta de cada lado roda na worktree daquele SHA.
5. **Comparar.** Rodar:

   ```
   node backend/test/alcance-real/comparar-alcance.mjs antes.json depois.json
   ```

   - Imprime só contagens e chaves.
   - Código de saída 0 significa nenhuma diferença e nenhuma tabela alterada.
6. **Repetir o "depois"** e comparar com a primeira coleta. Uma diferença aqui é um campo técnico que varia entre execuções, e precisa ser listada antes de qualquer coisa ser deixada de lado. Até agora nenhum campo variou, então nada é normalizado.
7. **Limpar.**
   - Parar o cluster.
   - Remover a worktree do "antes", removendo só os links de `node_modules` com `cmd /c rmdir`.
   - Manter as saídas e o backup original.

## O que o coletor compara, por vínculo

- **Sessão:** áreas (`sessionAreas`), com os recursos e as vendas reais do estabelecimento.
- **Agenda e disponibilidade:**
  - a agenda do período: IDs, `hidden`, preços e se contato e observação aparecem;
  - a agenda própria: profissional ligado, permissões e IDs;
  - a consulta de horários: preços, total e `priceHidden`.
- **Comissões:** as próprias comissões e o relatório geral.
- **Recebimentos e painel:** a lista de recebimentos e o resumo do painel.
- **Clientes:** clientes (IDs e total) e o histórico dos três primeiros clientes (preços e presença do recebimento).
- **Catálogo e estoque:** serviços, profissionais e produtos do estoque.
- **Vendas:** vendas e recebimentos de vendas, no alcance próprio e no geral.
- **Equipe:** a visão da equipe (vínculos, concessões efetivas, permissões concedíveis e vagas).

Uma recusa é registrada com o status e o `code`. Uma resposta é registrada como resumo mais o SHA-256 da resposta inteira, para provar a igualdade sem guardar o conteúdo.

## Resultado em 27/11/2026

- **Backup:** `pre-mig27-26-backup-2026-11-26T15-37-35Z`. O SHA-256 conferiu. Foi restaurado em PostgreSQL 17.12 com TLS, e as migrations 27 e 28 foram aplicadas na cópia, 28 no total.
- **Códigos comparados:** `8f71335` (o piloto) contra `57d692e` (a integração depois do #161).
- **Cobertura:**
  - 4 vínculos: 3 donos e 1 profissional, todos ativos;
  - 18 tipos de pedido por vínculo, cada um atendido ou recusado em algum vínculo.
- **Resultado:**
  - zero diferença, nenhuma tabela alterada por nenhuma das execuções;
  - a repetição do "depois" saiu idêntica;
  - uma mutação deliberada (dono sem gerir a equipe) produziu 6 diferenças e foi desfeita. Essa execução aconteceu antes da queda de energia de 27/11 e não foi repetida depois dela; a saída dela não foi guardada.
- **Limites desta cópia:**
  - É anterior à publicação de Vendas. Não há gerentes, recepcionistas nem vendas registradas.
  - Dados gravados depois de 26/11 15:37 UTC não estão nela.

  Para esses papéis e para vendas, a prova é o teste com dados fictícios (`alcance-real-postgres`). Repetir o ensaio com dados atuais exige um backup novo, não autorizado nesta rodada. Fica com o ensaio da etapa 2, que precisa de backup de qualquer forma.

## Conferência das saídas em 30/11/2026

Na revisão do PR, só o comparador foi reexecutado sobre as saídas guardadas. As APIs e o coletor não rodaram de novo.

- **Saídas guardadas:** `antes-8f71335.json`, `depois-57d692e.json` e `depois-57d692e-repeticao.json`, os três com o mesmo conteúdo byte a byte.
- **Comparações:** antes contra depois e depois contra a repetição deram zero diferença e nenhuma tabela alterada (código de saída 0).
- **Sensibilidade do comparador:** uma cópia temporária do "depois", com a visão da equipe de um dono trocada por recusa, deu 1 diferença ("recusa x resposta") e foi apagada.
- **Limite:** como as saídas não registram o código que as gerou, a atribuição de cada arquivo a um SHA depende do nome do arquivo e deste registro. O teste `alcance-real-postgres`, que roda no CI, confere o mesmo coletor com a referência congelada.
