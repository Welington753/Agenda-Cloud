# Delegações administrativas: Equipe, Visão geral e comissões de todos

Data: 07/12/2026. Situação: etapa A (comissões de todos) implementada, com PR aberto e sem merge; Visão geral e Equipe sem código. Nenhuma etapa começa antes das decisões da seção 3 que ela exige.

Origem: escolha 2 de `docs/plans/permissoes-individuais.md` (aprovada em 26/11/2026) e as travas da seção 7 de lá. Este plano não muda nenhuma das duas.

## 1. O que já está aprovado

- Visão geral, comissões de todos e gestão da equipe viram permissões concedidas **separadamente**, pessoa a pessoa.
- Quem recebe a gestão da equipe:
  - nunca altera o próprio acesso nem o do dono;
  - só concede um subconjunto do que ele mesmo tem;
  - nunca concede `*_AUTORIZAR`, a gestão da equipe nem o que é só do dono.
- Continuam só do dono: ativar o controle de caixa, consultar os caixas de outras pessoas e os fechados, e unificar clientes.
- Continuam fora do estabelecimento: titularidade, portal administrativo, plano, vagas e contratação.
- Configurações: a delegação está aprovada em princípio, mas falta decidir quais (seção 3, decisão 1). Não entra nas etapas abaixo.

## 2. O que existia no código antes da etapa A (conferido em 07/12/2026)

A linha de comissões mudou com a etapa A (seção 4.1). As outras duas continuam assim.

| Área | Código no enum do banco | Quem decide hoje | O que a área mostra ou faz |
|---|---|---|---|
| Visão geral | `DASHBOARD_VISUALIZAR` | `dashboard/dashboard.service.ts`: só o dono, com a agenda visível | Atendimentos e clientes do dia e do período, próximos atendimentos com nome do cliente, recebimentos do período (com o adicional de indicadores), nome do plano e uso de vagas |
| Comissões de todos | `COMISSOES_VISUALIZAR` (consultar) e `COMISSOES_GERENCIAR` (regras) | `commissions/commission-access.ts`: só o dono | Relatório com atendimentos, clientes e dinheiro de todos os profissionais; regras por profissional e por serviço, e a aplicação em massa |
| Equipe | `EQUIPE_GERENCIAR` | `team/team-authorization.ts` (`resolveTeamManager`): só o dono | Criar acesso, editar permissões, converter do modelo anterior, definir senha, suspender, reativar, remover e convites |

- **Sem migration prevista:** os quatro códigos já existem no enum `permission` desde antes deste lote.
- **Nenhum deles tinha efeito num funcionário:** estavam fora de `INDIVIDUAL_GRANTS`. A tela ainda mostra assim a Visão geral e a Equipe (`NOT_YET_AVAILABLE`).
- **Só no modelo INDIVIDUAL:** o LEGADO mantém as regras atuais.

## 3. Decisões abertas

Só o responsável decide. As recomendações não valem como regra até a resposta.

1. **Quais configurações delegar, e com quantas permissões.** Das quatro citadas até aqui, só duas são configurações que o dono muda hoje:
   - **agendamento online** (ligar e desligar a página pública): é só do dono;
   - **avisos de novas solicitações no aparelho**: só o dono se inscreve e recebe;
   - **horários**: são os de cada profissional, e já podem ser concedidos com "gerenciar profissionais";
   - **dados do estabelecimento**: não há edição na área do dono, só no portal. Delegar isso exigiria criar a tela antes.

   Recomendação: decidir só sobre agendamento online e avisos, com uma permissão para cada.
2. **Visão geral: o delegado vê tudo ou um recorte?** A tela reúne dinheiro recebido, clientes, plano e vagas. Conceder a tela inteira mostraria os recebimentos a quem não tem a consulta deles.
   Recomendação: mostrar os recebimentos só a quem também pode consultá-los, e deixar plano e vagas só para o dono.
3. **Comissões: respondida em 07/12/2026.** Consultar todas e configurar são concessões separadas. Configurar exige consultar; consultar exige também ver a agenda e os recebimentos. Ninguém recebe nenhuma das duas automaticamente, e as próprias comissões continuam com o alcance atual.
4. **Equipe: sobre quem o delegado age?** As travas aprovadas tratam do que ele concede, não de quem ele administra. Falta decidir se ele pode editar, suspender, remover ou definir a senha de:
   - alguém que tem **mais** permissões do que ele. Definir a senha dessa pessoa permitiria entrar com o acesso dela;
   - **outro delegado** da equipe.

   Recomendação: não para os dois; ele só age sobre quem tem um subconjunto das permissões dele.
5. **Equipe: quais ações entram?** Todas as da tabela, ou só uma parte (por exemplo, criar e editar, sem remover nem converter).
   Recomendação: deixar a conversão do modelo anterior só com o dono, porque ela muda o modelo de acesso da pessoa.

Estas continuam abertas, mas não bloqueiam este plano: restringir o dono pelo portal em cada código novo, o gatilho de caixa obrigatório e o fim do LEGADO (`docs/plans/pdv-balcao.md`, seção 10).

## 4. Etapas propostas, um PR por área

Da menor para a maior exposição. Nenhuma depende da outra no código.

| Etapa | Depende de | Servidor | Tela |
|---|---|---|---|
| A. Comissões de todos | Decisão 3 (respondida; feita, seção 4.1) | Incluir os códigos no catálogo individual e nas políticas de `commission-access.ts`, com as dependências decididas | Menu e páginas pela área `COMISSOES_VER`, que a sessão já informa |
| B. Visão geral | Decisão 2 | Política própria no lugar da checagem do papel, e o recorte da resposta feito no servidor | Entrada no menu de quem recebeu; hoje a página e o começo pressupõem o dono |
| C. Equipe | Decisões 4 e 5 | `resolveTeamManager` aceita o delegado; as travas valem em **todas** as rotas da equipe, com o vínculo alvo travado | Equipe e acessos sem as ações que o delegado não tem; nada sobre ele mesmo nem sobre o dono |

Na etapa C, revisar também:

- as rotas antigas (`staff-accounts`, `invites`, `members/:id/access` e `permissions`), que usam a mesma autorização e ficariam abertas ao delegado sem uma recusa própria;
- as mensagens e o atalho da recusa ao remover acesso (`team/membership-removal.ts`), escritos para o dono.

### 4.1 Etapa A, como ficou

Sem migration e sem valor novo: `COMISSOES_VISUALIZAR` e `COMISSOES_GERENCIAR` já existiam no banco e já eram os códigos das duas ações do dono.

| Concessão | Nome na tela | Exige | Libera |
|---|---|---|---|
| `COMISSOES_VISUALIZAR` | Consultar as comissões de todos | agenda, profissionais e recebimentos (consultas) | o mesmo relatório do dono, em Comissões |
| `COMISSOES_GERENCIAR` | Configurar comissões | a consulta acima, o que ela exige e consultar serviços | regra geral, exceções por serviço e aplicação em massa, em Profissionais |

- **Profissionais e serviços:** consultar profissionais já era exigido por agenda e recebimentos. Configurar exige também consultar serviços, como já era no dono, porque as exceções são por serviço.
- **Uma fonte:** catálogo e dependências em `common/individual-permissions.ts`; as duas políticas, em `commissions/commission-access.ts`. A tela recebe as dependências do servidor, marca e trava o que cada item exige e diz por quê. O servidor confere de novo ao salvar (`PERMISSOES_INCOMPLETAS`) e a cada requisição: uma concessão sem as dependências não vale.
- **Dono:** as mesmas restrições de antes. Restrito numa das duas, ele não a concede (`PERMISSAO_NAO_DISPONIVEL`).
- **Adicional Comissões:** sem ele, não se concede (`RECURSO_NAO_CONTRATADO`) e uma concessão já gravada fica sem efeito até ele voltar.
- **LEGADO:** nada muda. Linhas gravadas com esses códigos não liberam, e a proposta de conversão não as inclui.
- **"Liberar todas as disponíveis":** inclui as duas, porque é uma escolha do dono, com o resumo na tela antes de salvar.
- **Próprias comissões:** continuam na própria agenda, com a concessão delas. Uma não dá a outra.
- **Cálculo, lançamentos e histórico:** sem mudança. Configurar vale só para as próximas conclusões, e a auditoria registra quem mudou a regra.
- **Retorno:** sem condição nova. Pela leitura do código, a versão anterior não lê essas linhas num funcionário: ele perde as duas telas, sem erro. Se o dono salvar o acesso naquela versão, as linhas são apagadas e ele precisa conceder de novo depois. Se não salvar, elas voltam a valer quando a versão nova voltar.

## 5. Provas exigidas em cada etapa

- **Sem ganho de acesso:** a comparação geral de acessos (`test/access-fingerprint`) não muda para o LEGADO nem para quem não recebeu a permissão nova.
- **Servidor decide:** db-e2e com a permissão concedida, retirada com a sessão aberta, e outro estabelecimento em 404.
- **Equipe:** db-e2e de cada trava, incluindo tentar ampliar o próprio acesso, agir sobre o dono e conceder o que não tem; e a corrida entre retirar a delegação e uma gravação em andamento.
- **Navegador:** uma suíte por área, entrando como a pessoa delegada.
- **Retorno:** conferir o que o par anterior faz com as linhas novas e registrar a condição de retorno da etapa, somada às já existentes.

## 6. Estado e retomada

- **Feito:** etapa A, na branch `feat/delegar-comissoes` (worktree `C:/wt/delegar-comissoes`), criada de `2ec3198`. Não mesclada e não publicada.
- **Provas da etapa A:**
  - `backend/test/delegar-comissoes-postgres.db-e2e-spec.ts`: por HTTP, com a sessão da pessoa aberta antes de cada mudança. Dependências, adicional, restrição do dono, todas as rotas de configuração para quem só consulta, próprias comissões, retirada, apurações intactas, LEGADO e outro estabelecimento;
  - `tests/browser/delegar-comissoes-flow.spec.ts` (`npm run test:browser:delegar-comissoes`): conceder, consultar, configurar e retirar, pela tela;
  - a comparação geral de acessos e a equivalência do LEGADO e do dono passaram sem mudar a referência; só a lista de quem usa as políticas (`consumidores-das-politicas.json`) foi atualizada.
- **Só neste computador:** a demonstração `AgendaCloud-operacoes/teste-comissoes-delegadas` (PostgreSQL descartável, dados fictícios).
- **Próximo passo:** revisão do responsável e merge da etapa A. Depois, a etapa B precisa da decisão 2; a C, das decisões 4 e 5. Configurações dependem da decisão 1.
