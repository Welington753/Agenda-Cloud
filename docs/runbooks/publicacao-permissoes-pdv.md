# Publicação do lote "permissões individuais e PDV" (migrations 29 a 40, API e web)

**Situação: publicado em 08/12/2026.** API e web em `96d2ef3`, banco com 40 migrations. Resultado na seção 8. Para decidir um retorno, seções 5 e 6.

Roteiro para quem opera o piloto. Nenhuma credencial nem URL de banco aparece aqui: a URL é digitada sem eco ou lida em memória na hora.

- **Candidata, fixa:** `96d2ef3d12e81d782092b3739587d7fa6d7374f6` (merge do #181), API e web. Commits posteriores da integração não entram. Se a candidata mudar, o ensaio recomeça.
- **Par anterior:** `8f71335a59b062462b658cce810160b18fc82b80`, API e web. Ficou no ar até 08/12/2026.
- **Banco do piloto:** 28 migrations antes desta publicação, 40 depois.
- **Nunca:** `down`, backup antigo sobre o piloto, `migration:show` (ele escreve) ou API candidata antes da migration 40.
- **Caixa:** a ativação fica desligada. A variável `CASH_CONTROL_ACTIVATION_ENABLED` **não pode existir** no serviço da API (seção 7).

## 1. O que entra

| PRs | O que muda |
|---|---|
| #154 a #162, #164 | Base comum das permissões, sem mudar acesso |
| #163 | **Correção de Serviços:** o gerente que o dono nunca confirmou deixa de consultar e alterar serviços pela API |
| #165 a #169 | Permissões individuais, cargo, "A receber" e autorização pontual |
| #171 | Caixa, com a ativação desligada |
| #172 a #176 | Balcão, cadastro rápido de cliente, venda digitada, venda em espera e "Disponível no PDV" |
| #177, #178 | Tela "A receber" e recusa de remover acesso com histórico |
| #180, #181 | Comissões de todos e Visão geral delegáveis |

As telas do PDV só aparecem onde o adicional Vendas está ligado. Equipe e configurações delegadas ficam para outra atualização.

**Migrations, aplicadas uma por transação, nesta ordem:**

| Nº | Classe |
|---|---|
| 29 | `PermissionModelEnumValues1794700800000` |
| 30 | `PermissionAccessModel1794787200000` |
| 31 | `ApprovalColumns1794873600000` |
| 32 | `CashEnumValues1794960000000` |
| 33 | `CashSessions1795046400000` |
| 34 | `ConsumerOptionalContact1795132800000` |
| 35 | `TypedSaleEnumValues1795219200000` |
| 36 | `TypedSale1795305600000` |
| 37 | `SaleDraftEnumValues1795392000000` |
| 38 | `SaleDrafts1795478400000` |
| 39 | `ProductPdvAvailability1795564800000` |
| 40 | `SaleDraftRequests1795651200000` |

Nenhuma dependência nem configuração do Render muda entre as duas versões.

**O que falta:** só a conferência das telas com login, pelo responsável (etapa 8).

## 2. Preparar o computador

O responsável autorizou em 08/12/2026 fazer e guardar o backup real no computador do trabalho, no lugar da preferência anterior de fazer só em casa. Precisa de Git, Node 24, Render CLI com login feito, os binários do PostgreSQL 17 para Windows (zip, sem instalar) e uns 10 GB livres.

No PowerShell, na pasta do repositório:

```powershell
git fetch origin
git worktree add C:\wt\publicacao origin/ops/publicacao-permissoes-pdv
git worktree add --detach C:\wt\piloto-anterior 8f71335a59b062462b658cce810160b18fc82b80

$env:NEXT_PUBLIC_API_URL = "/agenda_api"
$env:API_PROXY_TARGET = "http://127.0.0.1:3601"
$env:APP_PUBLIC_ORIGIN = "http://127.0.0.1:3600"
foreach ($d in "C:\wt\publicacao", "C:\wt\piloto-anterior") {
  Set-Location $d; npm ci; npm run build
  Set-Location "$d\backend"; npm ci; npm run build; npm run build:migrations-runtime
}
Set-Location C:\wt\publicacao; npx playwright install chromium
```

Em cada janela nova do PowerShell:

```powershell
Set-Location C:\wt\publicacao\backend
$env:ANTERIOR_DIR = "C:\wt\piloto-anterior"
$env:PG_BIN = "<pasta do PostgreSQL 17>\bin"
$env:PILOT_ENDPOINT_ID = "<ep-... do piloto>"
$env:PRODUCTION_ENDPOINT_ID = "<ep-... proibido>"
function Lote { node scripts/lote-permissoes-pdv/operar.mjs @args }
```

- A branch do kit pode ter commits depois da candidata. Os comandos que fazem backup, ensaiam ou migram conferem que o código publicado é exatamente o dela e param se não for.
- A URL do piloto é pedida sem eco. `PILOTO_URL_MODULO` pode apontar para um módulo do operador, fora do repositório, que a entrega em memória (`urlDoPiloto()`). A conferência dos endpoints é a mesma.
- Backups e resultados ficam em `%USERPROFILE%\AgendaCloud-operacoes`, fora do repositório. `AGENDA_OPS_DIR` troca a pasta.
- As portas 3600, 3601 e 3625 precisam estar livres no ensaio.

**Ensaio a seco, recomendado antes de usar o backup real** (só dados fictícios, uns 10 minutos):

```powershell
node scripts/lote-permissoes-pdv/ensaio.mjs simular   # mostra simulado:<...>\servidor.json
Lote backup --alvo=simulado:<...>\servidor.json       # mostra a pasta do backup
Lote restaurar --pasta=<pasta>
node scripts/lote-permissoes-pdv/ensaio.mjs ensaiar --pasta=<pasta>
```

## 3. Sequência

As etapas 1 a 5 não mudam nada no piloto. A etapa 6 muda o banco e a 7 muda o que está no ar: cada uma precisa da autorização do responsável na hora.

### Etapa 1. Versões reais (só leitura)

```powershell
render deploys list srv-db8n2scs728c73aaosr0 -o json --confirm   # API
render deploys list srv-db8n2scs728c73aaosj0 -o json --confirm   # web
Lote estado --alvo=piloto
```

Esperado: API e web `live` em `8f71335`, nenhum deploy em andamento, Auto-Deploy desligado nos dois, PostgreSQL 17 e 28 migrations "na ordem da candidata: sim".

No painel do Render, em Environment do serviço da API, confira que `CASH_CONTROL_ACTIVATION_ENABLED` não existe.

**Se algo divergir, pare.** Outro par no ar muda o par anterior, e o ensaio precisa ser refeito com ele.

### Etapa 2. Backup novo (só leitura no piloto)

```powershell
Lote backup --alvo=piloto
```

Grava `piloto.dump` e `manifesto.json` (contagem e resumo de cada tabela, no mesmo instante do dump) numa pasta nova. Use essa pasta como `<pasta>` daqui em diante.

O comando aceita só dois esquemas, com o histórico na ordem exata: 28 migrations (antes do lote) ou 40 (o atual). Qualquer outro estado é recusado. Um backup da 40 serve para guardar e para ensaiar a ativação do caixa (seção 7); `migrar`, `servicos` e o ensaio da etapa 5 exigem o da 28 e recusam com `ERR_BACKUP_NAO_E_DA_28`.

### Etapa 3. Restauração isolada

```powershell
Lote restaurar --pasta=<pasta>
```

Cria um PostgreSQL 17 só em `127.0.0.1`, com TLS e senha aleatória, e restaura o dump. Esperado: `RESTAURACAO: igual ao backup`. Sem isso o backup não vale, e os comandos seguintes recusam.

### Etapa 4. Gerentes afetados pela correção de Serviços

```powershell
Lote servicos --pasta=<pasta>
```

Lê só a cópia. Mostra estabelecimento, vínculo e o que cada gerente perde, sem nome nem e-mail. Na cópia de 08/12/2026: um gerente, já confirmado, e nenhum afetado.

Para cada afetado, o dono escolhe **antes da publicação**:

- **Manter o acesso:** em "Equipe e acessos", abrir as permissões do gerente, conferir e salvar. Isso confirma o conjunto, e nada muda para ele depois.
- **Não manter:** nada a fazer. Ele recebe recusa em Serviços a partir da API candidata.

### Etapa 5. Ensaio completo na cópia

```powershell
node scripts/lote-permissoes-pdv/ensaio.mjs ensaiar --pasta=<pasta>
```

Leva uns 5 minutos e prova, nesta ordem:

1. **Dados.** Aplica as 12 migrations e exige que toda linha antiga continue igual, que as tabelas novas nasçam vazias e que cada coluna nova tenha o valor inicial previsto.
2. **Acessos.** Compara todos os vínculos da cópia. A versão anterior precisa responder igual com 28 e com 40 migrations. A candidata só pode diferir nestes pontos:
   - áreas novas no menu, só para quem já podia a operação;
   - gerente sem confirmação, recusado em Serviços, e só quem está no levantamento da etapa 4;
   - campos novos: CPF/CNPJ do cliente, "Disponível no PDV" do produto e tipo da venda.
3. **Uso.** Num estabelecimento fictício criado na cópia, roda um dia de trabalho por HTTP e abre as telas de cada papel no navegador, em cada janela:

| Janela | Banco | API | Web |
|---|---|---|---|
| A | 28 | anterior | anterior |
| durante | 29 a 40 | anterior, no ar, usada depois de cada migration | anterior |
| B | 40 | anterior, reiniciada | anterior |
| C | 40 | candidata | anterior |
| D | 40 | candidata | candidata, com uma venda pela tela do Balcão |
| retorno 1 | 40 | candidata | anterior |
| retorno 2 | 40 | anterior | anterior |

4. **Linhas antigas.** Depois de todo o uso, nenhuma linha que já existia mudou.
5. **Condições de retorno.** Provoca cada uma das 21 e exige que a consulta a detecte.

Nada sai da máquina: e-mail vai para uma caixa local e o push fica sem chaves. O resultado fica em `ensaio.json`. **Só `ENSAIO: APROVADO` libera a etapa 6.** Qualquer `FALHOU` é para investigar; não ajuste a lista de mudanças esperadas só para passar.

### Etapa 6. Migrations no piloto

**Muda o banco do piloto. Não há volta do esquema.** Faça num horário de pouco uso. A API anterior continua no ar.

```powershell
Lote migrar --alvo=piloto --pasta=<pasta> --ensaio=<pasta>
```

- Exige backup com no máximo 120 minutos, restauração conferida e ensaio aprovado, e pede a frase `APLICAR 29 A 40 NO PILOTO`, digitada ou em `--confirmo=`. Se o backup envelheceu, refaça as etapas 2 e 3 e use a pasta nova em `--pasta` e a do ensaio aprovado em `--ensaio`.
- Esperado: `MIGRATIONS: 40 de 40`, `DADOS: só mudou o que o lote declara` e `CONDICOES_DE_RETORNO: 21 em zero`.
- `DIVERGENCIAS` pode ser só alguém usando o sistema durante a aplicação. Confira tabela por tabela antes de seguir.

Depois, entre no piloto ainda na versão anterior e abra a agenda e a Equipe.

### Etapa 7. API e depois web

```powershell
render deploys create srv-db8n2scs728c73aaosr0 --commit 96d2ef3d12e81d782092b3739587d7fa6d7374f6 --wait --confirm
```

Espere o deploy ficar `live`, o log `Migrations exigidas por este código: 40 de 40 registradas no banco.` e `/health` com 200. Só então:

```powershell
render deploys create srv-db8n2scs728c73aaosj0 --commit 96d2ef3d12e81d782092b3739587d7fa6d7374f6 --wait --confirm
```

Confira com `render deploys list` que os dois estão no mesmo commit.

### Etapa 8. Conferência, sem fechar o retorno

Só abrir e olhar:

- dono: Visão geral, Agenda, Clientes, Profissionais, Serviços, Equipe e acessos, Comissões e Configurações;
- um funcionário de cada tipo que existir: o menu mostra o que ele já tinha;
- portal: lista, ficha e "Plano e adicionais" de um estabelecimento;
- agendamento público de um estabelecimento;
- nenhum item de caixa no menu nem em Configurações.

Depois:

```powershell
Lote retorno --alvo=piloto --ensaio=<pasta>
```

Esperado: 21 condições em zero e `RETORNO: PERMITIDO agora`. Enquanto o responsável não encerrar a janela de retorno, evite as ações da seção 5.

### Etapa 9. Encerrar

- Registre commits, ids dos deploys, horários, 40 migrations e as 21 contagens em "Estado e retomada" de `docs/plans/permissoes-individuais.md`.
- Apague a cópia restaurada, que tem dados reais: `Lote descartar --pasta=<pasta>`. O dump e o manifesto ficam.

## 4. Se algo falhar

| Onde | Situação | O que fazer |
|---|---|---|
| Etapas 1 a 5 | Nada mudou no piloto | Parar e investigar |
| Uma migration falha | Só ela é desfeita; as anteriores ficam. A API anterior funciona em qualquer ponto de 28 a 40 (provado no ensaio) | Resolver a causa (conexão, trava) e repetir o mesmo `migrar`, com o mesmo backup: ele continua de onde parou. Se o defeito for da migration, a correção é outra candidata. Não publicar a API |
| API candidata não sobe | O Render mantém a anterior no ar | Ler o log. Banco e web ficam como estão |
| API no ar, web falha | Janela C, aprovada no ensaio | Repetir o deploy do web ou voltar a API pela seção 6 |
| Defeito depois de publicar | Depende das contagens | Seção 6 |

## 5. Quando ainda dá para voltar

Voltar é **só trocar API e web** para `8f71335`, com o banco na 40. É permitido somente com as duas condições juntas, **lidas na hora da decisão**:

1. o ensaio da etapa 5 aprovado sobre a cópia real;
2. as 21 contagens em zero.

Uma contagem acima de zero: só correção para frente. A consulta é `docs/runbooks/consultas/retorno-permissoes-pdv-somente-leitura.sql`.

| Contagem | O que a tira do zero |
|---|---|
| `acessos_individuais` | **Criar um acesso pela tela nova da Equipe** ou converter um existente. Não há caminho de volta para o modelo anterior |
| `acessos_com_cargo` | Preencher o cargo |
| `permissoes_com_autorizacao` | Dar uma permissão "com autorização" |
| `permissoes_de_autorizar` | Dar a alguém o poder de autorizar |
| `permissoes_receber_outras_e_propria_agenda` | Dar "receber vendas de outras pessoas" ou a própria agenda |
| `permissoes_de_estoque_por_operacao` | Dar operações separadas do estoque |
| `operacoes_com_autorizador` | Cancelar, estornar ou mudar preço com autorização de outra pessoa |
| `estabelecimentos_com_caixa_ativo` | Ativar o caixa |
| `caixas_e_movimentos` | Abrir um caixa |
| `registros_ligados_a_caixa` | Receber ou estornar com caixa aberto |
| `recebimentos_com_valor_entregue` | Registrar valor entregue e troco |
| `permissoes_de_caixa` | Dar permissão de caixa |
| `clientes_sem_telefone` | Cadastrar cliente sem telefone pelo Balcão |
| `clientes_com_documento` | Gravar CPF ou CNPJ |
| `vendas_digitadas` | Registrar uma venda digitada |
| `permissoes_de_venda_digitada` | Dar a permissão de digitar venda |
| `vendas_em_espera` | Guardar uma venda. Volta a zero quando ela é concluída ou descartada |
| `permissoes_de_espera_de_outras` | Dar acesso às esperas de outras pessoas |
| `produtos_retirados_do_pdv` | Tirar um produto do PDV. Volta a zero ao disponibilizar de novo |
| `comissoes_de_todos_delegadas` | Delegar as comissões |
| `visao_geral_delegada` | Delegar a Visão geral |

- As cinco contagens de caixa ficam em zero enquanto a ativação estiver desligada.
- Agenda, recebimentos, estoque e vendas comuns, inclusive pela tela do Balcão, não fecham o retorno.
- As sete contagens de `publicacao-vendas-v1.md` são do retorno a `59df5ba`, mais antigo. Este roteiro não volta para lá.
- **Voltar reabre a falha de Serviços:** o gerente sem confirmação volta a consultar e alterar serviços pela API.

## 6. Como voltar

Cada passo precisa da autorização do responsável. A ordem é a inversa da publicação, para passar só por combinações ensaiadas.

1. `Lote retorno --alvo=piloto --ensaio=<pasta>`. Só siga com `RETORNO: PERMITIDO agora`.
2. Web:
   ```powershell
   render deploys create srv-db8n2scs728c73aaosj0 --commit 8f71335a59b062462b658cce810160b18fc82b80 --wait --confirm
   ```
3. Repita o passo 1: alguém pode ter usado uma função nova nesse meio-tempo. Se aparecer `PROIBIDO`, publique de novo o web da candidata e corrija para frente.
4. API:
   ```powershell
   render deploys create srv-db8n2scs728c73aaosr0 --commit 8f71335a59b062462b658cce810160b18fc82b80 --wait --confirm
   ```
5. Confira login, agenda, Equipe, vendas e agendamento público. O log da API anterior avisa que o banco tem migrations a mais; é esperado.

O banco continua na 40. Para publicar de novo a mesma candidata, não há migration: confira as versões (etapa 1, agora com 40) e siga da etapa 7. Uma candidata corrigida precisa do próprio ensaio.

## 7. Liberação do caixa, depois e separada

> **Não siga os passos 2 e 3 abaixo.** A variável geral nunca deve ser criada. Desde 08/12/2026, a ativação depende do adicional Vendas, sem variável: `liberacao-caixa-pelo-adicional.md`, com a publicação e as condições de retorno. O retorno a `8f71335` (seção 6) está fechado desde as 19:34 UTC desse dia.

Não faz parte desta publicação. Só quando o responsável encerrar a janela de retorno:

1. Ensaiar a ativação **numa cópia** (`Lote backup` e `Lote restaurar` com o banco na 40; a cópia se chama `copia40`), nunca no piloto: a recusa com escolha faltando, uma pessoa com caixa e uma que deixa de receber (`docs/plans/permissoes-individuais.md`, seção 5.5).
2. Criar `CASH_CONTROL_ACTIVATION_ENABLED` com o valor exato `true` na API do Render e reiniciar o serviço no mesmo commit.
3. Cada dono decide quando ativar, na própria tela. A primeira ativação fecha o retorno de vez.

## 8. O que foi feito e o que falta

**Publicação em 08/12/2026**, com a autorização final do responsável para a sequência inteira (horários em UTC):

| Hora | Passo | Resultado |
|---|---|---|
| 12:36 | Versões reais | API e web em `8f71335`, 28 migrations, Auto-Deploy desligado, variável do caixa ausente |
| 12:37 | Backup e restauração | `lote-permissoes-pdv-piloto-2026-12-08T12-37-01Z`, 66 tabelas e 717 linhas, SHA-256 com início `753dcad3c5341746`; restauração igual; nenhum gerente afetado por Serviços |
| 12:37 a 12:39 | Migrations 29 a 40 | 40 de 40, só mudou o que o lote declara, 21 contagens em zero; com a API anterior no ar, `/health` respondeu 200 depois delas, e o agendamento público, 200 em três estabelecimentos e 404 em um |
| 12:41 | API `dep-dcbvldcipgvc738f3q00` | No ar em `96d2ef3`; log com 40 de 40 migrations; `/health` 200 |
| 12:45 | Web `dep-dcbvmcuc6qcc73d3oc00` | No ar em `96d2ef3` |
| 12:46 | Conferência sem login | Páginas respondendo; agendamento público com as mesmas respostas de antes da API nova, inclusive o 404, só por consulta (horários conferidos nos dois estabelecimentos com serviço e profissional); 21 contagens em zero e `RETORNO: PERMITIDO agora`; Auto-Deploy desligado e variável do caixa ausente |

A cópia restaurada foi apagada. O dump e o manifesto ficaram, e os 33 backups anteriores continuam iguais.

**Falta:** abrir as telas com login (etapa 8). A conferência das 12:46 não abriu nenhuma tela com sessão nem enviou pedido de agendamento.

**Backup do esquema atual, em 08/12/2026 às 16:52 UTC**, só leitura no piloto, para o ensaio do caixa: `lote-permissoes-pdv-piloto-2026-12-08T16-52-39Z`, 40 migrations, 74 tabelas e 749 linhas, SHA-256 com início `d259f62fdc5391de`. A restauração ficou igual em tabelas, linhas, enums e migrations. Índices, gatilhos e funções também iguais; 46 restrições `CHECK` mudaram só na escrita dos casts, que o PostgreSQL refaz ao restaurar. A cópia foi apagada, os 34 dumps anteriores continuam iguais e as 21 contagens seguem em zero. Nesse momento, o ensaio da ativação ainda não tinha sido feito; a liberação que foi publicada está em `liberacao-caixa-pelo-adicional.md`.

**Preparação em 08/12/2026 com o backup real**, no computador do trabalho:

- **Ambiente, por leitura:** API `dep-dc455f7lk1mc739lkrj0` e web `dep-dc4564sipgvc738lqeng` no ar em `8f71335`, Auto-Deploy desligado nos dois, PostgreSQL 17.12, 28 migrations na ordem da candidata. `CASH_CONTROL_ACTIVATION_ENABLED` não existe na API, e não há grupo de variáveis.
- **Backup:** `lote-permissoes-pdv-piloto-2026-12-08T12-05-08Z`, 66 tabelas e 717 linhas, SHA-256 com início `745ac4992ac5ac97`. A restauração ficou igual em todas as tabelas.
- **Serviços:** nenhum gerente afetado.
- **Ensaio:** aprovado em todas as etapas, com os 6 vínculos do piloto. Mudaram só as áreas novas dos donos e os campos novos de cliente e produto.
- **Depois:** a cópia restaurada foi apagada, os 32 backups anteriores continuaram iguais e o piloto seguia na 28.

**Atenção à janela de retorno:** dois estabelecimentos têm o adicional Vendas ligado, e um deles não está marcado como teste. Os donos deles veem as telas novas do PDV desde a publicação, e podem fechar o retorno usando uma função da seção 5.

**Feito em 08/12/2026, só com dados fictícios** (PostgreSQL 17.12 descartável com TLS, dois estabelecimentos, 12 vínculos):

- o ensaio da etapa 5 inteiro, aprovado;
- backup, restauração conferida, levantamento de Serviços e migração completa;
- migração interrompida na 33 e retomada até a 40;
- recusas: migrar sem restauração conferida, migrar sem ensaio aprovado, backup fora da 28 e retorno com um produto retirado do PDV.

O kit recusa um ensaio fictício para migrar o piloto.
