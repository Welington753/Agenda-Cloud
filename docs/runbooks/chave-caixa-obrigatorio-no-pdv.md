# Chave do caixa obrigatório no PDV: ligar e desligar

**Situação: escrito e ensaiado em banco descartável em 09/12/2026 (seção 9). Nunca executado no piloto. Ligar não está autorizado.**

Roteiro para quem opera o piloto. Nenhuma credencial nem URL de banco aparece aqui: a URL é digitada sem eco na hora.

- **O que é a chave:** a única linha da tabela `pdv_cash_requirement`, criada pela migration 41 (`PdvCashRequirement1795737600000`, PR #192). Ela nasce desligada (`enabled_at` nulo). Nenhuma rota da API a altera, e nenhum código a liga por data: só os passos deste roteiro.
- **Desligada:** nada muda para ninguém.
- **Ligada:** num estabelecimento com o adicional Vendas, receber e estornar venda exigem o controle de caixa ativo e o caixa aberto de quem executa, e o controle não pode mais ser desligado. Registrar venda continua sem caixa. Sem Vendas, nada muda. As regras estão em `docs/plans/caixa-obrigatorio-no-pdv.md`, seção 3.
- **Efeito imediato:** a API e os gatilhos leem a chave a cada operação. Não é preciso reiniciar nem publicar nada depois de ligar ou desligar.
- **Arquivos:** `docs/runbooks/chave-caixa-obrigatorio/`:
  - `conferir.sql`: só leitura;
  - `ligar.sql`;
  - `desligar.sql`;
  - `ambiente.sql`: a conferência que os três incluem.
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

Precisa do `psql` 17 ou mais novo (os binários do PostgreSQL para Windows bastam), da CA do piloto em PEM (no Windows, `sslrootcert=system` falha) e de uma pasta do repositório num commit que tenha `docs/runbooks/chave-caixa-obrigatorio/`.

Numa janela nova do PowerShell, na pasta do repositório:

```powershell
$env:PG_BIN = "<pasta do PostgreSQL>\bin"
$env:PGSSLROOTCERT = "<CA do piloto em PEM>"
$env:PGCLIENTENCODING = "UTF8"
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$env:PILOT_ENDPOINT_ID = "<ep-... do piloto>"
$env:PRODUCTION_ENDPOINT_ID = "<ep-... proibido>"

$seguro = Read-Host "URL direta do piloto (não aparece)" -AsSecureString
$env:CHAVE_URL = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($seguro))
Remove-Variable seguro

function Chave([string]$arquivo, [string]$nota) {
  $v = @('-v', "endpoint=$env:PILOT_ENDPOINT_ID", '-v', "proibido=$env:PRODUCTION_ENDPOINT_ID", '-v', 'migracoes=41')
  if ($nota) { $v += @('-v', "nota=$nota") }
  & "$env:PG_BIN\psql.exe" -X -P pager=off -v ON_ERROR_STOP=1 @v -d $env:CHAVE_URL -f "docs\runbooks\chave-caixa-obrigatorio\$arquivo"
  "SAIDA: $LASTEXITCODE"
}
```

- A URL é a **direta** do dono do banco (sem `-pooler`), terminando em `?sslmode=verify-full`. Ela nunca vai para arquivo, conversa ou captura de tela.
- `migracoes=41` vale enquanto o piloto estiver com o código do PR #192 e nenhuma migration posterior. Se o roteiro de publicação vigente disser outro número, use o dele.
- No fim, `Remove-Item Env:CHAVE_URL`.

**O que `ambiente.sql` confere em cada passo, antes de qualquer coisa:**

- o host da conexão tem o endpoint do piloto, não tem o proibido e não é o pooler;
- a conexão usa TLS;
- o banco tem exatamente `migracoes` migrations, entre elas a 41;
- a tabela da chave tem uma linha só;
- os três gatilhos da migration 41 existem e estão ativos.

Qualquer divergência para com `PARE: ...` e saída diferente de 0, sem mudar nada. Depois, `\conninfo` mostra o host e o TLS da conexão.

## 4. Conferir (só leitura)

```powershell
Chave conferir.sql
```

Roda numa transação somente leitura. Esperado:

- `SAIDA: 0` e `AMBIENTE: conferido`;
- `\conninfo` com o host do endpoint do piloto e `SSL Connection: true`;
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
| `PARE: a conexão não usa TLS` | a URL não pediu TLS | Pare. A URL termina em `?sslmode=verify-full`. |
| `PARE: o banco tem N migrations...` ou `PARE: a migration 41 ... não está aplicada` | banco errado, ou o código do PR #192 ainda não publicado | Pare. Não ligue. Confira o estado da publicação. |
| `PARE: ... gatilhos` ou `PARE: pdv_cash_requirement precisa ter exatamente uma linha` | banco fora do esperado | Pare e leve ao responsável. Não corrija à mão. |
| `Falta -v ...` ou erro na nota | variável ausente ou nota inválida | Corrija o comando. Nada mudou. |
| `invalid multibyte character` | acento na nota | Reescreva a nota sem acentos. Nada mudou. |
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
  - conexão sem TLS;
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
  - **Pooler:** antes de rodar, confira que o host da URL não contém `-pooler`. O script também recusa, mas essa recusa não foi exercitada.
  - **Queda durante o `COMMIT`:** não há como provocar no piloto. Se acontecer, siga a linha da seção 8: `conferir.sql` mostra o estado real.

  Se algum desses itens não se confirmar, a operação não acontece e o resultado vai ao responsável.
