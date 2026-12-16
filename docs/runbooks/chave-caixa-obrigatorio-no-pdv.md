# Chave do caixa obrigatório no PDV: ligar e desligar

**Situação: escrito e ensaiado em banco descartável em 09/12/2026 (seção 9). A primeira conferência no piloto, em 10/12/2026, parou na checagem de TLS do lado do banco, que não funciona no Neon; o TLS passou a ser exigido e comprovado pelo cliente, com o lançador `chave.mjs`, ensaiado no mesmo dia (seção 10). Ligada no piloto em 10/12/2026 às 16:10:07 UTC (seção 11). Em 15/12/2026, o lançador passou a conferir as migrations pelo manifesto da versão publicada, e não mais por uma quantidade, e a estrutura da chave por um contrato (seção 12).**

Roteiro para quem opera o piloto. Nenhuma credencial nem URL de banco aparece aqui: a URL é digitada sem eco na hora.

- **O que é a chave:** a única linha da tabela `pdv_cash_requirement`, criada pela migration 41 (`PdvCashRequirement1795737600000`, PR #192). Ela nasce desligada (`enabled_at` nulo). Nenhuma rota da API a altera, e nenhum código a liga por data: só os passos deste roteiro.
- **Desligada:** nada muda para ninguém.
- **Ligada:** num estabelecimento com o adicional Vendas, receber e estornar venda exigem o controle de caixa ativo e o caixa aberto de quem executa, e o controle não pode mais ser desligado. Registrar venda continua sem caixa. Sem Vendas, nada muda. As regras estão em `docs/plans/caixa-obrigatorio-no-pdv.md`, seção 3.
- **Efeito imediato:** a API e os gatilhos leem a chave a cada operação. Não é preciso reiniciar nem publicar nada depois de ligar ou desligar.
- **Arquivos:** `docs/runbooks/chave-caixa-obrigatorio/`:
  - `chave.mjs`: o lançador, único jeito de rodar os passos (seção 3);
  - `conferir.sql`: só leitura;
  - `ligar.sql`;
  - `desligar.sql`;
  - `ambiente.sql`: a conferência que os três incluem;
  - `contrato.sql` e `contrato.json`: a impressão estrutural da chave (tabela, gatilhos e funções) e as impressões aceitas (seção 3);
  - `chave.test.mjs`: testes do lançador, no CI principal (`node --test docs/runbooks/chave-caixa-obrigatorio/chave.test.mjs`). O CI também roda `backend/scripts/chave-caixa-manifesto.spec.ts` e `backend/test/chave-caixa-contrato.db-e2e-spec.ts`.
- **Nunca:** o `down` da migration 41 no piloto; ligar com a API anterior ao PR #192 no ar; ligar só porque a data do aviso chegou.

## 1. A data do aviso não liga a obrigatoriedade

A variável `NEXT_PUBLIC_DATA_CAIXA_OBRIGATORIO_NO_PDV` (PR #193) só decide se o aviso aparece nas telas do dono e com que data. Nenhum código lê essa data para ligar a chave, e não há tarefa agendada que a ligue.

- **Ligar exige sempre este roteiro, com as pré-condições da seção 2:** a autorização explícita do responsável para ligar, um levantamento atualizado e um backup conferido. A data aprovada só diz a partir de quando ligar é permitido. Ela não dispensa nenhuma dessas condições nem liga nada sozinha.
- **Se a data chegar sem a chave ligada,** nada muda para ninguém, e o aviso some sozinho no dia seguinte. As telas deixam de avisar sem que a regra tenha mudado. Por isso, se a chave não for ligada na data, o responsável decide antes dela: uma data nova (novo build do web com o valor novo) ou a retirada do aviso (novo build sem a variável). Os dois caminhos passam pelo roteiro de publicação.
- **Aprovar a data e o prazo não autoriza ligar.** Hoje, nem a data nem o prazo de 14 dias estão aprovados.

## 2. Pré-condições para ligar

Todas, no mesmo dia. Se uma falhar, não ligue.

1. **Autorização explícita do responsável** para ligar naquele dia. Ela é específica: a aprovação da data, do aviso ou de outro passo não vale como autorização para ligar.
2. **Código publicado:** API e web do piloto `live` no mesmo SHA, e esse SHA contém o PR #192. Nenhum deploy em andamento, e Auto-Deploy desligado nos dois serviços.

   ```powershell
   render deploys list srv-db8n2scs728c73aaosr0 -o json --confirm   # API
   render deploys list srv-db8n2scs728c73aaosj0 -o json --confirm   # web
   ```

   Com a API anterior no ar, o banco recusa receber sem caixa com um erro genérico, sem o código que a tela entende (plano, seção 4.4).
3. **Backup novo e conferido,** feito antes de ligar, pelo roteiro de backup vigente, com a restauração isolada dando resultado igual ao backup. O backup lê o piloto e depende de autorização específica do responsável. Quem opera pode ser o próprio responsável ou o assistente com essa autorização, como no backup de 08/12/2026.
4. **Levantamento atualizado:** `docs/runbooks/consultas/impacto-caixa-obrigatorio-somente-leitura.sql` na cópia restaurada desse backup, nunca no piloto. O responsável confirma a lista dos afetados.
5. **Aviso:** com a data aprovada, publicado no prazo aprovado. Se o responsável decidir ligar sem aviso, isso precisa estar dito na autorização.
6. **Horário de pouco movimento.** Ligar espera até 5 segundos pelos recebimentos em andamento e, enquanto espera, os seguintes aguardam.
7. **Limites não ensaiados verificados,** se for a primeira operação no piloto (seção 9).

## 3. Preparar o computador

Precisa do Node 24 (o mesmo do repositório), do `psql` 17 ou mais novo (os binários do PostgreSQL para Windows bastam), da CA do piloto em PEM (no Windows, `sslrootcert=system` falha) e do `git`.

**A ferramenta e a aplicação são versões diferentes.**

- **Ferramenta:** o commit de onde o lançador roda. Precisa estar na integração revisada (`origin/integration/nestjs-typeorm-frontend`), e a pasta `docs/runbooks/chave-caixa-obrigatorio/` não pode ter nenhuma mudança fora de commit.
- **Aplicação:** o SHA que está publicado na API do piloto, informado em `CHAVE_SHA_PUBLICADO` (40 caracteres). O lançador lê o manifesto de migrations **desse** SHA pelo git (`git show <SHA>:backend/src/database/required-migrations.ts`), e não da pasta. Assim, um lançador corrigido confere o banco da versão no ar sem outro deploy.

O SHA publicado vem do Render, só leitura: o commit do último deploy `live` da API, pelo mesmo `render deploys list srv-db8n2scs728c73aaosr0 -o json --confirm` da seção 2 ou pelo painel do serviço. Use o SHA completo, nunca o abreviado. A ferramenta roda de uma pasta separada, na ponta da integração:

```powershell
git fetch origin
git worktree add --detach C:\wt\chave-ferramenta origin/integration/nestjs-typeorm-frontend   # ou, se já existir: git -C C:\wt\chave-ferramenta checkout --detach origin/integration/nestjs-typeorm-frontend
Set-Location C:\wt\chave-ferramenta
```

Numa janela nova do PowerShell, nessa pasta:

```powershell
$env:CHAVE_SHA_PUBLICADO = "<SHA completo da API publicada>"
$env:PG_BIN = "<pasta do PostgreSQL>\bin"
$env:PGSSLROOTCERT = "<CA do piloto em PEM>"
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$env:PILOT_ENDPOINT_ID = "<ep-... do piloto>"
$env:PRODUCTION_ENDPOINT_ID = "<ep-... proibido>"

$seguro = Read-Host "URL direta do piloto (não aparece)" -AsSecureString
$env:CHAVE_URL = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($seguro))
Remove-Variable seguro

function Chave([string]$arquivo, [string]$nota) {
  if ($nota) { node docs\runbooks\chave-caixa-obrigatorio\chave.mjs $arquivo $nota }
  else { node docs\runbooks\chave-caixa-obrigatorio\chave.mjs $arquivo }
}
```

- A URL é a **direta** do dono do banco (sem `-pooler`), terminando em `?sslmode=verify-full`. Ela nunca vai para arquivo, conversa ou captura de tela.
- `CHAVE_MIGRACOES` não existe mais (15/12/2026). Se estiver definida, o lançador recusa: `$env:CHAVE_MIGRACOES = $null`.
- `CHAVE_MODO` só existe para o ensaio em banco descartável (`ensaio`, seção 12). No piloto, não a defina.
- No fim, `Remove-Item Env:CHAVE_URL`.

**Por que pelo lançador:** o banco não tem como comprovar o TLS da conexão. No piloto (Neon), o TLS termina num intermediário antes do PostgreSQL, e a sessão aparece no banco como sem TLS mesmo cifrada e com o certificado verificado (seção 10). Quem exige e comprova o TLS é o cliente. Os passos SQL recusam rodar sem o lançador (`PARE: rode este passo pelo lançador`), para que ninguém chame o `psql` direto por engano.

**O que o lançador garante antes de cada passo:**

- a URL é do endpoint do piloto, não é do proibido nem do pooler, e pede `sslmode=verify-full` uma única vez. Qualquer outro parâmetro na URL é recusado (aceitos: `sslmode`, `channel_binding=require` e `connect_timeout`), para que nada nela troque o destino ou baixe o modo;
- o `psql` recebe a conexão só por variáveis montadas pelo lançador, com `sslmode=verify-full`, depois de retiradas todas as variáveis `PG*` herdadas da janela. Nada de fora sobrescreve o modo, e a URL e a senha não vão para a linha de comando;
- uma conexão prévia roda só o `\conninfo` e precisa mostrar o protocolo TLS. Sem ele, o passo não roda (saída 11). Com `verify-full`, essa conexão só abre com TLS, com o certificado assinado pela CA informada e com o nome do host conferido;
- a URL, a senha e o usuário do banco nunca aparecem: são mascarados em tudo o que o `psql` escreve;
- antes de conectar, a pasta da ferramenta está sem mudança fora de commit; o SHA publicado existe no repositório e está na integração revisada, assim como a ferramenta; e o manifesto desse SHA é legível, em ordem e tem a migration 41. No modo piloto, o host não pode ser local;
- mostra `MODO`, `FERRAMENTA` (o commit do lançador), `APLICACAO` (o SHA publicado) e o total de migrations do manifesto.

**O que `ambiente.sql` confere em cada passo, dentro da transação, antes de qualquer coisa:**

- o passo veio pelo lançador;
- o host da conexão tem o endpoint do piloto, não tem o proibido e não é o pooler;
- a migration 41 está aplicada, e `typeorm_migrations`, por ordem de `id`, tem **exatamente** as migrations do manifesto publicado, na mesma ordem e com o `timestamp` igual ao sufixo do nome. Não há opção para aceitar diferença;
- a impressão de `contrato.sql` (colunas e restrições da tabela da chave, todos os gatilhos dela, os outros dois gatilhos, o texto das quatro funções e as colunas que elas leem) é uma das aceitas em `contrato.json` para a versão publicada e a versão maior do PostgreSQL. A impressão do banco aparece na linha `CONTRATO:`;
- a tabela da chave tem uma linha só;
- os três gatilhos da migration 41 existem e estão ativos.

Qualquer divergência para com `PARE: ...` e saída diferente de 0, sem mudar nada. Depois, `\conninfo` mostra de novo o host e o TLS, agora da conexão do passo, e o lançador exige essa linha também (sem ela, saída 20).

## 4. Conferir (só leitura)

```powershell
Chave conferir.sql
```

Roda numa transação somente leitura. Esperado:

- `SAIDA: 0`, `TLS: comprovado pelo cliente na conexão prévia` e `AMBIENTE: conferido`;
- o `\conninfo`, nas duas conexões, com o host do endpoint do piloto e o protocolo TLS (no `psql` 17, `SSL connection (protocol: TLSv1.3, ...)`), e o usuário como `***`;
- a chave `DESLIGADA` (antes de ligar) ou `LIGADA` (depois), com a data e a nota da última mudança;
- uma linha por estabelecimento com Vendas ou com venda gravada, como E1, E2... na ordem do levantamento, com o que muda para ele com a chave ligada, as vendas "A receber" e os caixas abertos;
- os totais: com Vendas e controle desligado, com Vendas e controle ativo, sem Vendas.

Antes de ligar, compare com o levantamento confirmado. Um estabelecimento criado depois do backup pode deslocar a numeração, então compare também as colunas. Se houver diferença que o responsável não conheça, pare e leve a diferença a ele.

## 5. Ligar

Só com as pré-condições da seção 2 cumpridas.

```powershell
Chave conferir.sql
Chave ligar.sql "Ligada pelo roteiro; autorizacao de DD/MM/AAAA; levantamento do backup de DD/MM/AAAA"
```

A nota vai **sem acentos**, sem nomes e sem e-mail, com 10 a 300 caracteres. No Windows, o `psql` recebe o argumento na página de código do sistema e corrompe o acento. O script recusa a nota fora disso antes de mudar qualquer coisa.

Numa transação só, o script:

1. confere o ambiente (seção 3);
2. trava a linha da chave com `FOR UPDATE`, com `lock_timeout` de 5 s e `statement_timeout` de 60 s;
3. liga só se estiver desligada (`WHERE enabled_at IS NULL`);
4. confere, antes do `COMMIT`, que a chave ficou ligada;
5. depois do `COMMIT`, relê e mostra o estado.

| Resultado | Significado |
|---|---|
| `LIGADA_AGORA`, `COMMIT` e `depois_do_commit: LIGADA` | ligou agora; `ligada_em` é o horário da mudança |
| `JA_ESTAVA_LIGADA` | já estava ligada; nada mudou, nem a data nem a nota |
| saída diferente de 0, sem `COMMIT` | nada mudou; veja a seção 8 |

**Repetir é seguro:** rodar de novo com a chave ligada não muda nada.

## 6. Verificação depois de ligar

1. `Chave conferir.sql`: chave `LIGADA`, com `ligada_em` e a nota; a lista igual à da conferência anterior.
2. Sem reiniciar nada: a API passa a aplicar a regra na operação seguinte.
3. **Só leitura, pelo responsável, com o login dele:**
   - num estabelecimento de teste com Vendas e o controle ativo: Configurações > Caixa sem o botão de desativar;
   - em Equipe e acessos de um estabelecimento com Vendas e o controle desligado, se houver um: receber e estornar venda aparecem bloqueados, com o motivo.

   Não é preciso tentar receber em produção para conferir.
4. Registrar no plano (`docs/plans/caixa-obrigatorio-no-pdv.md`, "Estado e retomada"): horário UTC, resultado e a nota. Sem nomes.

## 7. Desligar

Desligar é uma **decisão explícita do responsável**, nunca um retorno automático.

**O que desligar faz:** suspende a obrigatoriedade global, e só isso. Não desativa o controle de caixa de nenhum estabelecimento, não fecha caixas abertos e não reverte permissões concedidas. Num estabelecimento com Vendas, depois de desligar:

- **com o controle ativo:** receber e estornar venda continuam exigindo o caixa aberto de quem executa, como antes da chave;
- **com o controle desligado:** receber e estornar voltam a ser aceitos sem caixa;
- **desligar o controle:** volta a ser possível, mas só por decisão do dono em Configurações > Caixa. Desligar a chave não desliga o controle de ninguém.

Condições:

- **Quando:** o responsável decide suspender a obrigatoriedade. Num retorno de versão com a chave ligada, desligar vem **antes** de voltar API e web (plano, seção 4.4). Voltar API ou web antes deixa o piloto com recebimentos falhando e a tela Equipe e acessos sem carregar durante o intervalo.
- **Não exige backup novo** (aprovado pelo responsável em 10/12/2026): muda só a linha da chave, e ligar de novo passa pelo roteiro inteiro (seção 2). Continuam obrigatórios:
  - a autorização específica do responsável para desligar, registrada na nota. A aprovação de outro passo não vale como autorização para desligar;
  - a conferência do ambiente, que o script faz antes de mudar qualquer coisa (`ambiente.sql`);
  - a mudança numa transação só, como abaixo;
  - a conferência posterior ("Depois de desligar");
  - se for a primeira operação no piloto, a verificação dos limites não ensaiados (seção 9).
- **Nunca automático em caso de falha:** uma falha ao ligar, recusas ou reclamações depois de ligar, ou uma falha de publicação não levam a desligar. Quem opera para e leva ao responsável. Só a autorização dele leva a desligar.

```powershell
Chave conferir.sql
Chave desligar.sql "Desligada pelo roteiro; decisao de DD/MM/AAAA; motivo curto"
```

Mesma transação, travas, repetição segura e regras da nota do ligar.

| Resultado | Significado |
|---|---|
| `DESLIGADA_AGORA`, `COMMIT` e `depois_do_commit: DESLIGADA` | desligou agora |
| `JA_ESTAVA_DESLIGADA` | já estava desligada; nada mudou |
| saída diferente de 0, sem `COMMIT` | nada mudou; veja a seção 8 |

**Depois de desligar:**

1. `Chave conferir.sql` precisa mostrar `DESLIGADA` antes de qualquer outro passo.
2. Se o motivo era voltar a versão: só então siga o roteiro de publicação para o par anterior, API e web no mesmo SHA. A migration 41 continua aplicada.
3. Registre no plano, como na seção 6.

## 8. Falhas

Com `ON_ERROR_STOP`, o `psql` para no primeiro erro, sai com código diferente de 0, e a transação aberta é desfeita. Só há mudança quando aparecem `COMMIT` e a leitura `depois_do_commit`.

| O que aparece | O que houve | O que fazer |
|---|---|---|
| `PARE: o host da conexão não é o do endpoint informado`, `PARE: a conexão é com o endpoint proibido` ou `PARE: use a URL direta, sem pooler` | URL errada; nada foi lido nem mudado | Pare. Confira a URL e as variáveis do endpoint. Nunca use o endpoint proibido. |
| `SAIDA: 10` com `PARE: a URL precisa terminar com ?sslmode=verify-full`, parâmetro não aceito, `Falta a variável ...` ou nota ausente | o lançador recusou antes de conectar; nada foi lido nem mudado | Corrija a URL ou as variáveis da seção 3. Nunca troque o modo da URL. |
| `SAIDA: 11` com `PARE: a conexão prévia (sslmode=verify-full) não abriu ou não mostrou TLS` | sem TLS, certificado que não confere com a CA, nome do host fora do certificado, ou o banco fora do ar | Pare. Nada foi lido nem mudado. Confira `PGSSLROOTCERT` e a URL. Não use outro modo para contornar. |
| `SAIDA: 20` com `a saída do passo não mostrou o TLS` | o passo terminou, mas sem a linha de TLS do `\conninfo` | Não deveria acontecer. Rode `conferir.sql` e leve ao responsável. |
| `PARE: rode este passo pelo lançador` | o `psql` foi chamado direto | Nada mudou. Use a função `Chave` da seção 3. |
| `PARE: a migration 41 ... não está aplicada` ou `a versão publicada não tem a migration da chave` | banco errado, SHA errado, ou o código do PR #192 ainda não publicado | Pare. Não ligue. Confira o estado da publicação. |
| `PARE: o banco está ATRÁS da versão publicada`, `À FRENTE`, `em OUTRA ORDEM`, `na posição N...` ou `timestamp diferente` | as migrations do banco não são as do SHA informado | Pare. Confira `CHAVE_SHA_PUBLICADO` no Render. Se o SHA está certo, o banco não é o esperado: leve ao responsável. Nunca contorne. |
| `PARE: a estrutura da chave ... difere do contrato` ou `não tem impressão da chave para o PostgreSQL N` | a tabela, um gatilho ou uma função da chave não é o revisado, ou o PostgreSQL mudou de versão maior | Pare e leve ao responsável, com a impressão `banco` da mensagem. Não corrija à mão. Uma impressão nova só entra em `contrato.json` por PR revisado. |
| `SAIDA: 10` com `CHAVE_SHA_PUBLICADO precisa ser o SHA completo`, `não existe neste repositório`, `não está na história revisada`, `mudança fora de commit` ou `CHAVE_MIGRACOES não existe mais` | o lançador recusou antes de conectar; nada foi lido nem mudado | Corrija a variável ou a pasta (seção 3): `git fetch origin`, ferramenta na ponta da integração, SHA completo do Render. |
| `PARE: ... gatilhos` ou `PARE: pdv_cash_requirement precisa ter exatamente uma linha` | banco fora do esperado | Pare e leve ao responsável. Não corrija à mão. |
| `Falta -v ...` ou erro na nota | variável ausente ou nota inválida | Corrija o comando. Nada mudou. |
| `invalid multibyte character` ou `A nota vai sem acentos` | acento na nota | Reescreva a nota sem acentos. Nada mudou. |
| `canceling statement due to lock timeout` | recebimentos seguravam a chave por mais de 5 s | Nada mudou. Espere um minuto, rode `conferir.sql` e repita. |
| `canceling statement due to statement timeout` | o banco não respondeu em 60 s | Nada mudou. Rode `conferir.sql` e repita mais tarde. Se repetir, pare. |
| conexão caiu antes de `COMMIT` | a transação foi desfeita | Rode `conferir.sql` e repita. |
| conexão caiu durante o `COMMIT`, sem a leitura `depois_do_commit` | resultado incerto | Rode `conferir.sql`. Ele mostra o estado real. Se ainda estiver como antes, repita, que é seguro. |
| `A chave não ficou ligada` ou `não ficou desligada` | não deveria acontecer | Nada foi gravado. Pare e leve ao responsável. |
| depois de ligar, reclamações ou recusas inesperadas | efeito da regra nova | O responsável decide. Desligar é a seção 7, nunca automático. |

## 9. Ensaio de 09/12/2026 (banco descartável)

- **Ambiente:**
  - PostgreSQL 18 local, só em `127.0.0.1`, com TLS autoassinado e senha aleatória;
  - cópia dos dados fictícios da demonstração do aviso, com a migration 41 aplicada pelo código do PR #192 (`98e3bac`);
  - `psql` 18 chamado pelo PowerShell 5.1, como na seção 3, com a URL lida de variável de ambiente.
- **Recusas, todas com saída 3 e nada mudado:**
  - endpoint errado;
  - conexão no endpoint proibido;
  - quantidade de migrations diferente;
  - banco sem a migration 41, ao conferir e ao ligar;
  - variável ausente;
  - conexão sem TLS (pela checagem do lado do banco, retirada em 10/12/2026, seção 10);
  - nota ausente, curta, com e-mail ou com acento.
- **Ligar:** `LIGADA_AGORA`. Depois:
  - `pdv_cash_required` deu verdadeiro para os dois estabelecimentos com Vendas e falso para o sem Vendas, igual à coluna da conferência;
  - desligar o controle de quem tem Vendas foi recusado pelo gatilho;
  - repetir deu `JA_ESTAVA_LIGADA`, sem mudar a data nem a nota.
- **Trava:** com outra transação segurando a chave com `FOR SHARE`, como um recebimento em andamento, desligar falhou por `lock timeout` depois de 5 s, e a chave continuou ligada.
- **Desligar:** `DESLIGADA_AGORA`. Depois:
  - desligar o controle voltou a ser aceito;
  - repetir deu `JA_ESTAVA_DESLIGADA`.
- **Não ensaiado:**
  - o Neon e o PostgreSQL 17 do piloto;
  - a recusa do pooler, que é uma comparação de texto no host;
  - a URL digitada no `Read-Host`, porque o ensaio não era interativo;
  - a queda da conexão durante o `COMMIT`.

  Esses limites continuam em aberto e não têm preparação à parte. Antes da primeira operação real no piloto, ligar ou desligar, quem opera os verifica no mesmo dia, dentro da autorização daquela operação:
  - **Neon, PostgreSQL 17 e `Read-Host`:** `Chave conferir.sql` (seção 4, só leitura) termina com saída 0 e mostra a chave e os totais esperados. Se falhar, pare: não rode `ligar.sql` nem `desligar.sql`.
  - **Pooler:** antes de rodar, confira que o host da URL não contém `-pooler`. O script também recusa; essa recusa foi ensaiada em 10/12/2026 (seção 10).
  - **Queda durante o `COMMIT`:** não há como provocar no piloto. Se acontecer, siga a linha da seção 8: `conferir.sql` mostra o estado real.

  Se algum desses itens não se confirmar, a operação não acontece e o resultado vai ao responsável.

## 10. Falha de 10/12/2026 no piloto, correção e ensaio

**A falha.** Na primeira conferência no piloto (`conferir.sql`, só leitura), `ambiente.sql` parou com `PARE: a conexão não usa TLS`, saída 3, antes de ler a chave. A conexão era TLS 1.3 com `sslmode=verify-full` e o certificado verificado, como o `\conninfo` mostrou do lado do cliente. Só que a checagem lia `pg_stat_ssl` da própria sessão, e no Neon o TLS termina num intermediário antes do PostgreSQL: o banco vê a sessão como sem TLS. Era um dos limites não ensaiados da seção 9 (o Neon). `ligar.sql` não rodou, nada foi gravado, e a chave continuou desligada. Como a mesma checagem entrava em `desligar.sql`, desligar pelo roteiro também falharia.

**A correção.**

- `ambiente.sql` deixou de olhar `pg_stat_ssl`. Todas as outras conferências continuam: endpoint, proibido, pooler, migrations, a 41, a linha única e os três gatilhos.
- O TLS passou a ser exigido e comprovado pelo cliente, com o lançador `chave.mjs` (seção 3): URL só com `sslmode=verify-full` e sem outros parâmetros, ambiente do `psql` montado sem nenhuma variável `PG*` herdada, conexão prévia que precisa mostrar o protocolo TLS, e a URL, a senha e o usuário mascarados.
- `ambiente.sql` recusa rodar sem o lançador.
- **Alternativa descartada:** refazer a conexão dentro do script com `\connect -reuse-previous=on 'sslmode=verify-full'`. No ensaio, com o `psql` 17 no Windows, a reconexão falhou quando o primeiro endereço do host recusava a conexão (`localhost` em `::1`): ela não tentou o endereço seguinte, como a primeira conexão tinha feito. A falha era segura, sem mudar nada, mas tornava o passo frágil.

**Ensaio de 10/12/2026, em banco descartável:**

- **Ambiente:**
  - PostgreSQL 17 local, só em `127.0.0.1`, com TLS autoassinado, senha aleatória e autenticação por SCRAM;
  - restauração do backup do piloto de 10/12/2026, com 41 migrations e a chave desligada;
  - `psql` 17.
- **Testes do lançador:** os 11 de `chave.test.mjs` passaram.
- **Recusas do lançador, antes de conectar, todas com saída 10 e nada mudado:**
  - URL com `sslmode=require`, `sslmode=disable` ou sem `sslmode`;
  - `sslmode` repetido, com `verify-full` num deles;
  - parâmetros `host` e `service` na URL;
  - endpoint do piloto errado e URL do endpoint proibido;
  - CA inexistente, variável ausente, passo inválido e `ligar.sql` sem nota.
- **Recusas na conexão prévia, com saída 11, sem rodar o passo:**
  - CA que não confere com o certificado;
  - servidor sem TLS, ao conferir e ao ligar.
- **Variáveis herdadas não sobrescrevem:** com `PGSSLMODE=disable`, `PGSERVICE`, `PGHOST` e `PGREQUIRESSL=0` na janela, `conferir.sql` conectou com TLS e terminou com saída 0.
- **Recusas do SQL, com saída 3 e nada mudado:**
  - `psql` direto, sem o lançador, em `conferir.sql`, `ligar.sql` e `desligar.sql`, inclusive com `sslmode=require`;
  - pooler, endpoint proibido e endpoint errado (o host apontado para `127.0.0.1` por `hostaddr`, com o nome no certificado). A recusa do pooler não tinha sido ensaiada em 09/12;
  - variável ausente e nota ausente;
  - quantidade de migrations diferente;
  - nota com acento, com e-mail ou curta.
- **Os três passos pelo lançador:**
  - `conferir.sql`: TLS comprovado nas duas conexões e a chave `DESLIGADA`;
  - `ligar.sql`: `LIGADA_AGORA`; repetido, `JA_ESTAVA_LIGADA`, sem mudar a data nem a nota;
  - `conferir.sql`: a chave `LIGADA`, com a nota;
  - `desligar.sql`: `DESLIGADA_AGORA`; repetido, `JA_ESTAVA_DESLIGADA`.
  - a função `Chave` da seção 3, no PowerShell 5.1: conferir, ligar com uma nota com espaços e ponto e vírgula, conferir e desligar, todos com saída 0 e o usuário mascarado.
- **Nada além da chave mudou:** contagem e impressão (md5 de todas as linhas) iguais antes, com a chave ligada e depois de desligar, nas tabelas `tenants`, `tenant_feature_overrides`, `plan_features`, `memberships`, `membership_permission_overrides`, `cash_sessions`, `cash_movements`, `cash_session_totals`, `cash_session_counters`, `sales`, `sale_payments` e `typeorm_migrations`.
- **Trava:** com outra transação segurando a chave com `FOR SHARE`, ligar falhou por `lock timeout`, e a chave continuou desligada.
- **Não ensaiado:**
  - a URL digitada no `Read-Host`, porque o ensaio não era interativo;
  - a queda da conexão durante o `COMMIT`, que continua com a linha da seção 8.

  O Neon e o PostgreSQL 17 do piloto ficam verificados pela própria conferência antes de ligar (seção 9).

## 11. Ligada no piloto em 10/12/2026

Horários em UTC. Operação feita pelo assistente, com a autorização do responsável, pelo lançador do commit `caf3339` (PR #196).

- **Autorização do responsável, em 10/12/2026:** ligar a obrigatoriedade global, **sem aviso e sem o prazo de 14 dias**, porque não há clientes em operação. A decisão é dele. Ficou expressamente fora:
  - definir a data do aviso;
  - ativar o controle de caixa de algum estabelecimento, converter acessos ou abrir caixas;
  - deploy;
  - transações de teste no piloto.

  Registrar venda continua sem caixa, e a Agenda mantém a regra aprovada (plano, seção 3.5). O responsável está ciente de que um estabelecimento com Vendas e o controle desligado não recebe nem estorna venda até o dono ativar o controle e abrir o próprio caixa.
- **Pré-condições (seção 2), no mesmo dia:**
  - **código:** API e web `live` em `37467710dfb1d6db02e95141890cbe14e1263b0c` (deploys `dep-dcdaghl9el5s73e70lk0` e `dep-dcdahauq1p3s73e6hge0`), sem deploy em andamento, com Auto-Deploy desligado e sem a variável da data do aviso. Conferido antes da primeira tentativa e de novo antes de ligar;
  - **backup:** de 15:10, com 75 tabelas e 828 linhas, e a restauração isolada igual ao backup;
  - **levantamento na cópia:** E1 e E2 de teste, com Vendas e o controle ativo (E2 com um caixa aberto); E3 fora de teste, em avaliação, com Vendas e o controle desligado, sem atendimentos, vendas ou recebimentos. Nada contradisse a informação de que não há clientes em operação;
  - **aviso:** dispensado na autorização;
  - **limites não ensaiados:** a primeira conferência, depois do backup, parou na checagem de TLS (seção 10). Depois da correção, a conferência das 16:09 passou no Neon e no PostgreSQL 17 do piloto.
- **Conferência das 16:09, só leitura:**
  - saída 0, com TLS 1.3 comprovado pelo cliente na conexão prévia e na do passo;
  - chave `DESLIGADA`;
  - E1 a E3 iguais ao levantamento;
  - totais: com Vendas e controle desligado 1, com Vendas e controle ativo 2, sem Vendas 1.
- **Impressão antes de ligar:** contagem e md5 das linhas de `tenants`, `tenant_feature_overrides`, `plan_features`, `memberships`, `membership_permission_overrides`, `cash_sessions`, `cash_movements`, `cash_session_totals`, `cash_session_counters`, `sales`, `sale_payments` e `typeorm_migrations`. Ficou idêntica à da cópia do backup de 15:10: nada mudou nessas tabelas desde o levantamento.
- **Ligar:** `LIGADA_AGORA`, `COMMIT` e `depois_do_commit: LIGADA`, com `ligada_em` às 16:10:07, saída 0 e TLS comprovado nas duas conexões. Nota: `Ligada pelo roteiro; autorizacao do responsavel de 10/12/2026 sem aviso e sem prazo; levantamento do backup de 10/12/2026`.
- **Verificação depois de ligar (seção 6):**
  - `conferir.sql`: chave `LIGADA`, com a data e a nota, e a lista e os totais iguais aos de antes;
  - a impressão depois de ligar ficou idêntica à de antes: a operação mudou só a linha da chave. Nenhum controle, acesso, caixa, venda ou recebimento foi alterado;
  - API com `/health` 200 e web com 200, Auto-Deploy desligado, mesmos deploys. Nenhum erro no log da API. Ela tinha voltado de inatividade às 16:08, acordada pela própria checagem de saúde, no mesmo deploy;
  - a conferência com login (seção 6, item 3) foi feita pelo responsável, que informou em 10/12/2026 que está tudo certo. Na operação, nenhuma tela com login foi aberta, e nenhum recebimento foi tentado.
- **Não feito, como autorizado:** data do aviso, ativação de controles, conversão de acessos, abertura de caixas, deploy e transações de teste.
- **Efeito agora:** o E3, único fora de teste com Vendas, não recebe nem estorna venda até o dono ativar o controle e abrir o próprio caixa. Registrar venda continua possível. E1 e E2 não podem mais desligar o controle.
- **Desligar:** só por decisão explícita do responsável, pela seção 7. Nenhuma falha leva a desligar sozinho.

## 12. Lançador para 43 migrations ou mais: ensaio de 15/12/2026 (banco descartável)

**Por que mudou:** com a publicação de 15/12/2026 (API e web em `f0ddfc7`, 43 migrations), o lançador recusava o piloto. Ele comparava só a quantidade (41, ou `CHAVE_MIGRACOES`), e aceitar 43 pela variável conferiria o número, não quais migrations. Agora a lista esperada vem do manifesto da versão publicada (`CHAVE_SHA_PUBLICADO`), comparada nome a nome e na ordem. A estrutura da chave é conferida pela impressão de `contrato.sql` (seção 3). Os passos `conferir.sql`, `ligar.sql` e `desligar.sql` não mudaram.

**Ambiente:** só local, sem o piloto e sem dado real.

- PostgreSQL 17.12 local, só em `127.0.0.1`, com TLS autoassinado, senha aleatória e SCRAM.
- Migrations aplicadas pelo runtime compilado até a 43. Entre `f0ddfc7` e a ferramenta, as migrations são iguais.
- Três estabelecimentos fictícios, de teste, um com Vendas por ajuste.
- Ferramenta no commit `62a2507`, com `CHAVE_MODO=ensaio` e `CHAVE_SHA_PUBLICADO=f0ddfc7...`.
- Uma cópia do banco para cada defeito simulado.
- Antes e depois de cada caso, a impressão das tabelas (a mesma da seção 11, mais a linha da chave).

**Aceitos (saída 0):**

- conferir com a chave desligada: `FERRAMENTA`, `APLICACAO`, `MANIFESTO: 43 migrations`, `CONTRATO: 6c32f917...` e TLS comprovado nas duas conexões;
- ligar (`LIGADA_AGORA`), ligar de novo (`JA_ESTAVA_LIGADA`), conferir ligada, desligar (`DESLIGADA_AGORA`) e desligar de novo (`JA_ESTAVA_DESLIGADA`). Mudou só a linha da chave;
- variáveis `PG*` herdadas (`PGSSLMODE=disable`, `PGSERVICE`, `PGHOST`) não mudam nada;
- **migration futura:**
  - numa branch descartável, a ferramenta tem os mesmos arquivos do commit `62a2507` e o manifesto tem uma migration 44 fictícia, que não toca na chave;
  - com o banco na 44 e o SHA dessa branch, o lançador conferiu, ligou e desligou sem mudar nenhuma linha da ferramenta;
- a função `Chave` da seção 3, no PowerShell 5.1, com o mesmo resultado e sem o usuário nem a senha na saída.

**Recusados, com a impressão igual antes e depois:**

- **Antes de conectar (saída 10):**
  - URL com `sslmode=require`, sem `sslmode`, com `sslmode` repetido, com parâmetro `host`, com dois hosts, do endpoint proibido ou de outro endpoint;
  - endpoints que contêm um ao outro;
  - CA inexistente;
  - passo inválido;
  - nota ausente;
  - cada variável obrigatória ausente;
  - `CHAVE_MIGRACOES` definida;
  - SHA abreviado, SHA inexistente, SHA fora da história da ferramenta, ou anterior à 41 (`776aece`);
  - modo piloto com host local e modo ensaio com host não local;
  - `CHAVE_MODO` desconhecido;
  - pasta da ferramenta com `contrato.json` alterado fora de commit, ou com arquivo novo.
- **TLS (saída 11):** CA errada e servidor sem TLS, em conferir e em ligar.
- **Migrations (saída 3):**
  - banco na 44 com o SHA da 43 (`À FRENTE`);
  - banco na 42 (`ATRÁS`), em conferir e em ligar;
  - nome trocado com o mesmo total (`na posição 43`);
  - ordem trocada (`OUTRA ORDEM`);
  - linha desconhecida a mais;
  - migration 41 ausente;
  - `timestamp` diferente do nome;
  - banco na 43 com o SHA da 44 (`ATRÁS`).
- **Estrutura da chave (saída 3):**
  - tabela sem linha (`tem 0`);
  - duas linhas, depois de retiradas as restrições;
  - um gatilho desabilitado;
  - um gatilho removido;
  - o corpo de uma função alterado (um espaço);
  - um gatilho extra na tabela da chave, em conferir e em desligar;
  - `contrato.json` com outro md5, commitado na branch descartável.

  Todos com `difere do contrato` e a impressão do banco na mensagem, exceto a tabela sem linha (`tem 0`).
- **Trava (saída 3):** outra sessão segurando a linha com `FOR UPDATE`. Ligar e desligar caíram no `lock_timeout`, e a chave ficou igual.
- **Nota (saída 3):** com acento, com e-mail e curta.
- **`psql` direto:**
  - sem o marcador do lançador, recusado, inclusive com `sslmode=require`;
  - com a variável antiga `migracoes=43`: `Falta -v migracoes_esperadas`;
  - com o marcador: as conferências de pooler, endpoint proibido, endpoint errado, contratos ausentes, contrato de outra versão do PostgreSQL, lista malformada e nota ausente continuam recusando.

**Resultado:** 72 casos conferidos, depois da correção abaixo.

**Defeito achado no ensaio e corrigido antes do PR:** a trava de pasta suja não funcionava. O lançador roda o `git` de dentro da própria pasta, e o caminho relativo apontava para uma pasta que não existe. Corrigido com o caminho a partir da raiz do repositório (`:(top)`), e coberto por um teste com um repositório git real. O ensaio inteiro foi refeito depois disso.

**Não ensaiado:**

- o Neon e o PostgreSQL do piloto. A impressão de `contrato.sql` no piloto só será vista na primeira conferência;
- se for diferente da local, o lançador recusa, sem ler nada além do catálogo. A impressão nova só entra em `contrato.json` por PR revisado.

**Testes no CI:** `chave.test.mjs` (23), `backend/scripts/chave-caixa-manifesto.spec.ts` e `backend/test/chave-caixa-contrato.db-e2e-spec.ts`. Este último confere a impressão no banco migrado, que ela não depende do `search_path` e que um gatilho desligado a muda.
