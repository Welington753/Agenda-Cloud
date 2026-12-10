# Publicação do caixa obrigatório no PDV com a chave desligada (migration 41, API e web)

**Situação em 10/12/2026: publicado com a chave desligada. Migration 41 aplicada no piloto e API e web em `3746771` (seção 10), depois das etapas 1 a 4 (seção 9). O responsável registrou a conferência com login como "feito". A chave continua desligada e o aviso sem data.**

Roteiro para quem opera o piloto. Nenhuma credencial nem URL de banco aparece aqui: a URL é digitada sem eco ou lida em memória na hora.

- **Candidata, fixa:** `37467710dfb1d6db02e95141890cbe14e1263b0c` (merge do #191, `3746771`), API e web. Commits posteriores da integração não entram. Se a candidata mudar, o ensaio recomeça.
- **Par anterior, no ar desde 09/12/2026:** API `776aecefc0807a139ada2b8cbfa4ec057b7ffe81`, web `268056bbd176004e0f8da4343011a933b40d48d5`. O código da API é o mesmo nos dois commits (só mudam o web e os kits), então uma worktree de `268056b` serve às duas versões; o kit confere isso.
- **Banco do piloto:** 40 migrations antes desta publicação, 41 depois.
- **A chave continua DESLIGADA** do começo ao fim. Este roteiro não tem comando para ligá-la; ligar segue `chave-caixa-obrigatorio-no-pdv.md`, com autorização própria.
- **O aviso continua sem data.** A variável `NEXT_PUBLIC_DATA_CAIXA_OBRIGATORIO_NO_PDV` **não pode existir** no serviço do web (etapa 1).
- **Nunca:** `down` da 41, backup antigo sobre o piloto, `migration:show` (ele escreve), API candidata antes da migration 41.
- **Kit:** `backend/scripts/publicacao-caixa-obrigatorio/` (`operar.mjs`, `ensaio.mjs`, `lote.mjs`). Usa as peças de PostgreSQL descartável, backup e restauração do kit anterior (`lote-permissoes-pdv/comum.mjs`) e as conferências de endpoint e TLS de `operacao-piloto.mjs`.

## 1. O que entra

| PRs | O que muda |
|---|---|
| #192 | Migration 41 (`PdvCashRequirement1795737600000`): a chave `pdv_cash_requirement`, desligada, as funções e os gatilhos. API com os códigos novos, que só agem com a chave ligada |
| #193 | Aviso nas telas do dono, invisível sem a data no build |
| #190 | Plano e roteiro da chave (só documentação) |
| #191 | Modelos de acesso (sugestão ao criar ou editar um acesso individual), sem migration |

**Com a chave desligada, nada muda nas regras de caixa:** quem tem o controle ativo continua precisando de caixa aberto para receber; quem não tem continua recebendo sem caixa. Nenhuma dependência nem variável do Render muda.

**O que a migration 41 cria, e nada mais** (conferido pelo kit):

- a tabela `pdv_cash_requirement`, com uma linha e `enabled_at` nulo;
- as funções `pdv_cash_required`, `pdv_cash_requirement_guard`, `sale_payments_pdv_cash_guard` e `tenants_pdv_cash_guard`;
- os gatilhos `trg_pdv_cash_requirement_guard`, `trg_sale_payments_pdv_cash_guard` e `trg_tenants_pdv_cash_guard`.

Nenhuma tabela existente ganha ou perde coluna, nenhum enum muda e nenhuma linha existente é alterada.

## 2. Preparar o computador

Precisa de Git, Node 24, Render CLI com login feito, os binários do PostgreSQL 17 para Windows (zip, sem instalar) e uns 10 GB livres. No PowerShell, na pasta do repositório:

```powershell
git fetch origin
git worktree add C:\wt\pub-caixa-obrigatorio origin/ops/publicacao-caixa-obrigatorio
git worktree add --detach C:\wt\par-268056b 268056bbd176004e0f8da4343011a933b40d48d5

$env:NEXT_PUBLIC_API_URL = "/agenda_api"
$env:API_PROXY_TARGET = "http://127.0.0.1:3601"
$env:APP_PUBLIC_ORIGIN = "http://127.0.0.1:3600"
Remove-Item Env:NEXT_PUBLIC_DATA_CAIXA_OBRIGATORIO_NO_PDV -ErrorAction SilentlyContinue
foreach ($d in "C:\wt\pub-caixa-obrigatorio", "C:\wt\par-268056b") {
  Set-Location $d; npm ci; npm run build
  Set-Location "$d\backend"; npm ci; npm run build; npm run build:migrations-runtime
}
Set-Location C:\wt\pub-caixa-obrigatorio; npx playwright install chromium
```

Em cada janela nova do PowerShell:

```powershell
Set-Location C:\wt\pub-caixa-obrigatorio\backend
$env:ANTERIOR_DIR = "C:\wt\par-268056b"
$env:PG_BIN = "<pasta do PostgreSQL 17>\bin"
$env:PILOT_ENDPOINT_ID = "<ep-... do piloto>"
$env:PRODUCTION_ENDPOINT_ID = "<ep-... proibido>"
function Caixa41 { node scripts/publicacao-caixa-obrigatorio/operar.mjs @args }
```

- Os comandos que fazem backup, ensaiam ou migram conferem que o código é exatamente o da candidata (e o anterior, o de `268056b`) e param se não for.
- A URL do piloto é pedida sem eco. `PILOTO_URL_MODULO` pode apontar para um módulo do operador, fora do repositório, que a entrega em memória (`urlDoPiloto()`).
- Backups e resultados ficam em `%USERPROFILE%\AgendaCloud-operacoes`, fora do repositório. `AGENDA_OPS_DIR` troca a pasta.
- As portas 3600, 3601 e 3625 precisam estar livres no ensaio.

**Ensaio a seco, só com dados fictícios** (uns 10 minutos; refaça se a candidata mudar):

```powershell
node scripts/publicacao-caixa-obrigatorio/ensaio.mjs simular   # mostra simulado:<...>\servidor.json
Caixa41 backup --alvo=simulado:<...>\servidor.json              # mostra a pasta do backup
Caixa41 restaurar --pasta=<pasta>
node scripts/publicacao-caixa-obrigatorio/ensaio.mjs ensaiar --pasta=<pasta>
```

## 3. Sequência

As etapas 1 a 4 não mudam nada no piloto. A etapa 5 muda o banco e a 6 muda o que está no ar: cada uma precisa da autorização do responsável na hora. O backup (etapa 2) lê o piloto e também depende de autorização específica.

### Etapa 1. Versões reais (só leitura)

```powershell
render services -o json --confirm                                   # Auto-Deploy "no" nos dois
render deploys list srv-db8n2scs728c73aaosr0 -o json --confirm   # API
render deploys list srv-db8n2scs728c73aaosj0 -o json --confirm   # web
Caixa41 estado --alvo=piloto
```

Esperado: API `live` em `776aece` e web `live` em `268056b`, nenhum deploy em andamento, Auto-Deploy desligado nos dois, PostgreSQL 17, 40 migrations "na ordem da candidata: sim" e `CHAVE: ainda não existe`.

No painel do Render, em Environment do serviço web, confira só o **nome** das variáveis: `NEXT_PUBLIC_DATA_CAIXA_OBRIGATORIO_NO_PDV` não existe. Não copie nem fotografe valores.

**Se algo divergir, pare.** Outro par no ar muda o par anterior, e o ensaio precisa ser refeito com ele.

### Etapa 2. Backup novo (só leitura no piloto, com autorização específica)

```powershell
Caixa41 backup --alvo=piloto
```

Grava `piloto.dump` e `manifesto.json` numa pasta nova (`publicacao-caixa-obrigatorio-piloto-<data>`). Aceita só 40 migrations (antes) ou 41 (depois), na ordem exata. `migrar` e o ensaio exigem o da 40.

### Etapa 3. Restauração isolada

```powershell
Caixa41 restaurar --pasta=<pasta>
```

Cria um PostgreSQL 17 só em `127.0.0.1`, com TLS e senha aleatória, e restaura o dump. Esperado: `RESTAURACAO: igual ao backup`. Sem isso o backup não vale, e os comandos seguintes recusam.

### Etapa 4. Ensaio completo na cópia

```powershell
node scripts/publicacao-caixa-obrigatorio/ensaio.mjs ensaiar --pasta=<pasta>
```

Leva uns 5 minutos e prova, nesta ordem:

1. **Dados.** Aplica a 41 numa cópia sem uso e exige que só apareçam a tabela da chave (uma linha, desligada), as quatro funções e os três gatilhos, com todas as tabelas, colunas, enums e linhas existentes iguais.
2. **Ordem.** A API candidata, num banco ainda na 40, sai sem responder e nomeia a migration que falta.
3. **Uso.** Em dois estabelecimentos fictícios criados na cópia, um sem controle de caixa (rotina completa do dia: clientes, agenda, atendimento, recebimento e estorno, estoque, vendas e equipe) e outro com o controle ativo (receber sem caixa é recusado com `CAIXA_NAO_ABERTO`; com caixa aberto, o recebimento fica nele; o caixa fecha com o valor certo). Em cada janela também: login, as telas de cada papel no navegador e a chave desligada.

| Janela | Banco | API | Web |
|---|---|---|---|
| A | 40 | anterior | anterior |
| logo depois da 41 | 41 | anterior, no ar, sem reiniciar | anterior |
| B | 41 | anterior, reiniciada | anterior |
| C | 41 | candidata | anterior |
| D | 41 | candidata | candidata, sem o aviso em Balcão, A receber e Configurações > Caixa |
| retorno 1 | 41 | candidata | anterior |
| retorno 2 | 41 | anterior | anterior |

4. **Linhas antigas.** Depois de todo o uso, nenhuma linha que já existia mudou.
5. **Chave.** Desligada no fim. Ligada dentro de uma transação desfeita, o retorno passa a ser recusado.

Nada sai da máquina: e-mail vai para uma caixa local e o push fica sem chaves. O resultado fica em `ensaio.json`. **Só `ENSAIO: APROVADO` libera a etapa 5.** Qualquer `FALHOU` é para investigar.

### Etapa 5. Migration 41 no piloto

**Muda o banco do piloto. Não há volta do esquema.** Faça num horário de pouco uso. A API anterior continua no ar e funciona com a 41 (janela "logo depois da 41" do ensaio).

```powershell
Caixa41 migrar --alvo=piloto --pasta=<pasta> --ensaio=<pasta>
```

- Exige backup da 40 com no máximo 120 minutos, restauração conferida e ensaio aprovado sobre ele, e pede a frase `APLICAR 41 NO PILOTO`, digitada ou em `--confirmo=`.
- Aplica só a 41, numa transação, com `lock_timeout` de 10 s. Se falhar, nada fica aplicado; resolva a causa e repita o mesmo comando.
- Esperado: `DADOS: só mudou o que a migration 41 declara`, `MIGRATIONS: 41 de 41` e `CHAVE: DESLIGADA`.
- `DIVERGENCIAS` pode ser só alguém usando o sistema durante a aplicação. Confira tabela por tabela antes de seguir.

Depois, entre no piloto ainda na versão anterior e abra a agenda e o Balcão.

### Etapa 6. API e depois web, no mesmo SHA

```powershell
render deploys create srv-db8n2scs728c73aaosr0 --commit 37467710dfb1d6db02e95141890cbe14e1263b0c --wait --confirm
```

Espere o deploy ficar `live`, o log `Migrations exigidas por este código: 41 de 41 registradas no banco.` e `/health` com 200. Só então:

```powershell
render deploys create srv-db8n2scs728c73aaosj0 --commit 37467710dfb1d6db02e95141890cbe14e1263b0c --wait --confirm
```

Confira com `render deploys list` que os dois estão no mesmo commit e que o Auto-Deploy continua desligado.

### Etapa 7. Conferência, sem mudar nada

- `Caixa41 estado --alvo=piloto`: 41 migrations e `CHAVE: DESLIGADA`.
- Opcional, pelo roteiro da chave (`conferir.sql`, só leitura): `DESLIGADA`.
- Com login: dono em Balcão, A receber e Configurações > Caixa, **sem o aviso**; um recebimento comum onde o controle não está ativo; Equipe e acessos com os modelos ao criar um acesso individual.
- `Caixa41 retorno --alvo=piloto --ensaio=<pasta>`: `RETORNO: PERMITIDO agora`.
- Registre commits, ids dos deploys, horários e o resultado em "Estado e retomada" de `docs/plans/caixa-obrigatorio-no-pdv.md`.
- Apague a cópia restaurada, que tem dados reais: `Caixa41 descartar --pasta=<pasta>`. O dump e o manifesto ficam.

## 4. Se algo falhar

| Onde | Situação | O que fazer |
|---|---|---|
| Etapas 1 a 4 | Nada mudou no piloto | Parar e investigar |
| Migration 41 falha | Transação desfeita; o banco continua na 40 | Resolver a causa (conexão, trava) e repetir o mesmo `migrar`. Defeito da migration: outra candidata. Não publicar a API |
| API candidata não sobe | O Render mantém a anterior no ar, que funciona com a 41 | Ler o log. Banco e web ficam como estão |
| API no ar, web falha | Janela C, aprovada no ensaio | Repetir o deploy do web ou voltar a API pela seção 6 |
| Defeito depois de publicar | Chave desligada | Seção 6 |

## 5. Quando dá para voltar

Voltar é **só trocar API e web** para o par anterior, com o banco na 41. Permitido com as duas condições juntas, **lidas na hora**:

1. o ensaio da etapa 4 aprovado sobre a cópia real;
2. a chave desligada (`Caixa41 retorno` mostra `RETORNO: PERMITIDO agora`).

Com a chave ligada, o banco recusaria a API anterior ao receber sem caixa. Desligar vem antes, pelo roteiro da chave, com autorização própria; nunca automático. **O `down` da 41 nunca é usado**: a API anterior funciona com ela.

## 6. Como voltar

Cada passo precisa da autorização do responsável. A ordem é a inversa da publicação.

1. `Caixa41 retorno --alvo=piloto --ensaio=<pasta>`. Só siga com `RETORNO: PERMITIDO agora`.
2. Web:
   ```powershell
   render deploys create srv-db8n2scs728c73aaosj0 --commit 268056bbd176004e0f8da4343011a933b40d48d5 --wait --confirm
   ```
3. API:
   ```powershell
   render deploys create srv-db8n2scs728c73aaosr0 --commit 776aecefc0807a139ada2b8cbfa4ec057b7ffe81 --wait --confirm
   ```
4. Confira login, agenda, Balcão e agendamento público. O log da API anterior avisa que o banco tem uma migration a mais; é esperado.

O banco continua na 41. Para publicar de novo a mesma candidata, não há migration: confira as versões (etapa 1, agora com 41) e siga da etapa 6.

## 7. Depois, e separado

- **Data do aviso:** quando o responsável aprovar, novo build do web com a variável, pelo roteiro de publicação. Não liga a chave.
- **Ligar a chave:** `chave-caixa-obrigatorio-no-pdv.md`, com autorização própria, backup novo e levantamento atualizado.

## 8. Ensaio com dados fictícios

**10/12/2026, candidata `3746771`, aprovado.** Rodado só num piloto fictício criado pelo próprio kit, sem backup do piloto nem acesso ao banco real.

- **Piloto fictício:** `ensaio.mjs simular` criou um PostgreSQL 17 descartável com TLS, com as 40 migrations do par `776aece`/`268056b`. Os dados foram criados pela API `776aece`: três estabelecimentos, sendo um sem controle de caixa, um com o controle ativo e um caixa aberto, e um sem Vendas. No total, sete recebimentos de venda.
- **Backup e restauração do fictício:** `backup` gerou 74 tabelas e 473 linhas. `restaurar` saiu igual ao backup.
- **`ensaiar`, as cinco etapas aprovadas:**
  1. A 41 só criou o que declara, com a chave desligada.
  2. A API candidata recusou o banco na 40.
  3. Seis janelas de uso, cada uma com 35 telas abertas e nenhuma falha: A, a API anterior em uso logo depois da 41 sem reiniciar, B, C, D sem o aviso, retorno 1 e retorno 2. Nas janelas com o controle ativo, receber sem caixa aberto deu 409 `CAIXA_NAO_ABERTO`.
  4. As linhas que já existiam continuaram idênticas.
  5. A chave estava desligada no fim, e o retorno ficou bloqueado com a chave ligada numa transação desfeita.
- **Comandos de produção no alvo fictício:**
  - `retorno` na 40: o par anterior continua valendo;
  - `migrar`: 41 de 41, chave desligada, só o declarado mudou;
  - `migrar` repetido: nada a fazer;
  - `retorno` na 41: PERMITIDO para `776aece`/`268056b`.

**Não ensaiado aqui:** a frase de confirmação e o backup real do piloto (`--alvo=piloto`), porque os dois exigem acesso ao banco real. O backup real foi feito na seção 9, e a frase foi usada na etapa 5 (seção 10).

## 9. Etapas 1 a 4 sobre o piloto

**10/12/2026, candidata `3746771`, aprovadas.** Kit do merge do #194 (`e22eff3`). O piloto só foi lido: nenhuma escrita, nenhuma migration e nenhum deploy.

- **Etapa 1, versões:**
  - API `live` em `776aece` (deploy de 08/12 19:32 UTC) e web `live` em `268056b` (09/12 11:55 UTC), sem deploy em andamento;
  - Auto-Deploy `no` nos dois serviços e nenhum grupo de variáveis;
  - `NEXT_PUBLIC_DATA_CAIXA_OBRIGATORIO_NO_PDV` ausente no web e na API (só os nomes foram lidos);
  - banco: PostgreSQL 17, 40 migrations na ordem da candidata e `CHAVE: ainda não existe`.
- **Etapa 2, backup:** pasta `publicacao-caixa-obrigatorio-piloto-2026-12-10T13-03-24Z` (13:03 UTC), com 74 tabelas e 826 linhas. A conexão usou TLS 1.3 com o nome do servidor conferido. A URL foi lida em memória, sem aparecer na tela nem em arquivo. Os backups anteriores ficaram onde estavam.
- **Etapa 3, restauração:** `RESTAURACAO: igual ao backup` (40 migrations, 74 tabelas, nenhuma diferente).
- **Etapa 4, `ensaiar` na cópia, `ENSAIO: APROVADO`:**
  1. A 41 só criou o que declara, com a chave desligada.
  2. A API candidata recusou o banco na 40.
  3. Seis janelas, cada uma com 35 telas abertas e nenhuma falha: A, a API anterior em uso logo depois da 41 sem reiniciar, B, C, D sem o aviso, retorno 1 e retorno 2. O retorno 2 é o par atual sobre a 41, com dados gravados pela candidata.
  4. As linhas que já existiam continuaram idênticas.
  5. A chave estava desligada no fim, e o retorno ficou bloqueado com a chave ligada numa transação desfeita.
- **Depois:** a cópia restaurada, com os logs do ensaio, foi apagada (`descartar`). O dump, o manifesto, a conferência da restauração e o `ensaio.json` ficam na pasta do backup.
- **Limite para a etapa 5:** `migrar` aceita só um backup com no máximo 120 minutos. Este, de 13:03 UTC, vence às 15:03 UTC de 10/12/2026. Depois disso, a etapa 5 exige refazer as etapas 2 a 4 (backup, restauração e ensaio, uns 15 minutos) e só então migrar.

## 10. Etapas 5 a 7 sobre o piloto

**10/12/2026, candidata `37467710dfb1d6db02e95141890cbe14e1263b0c`, publicada com a chave desligada.** Autorização do responsável para a migration 41 e para API e web nesse SHA. Data do aviso e ligar a chave continuam fora dela. Horários em UTC.

- **Antes de migrar:**
  - API `live` em `776aece` e web `live` em `268056b`, Auto-Deploy `no` nos dois e nenhum serviço suspenso;
  - `NEXT_PUBLIC_DATA_CAIXA_OBRIGATORIO_NO_PDV` ausente no web e na API (só os nomes foram lidos);
  - `estado`: 40 migrations na ordem da candidata;
  - backup da seção 9 (13:03) com uns 20 minutos, dentro do limite de 120. Backup, restauração e ensaio não foram refeitos; valeu o `ENSAIO: APROVADO` da seção 9.
- **Etapa 5, migration 41** (13:22:51 a 13:23:30):
  - `migrar` com a frase em `--confirmo=`; o código da candidata conferido como `3746771`;
  - `MIGRATION 41: PdvCashRequirement1795737600000 aplicada em 5443 ms`;
  - `DADOS: só mudou o que a migration 41 declara`, `MIGRATIONS: 41 de 41` e `CHAVE: DESLIGADA`;
  - a API anterior, ainda no ar, respondeu `/health` com 200 sobre a 41, e a página inicial do web respondeu 200.
- **Etapa 6, API:** deploy `dep-dcdaghl9el5s73e70lk0`, `live` às 13:26:37. O log das 13:26:33 traz `Migrations exigidas por este código: 41 de 41 registradas no banco.`; `/health` com 200.
- **Etapa 6, web:** deploy `dep-dcdahauq1p3s73e6hge0`, `live` às 13:29:26, com `Ready` no log. A variável da data não foi definida.
- **Etapa 7, conferência sem login:**
  - `render deploys list`: os dois serviços no mesmo commit, os deploys anteriores desativados e o Auto-Deploy desligado;
  - `estado`: 41 migrations, a última `PdvCashRequirement1795737600000`, e `CHAVE: DESLIGADA`. As contagens de estabelecimentos, controles de caixa ativos, caixas abertos e recebimentos de venda ficaram iguais às de antes da migration;
  - `retorno`: `RETORNO: PERMITIDO agora, para API 776aece e web 268056b, com o banco na 41`;
  - logs da API e do web sem erro nem alerta depois dos deploys; a página inicial e `/login` com 200;
  - sem a variável da data, o aviso não tem data e não aparece.
- **Nada além da migration foi escrito no piloto:** nenhuma venda, recebimento ou movimento, e nenhuma mudança de permissão, ativação ou caixa.
- **Depois:** não havia cópia restaurada para apagar (a da seção 9 já tinha sido descartada). O backup, a conferência da restauração e o `ensaio.json` ficam na pasta do backup, e os backups anteriores também.

**Limites das verificações.** Durante a publicação, ninguém entrou com login. A conferência foi pela saúde da API, pelas respostas das páginas públicas, pelos logs e pela leitura do banco. Por isso ficaram para a conferência com login:

- a agenda e o Balcão abertos logo depois da migration, ainda na versão anterior (fim da etapa 5);
- Balcão, A receber e Configurações > Caixa sem o aviso, com o dono;
- um recebimento real comum onde o controle não está ativo;
- os modelos de acesso em Equipe e acessos, ao criar um acesso individual. Eles chegam na resposta da Equipe, que exige login.

A conferência com login ficou com o responsável, que a registrou como "feito" em 10/12/2026. O roteiro de retorno (seções 5 e 6) continua válido enquanto `retorno` mostrar `PERMITIDO agora`, e cada passo dele precisa de autorização.
