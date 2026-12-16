# Backup automático do piloto (lotes O1 e B1)

Roteiro do backup diário do banco do piloto. Cobre:

- configuração pelo responsável e ativação com testes reais de alerta;
- recuperação de emergência e conferência mensal de restauração;
- orçamento de transferência do Neon, emergência e armazenamento;
- o que fazer quando o backup falha;
- como retomar se o computador do responsável se perder.

A escolha, os custos e o estado estão em
`docs/plans/backup-e-monitoramento.md`. O desenho:

- repositório privado de operação no GitHub Actions;
- Backblaze B2 com Object Lock;
- age;
- Healthchecks.io no lugar do Sentry Cron (decisão de 16/12/2026).

**Estado:** o código e os testes do O1 foram mesclados pelo PR #81
(`0c44052`, 29/10/2026). As mudanças do B1 estão no PR do lote B1, que
espera revisão e merge. **Nada está configurado nem ativo.** Ainda não
existem:

- o repositório de operação;
- o bucket;
- a chave age;
- os checks do Healthchecks;
- o papel `agenda_backup`.

Nenhum passo das seções 3 e 4 é feito sem autorização explícita do
responsável.

## 1. Como funciona

Um workflow agendado no repositório **privado** `agenda-cloud-operacao` faz
checkout deste repositório num SHA fixo e roda
`backend/scripts/backup-agendado.mjs`. Cada execução:

0. trata primeiro os dois casos especiais, sem tocar o Neon:
   - **teste de falha** (`teste = falha`, só na execução manual): manda
     `/fail` ao check `backup-diario` com `TESTE_DE_FALHA` e sai com 1;
   - **pausa explícita** (variável `BACKUP_PAUSA_ATE`, seção 7): manda
     `/fail` com `BACKUP_PAUSADO_ATE_<data>`, registra consumo zero e sai
     com 1;
1. avisa o check `backup-diario` que começou (`/start`);
2. confere a configuração antes de qualquer rede:
   - repositório de operação, dentro do GitHub Actions, privado segundo a
     API do GitHub;
   - URL direta do endpoint do piloto, sem pooler e sem TLS afrouxado;
   - papel `agenda_backup`;
   - B2 e Healthchecks nos domínios esperados;
   - destinatário age válido (X25519) e nenhuma chave privada no ambiente;
3. confere no banco que o papel só lê: não é superusuário, não cria
   objetos, não é dono de nada, não escreve em nenhuma tabela e lê todas;
4. abre `REPEATABLE READ READ ONLY`, exporta o snapshot, tira a fotografia
   (contagem e md5 de cada tabela) e roda `pg_dump -Fc --snapshot`;
5. restaura o dump num PostgreSQL descartável do runner, numa transação, e
   exige a mesma fotografia;
6. **estima a transferência** desta execução a partir do SQL plano do
   próprio dump, gerado no runner sem nova leitura do Neon (seção 7). É
   estimativa, não medição;
7. criptografa o dump e o manifesto completo com `age -r <chave pública>`;
8. decide se é diário ou mensal: o **primeiro backup completo do mês**
   (UTC) é o mensal. Normalmente é o do dia 1; se ele falhar, é o do
   primeiro dia que der certo. O script lista `piloto/mensal/AAAA/MM/` no
   B2 e procura um `resumo.json`; se a listagem falhar, grava como mensal
   (retenção maior);
9. envia ao B2 com retenção COMPLIANCE e confere a **mesma versão** gravada
   (o bucket com Object Lock é versionado; o PUT devolve o
   `x-amz-version-id`, e o HEAD e o GET pedem essa versão):
   - tamanho, sha256 e modo e data da retenção;
   - download do dump e do manifesto, com o hash conferido;
10. avalia o **consumo do mês** (registros em `piloto/consumo/`) e o
    **armazenamento** (todas as versões do bucket), seções 7 e 8;
11. envia o `resumo.json` por último e confere a versão dele. **Com o resumo
    conferido, o backup está concluído** (`BACKUP_CONCLUIDO` no log);
12. grava o registro de consumo desta execução;
13. manda o sucesso ao check `backup-diario`, com uma nova tentativa se o
    Healthchecks não aceitar;
14. manda ao check `backup-avisos` um `/fail` com os códigos dos avisos, ou
    sucesso se não houver nenhum.

Uma execução que **falha** também manda o `/fail` com o código, registra o
consumo (seção 7) e fecha os avisos.

**Envio sem resposta** (timeout, rede caída ou 5xx): o objeto pode ter sido
gravado. O script não presume ausência nem reenvia: confere por HEAD, com
até três tentativas. Achou o objeto igual, segue. Achou 404, é falha de
envio. Sem resposta, é estado incerto.

**Como cada execução termina** (última linha do log):

| Resultado | O que aconteceu | Pasta no B2 | `backup-diario` | Saída |
|---|---|---|---|---|
| `backup_ok` | tudo certo | com `resumo.json` | sucesso | 0 |
| `backup_concluido_monitoramento_falhou` | backup concluído e conferido; o Healthchecks não aceitou o sucesso | com `resumo.json`: **vale** | sem `/fail` (o check fica "started" e cai depois da tolerância) | 1 |
| `backup_incerto` (`ERR_RESUMO_INCERTO`) | o `resumo.json` foi enviado, mas não deu para conferir | pode ter `resumo.json` | `/fail` | 1 |
| `backup_falhou` | falha antes do resumo | sem `resumo.json` | `/fail` com o código | 1 |
| `backup_pausado` | pausa explícita do responsável | nada novo | `/fail BACKUP_PAUSADO_ATE_<data>` | 1 |
| `teste_de_falha` | execução manual de teste do alerta | nada | `/fail TESTE_DE_FALHA` | 1 |

A saída 1 faz o GitHub marcar o job como falho e mandar e-mail. Um backup
concluído nunca é desfeito: a chave não pode apagar, e os objetos estão sob
retenção. **Avisos de consumo ou de armazenamento nunca interrompem nem
espaçam o backup:** ele roda inteiro em qualquer nível (há teste para isso).

**O que fica no B2**, em `piloto/<diario|mensal>/AAAA/MM/DD/HHMMSSZ-<execução>-<tentativa>/`:

| Arquivo | Conteúdo | Claro? |
|---|---|---|
| `piloto-neondb.dump.age` | o `pg_dump -Fc` | cifrado |
| `manifesto.json.age` | contagem e md5 por tabela, migrations, sha256 do dump claro | cifrado |
| `resumo.json` | só o operacional: tipo, ponto de recuperação, retenção, chave, versão, tamanho e sha256 de cada `.age`, versões do PostgreSQL, commit, execução, número de tabelas, durações, consumo estimado, armazenamento e avisos | claro, sem nome de tabela, contagem por tabela nem dado |

E em `piloto/consumo/AAAA/MM/`, um objeto pequeno por execução que chegou a
rodar o script. O valor fica no nome:
`<AAAAMMDDTHHMMSSZ>-<execução>-<estimada|presumida|sem-neon>-<bytes>.json`.
O conteúdo também é só operacional, sem dado do banco.

**Uma pasta sem `resumo.json` é um backup incompleto:** a execução falhou
depois de enviar parte dos arquivos. Ela não serve para recuperação e não
conta como mensal.

**Limpeza local e objetos no B2 são coisas diferentes:**

- **Local:** em qualquer resultado, o script apaga a pasta temporária do
  runner (dump e manifesto claros saem logo depois da criptografia). O
  passo "Limpeza" do workflow apaga de novo e remove o PostgreSQL
  descartável.
- **B2:** o que já foi gravado **fica**, mesmo numa falha. O script não
  tenta apagar (nem consegue). Esses objetos seguem a retenção e as regras
  de ciclo de vida (seção 8), como os completos.

## 2. Quanto histórico pode ser perdido e como saber que o backup não rodou

- **Intervalo pretendido: 24 h.** O agendamento é diário, às 06:17 UTC
  (03:17 em Brasília). Isso é a meta, não uma perda máxima garantida.
- **A exposição real é a idade do último backup válido** (a pasta mais
  recente com `resumo.json`, pelo `pontoDeRecuperacao` dela). Ela cresce:
  - com o atraso do GitHub, que pode atrasar ou, em carga alta, pular uma
    execução agendada;
  - com cada execução que falha (mais cerca de 24 h por dia de falha);
  - com o tempo até alguém agir depois de um alerta.
- **O que o Neon cobre:** enquanto o Neon do piloto existir e estiver
  acessível, o histórico de 6 h do plano Free cobre as últimas horas. Ele
  não serve se o projeto se perder ou ficar inacessível.

**Como saber que algo deu errado.** São três checks no Healthchecks.io
(seção 3.3), com e-mail e lembretes enquanto qualquer um estiver fora:

| Check | Agenda e tolerância | Fica fora ("down") quando |
|---|---|---|
| `backup-diario` | cron `17 6 * * *` UTC, 2 h | o job não começa até 08:17 UTC (ausência); começa e não termina dentro da tolerância (travado, ou sucesso não aceito); ou manda `/fail` (falha, pausa, teste) |
| `backup-avisos` | cron `17 6 * * *` UTC, 2 h | há aviso de consumo, crescimento ou armazenamento (`/fail` com os códigos); ou não recebe nada (o job nem rodou) |
| `conferencia-mensal` | período de 31 dias, 4 dias de tolerância | a conferência mensal (seção 6) reprovou, ou passou da data |

Também valem:

- **Qualquer saída diferente de zero:** o GitHub marca o job como falho e
  manda e-mail para quem editou o agendamento por último. Isso vale mesmo
  sem o Healthchecks, inclusive para `backup_concluido_monitoramento_falhou`.
- **Conferência manual:** a pasta mais recente com `resumo.json` no B2 e o
  `pontoDeRecuperacao` dela.

**Limite conhecido:** uma falha na leitura da configuração acontece antes do
`/start`. Nesse caso, o aviso vem da ausência no Healthchecks (depois da
tolerância) e do e-mail do GitHub, não de um `/fail`.

## 3. Configuração pelo responsável (feita uma vez, fora do código)

Os segredos são digitados só nas telas dos serviços ou no `psql` com
`\password`. Nunca no chat, em arquivo do repositório ou em log. Nenhum
serviço desta seção recebe cartão nem forma de pagamento (seção 12).

### 3.1 Chave age (offline)

1. Instalar o age (<https://github.com/FiloSottile/age>, release oficial)
   num computador de confiança.
2. Gerar o par **clássico**: `age-keygen -pq=false -o backup-piloto.key`.
   - O age 1.3 ou mais novo gera por padrão uma chave pós-quântica
     (`age1pq1...`). O age do Ubuntu que o job instala (1.1) não cifra para
     ela, e o script recusa com `ERR_DESTINATARIO_AGE_POS_QUANTICO`.
   - Com um age antigo, sem a opção `-pq`, basta
     `age-keygen -o backup-piloto.key`.
3. Anotar a linha `# public key: age1...`: é o `AGE_RECIPIENT`, que não é
   segredo.
4. Guardar o arquivo `backup-piloto.key` inteiro no gerenciador de senhas
   do responsável.
5. Fazer uma cópia offline (papel ou pendrive) em **outro local físico**.
6. Apagar o arquivo do disco.

Sem a chave privada, nenhum backup pode ser lido, nem pelo responsável.
Perder as duas cópias é perder todos os backups.

### 3.2 Backblaze B2

1. **Criar a conta sem cartão,** com 2FA.
   - Guardar os códigos de recuperação junto da cópia offline da chave.
   - A página de cadastro dizia "No credit card required" em 16/12/2026.
   - **Se o cadastro pedir cartão ou forma de pagamento, parar** e decidir
     antes de seguir.
2. **Limites de gasto** (*Caps & Alerts*, na conta):
   - pôr os tetos diários de armazenamento, download e transações no menor
     valor que a tela aceitar, idealmente US$ 0;
   - ligar os alertas por e-mail.

   Cuidado com dois pontos:
   - a documentação diz que, sem teto, a cobrança não tem limite;
   - não foi confirmado nas fontes oficiais se a tela aceita teto de
     US$ 0, nem o que acontece numa conta sem forma de pagamento que passe
     da faixa grátis.

   **Conferir isso na própria tela e anotar em "Estado e retomada".** Com
   teto atingido, o envio passa a ser recusado (`403 cap_exceeded`): o
   backup falha e avisa, sem cobrar.
3. Criar o bucket **privado** `agenda-cloud-backup-piloto` com **Object Lock
   ligado na criação**.
   - Hoje a Backblaze permite ligar o Object Lock também num bucket
     existente, mas nunca desligar. Criar já com ele evita uma janela sem
     trava.
   - Retenção padrão: **compliance, 35 dias**. Vale se um envio vier sem
     retenção própria (os registros de consumo usam 35 dias).
   - **Arquivo de folga, antes da primeira execução.** Ele garante a
     franquia de download do primeiro ciclo (seção 12, "Download do B2").
     São 100 MB de zeros, sem nenhum dado. Criar no PowerShell:

     ```powershell
     $f = [IO.File]::Create("$HOME\Downloads\folga-sem-dados.bin"); $f.SetLength(100MB); $f.Close()
     ```

     - Enviar pela interface (*Upload/Download*) para a pasta `reserva/`
       do bucket.
     - Fica travado por 35 dias pela retenção padrão e depois continua
       guardado, sem custo.
     - Apagar o arquivo local depois do envio.
4. Criar as regras de ciclo de vida (*Lifecycle Settings* do bucket, com a
   conta do responsável, não com a chave do backup). Usar o JSON de
   `docs/runbooks/backup-piloto/regras-ciclo-de-vida.json`, o mesmo que os
   testes usam:

   | Prefixo | Esconder após | Apagar após esconder | Trava do Object Lock |
   |---|---|---|---|
   | `piloto/diario/` | 36 dias | 1 dia | 35 dias |
   | `piloto/consumo/` | 36 dias | 1 dia | 35 dias |
   | `piloto/mensal/` | 400 dias | 1 dia | 13 meses e 1 dia, no máximo 398 dias |

   Por que existem e por que esses números: seção 8.
5. Criar uma chave de aplicação **restrita a esse bucket**.
   - Com `listFiles`, `readFiles`, `writeFiles`, `readFileRetentions` e
     `writeFileRetentions`.
   - Sem `deleteFiles`, `bypassGovernance`, `writeBucketRetentions` ou
     qualquer capacidade de outra conta ou bucket.
   - `writeFileRetentions` é necessária para gravar a retenção de cada
     arquivo. Em compliance, ela só consegue estender a data, nunca
     encurtar.
   - `readFiles` e `readFileRetentions` são necessárias para a conferência
     da versão gravada depois do envio.
   - `listFiles` é necessária para o mensal, o consumo do mês e o
     armazenamento (lista as versões).
6. Anotar o `keyID` e a `applicationKey`, que só aparece uma vez. Ir direto
   para o passo 3.5 sem salvar em arquivo.
7. Anotar o endpoint S3 do bucket (`https://s3.<região>.backblazeb2.com`).

### 3.3 Healthchecks.io (monitor, plano Hobbyist gratuito)

1. Criar a conta (plano Hobbyist, US$ 0, até 20 checks) com 2FA.
   - Se o cadastro pedir cartão, parar.
   - Guardar os códigos de recuperação junto dos da Backblaze.
2. Criar um projeto `agenda-cloud` e os três checks:
   - `backup-diario`: *Schedule* "Cron", expressão `17 6 * * *`, fuso UTC,
     *Grace Time* 2 horas;
   - `backup-avisos`: igual ao anterior;
   - `conferencia-mensal`: *Schedule* "Simple", período 31 dias,
     *Grace Time* 4 dias.
3. Em cada check, na integração **Email**, deixar ligado o e-mail do
   responsável (vem ligado por padrão no projeto).
4. **Lembretes enquanto houver falha:** em *Account Settings > Email
   Reports*, ligar os lembretes enquanto algum check estiver fora. A
   documentação oferece de hora em hora ou diários, sem restrição de
   plano. Escolher diários.
5. Copiar a **Ping URL** de cada check, no formato
   `https://hc-ping.com/<uuid>`:
   - `backup-diario` e `backup-avisos` vão como os secrets
     `HC_PING_BACKUP` e `HC_PING_AVISOS` (passo 3.5);
   - a de `conferencia-mensal` fica no gerenciador de senhas, porque é
     usada na conferência mensal (seção 6).

   O script recusa a forma com chave de ping e slug.
6. Um check novo só alerta depois do primeiro ping. A ativação (seção 4)
   inicializa os três.

### 3.4 Papel `agenda_backup` no Neon (escrita de configuração no piloto)

**Exige autorização explícita do responsável para esta etapa.** Não é
migration.

Pelo `psql` com a URL **direta** do dono do banco e `sslmode=verify-full`,
nunca pelo editor SQL do console, que guarda a senha no histórico. O
conteúdo está em `docs/runbooks/backup-piloto/papel-agenda-backup.sql`:

```bash
psql "<URL direta do neondb_owner, sslmode=verify-full>" -v ON_ERROR_STOP=1 -f docs/runbooks/backup-piloto/papel-agenda-backup.sql
```

O `\password` pede a senha nova duas vezes, sem eco.

**O mesmo arquivo é testado no CI:**

- `backend/test/backup-migrations.backup-e2e-spec.ts` aplica todas as
  migrations do manifesto como um `neondb_owner` sem superusuário;
- aplica este arquivo trocando só a linha do `\password`;
- faz backup e restauração;
- prova que uma tabela criada depois pelo dono já entra no backup.

- **O que o script confere a cada execução**, pelos privilégios efetivos
  (herdados de outros papéis e de `PUBLIC`, inclusive por coluna), em todos
  os schemas que não são do sistema. Não basta o nome `agenda_backup` nem o
  `default_transaction_read_only`, que é só uma camada a mais. O papel não
  pode:
  - ter atributo de administração;
  - criar objetos no banco ou em schema;
  - ser dono de schema, tabela ou função;
  - ser membro de outro papel (com `SET ROLE`, escreveria mesmo sem herdar
    privilégios); os papéis de leitura predefinidos (`pg_read_all_data` e
    afins) são aceitos;
  - ter `INSERT`, `UPDATE`, `DELETE`, `TRUNCATE` ou `TRIGGER` em tabela ou
    view, nem `INSERT`/`UPDATE` em coluna;
  - ter `USAGE` ou `UPDATE` em sequência (`nextval`/`setval`);
  - executar função `SECURITY DEFINER`.

  Ele também precisa ler todas as tabelas e sequências de `public`.
- **Não criar o papel pela tela "Roles" do console do Neon.** Papéis criados
  por lá entram em `neon_superuser`, e o script recusa o papel com
  `ERR_PAPEL_COM_ATRIBUTO_DE_ADMINISTRACAO`, `ERR_PAPEL_PODE_CRIAR_OBJETOS`
  ou `ERR_PAPEL_MEMBRO_DE_OUTRO_PAPEL`.
- **Limite:** como qualquer papel com `LOGIN`, ele ainda pode criar tabelas
  temporárias (o `TEMP` vem de `PUBLIC`) e large objects. Nenhum dos dois
  altera as tabelas do piloto. O `default_transaction_read_only` e a
  transação `READ ONLY` do script bloqueiam os dois.
- **`FOR ROLE neondb_owner` precisa ser o papel que roda as migrations.**
  Se for outro, troque o nome. Uma tabela nova sem `SELECT` para o backup
  faz o script parar com `ERR_PAPEL_NAO_LE_TUDO`, nunca gerar um backup
  incompleto.
- **Antes e depois:** `npm run pilot:check-database`, pelo roteiro de
  sempre.

### 3.5 Repositório privado de operação

1. Criar `Welington753/agenda-cloud-operacao` como **privado**, vazio, sem
   cadastrar forma de pagamento no GitHub.
   - Sem forma de pagamento, o uso acima da cota é bloqueado, não cobrado
     (documentação do GitHub, conferida em 16/12/2026).
2. Em *Settings > Actions > General*:
   - permitir só as actions `actions/checkout` e `actions/setup-node`;
   - *Workflow permissions* em "Read repository contents".
3. Em *Settings > Secrets and variables > Actions*, criar os **secrets**:
   - `PILOTO_BACKUP_URL`: URL direta do endpoint do piloto, com o papel
     `agenda_backup` e `sslmode=verify-full`;
   - `B2_KEY_ID` e `B2_APP_KEY`;
   - `HC_PING_BACKUP` e `HC_PING_AVISOS`.
4. No mesmo lugar, criar as **variables**:
   - `AGE_RECIPIENT` (a chave pública);
   - `B2_BUCKET` e `B2_ENDPOINT`;
   - `PILOT_ENDPOINT_ID` e `PRODUCTION_ENDPOINT_ID`, os mesmos IDs dos
     roteiros de publicação.

   `BACKUP_PAUSA_ATE` **não** é criada agora: só na emergência (seção 7).
5. Copiar `docs/runbooks/modelos/backup-piloto.yml` deste repositório para
   `.github/workflows/backup-piloto.yml` do repositório de operação.
   - Trocar `SUBSTITUIR_PELO_SHA_REVISADO_DO_AGENDA_CLOUD` pelo SHA completo
     do merge revisado do B1 (ou posterior).
   - Conferir `PG_MAJOR` contra a versão do Neon (`SHOW server_version`).
     O script recusa `pg_dump` mais antigo que o servidor.

### 3.6 Render (notificações)

Em *Workspace Settings > Notifications*: e-mail, "Only failure
notifications". Não faz parte do backup, mas é do mesmo pacote de avisos.

## 4. Ativação com testes reais (com autorização explícita)

Cada item tem que ser visto acontecer, não presumido. Anotar data e
resultado em "Estado e retomada" de `docs/plans/backup-e-monitoramento.md`.

1. **Notificação.** No Healthchecks, em *Integrations > Email*, usar "Send
   test notification". O e-mail tem que chegar (olhar também o spam).
2. **Falha.**
   - *Actions > Backup diário do piloto > Run workflow* com `teste` =
     `falha`.
   - O job sai com 1 e `RESULTADO: teste_de_falha`.
   - O `backup-diario` fica "down" com o corpo `TESTE_DE_FALHA`, e chega o
     e-mail.
   - No dia seguinte, se ainda estiver fora, chega o lembrete.
3. **Recuperação e primeira execução real.** *Run workflow* com `teste` =
   `nenhum`. No log, conferir:
   - `MODO: piloto`, `PAPEL: somente leitura` e `RESTAURACAO_IGUAL: true`;
   - `TRANSFERENCIA_ESTIMADA: ...`, `CRIPTOGRAFIA_OK` e
     `BACKUP_CONCLUIDO: mensal retencaoAte=...` (a primeira execução do mês
     é a mensal);
   - `CONSUMO_REGISTRADO: estimada ...`, `AVISOS: nenhum` e
     `RESULTADO: backup_ok`.

   No Healthchecks:
   - o `backup-diario` volta a "up" e chega o e-mail de recuperação;
   - o `backup-avisos` recebe o primeiro sinal e fica "up".
4. **Ausência.**
   - Criar um 4º check temporário `teste-ausencia`, *Simple*, período
     1 minuto e tolerância 1 minuto.
   - Mandar um ping abrindo a Ping URL dele no navegador.
   - Não mandar mais nada. Em poucos minutos ele fica "down" e chega o
     e-mail.
   - Apagar o check.
5. **Inicialização dos três monitores.**
   - `backup-diario` e `backup-avisos` já receberam sinal no item 3.
   - Fazer a primeira conferência mensal (seção 6) no mesmo dia, para
     iniciar `conferencia-mensal`.
   - O item só fecha com os **três em "up"**.
6. **Object Lock.** No B2, abrir a pasta do item 3. Os três arquivos devem
   estar lá:
   - cada um com *File Lock* "Compliance" até a data do resumo;
   - com uma única versão.

   Tentar apagar um deles pela interface: o B2 deve recusar.
7. **Ciclo de vida, dia 38.** No 38º dia depois do primeiro backup diário,
   em *Browse Files* com "Show all versions", o primeiro diário e o
   primeiro registro de consumo não podem mais aparecer.
   - O `backup-avisos` também acusa `ARMAZENAMENTO_CICLO_DE_VIDA_ATRASADO`
     se uma versão diária passar de 40 dias.
   - Se aparecer, revisar as regras antes de mudar qualquer outra coisa.

**O que só a ativação prova:**

- o Object Lock real do B2 e as permissões da chave de aplicação;
- os cabeçalhos que o B2 devolve: `x-amz-version-id` no PUT e no HEAD, e
  os de retenção no HEAD;
- a listagem `ListObjectsV2` e `ListObjectVersions` do B2;
- o aceite dos pings e os e-mails do Healthchecks;
- o tempo real e a transferência real contra o Neon;
- o papel `agenda_backup` real passando na conferência de privilégios.

O CI deste repositório prova o resto com PostgreSQL e age reais, dados
fictícios, simuladores de S3 e do Healthchecks, um modelo do B2 (retenção e
ciclo de vida em 450 dias simulados) e as migrations reais.

## 5. Recuperação de emergência (sem GitHub e sem Neon)

Precisa de:

- acesso à conta Backblaze;
- a chave age (gerenciador de senhas ou cópia offline);
- `age`, `pg_restore` e `psql` da mesma versão maior do backup, ou mais
  nova, instalados de fontes oficiais;
- um PostgreSQL novo e vazio: outro projeto Neon, outro provedor ou um
  servidor próprio.

1. No B2, escolher a pasta mais recente **com `resumo.json`**.
   - Baixar o `resumo.json` e conferir o `pontoDeRecuperacao`.
   - Baixar `piloto-neondb.dump.age` e `manifesto.json.age` para uma pasta
     fora de qualquer repositório. Cada chave deve ter uma só versão. Se
     tiver mais de uma, baixar a de `objetos.<arquivo>.versao` do resumo
     (*Browse Files* com "Show all versions") e investigar a outra antes de
     confiar nela.
   - Conferir o sha256 de cada `.age` contra `objetos.dump.sha256` e
     `objetos.manifesto.sha256` do resumo. O script da seção 6 faz isso.
2. Salvar a chave como arquivo temporário (por exemplo,
   `backup-piloto.key`) e decifrar os dois arquivos:

   ```bash
   age -d -i backup-piloto.key -o manifesto.json manifesto.json.age
   age -d -i backup-piloto.key -o piloto-neondb.dump piloto-neondb.dump.age
   ```
3. Conferir o hash. O valor tem que ser igual a `dump.sha256` do
   `manifesto.json`:

   ```bash
   sha256sum piloto-neondb.dump   # PowerShell: Get-FileHash piloto-neondb.dump
   ```
4. Restaurar no banco novo e vazio:

   ```bash
   pg_restore -d "<url do banco novo, sslmode=verify-full>" --no-owner --no-privileges --exit-on-error --single-transaction piloto-neondb.dump
   ```
5. Conferir o resultado:
   - **Com este repositório disponível:** os passos 2 a 4 e a conferência
     da fotografia saem num comando só, pelo script de recuperação, com o
     destino informado de propósito. Em `backend/` (PowerShell):

     ```powershell
     $env:RECUPERACAO_DUMP = "<pasta>\piloto-neondb.dump.age"
     $env:RECUPERACAO_MANIFESTO = "<pasta>\manifesto.json.age"
     $env:RECUPERACAO_RESUMO = "<pasta>\resumo.json"
     $env:RECUPERACAO_IDENTIDADE = "<arquivo temporário da chave>"
     $env:RECUPERACAO_URL = "<url do banco novo e vazio, sslmode=verify-full>"
     $env:RECUPERACAO_PASTA = "<pasta de trabalho já criada, fora do repositório>"
     $env:AGE_BIN = "$HOME\AgendaCloud-ferramentas\age\age.exe"
     $env:PG_BIN = "<pasta com o pg_restore 17>"
     node scripts/recuperar-backup-piloto.mjs
     ```

     - Esperar `RESULTADO: recuperacao_conferida`. O script recusa banco
       com tabelas em `public` e apaga os decifrados mesmo se falhar.
     - Depois, rodar `npm run pilot:check-database` contra o banco novo.
     - Fechar o terminal no fim, para as variáveis sumirem.
     - A conferência mensal (seção 6) **não** serve para isso: ela só
       restaura no descartável que ela mesma cria.
   - **Sem o repositório:** comparar a contagem de cada tabela
     (`SELECT count(*) FROM <tabela>`) com `contagens` do manifesto.
6. Apagar o dump e o manifesto decifrados e o arquivo temporário da chave.
7. Apontar a API para o banco novo (`DATABASE_URL` e `DIRECT_URL` no
   Render) é uma decisão à parte, que segue o roteiro de publicação.

## 6. Conferência mensal de restauração (cerca de 15 min)

Prova o que o job não consegue provar sem a chave privada: que a chave
offline abre o arquivo cifrado e que esse arquivo restaura igual ao
manifesto. É isolada:

- o script cria um PostgreSQL 17 descartável no próprio computador
  (127.0.0.1, TLS, senha aleatória) e **só restaura nele**;
- `RECUPERACAO_URL` e `RECUPERACAO_CA` que estejam no ambiente são
  ignoradas, com um aviso no log. Nenhum banco existente é usado como
  destino. O processo de recuperação recebe só as variáveis que o script
  monta, nada do ambiente do terminal;
- apaga o servidor e os arquivos decifrados no fim, também quando algo
  falha ou quando a execução é interrompida (Ctrl+C);
- não fala com o Neon nem com o GitHub.

**Rotina mensal** (no início de cada mês, depois do mensal):

1. No B2, baixar para uma pasta fora do repositório os três arquivos da
   pasta mensal mais recente com `resumo.json`.
2. Salvar a chave age num arquivo temporário (gerenciador de senhas).
3. Em `backend/` (PowerShell):

   ```powershell
   $env:CONFERENCIA_PASTA = "<pasta com os três arquivos>"
   $env:RECUPERACAO_IDENTIDADE = "<arquivo temporário da chave>"
   $env:AGE_BIN = "$HOME\AgendaCloud-ferramentas\age\age.exe"
   $env:PG_BIN = "$HOME\AgendaCloud-ferramentas\pg17x\pgsql\bin"   # com initdb e pg_ctl
   $env:HC_PING_CONFERENCIA = "<Ping URL do check conferencia-mensal>"
   node scripts/conferencia-mensal-backup.mjs
   ```

   - No Linux ou macOS, as mesmas variáveis com `export`.
   - `AGENDA_OPS_DIR` muda a pasta do registro, que por padrão é
     `~/AgendaCloud-operacoes`.
   - Precisa do `openssl`: no Windows, usa o do Git for Windows.
4. Esperar `RESULTADO: conferencia_aprovada (<n> tabelas, <m> migrations)`.
   O script grava o registro, **sem dados**, em
   `~/AgendaCloud-operacoes/conferencia-mensal-<data>/registro.json`, com:
   - o resultado;
   - o backup conferido;
   - se o servidor e os decifrados foram apagados.

   Com o `HC_PING_CONFERENCIA` configurado e válido, o check recebe
   **exatamente um sinal por execução**:
   - sucesso, só com a restauração conferida, o servidor e os decifrados
     apagados e o registro gravado;
   - `/fail` em qualquer outra saída, inclusive arquivo ausente, resumo
     inválido, PostgreSQL descartável que não sobe, restauração reprovada,
     limpeza que falha, registro que não grava, erro inesperado e
     interrupção. O corpo leva o código do **primeiro** erro; se a limpeza
     também falhar, o código dela vem depois, sem substituir o primeiro.

   Se a linha `LIMPEZA:` mostrar `false`, apagar à mão a pasta
   `agenda-cloud-conferencia-*` da pasta temporária do sistema
   (`$env:TEMP` no Windows) e conferir que nenhum `postgres` ficou aberto.
5. Apagar o arquivo temporário da chave e os três arquivos baixados.
6. **No mesmo dia, ler os painéis:**
   - no Neon, o consumo do mês (CU-h e transferência, seção 7);
   - no Render, se há falha de serviço;
   - no Healthchecks, os três checks em "up".
7. Anotar data e resultado em "Estado e retomada".

Restaurar num banco que já existe é recuperação de emergência, não
conferência: só pelo `scripts/recuperar-backup-piloto.mjs`, com o destino
informado de propósito (seção 5, passo 5).

## 7. Orçamento de transferência do Neon, avisos e emergência

**Limites do Neon Free** (página de planos, conferida em 16/12/2026):

- 100 CU-h por projeto por mês;
- 5 GB de transferência (egress) por projeto por mês;
- ao passar de qualquer um, a computação é **suspensa** até o próximo
  ciclo (HTTP 402). Não há cobrança: o plano não tem cartão.

A transferência conta **todo** o uso do sistema, e não só o backup.

**Orçamento do backup: 10% da transferência.**

- São 500 MB por mês, ou cerca de 16 MB por dia (500 MB / 31).
- O alerta antigo de 50 MB por dia saiu: ele cabia sozinho em quase um
  terço do mês.

**Como se estima** (por execução, no resumo e no log):
`tamanho do SQL plano × 1,25 + 50 KB`.

- O SQL plano sai do próprio dump, no runner, sem nova leitura do Neon.
- O 1,25 cobre o protocolo e o TLS.
- Os 50 KB fixos cobrem as consultas de conferência.
- **É estimativa, não medição.** O tamanho em disco do banco também não
  mede a transferência. A medida real fica no painel do Neon.

**Por que os números antigos eram 60 MB e 15 MB por mês:** medem coisas
diferentes.

- **60 MB** era o teto conservador de 29/10: "menos de 2 MB por dia" × 30,
  com o banco de 111 KB da época.
- **15 MB** era a estimativa central de 16/12: SQL plano de 468 KB × 31
  execuções, sem margem nem repetições.
- **Hoje vale só a fórmula acima:** cerca de 0,64 MB por execução, ou
  18 a 20 MB por mês. Isso dá uns 4% do orçamento.

**Consumo acumulado do mês.** Toda execução que chega a rodar o script
grava um registro em `piloto/consumo/`, inclusive:

- execuções manuais;
- reexecuções;
- falhas.

O valor de cada registro:

| Caso | Valor registrado (`base`) |
|---|---|
| concluiu a estimativa | a estimativa (`estimada`) |
| tocou o Neon e falhou antes de estimar | a última estimativa do mês, ou 2 MB sem nenhuma (`presumida`, conservador) |
| não chegou ao Neon (configuração, pausa) | 0 (`sem-neon`) |

Se o próprio registro falhar (B2 fora do ar), sai o aviso
`CONSUMO_NAO_REGISTRADO`. A contagem dessa execução se perde, e a lista de
execuções do GitHub fica como conferência manual.

**Avisos** (pelo check `backup-avisos`, com e-mail e lembretes). O nível
vale pelo **pior** entre:

- a execução contra o orçamento diário;
- o acumulado do mês;
- o mês projetado (acumulado + estimativa × dias restantes).

| Código | Diário | Mês (acumulado ou projetado) |
|---|---|---|
| `CONSUMO_ATENCAO` | 50% (8 MB) | 250 MB |
| `CONSUMO_ALTO` | 80% | 400 MB |
| `CONSUMO_ACIMA_DO_ORCAMENTO` | 100% | 500 MB |
| `CRESCIMENTO` | estimativa mais de 50% acima da do mensal do mês anterior | |

**A frequência nunca muda sozinha.** Nenhum caminho do código pula ou
espaça execuções; o backup roda inteiro em qualquer nível.

**CU-h.** Se o banco estiver dormindo, cada execução o acorda por alguns
minutos: cerca de 1 de 100 CU-h por mês. É estimativa; conferir no painel
na rotina mensal.

### Emergência: o consumo ameaça a disponibilidade

Toda medida depende de decisão do responsável e fica registrada em "Estado e
retomada".

1. Chega o e-mail do `backup-avisos`. Ler o consumo **real** do mês no
   painel do Neon, que inclui o uso do sistema e que o backup não enxerga.
2. Se o total do Neon ameaçar a suspensão, a disponibilidade do sistema vem
   antes do backup. Opções, nesta ordem:
   - **Pausa explícita com prazo.**
     - Criar a variable `BACKUP_PAUSA_ATE=AAAA-MM-DD` no repositório de
       operação (UTC, inclusive, no máximo 7 dias à frente).
     - O job continua rodando todo dia, sem tocar o Neon, e manda `/fail`
       com `BACKUP_PAUSADO_ATE_<data>`. O check fica fora, com e-mail e
       lembretes.
     - Depois da data, o backup volta sozinho. Apagar a variable.
     - Data inválida ou além de 7 dias faz o job falhar
       (`ERR_PAUSA_INVALIDA`, `ERR_PAUSA_ACIMA_DE_7_DIAS`).
     - Para pausar mais, renovar a data de novo, conscientemente.
   - **Frequência semanal.** Só por commit no repositório de operação (o
     `cron` do workflow), com o check `backup-diario` e o `backup-avisos`
     ajustados junto. Sem ajustar os checks, eles acusam ausência: a
     mudança nunca é silenciosa.
   - **Fazer nada até a virada do ciclo** e aceitar o risco, registrado.
3. Nunca contratar plano pago sem autorização.
4. Antes de qualquer pausa longa, se o Neon ainda responder, tirar um backup
   manual (*Run workflow*).

## 8. Armazenamento e retenção

**O que conta.** O total vem de `ListObjectVersions` sobre `piloto/`. Soma
**todas** as versões que o B2 guarda e cobra:

- as atuais e as antigas;
- as escondidas pelas regras, que continuam ocupando espaço até a exclusão;
- as pastas incompletas;
- os registros de consumo.

Os marcadores de exclusão só entram na contagem.

**Avisos** (pelo `backup-avisos`):

- `ARMAZENAMENTO_ACIMA_DO_LIMITE`: total acima de 1 GB, 10% dos 10 GB
  grátis;
- `ARMAZENAMENTO_CICLO_DE_VIDA_ATRASADO`: alguma versão diária ou de
  consumo com mais de 40 dias, ou mensal com mais de 405. Significa que as
  regras não estão apagando;
- `ARMAZENAMENTO_NAO_AVALIADO`: a listagem falhou. Não impede o backup.

**Por que as regras de ciclo de vida são necessárias:** o fim da retenção
do Object Lock só **permite** apagar; nada é apagado sozinho. Sem as
regras, cada backup fica para sempre e o armazenamento cresce sem parar:
cerca de 365 cópias por ano, em vez de cerca de 50.

**Por que esses números:**

- As regras rodam uma vez por dia.
- A Backblaze diz que uma versão travada não é apagada. Por isso as duas
  etapas caem depois do fim da trava:
  - o diário trava por 35 dias; é escondido em 36 e apagado em 37;
  - o mensal trava por 13 meses e 1 dia, no máximo 398 dias (o mensal
    tardio, do fim do mês, também cabe); é escondido em 400 e apagado
    em 401.

**O que foi testado** (`backend/test/retencao-b2.spec.ts`): um modelo do B2
roda 450 dias simulados, com:

- trava compliance, retenção que só se estende e versões escondidas;
- regras uma vez por dia, exclusão só de versão escondida e destravada;
- mensais, reexecuções, falhas no meio e pausa.

A documentação não diz se o B2 deixa esconder uma versão ainda travada.
Por isso o modelo roda das duas formas. Em ambas:

- nada some antes da data da trava;
- diários e registros de consumo saem entre 37 e 39 dias;
- mensais saem entre 400 e 403 dias;
- o regime estável fica perto de 37 diários e 13 a 15 mensais, abaixo do
  limite e sem aviso;
- **sem as regras**, o armazenamento cresce e o aviso de idade dispara até
  o dia 45;
- uma regra errada (esconder em 10 dias) não apaga nada antes da data.

**A chave do backup continua sem `deleteFiles`:** quem apaga é o próprio B2,
pelas regras do bucket. Uma chave vazada não consegue apagar nem encurtar
nada.

**Limite:** o comportamento real do B2 só é provado na ativação
(seção 4, item 7).

## 9. Troca da chave age

1. Gerar um par novo (seção 3.1, com `-pq=false`) e trocar a variable
   `AGE_RECIPIENT`.
2. **Guardar a chave antiga** até o último backup cifrado com ela expirar.
   Os mensais duram 13 meses.
3. Fazer a conferência mensal com a chave nova logo após a primeira
   execução com ela.

Se a chave privada vazar: trocar o par na hora e tratar todos os backups
cifrados com a chave antiga como expostos. Eles contêm hashes de senha e
contatos de clientes.

## 10. Quando o backup falha ou avisa

O log mostra `ERRO: <código>` e `RESULTADO: backup_falhou` (ou
`backup_incerto`, `backup_pausado`, `teste_de_falha`). O mesmo código vai
no corpo do `/fail` do Healthchecks. Com
`RESULTADO: backup_concluido_monitoramento_falhou`, o backup vale e só o
monitor falhou. Nenhum código traz URL, senha, nome de tabela ou dado.

| Código | O que fazer |
|---|---|
| `TESTE_DE_FALHA` | Execução manual de teste do alerta. Nada a fazer |
| `BACKUP_PAUSADO_ATE_<data>` | Pausa decidida pelo responsável (seção 7). Volta sozinha depois da data |
| `ERR_PAUSA_INVALIDA`, `ERR_PAUSA_ACIMA_DE_7_DIAS` | Corrigir ou apagar a variable `BACKUP_PAUSA_ATE` |
| `ERR_REPOSITORIO_*`, `ERR_PILOTO_FORA_DO_GITHUB_ACTIONS`, `ERR_VISIBILIDADE_NAO_CONFERIDA` | O workflow está no lugar errado ou o repositório deixou de ser privado. Não contornar: conferir o repositório |
| `ERR_VARIAVEL_AUSENTE_*`, `ERR_*_INVALIDO`, `ERR_*_INESPERAD*`, `ERR_HC_PING_*` | Secret ou variable ausente ou fora do formato. Corrigir na tela do repositório |
| `ERR_SENTRY_CRON_URL_SUBSTITUIDA_POR_HC_PING` | Sobrou o secret do Sentry: apagar `SENTRY_CRON_URL` e usar `HC_PING_BACKUP` e `HC_PING_AVISOS` |
| `ERR_DESTINATARIO_AGE_POS_QUANTICO` | A chave foi gerada sem `-pq=false` (seção 3.1). Gerar o par clássico e trocar `AGE_RECIPIENT` |
| `ERR_ENDPOINT_*`, `ERR_POOLER`, `ERR_TLS_AFROUXADO`, `ERR_PAPEL_DIFERENTE_DE_AGENDA_BACKUP` | `PILOTO_BACKUP_URL` não é a URL direta do piloto com o papel de backup |
| `ERR_PAPEL_*` | O papel ganhou permissão demais ou deixou de ler uma tabela (migration nova). O log diz qual (`PAPEL: ERR_PAPEL_PODE_ESCREVER`, `..._MEMBRO_DE_OUTRO_PAPEL`, `..._EXECUTA_FUNCAO_SECURITY_DEFINER` etc.). Corrigir os `GRANT`/`REVOKE` da seção 3.4, nunca usar o dono |
| `ERR_PG_DUMP_MAIS_ANTIGO_QUE_O_SERVIDOR` | O Neon subiu de versão: ajustar `PG_MAJOR` no workflow |
| `ERR_PG_DUMP`, `ERR_DUMP_VAZIO` | Neon fora do ar, **suspenso por cota** (seção 7) ou senha trocada. Ver o `DETALHE` e o painel do Neon |
| `ERR_PG_RESTORE`, `ERR_RESTAURACAO_DIFERENTE_DO_SNAPSHOT` | O dump não restaura igual. Não enviar nada à mão; investigar antes da próxima execução |
| `ERR_CRIPTOGRAFIA*`, `ERR_AGE_AUSENTE` | Pacote age do runner. Rodar de novo; se repetir, conferir o passo de instalação |
| `ERR_ENVIO`, `ERR_ENVIO_INCERTO`, `ERR_OBJETO_*`, `ERR_DOWNLOAD_DIFERENTE_DO_ENVIADO` | Chave do B2 sem a capacidade certa, bucket sem Object Lock ou versionamento, **teto de gasto atingido** (`cap_exceeded`) ou B2 fora do ar. Nenhum `resumo.json` novo: a pasta é incompleta |
| `ERR_RESUMO_INCERTO` (`backup_incerto`) | O `resumo.json` foi enviado, mas o B2 não respondeu à conferência. Abrir no B2 a `PASTA` que o log mostra. Se houver `resumo.json` com a `execucao` desta execução e *File Lock* "Compliance", o backup vale (a seção 6 confirma). Sem ele, a pasta é incompleta. Não apagar nada. Rodar de novo |
| `ERR_SINAL_OK_NAO_CONFIRMADO` (`backup_concluido_monitoramento_falhou`) | O backup foi concluído e conferido; o Healthchecks não aceitou o sucesso nem na segunda tentativa. A pasta com `resumo.json` vale. Conferir `HC_PING_BACKUP` e o status do Healthchecks. Não precisa refazer o backup |

**Avisos** (corpo do `/fail` do `backup-avisos`; o backup em si correu):

| Código | O que fazer |
|---|---|
| `CONSUMO_ATENCAO`, `CONSUMO_ALTO`, `CONSUMO_ACIMA_DO_ORCAMENTO`, `CRESCIMENTO` | Ler o painel do Neon e seguir a emergência da seção 7. Nunca reduzir a frequência sem registro |
| `CONSUMO_NAO_REGISTRADO`, `CONSUMO_NAO_AVALIADO` | O B2 não aceitou o registro ou a listagem do consumo. Se repetir, conferir a chave e o teto de gasto do B2 |
| `ARMAZENAMENTO_ACIMA_DO_LIMITE`, `ARMAZENAMENTO_CICLO_DE_VIDA_ATRASADO`, `ARMAZENAMENTO_NAO_AVALIADO` | Conferir as regras de ciclo de vida e o *Browse Files* com "Show all versions" (seção 8) |

**Conferência mensal** (corpo do `/fail` do `conferencia-mensal`; seção 6):

| Código | O que fazer |
|---|---|
| `ERR_ARQUIVO_AUSENTE`, `ERR_RESUMO_FORMATO_INESPERADO` | Baixar de novo os três arquivos da mesma pasta, com `resumo.json`, e conferir o caminho da chave |
| `ERR_CIFRADO_DIFERENTE_DO_RESUMO`, `ERR_DECIFRAR`, `ERR_SHA256_DIFERENTE_DO_MANIFESTO`, `ERR_PG_RESTORE`, `ERR_RESTAURACAO_DIFERENTE_DO_SNAPSHOT`, `ERR_RECUPERACAO_FALHOU` | O arquivo ou a chave não confere. Repetir com outro backup recente; se repetir, tratar como backup não recuperável e investigar antes do próximo mês |
| `ERR_PG_BIN_SEM_INITDB_OU_PG_CTL`, `ERR_CERTIFICADO_LOCAL`, `ERR_INITDB`, `ERR_SERVIDOR_DESCARTAVEL_NAO_LIGOU` | O PostgreSQL descartável não subiu. Conferir `PG_BIN` (pacote com `initdb` e `pg_ctl`) e o `openssl` |
| `ERR_SERVIDOR_NAO_APAGADO`, `ERR_DECIFRADOS_NAO_APAGADOS` | A limpeza falhou. Apagar à mão a pasta `agenda-cloud-conferencia-*` da pasta temporária e conferir que nenhum `postgres` ficou aberto |
| `ERR_REGISTRO_NAO_GRAVADO` | Conferir a pasta `AGENDA_OPS_DIR` e repetir |
| `ERR_CONFERENCIA_INTERROMPIDA` | Execução interrompida (Ctrl+C). Repetir |
| `ERR_INESPERADO` | Ver o `DETALHE` no log, sem segredos, e repetir |

Uma execução manual (*Run workflow*) depois da correção refaz tudo do zero,
numa pasta nova. Uma pasta incompleta no B2 não atrapalha: ela não conta
para a recuperação nem como mensal, e sai pelas regras de ciclo de vida
depois que a retenção vence.

## 11. Se o computador do responsável se perder ou parar

Nada essencial depende do computador:

- o backup roda no GitHub Actions;
- os arquivos ficam no B2;
- os avisos vêm do Healthchecks por e-mail;
- o código e os roteiros estão no GitHub.

**O que precisa estar fora do computador desde a ativação:**

- acesso às contas GitHub, Backblaze, Healthchecks, Neon e Render, com 2FA
  e os códigos de recuperação guardados no gerenciador de senhas e na cópia
  offline;
- a chave age, no gerenciador de senhas e na cópia offline (seção 3.1);
- a Ping URL do `conferencia-mensal`, no gerenciador de senhas.

**Num computador novo:**

1. Instalar, de fontes oficiais:
   - Git;
   - Node 24;
   - PostgreSQL 17 (no Windows, o zip oficial dá `pg_restore`, `initdb` e
     `pg_ctl`);
   - age.
2. Clonar `Welington753/Agenda-Cloud` e rodar `npm ci` em `backend/`.
3. Fazer a conferência mensal (seção 6), ou a recuperação de emergência
   (seção 5).
4. Para publicar, seguir `docs/runbooks/publicacao-piloto-render.md`.

**O que se perde com o computador:**

- os backups manuais antigos e os registros em `~/AgendaCloud-operacoes`;
- as ferramentas baixadas em `~/AgendaCloud-ferramentas`;
- a memória local do assistente.

A fonte de verdade é o que está no repositório (planos com "Estado e
retomada" e roteiros) e no B2.

## 12. Custos estimados e o que geraria cobrança

Valores do piloto em dezembro de 2026. Limites conferidos nas páginas
oficiais em 16/12/2026.

| Serviço | Uso estimado | Limite gratuito | O que geraria cobrança |
|---|---|---|---|
| GitHub Actions (repositório privado) | cerca de 150 min por mês (um job de 4 a 5 min por dia) | cota do plano Free (US$ 12 de computação incluída, cerca de 2.000 min) | nada sem forma de pagamento cadastrada: o uso acima da cota é bloqueado. Não cadastrar cartão |
| Backblaze B2 | cerca de 13 a 17 MB guardados (mais os 100 MB da folga); cerca de 12 a 15 MB **baixados por mês** (detalhe abaixo) | 10 GB de armazenamento; download grátis até 3× o armazenamento médio do ciclo; transações das classes A, B e C sem custo | passar de 10 GB, ou de 3× em download, com forma de pagamento. Tetos em *Caps & Alerts* (seção 3.2). O comportamento de uma conta sem forma de pagamento acima da faixa grátis **não está documentado**: conferir no cadastro |
| Healthchecks.io | 3 checks, cerca de 70 pings por mês | Hobbyist: US$ 0, 20 checks | só mudar de plano |
| Neon (piloto) | cerca de 18 a 20 MB de transferência por mês (de 500 MB reservados) e cerca de 1 CU-h | Free: 5 GB e 100 CU-h por mês | nada: passando do limite, o banco é **suspenso**, não cobrado (por isso o orçamento e a emergência da seção 7) |
| Render | não muda | plano atual | não muda |

**Total previsto: R$ 0, sem cartão em nenhum serviço.**

### Download do B2 (egress)

**Regra oficial** (página de preços da Backblaze, 16/12/2026): o download é
grátis até 3 vezes o armazenamento **médio** do ciclo de cobrança,
calculado em byte-horas; acima disso, US$ 0,01/GB. As transações das
classes A, B e C (envio, `GetObject`, `HeadObject`, listagens) não são
cobradas.

**O que baixa** (todas as verificações de integridade continuam):

| Origem | Quando | Quanto (tamanhos de dez/2026) |
|---|---|---|
| Conferência diária da integridade: o dump e o manifesto cifrados, baixados pela versão e comparados por sha256 com o enviado | toda execução que enviou o dump, inclusive manuais, reexecuções e as que falham depois do envio | cerca de 0,32 MB por execução; **cerca de 10 MB por mês**, a maior parte do total |
| Listagens: mensais do mês, mensal do mês anterior, consumo do mês e `ListObjectVersions` de `piloto/` | toda execução, inclusive a pausada | de 1 a 3 MB por mês, conforme o bucket enche (não está documentado se a resposta de uma listagem conta como download; a estimativa conta) |
| `resumo.json` do mensal anterior (base do aviso de crescimento) | toda execução | cerca de 0,06 MB por mês |
| Conferência mensal (seção 6): os três arquivos baixados pelo responsável | uma vez por mês e na ativação | cerca de 0,32 MB por vez |
| Recuperação de emergência (seção 5) | só se acontecer | cerca de 0,32 MB por vez |

**Estimativa** (modelo dia a dia em `backend/test/estimativa-download-b2.ts`,
provado por `backend/test/download-b2.spec.ts`). Usa falhas no meio,
reexecuções e pausas espalhadas, as regras de ciclo de vida do JSON e o
ciclo de cobrança como mês de calendário:

| Cenário | Download por mês | Franquia do mês | Uso |
|---|---|---|---|
| Regime estável (a partir do 2º mês), sem crescimento | 12 a 14 MB | 37 a 51 MB | 26% a 34% |
| Banco crescendo 10% ao mês, 14 meses | 13 a 40 MB | 41 a 154 MB | 26% a 35% |
| Banco crescendo 50% ao mês, 6 meses | 19 a 96 MB | 54 a 290 MB | 33% a 39% |
| Uma reexecução a cada dois dias | 19 a 21 MB | 55 a 57 MB | 35% a 38% |
| 1º mês, ativação no dia 1 | 12 MB | 16 MB | 75% |
| 1º mês, ativação no dia 10, 15, 20 ou 25, **sem folga** | 3 a 8 MB | 1 a 8 MB | **98% a 288%** |
| 1º mês, ativação em qualquer dia, **com a folga de 100 MB** | até 12 MB | 10 MB ou mais | até 10% |

**Por que o primeiro ciclo é o ponto fraco:** a franquia segue o
armazenamento médio. No mês da ativação quase nada está guardado ainda,
mas a conferência diária já baixa uma cópia por dia. Ativando depois do
dia 10 do ciclo, o download passa da franquia daquele mês.

- **Em dinheiro, é desprezível:** menos de 5 MB acima, menos de
  US$ 0,0001.
- **O risco real é o teto:** com o teto de download em US$ 0, o B2 recusa o
  download (`403 cap_exceeded`). A conferência diária falha com
  `ERR_DOWNLOAD_DIFERENTE_DO_ENVIADO`, nenhum `resumo.json` é gravado e o
  backup falha **todo dia até o ciclo virar**.

**Correção, sem tirar nenhuma verificação:** o arquivo de folga da seção
3.2.

- São 100 MB sem nenhum dado, em `reserva/`, enviados antes da primeira
  execução.
- Eles aumentam o armazenamento médio e, com ele, a franquia: o uso do
  primeiro ciclo cai para no máximo 10% em qualquer dia de ativação.
- Ocupam 1% dos 10 GB gratuitos e ficam fora de `piloto/`. Por isso não
  entram no aviso de 1 GB nem nas regras de ciclo de vida. Ficam no bucket
  para sempre, sem custo.
- Se o ciclo de cobrança real não for o mês de calendário, a folga continua
  valendo, porque não depende do dia.

**O que conferir no painel** (*Reports* da Backblaze) no fim do primeiro
mês: o download do mês contra 3 vezes o armazenamento médio. Anotar em
"Estado e retomada".
