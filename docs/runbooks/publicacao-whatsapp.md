# Publicação do WhatsApp, etapas 1 a 3 (migrations 42 e 43, API e web)

**Situação em 15/12/2026: kit pronto e ensaiado só com dados fictícios (seção 8). Nada foi publicado. Nenhum backup real, acesso ao banco do piloto, migration no piloto, deploy, configuração da Meta ou mensagem real foi feito. O horário (decisão P2) e cada etapa que lê ou muda o piloto dependem de autorização do responsável.**

Roteiro para quem opera o piloto. Nenhuma credencial nem URL de banco aparece aqui: a URL é digitada sem eco ou lida em memória na hora. O plano e as decisões estão em `docs/plans/whatsapp-publicacao-etapas-1-2-3.md`.

- **Candidata, fixa:** `f0ddfc7a93290f19b1976237cd125383a0805104` (merge do #208), API e web. Commits posteriores da integração não entram. Se a candidata mudar, o ensaio recomeça.
- **Par anterior, no ar desde 10/12/2026:** API `ef4d23c9fe4860144dc5b4ef25edf0d97d1ffc3a`, web `37467710dfb1d6db02e95141890cbe14e1263b0c`. O código do web é o mesmo nos dois commits (entre eles só mudam arquivos da API e documentação), então uma worktree de `ef4d23c` serve às duas versões; o kit confere isso.
- **Banco do piloto:** 41 migrations antes desta publicação, 43 depois.
- **O envio automático oficial continua desligado** do começo ao fim (seção 7). Este roteiro não tem comando para ligá-lo, não cria Cron Job e não configura nada na Meta.
- **Alcance (decisão P1):** a central de mensagens e a autorização do WhatsApp ficam disponíveis para todos os estabelecimentos com Agenda, com as permissões existentes (ver agendamentos e o contato do cliente) e o isolamento entre estabelecimentos.
- **Nunca:** `down` da 43 ou da 42, backup antigo sobre o piloto, `migration:show` (ele escreve), API candidata antes das duas migrations.
- **Kit:** `backend/scripts/publicacao-whatsapp/` (`operar.mjs`, `ensaio.mjs`, `lote.mjs`). Usa as peças de PostgreSQL descartável, backup e restauração do kit anterior (`lote-permissoes-pdv/comum.mjs`) e as conferências de endpoint e TLS de `operacao-piloto.mjs`.

## 1. O que entra

| PRs | O que muda |
|---|---|
| #201 | Comando avulso da fila (`notifications:run-queue`) e provedor da Meta. Nada na API o importa. Sem migration |
| #203, #204 | Autorização do WhatsApp na ficha do cliente e no agendamento público. Migration 42 |
| #207, #208 | Central de mensagens na Agenda: abrir, reabrir, declarar envio e liberar, pelo link oficial `wa.me`. Migration 43 |
| #209 | Painéis e janelas por cima da barra inferior do celular. Só web |

Nenhuma dependência, variável de ambiente, serviço ou Cron Job muda. O `render.yaml` é o mesmo.

**O que a 42 e a 43 criam, e nada mais** (conferido pelo kit, objeto por objeto):

- 42: o valor `CONSUMER_WHATSAPP_CONSENT` em `audit_action`. Não pode ser desfeito, e é inofensivo para a API anterior.
- 43: a tabela `notification_manual_attempts`, vazia, com as restrições e o índice dela; em `notification_jobs`, a coluna `manual_attempt_id` (nula em todas as linhas), `UNIQUE (tenant_id, id)`, a chave estrangeira para a tentativa vigente, um `CHECK` de coerência, os estados `MANUAL_CLAIMED` e `MANUAL_SENT` no `CHECK` de estado e um índice parcial para a central.

Nenhuma outra tabela, coluna, restrição, índice, função ou gatilho muda, e nenhuma linha existente é alterada.

## 2. Preparar o computador

Precisa de Git, Node 24, Render CLI com login feito, os binários do PostgreSQL 17 para Windows (zip, sem instalar) e uns 10 GB livres. No PowerShell, na pasta do repositório:

```powershell
git fetch origin
git worktree add C:\wt\pub-whatsapp-kit origin/ops/publicacao-whatsapp
git worktree add --detach C:\wt\par-ef4d23c ef4d23c9fe4860144dc5b4ef25edf0d97d1ffc3a

$env:NEXT_PUBLIC_API_URL = "/agenda_api"
$env:API_PROXY_TARGET = "http://127.0.0.1:3601"
$env:APP_PUBLIC_ORIGIN = "http://127.0.0.1:3600"
foreach ($d in "C:\wt\pub-whatsapp-kit", "C:\wt\par-ef4d23c") {
  Set-Location $d; npm ci; npm run build
  Set-Location "$d\backend"; npm ci; npm run build; npm run build:migrations-runtime
}
Set-Location C:\wt\pub-whatsapp-kit; npx playwright install chromium
```

Depois do merge do PR do kit, use `origin/integration/nestjs-typeorm-frontend` no lugar de `origin/ops/publicacao-whatsapp`: o kit confere que o código publicado é o da candidata, e os commits posteriores só podem mudar kits, documentação e specs da API (`backend/src/**/*spec.ts`, que o build não inclui; o #205, mesclado depois da candidata, mudou dois).

Em cada janela nova do PowerShell:

```powershell
Set-Location C:\wt\pub-whatsapp-kit\backend
$env:ANTERIOR_DIR = "C:\wt\par-ef4d23c"
$env:PG_BIN = "<pasta do PostgreSQL 17>\bin"
$env:PILOT_ENDPOINT_ID = "<ep-... do piloto>"
$env:PRODUCTION_ENDPOINT_ID = "<ep-... proibido>"
function Whats43 { node scripts/publicacao-whatsapp/operar.mjs @args }
```

- Os comandos que fazem backup, ensaiam ou migram conferem que o código é exatamente o da candidata (e o anterior, o de `ef4d23c`, com o web igual ao de `3746771`) e param se não for.
- A URL do piloto é pedida sem eco. `PILOTO_URL_MODULO` pode apontar para um módulo do operador, fora do repositório, que a entrega em memória (`urlDoPiloto()`).
- Backups e resultados ficam em `%USERPROFILE%\AgendaCloud-operacoes`, fora do repositório. `AGENDA_OPS_DIR` troca a pasta. Cada backup vai para uma pasta nova; os anteriores nunca são abertos para escrita, e o ensaio confere que continuam iguais.
- As portas 3600, 3601 e 3625 precisam estar livres no ensaio.
- Nenhuma variável `WHATSAPP_*` pode existir na janela: o ensaio para se houver.

**Ensaio a seco, só com dados fictícios** (uns 15 minutos; refaça se a candidata mudar):

```powershell
node scripts/publicacao-whatsapp/ensaio.mjs simular   # mostra simulado:<...>\servidor.json
Whats43 backup --alvo=simulado:<...>\servidor.json     # mostra a pasta do backup
Whats43 restaurar --pasta=<pasta>
node scripts/publicacao-whatsapp/ensaio.mjs ensaiar --pasta=<pasta>
```

O piloto fictício imita o real: 41 migrations do par anterior, a chave do caixa obrigatório ligada, um estabelecimento com controle de caixa e uso, reservas com mensagens programadas e o papel `agenda_backup` com o privilégio padrão.

## 3. Sequência

As etapas 1 a 4 não mudam nada no piloto. A etapa 5 muda o banco e a 6 muda o que está no ar: cada uma precisa da autorização do responsável na hora. O backup (etapa 2) lê o piloto e também depende de autorização específica.

### Etapa 1. Versões reais (só leitura)

```powershell
render services -o json --confirm                                   # Auto-Deploy "no" nos dois
render deploys list srv-db8n2scs728c73aaosr0 -o json --confirm   # API
render deploys list srv-db8n2scs728c73aaosj0 -o json --confirm   # web
Whats43 estado --alvo=piloto
```

Esperado:

- API `live` em `ef4d23c` e web `live` em `3746771`, nenhum deploy em andamento, Auto-Deploy desligado nos dois;
- PostgreSQL 17 e 41 migrations, "na ordem da candidata: sim";
- `CENTRAL:` tudo zero (a tabela ainda não existe);
- `BACKUP_AUTOMATICO:` se `agenda_backup` existe, "privilégio padrão do papel que migra: sim". Com "NÃO", `migrar` recusa (`ERR_BACKUP_AUTOMATICO_NAO_COBRIRIA_A_TABELA_NOVA`): a tabela nova ficaria sem leitura e o backup automático pararia com `ERR_PAPEL_NAO_LE_TUDO`. Corrija pela seção 3.4 de `backup-piloto-automatico.md`, com autorização própria;
- `DADOS:` anote as contagens. `autorizacoes` mostra quantos clientes já autorizaram o WhatsApp (esperado: zero).

No painel do Render, em Environment dos dois serviços, confira só os **nomes** das variáveis: nenhuma começa com `WHATSAPP_`. Não copie nem fotografe valores.

**Se algo divergir, pare.** Outro par no ar muda o par anterior, e o ensaio precisa ser refeito com ele.

### Etapa 2. Backup novo (só leitura no piloto, com autorização específica)

```powershell
Whats43 backup --alvo=piloto
```

Grava `piloto.dump` e `manifesto.json` numa pasta nova (`publicacao-whatsapp-piloto-<data>`). Aceita 41, 42 ou 43 migrations, na ordem exata. `migrar` e o ensaio exigem o da 41.

### Etapa 3. Restauração isolada

```powershell
Whats43 restaurar --pasta=<pasta>
```

Cria um PostgreSQL 17 só em `127.0.0.1`, com TLS e senha aleatória, e restaura o dump. Esperado: `RESTAURACAO: igual ao backup`. Sem isso o backup não vale, e os comandos seguintes recusam.

### Etapa 4. Ensaio completo na cópia

```powershell
node scripts/publicacao-whatsapp/ensaio.mjs ensaiar --pasta=<pasta>
```

Leva uns 10 minutos e prova, nesta ordem:

1. **Dados.** Aplica a 42 e a 43 numa cópia sem uso e exige que só apareça o que a seção 1 lista, com todas as tabelas, colunas, restrições, índices, funções, gatilhos e linhas existentes iguais.
2. **Ordem.** A API candidata, num banco na 41 e noutro na 42, sai sem responder e nomeia as migrations que faltam.
3. **Uso.** Num estabelecimento fictício criado na cópia, com controle de caixa: rotina do dia (clientes, reservas criadas, remarcadas e canceladas, atendimento, venda e atendimento recebidos no caixa, leituras), login e as telas de cada papel no navegador, em cada janela:

| Janela | Banco | API | Web | WhatsApp |
|---|---|---|---|---|
| A | 41 | anterior | anterior | reservas e mensagens programadas **sem autorização**, uma confirmação vencida e uma reserva cancelada |
| logo depois da 42 e da 43 | 43 | anterior, no ar, sem reiniciar | anterior | reservas criadas e canceladas |
| B | 43 | anterior, reiniciada | anterior | — |
| C | 43 | candidata | anterior | sem autorização a central fica vazia e abrir é recusado; autorização de uma cliente e agendamento público com o aceite |
| D | 43 | candidata | candidata | autorização dos demais; central completa (abaixo); envio pela tela com o `wa.me` falso |
| retorno 1 | 43 | candidata | anterior | uma mensagem aberta agora |
| retorno 2 | 43 | anterior | anterior | a API anterior cancela e remarca reservas com mensagens aberta, abandonada e declarada |
| volta | 43 | candidata | candidata | a central relê tudo e recusa o que perdeu a finalidade |

   Na janela D: mensagens de reservas feitas antes da autorização aparecem em Pendentes e Próximas; a vencida não pode ser aberta; lembrete antes da hora é recusado; enquanto uma pessoa tem a mensagem aberta, outra recebe `EM_ENVIO_POR_OUTRA_PESSOA` e a mesma pessoa `EM_ENVIO_POR_VOCE`; declarar duas vezes não muda nada (`JA_RESPONDIDA`) e abrir depois é `JA_ENVIADA`; duas pessoas abrindo ao mesmo tempo geram uma só tentativa; "Ainda não" libera; uma abertura abandonada (5 minutos sem resposta) exige a ciência de quem abre de novo, e a resposta atrasada não muda a reserva vigente.

   Também: a Agenda parada por 65 segundos não consulta a central (web anterior e candidato medidos), e o comando da fila, sem a variável e com `false`, imprime `{"envio":"desligado"}` sem tocar no banco.
4. **Linhas antigas.** Depois de todo o uso, nenhuma linha que já existia mudou, e nenhuma autorização de outro estabelecimento.
5. **Down da 43.** Num clone, com só uma tentativa aberta e nenhum envio declarado, o `down` é recusado ("Há envios manuais registrados"). Sem tentativa, passa (controle).
6. **Backup automático.** Num clone da 41, um papel com o privilégio padrão do papel que migra passa na conferência do backup automático depois da 43; outro sem ele para com `ERR_PAPEL_NAO_LE_TUDO`.
7. **Backups anteriores.** Os arquivos das outras pastas de operações continuam com o mesmo tamanho e a mesma data.

Nada sai da máquina: o navegador só fala com `127.0.0.1` e o `wa.me` é respondido por uma página falsa, a API não tem variável do WhatsApp, o e-mail vai para uma caixa local e o push fica sem chaves. **A cópia tem telefones reais: o ensaio só usa o estabelecimento fictício que ele cria. Nunca abra um link `wa.me` da cópia num navegador comum.** O resultado fica em `ensaio.json`. **Só `ENSAIO: APROVADO` libera a etapa 5.** Qualquer `FALHOU` é para investigar.

### Etapa 5. Migrations 42 e 43 no piloto

**Muda o banco do piloto. Não há volta do esquema.** Faça num horário de pouco uso (decisão P2). A API anterior continua no ar e funciona com a 43 (janela "logo depois da 42 e da 43" do ensaio).

```powershell
Whats43 migrar --alvo=piloto --pasta=<pasta> --ensaio=<pasta>
```

- Exige backup da 41 com no máximo 120 minutos, restauração conferida e ensaio aprovado sobre ele, e pede a frase `APLICAR 42 E 43 NO PILOTO`, digitada ou em `--confirmo=`.
- Recusa se o backup automático não cobriria a tabela nova (etapa 1).
- Aplica a 42 e depois a 43, cada uma na sua transação, com `lock_timeout` de 10 s. Se a 43 falhar, o banco fica na 42 (inofensivo); resolva a causa e repita o mesmo comando, que continua de onde parou.
- Esperado: `DADOS: só mudou o que a 42 e a 43 declaram`, `MIGRATIONS: 43 de 43` e `BACKUP_AUTOMATICO: ... lê notification_manual_attempts: sim`.
- `DIVERGENCIAS` pode ser só alguém usando o sistema durante a aplicação. Confira tabela por tabela antes de seguir.

### Etapa 6. API e depois web, no mesmo SHA

```powershell
render deploys create srv-db8n2scs728c73aaosr0 --commit f0ddfc7a93290f19b1976237cd125383a0805104 --wait --confirm
```

Espere o deploy ficar `live`, o log `Migrations exigidas por este código: 43 de 43 registradas no banco.` e `/health` com 200. Só então:

```powershell
render deploys create srv-db8n2scs728c73aaosj0 --commit f0ddfc7a93290f19b1976237cd125383a0805104 --wait --confirm
```

Confira com `render deploys list` que os dois estão no mesmo commit e que o Auto-Deploy continua desligado.

### Etapa 7. Conferência, sem mudar nada

- `Whats43 estado --alvo=piloto`: 43 migrations, `CENTRAL:` tudo zero, backup automático lendo a tabela nova e as mesmas contagens de antes.
- No painel do Render: nenhuma variável `WHATSAPP_*` e nenhum Cron Job.
- Com login, pelo responsável: a Agenda com a central (vazia enquanto ninguém autorizar), a autorização na ficha de um cliente de teste, a caixa de seleção no agendamento público, o histórico do portal e os painéis e janelas no celular.
- Na primeira execução do backup automático depois da 43, confira que terminou sem `ERR_PAPEL_NAO_LE_TUDO`.
- `Whats43 retorno --alvo=piloto --ensaio=<pasta>`: `RETORNO: PERMITIDO agora`.
- Registre commits, ids dos deploys, horários e o resultado em "Estado e retomada" de `docs/plans/whatsapp-publicacao-etapas-1-2-3.md`.
- Apague a cópia restaurada, que tem dados reais: `Whats43 descartar --pasta=<pasta>`. O dump e o manifesto ficam.

## 4. Se algo falhar

| Onde | Situação | O que fazer |
|---|---|---|
| Etapas 1 a 4 | Nada mudou no piloto | Parar e investigar |
| Migration 42 falha | Transação desfeita; o banco continua na 41 | Resolver a causa (conexão, trava) e repetir o mesmo `migrar` |
| Migration 43 falha | Banco na 42, que a API anterior aceita | Resolver a causa e repetir o mesmo `migrar`. Defeito da migration: outra candidata. Não publicar a API |
| API candidata não sobe | O Render mantém a anterior no ar, que funciona com a 43 | Ler o log. Banco e web ficam como estão |
| API no ar, web falha | Janela C, aprovada no ensaio | Repetir o deploy do web ou voltar a API pela seção 6 |
| Defeito depois de publicar | — | Seção 6 |

## 5. Quando dá para voltar

Voltar é **só trocar web e API** para o par anterior, com o banco na 43. Permitido com o ensaio da etapa 4 aprovado sobre a cópia real (`Whats43 retorno` mostra `RETORNO: PERMITIDO agora`). **O `down` da 43 e o da 42 nunca são usados**: a API anterior funciona com elas. Depois da primeira abertura de mensagem, o `down` da 43 recusaria de qualquer forma.

`retorno` também mostra avisos, que não impedem:

- **Mensagens reservadas (`MANUAL_CLAIMED`):** a API anterior não as cancela quando a reserva é cancelada ou remarcada. Nada é enviado (o envio é sempre manual), e a candidata, se voltar, confere tudo de novo e recusa o que perdeu a finalidade. O ensaio prova isso no retorno 2 e na volta.
- **Aberturas dentro dos 5 minutos:** com o web anterior a central some da tela. Avise a equipe para conferir no WhatsApp o que já foi enviado.

Autorizações, tentativas e declarações gravadas ficam no banco; o código anterior as ignora. O histórico do portal anterior mostra o nome cru da ação de autorização.

## 6. Como voltar

Cada passo precisa da autorização do responsável. A ordem é a inversa da publicação.

1. `Whats43 retorno --alvo=piloto --ensaio=<pasta>`. Só siga com `RETORNO: PERMITIDO agora`.
2. Web (problema só no web: pare aqui; a API candidata continua, como no retorno 1):
   ```powershell
   render deploys create srv-db8n2scs728c73aaosj0 --commit 37467710dfb1d6db02e95141890cbe14e1263b0c --wait --confirm
   ```
3. API:
   ```powershell
   render deploys create srv-db8n2scs728c73aaosr0 --commit ef4d23c9fe4860144dc5b4ef25edf0d97d1ffc3a --wait --confirm
   ```
4. Confira login, agenda, Balcão e agendamento público. O log da API anterior avisa que o banco tem migrations a mais; é esperado.

O banco continua na 43. Para publicar de novo a mesma candidata, não há migration: confira as versões (etapa 1, agora com 43) e siga da etapa 6.

**Restaurar o backup sobre o piloto** apagaria tudo o que foi gravado depois dele. Fica fora do retorno e só com decisão expressa do responsável.

## 7. Envio automático oficial desligado e custo zero

Quatro travas independentes, todas conferidas pelo kit ou pelo roteiro:

1. **A API não carrega o envio.** O spec do kit (`lote.spec.ts`, no CI) percorre os imports a partir de `main.ts` e reprova se a API alcançar o comando da fila, a configuração do WhatsApp ou o provedor da Meta.
2. **Nenhum agendador.** O spec reprova `render.yaml` com outro serviço além dos dois web, Cron Job ou variável `WHATSAPP_*`. A etapa 1 e a 7 conferem o painel do Render.
3. **O comando fica desligado.** Sem `WHATSAPP_SEND_ENABLED=true`, `notifications:run-queue` imprime `{"envio":"desligado"}` e termina sem abrir conexão. O ensaio roda o comando contra a cópia, sem a variável e com `false`, e confere que nada mudou.
4. **Nada na Meta.** Nenhuma conta, número ou modelo existe, e este roteiro não cria.

O envio manual da central não é automático: quem atende abre o WhatsApp do próprio aparelho pelo link `wa.me` e envia.

**Custo adicional zero:**

- Render: os dois serviços continuam no plano gratuito; nenhum serviço, Cron Job ou mudança de plano.
- Neon: duas migrations pequenas. A central só lê quando alguém abre a Agenda, volta à aba depois de pelo menos um minuto ou toca em "Atualizar"; o ensaio mede zero consultas com a tela parada. O contador da reserva é só do navegador.
- Meta: nada. O `wa.me` é gratuito e oficial.
- O ensaio roda numa cópia local, fora do Neon. O backup da etapa 2 é uma leitura do banco, como nas publicações anteriores.

## 8. Ensaio com dados fictícios

**15/12/2026, candidata `f0ddfc7`, aprovado.** Rodado só num piloto fictício criado pelo próprio kit, sem backup do piloto nem acesso ao banco real.

- **Piloto fictício:** `ensaio.mjs simular` criou um PostgreSQL 17 descartável com TLS, com as 41 migrations do par `ef4d23c`/`3746771`. Chave do caixa obrigatório ligada, como no piloto. Os dados foram criados pela API `ef4d23c`: um estabelecimento com controle de caixa, rotina do dia, seis clientes com reservas e 27 mensagens programadas, nenhuma autorização. O papel `agenda_backup` tinha o privilégio padrão.
- **Backup e restauração do fictício:** `estado` leu 41 migrations na ordem; `backup` gerou 75 tabelas e 266 linhas; `restaurar` saiu igual ao backup.
- **`ensaiar`, `ENSAIO: APROVADO`, 18 verificações sem falha** (uns 8 minutos):
  1. A 42 e a 43 só criaram o que declaram.
  2. A API candidata recusou o banco na 41 e na 42, nomeando o que faltava.
  3. Oito janelas (A, logo depois das migrations, B, C, D, retorno 1, retorno 2 e a volta), cada uma com a rotina do dia, login e 35 telas abertas sem falha. Na janela C, abrir sem autorização deu 409 `SEM_AUTORIZACAO`; na D, a vencida deu 409 `FORA_DO_PRAZO`. Todas as recusas de duplicidade, concorrência e abandono da seção 3 saíram como esperado, e o envio pela tela abriu um único link `wa.me` falso.
  4. Com a Agenda parada por 65 segundos, a central não consultou nenhuma vez. O web candidato fez as mesmas 2 requisições do anterior, nenhuma da central. Ao abrir a Agenda, a central leu uma vez.
  5. O comando da fila imprimiu `{"envio":"desligado"}` sem a variável e com `false`, sem mudar `notification_jobs`.
  6. As linhas que já existiam continuaram idênticas, e nenhuma autorização de outro estabelecimento mudou.
  7. O down da 43 foi recusado com só tentativas abertas e nenhum envio declarado; sem tentativa, passou (controle).
  8. O papel com o privilégio padrão leu a tabela nova; o sem ele parou com `ERR_PAPEL_NAO_LE_TUDO`.
  9. Os 660 arquivos das outras pastas de operações, backups reais anteriores inclusive, ficaram com o mesmo tamanho e a mesma data. Só nome, tamanho e data foram lidos.
- **Observações do ensaio:**
  - **Vencidas depois da primeira autorização.** Uma confirmação programada antes da autorização e já vencida (até 7 dias) aparece em Vencidas, só para leitura. Abrir é recusado (`FORA_DO_PRAZO`), e ela sai da central 7 dias depois do prazo. Nada é enviado.
  - **Retorno 2.** A API anterior, ao cancelar a reserva, deixou a confirmação aberta como `MANUAL_CLAIMED`, a ressalva da seção 5. Na volta, a candidata não a mostrou para enviar e recusou abri-la.
  - **Estado antes do retorno:** 7 tentativas, 1 aberta agora, 2 reservadas e 2 declaradas. `retorno` permitiu, com 3 avisos.
- **Comandos de produção no alvo fictício:**
  - `retorno` na 41: o par anterior continua valendo;
  - `migrar`: 43 de 43, só o declarado mudou, `agenda_backup` lendo a tabela nova;
  - `migrar` repetido: nada a fazer;
  - `estado` na 43: como esperado;
  - `retorno` na 43: PERMITIDO, primeiro o web para `3746771`, depois a API para `ef4d23c`.
- **Depois:** a cópia restaurada e o servidor fictício foram apagados. O dump fictício, o manifesto, a conferência da restauração e o `ensaio.json` ficam em `publicacao-whatsapp-simulado-2026-12-15T14-23-06Z`.

**Não ensaiado aqui:** a frase de confirmação e o backup real do piloto (`--alvo=piloto`), porque os dois exigem acesso ao banco real e não foram autorizados nesta etapa.
