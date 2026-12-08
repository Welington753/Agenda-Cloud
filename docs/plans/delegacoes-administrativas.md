# Delegações administrativas: Equipe, Visão geral e comissões de todos

Data: 07/12/2026. Situação: etapa A (comissões de todos) mesclada; etapa B (Visão geral) mesclada (#181); as duas publicadas em 08/12/2026 (`96d2ef3`); Equipe e configurações sem código. Nenhuma etapa começa antes das decisões da seção 3 que ela exige.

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

A linha de comissões mudou com a etapa A (seção 4.1) e a da Visão geral, com a etapa B (seção 4.3). A da Equipe continua assim.

| Área | Código no enum do banco | Quem decide hoje | O que a área mostra ou faz |
|---|---|---|---|
| Visão geral | `DASHBOARD_VISUALIZAR` | `dashboard/dashboard.service.ts`: só o dono, com a agenda visível | Atendimentos e clientes do dia e do período, próximos atendimentos com nome do cliente, recebimentos do período (com o adicional de indicadores), nome do plano e uso de vagas |
| Comissões de todos | `COMISSOES_VISUALIZAR` (consultar) e `COMISSOES_GERENCIAR` (regras) | `commissions/commission-access.ts`: só o dono | Relatório com atendimentos, clientes e dinheiro de todos os profissionais; regras por profissional e por serviço, e a aplicação em massa |
| Equipe | `EQUIPE_GERENCIAR` | `team/team-authorization.ts` (`resolveTeamManager`): só o dono | Criar acesso, editar permissões, converter do modelo anterior, definir senha, suspender, reativar, remover e convites |

- **Sem migration prevista:** os quatro códigos já existem no enum `permission` desde antes deste lote.
- **Nenhum deles tinha efeito num funcionário:** estavam fora de `INDIVIDUAL_GRANTS`. A tela ainda mostra assim a Equipe e as configurações (`NOT_YET_AVAILABLE`).
- **Só no modelo INDIVIDUAL:** o LEGADO mantém as regras atuais.

## 3. Decisões abertas

Só o responsável decide. As recomendações não valem como regra até a resposta.

1. **Quais configurações delegar, e com quantas permissões.** Das quatro citadas até aqui, só duas são configurações que o dono muda hoje:
   - **agendamento online** (ligar e desligar a página pública): é só do dono;
   - **avisos de novas solicitações no aparelho**: só o dono se inscreve e recebe;
   - **horários**: são os de cada profissional, e já podem ser concedidos com "gerenciar profissionais";
   - **dados do estabelecimento**: não há edição na área do dono, só no portal. Delegar isso exigiria criar a tela antes.

   Recomendação: decidir só sobre agendamento online e avisos, com uma permissão para cada.
2. **Visão geral: respondida em 07/12/2026.** O dono concede a Visão geral explicitamente. Ela não libera outra área: cada indicador só aparece para quem já pode consultar os dados dele. Plano e vagas continuam só do dono. O LEGADO não muda e ninguém recebe o acesso automaticamente.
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
| B. Visão geral | Decisão 2 (respondida; feita, seção 4.3) | Política própria no lugar da checagem do papel, e o recorte da resposta feito no servidor | Entrada no menu de quem recebeu; hoje a página e o começo pressupõem o dono |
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

- **Por que também profissionais e serviços:**
  - **Consultar profissionais** já era exigido por agenda e por recebimentos, que mostram de quem é cada atendimento. No relatório, as comissões são por profissional.
  - **Consultar serviços** só é exigido para configurar, como já era no dono: as exceções são por serviço, e a tela de regras mostra o nome e o preço de cada um.
  - **São só consultas.** Cadastrar e editar são outras concessões (`PROFISSIONAIS_GERENCIAR` e `SERVICOS_GERENCIAR`), que não vêm junto. O mesmo vale para agenda e recebimentos: não dão criar, remarcar, concluir, receber nem estornar.
  - **O que a pessoa passa a ver:** profissionais, com serviços e horários de trabalho; a agenda e os recebimentos de todos; e, se configura, os serviços com preço e duração e os horários livres.
  - **Na retirada,** essas consultas continuam marcadas. O dono desmarca as que também quiser tirar.
- **Uma fonte:** catálogo e dependências em `common/individual-permissions.ts`; as duas políticas, em `commissions/commission-access.ts`. A tela recebe as dependências do servidor, marca e trava o que cada item exige e diz por quê. O servidor confere de novo ao salvar (`PERMISSOES_INCOMPLETAS`) e a cada requisição: uma concessão sem as dependências não vale.
- **Dono:** as mesmas restrições de antes. Restrito numa das duas, ele não a concede (`PERMISSAO_NAO_DISPONIVEL`).
- **Adicional Comissões:** sem ele, não se concede (`RECURSO_NAO_CONTRATADO`) e uma concessão já gravada fica sem efeito até ele voltar.
- **LEGADO:** nada muda. Linhas gravadas com esses códigos não liberam, e a proposta de conversão não as inclui.
- **"Liberar todas as disponíveis":** inclui as duas, porque é uma escolha do dono, com o resumo na tela antes de salvar.
- **Próprias comissões:** continuam na própria agenda, com a concessão delas. Uma não dá a outra.
- **Cálculo, lançamentos e histórico:** sem mudança. Configurar vale só para as próximas conclusões, e a auditoria registra quem mudou a regra.
- **Retirada:** o servidor relê as concessões em toda requisição, sem depender de a tela atualizar. Com uma tela antiga aberta, o próximo pedido dela (salvar uma regra, aplicar uma prévia em massa, atualizar o relatório) recebe 403 e nada é gravado. O que já estava desenhado continua visível até esse pedido, e uma gravação que o servidor já tinha autorizado quando o dono salvou pode terminar.
- **Retorno:** tem condição própria, na seção 4.2.

### 4.2 Condição de retorno da etapa A

**Não há migration, mas há condição.** Só se volta ao par anterior (API e web de `2ec3198`, banco na 40) com **zero** concessões de comissões de todos em funcionários. Com qualquer uma, a publicação é só para frente. Consulta da contagem (somente leitura; inclui acessos suspensos e deixa de fora as restrições do dono, que já existiam):

```sql
SELECT count(*) AS concessoes, count(DISTINCT o.membership_id) AS pessoas
  FROM membership_permission_overrides o
  JOIN memberships m ON m.id = o.membership_id AND m.tenant_id = o.tenant_id
 WHERE o.permission::text IN ('COMISSOES_VISUALIZAR', 'COMISSOES_GERENCIAR')
   AND o.mode::text <> 'DENIED'
   AND m.role::text <> 'DONO';
```

**Por quê, conferido em 07/12/2026** num PostgreSQL descartável na 40, com dados fictícios. A versão deste PR gravou as concessões; depois, as versões de destino rodaram sobre o mesmo banco, com as mesmas sessões:

| Situação | Par de `2ec3198` (API e web) | API do piloto, `8f71335` |
|---|---|---|
| Funcionário com a concessão | Perde o acesso: 403 no relatório e nas regras | Igual |
| Dono só abre Equipe e acessos | As linhas ficam, mas a concessão não aparece | Igual |
| Dono salva o acesso sem mexer em permissões | **Apaga as concessões.** Mudando só o cargo, a tela diz "Nenhuma permissão muda." e a auditoria não registra a retirada | **Apaga as concessões,** salvando o mesmo conjunto que ela mostra |
| Dono suspende e reativa o acesso | As linhas ficam | Não testado |
| Regras de comissão gravadas pelo funcionário | Continuam valendo nas próximas conclusões | Não testado |
| Volta à versão nova | Quem foi salvo continua sem acesso, e o dono precisa conceder de novo. Quem não foi salvo recupera o acesso sem nova decisão do dono | Não testado |

- **Zerar a contagem é decisão do dono:** só retirando as concessões em Equipe e acessos, sabendo que a pessoa perde o acesso. Nunca por SQL.
- **Esta contagem se soma às anteriores.** Sozinha, só libera a volta a `2ec3198`. Um destino mais antigo exige também as condições de todas as etapas entre ele e esta versão:
  - Disponível no PDV, venda em espera, venda digitada e cliente sem telefone: `docs/plans/pdv-balcao.md`, seções 6 e 3.6;
  - caixa e permissões individuais, até o piloto (`8f71335`, banco na 28): `docs/plans/permissoes-individuais.md`, seções 6.1 e 6.2.
- **Para o piloto, zero não basta.** Continua obrigatório o ensaio da seção 5.5 do plano de permissões, com o par inteiro sobre uma cópia restaurada. O teste acima usou só a API do piloto e dados fictícios: não substitui esse ensaio.
- **Retorno real é só trocar API e web.** Nunca `down` nem backup antigo sobre o piloto.

### 4.3 Etapa B, como ficou

Sem migration e sem valor novo: `DASHBOARD_VISUALIZAR` já existia no banco. Na tela, a concessão se chama "Ver a Visão geral". Ela não exige nem marca nenhuma outra: sozinha, abre a página sem número nenhum.

| Parte da página | Quem vê, além do dono |
|---|---|
| Hoje: clientes previstos, agendamentos, aguardando confirmação, em atendimento e concluídos | Quem vê a agenda de todos |
| Próximos atendimentos, com cliente, serviço e profissional | Quem vê a agenda de todos |
| Período: clientes atendidos e atendimentos por situação | Quem vê a agenda de todos, com o adicional de indicadores contratado |
| Solicitações aguardando resposta, e o aviso no topo | Quem vê as solicitações |
| Recebido, estornado, líquido e ticket médio | Quem vê os recebimentos, com o adicional de indicadores contratado |
| Plano, vagas, oferta do adicional e link público | Ninguém: só o dono |

- **Mesmas regras das outras telas:** cada parte usa a política da rota que mostra aqueles dados e o mesmo recurso do plano (`dashboard/dashboard-access.ts`). Ver só a própria agenda não basta, porque os números são do estabelecimento inteiro.
- **"Aguardando confirmação" aparece a quem vê a agenda,** mesmo sem a consulta de solicitações. A agenda já mostra esses atendimentos a essa pessoa.
- **O recorte é feito no servidor:** a parte fora do alcance nem é consultada no banco e vem `null` na resposta, com os detalhes dela. Nunca vem zero.
- **Na tela,** a parte que não veio é omitida, e um aviso diz o que o acesso não inclui. Se falta o adicional, o aviso diz que o resumo do período não está disponível, sem oferecer a contratação. Zero só aparece quando o servidor contou zero.
- **Atalhos:** "Abrir agenda", "Novo agendamento" e "Ver recebimentos" só aparecem para quem tem a área correspondente.
- **Menu e começo:** a Visão geral é o primeiro item do menu de quem a recebeu. A página em que a pessoa já começava ao entrar não muda; ela só começa na Visão geral se não tiver nenhuma outra.
- **Dono:** mesma resposta, mesmos cálculos e mesma exigência de antes (ver a agenda). Sem ver a agenda, ele não abre a página nem concede a Visão geral.
- **LEGADO:** nada muda. Uma linha gravada com esse código não libera, e a proposta de conversão não a inclui.
- **"Liberar todas as disponíveis":** inclui a Visão geral, porque é uma escolha do dono, com o resumo na tela antes de salvar.
- **Retirada:** o servidor relê as concessões em toda requisição. Com a página aberta, o próximo "Atualizar" já vem sem a parte retirada; sem a Visão geral, recebe 403 e os números saem da tela. O que já estava desenhado continua visível até esse pedido.
- **Retorno:** tem condição própria, na seção 4.4.

### 4.4 Condição de retorno da etapa B

**Não há migration, mas há condição.** Só se volta ao par anterior (API e web de `70efec4`, banco na 40) com **zero** concessões da Visão geral em funcionários. Com qualquer uma, a publicação é só para frente. Consulta da contagem (somente leitura; inclui acessos suspensos):

```sql
SELECT count(*) AS concessoes, count(DISTINCT o.membership_id) AS pessoas
  FROM membership_permission_overrides o
  JOIN memberships m ON m.id = o.membership_id AND m.tenant_id = o.tenant_id
 WHERE o.permission::text = 'DASHBOARD_VISUALIZAR'
   AND o.mode::text <> 'DENIED'
   AND m.role::text <> 'DONO';
```

**Por quê, conferido em 07/12/2026** num PostgreSQL descartável na 40, com dados fictícios. A versão deste PR gravou as concessões; depois, as versões de destino rodaram sobre o mesmo banco, com as mesmas sessões:

| Situação | Par de `70efec4` (API e web) | API do piloto, `8f71335` |
|---|---|---|
| Funcionário com a concessão | Perde a Visão geral (403); as outras áreas continuam. Quem só tinha ela fica apenas com Configurações | Perde a Visão geral (403); as outras áreas continuam |
| Dono só abre Equipe e acessos | As linhas ficam, mas a concessão não aparece | Igual |
| Dono salva o acesso sem mexer em permissões | **Apaga a concessão.** Mudando só o cargo, a tela diz "Nenhuma permissão muda." e a auditoria não registra a retirada | **Apaga a concessão,** salvando o mesmo conjunto que ela mostra |
| Dono suspende e reativa o acesso | As linhas ficam | Não testado |
| Visão geral do dono, em três períodos | Resposta igual à da versão nova, campo a campo, fora o horário em que foi gerada | Igual |
| Volta à versão nova | Quem foi salvo continua sem acesso, e o dono precisa conceder de novo. Quem não foi salvo recupera o acesso sem nova decisão do dono | Não testado |

- **Durante a publicação ou o retorno,** com API e web em versões diferentes por alguns minutos: nas duas combinações com `70efec4`, a página do dono abriu normalmente e o funcionário foi levado a outra página, sem erro e sem números.
- **Zerar a contagem é decisão do dono:** só retirando as concessões em Equipe e acessos. Nunca por SQL.
- **Esta contagem se soma às anteriores.** Sozinha, só libera a volta a `70efec4`. Para `2ec3198`, vale também a da seção 4.2; para um destino mais antigo, todas as que a seção 4.2 lista. Para o piloto, continua obrigatório o ensaio com o par inteiro sobre uma cópia restaurada.
- **Retorno real é só trocar API e web.** Nunca `down` nem backup antigo sobre o piloto.

## 5. Provas exigidas em cada etapa

- **Sem ganho de acesso:** a comparação geral de acessos (`test/access-fingerprint`) não muda para o LEGADO nem para quem não recebeu a permissão nova.
- **Servidor decide:** db-e2e com a permissão concedida, retirada com a sessão aberta, e outro estabelecimento em 404.
- **Equipe:** db-e2e de cada trava, incluindo tentar ampliar o próprio acesso, agir sobre o dono e conceder o que não tem; e a corrida entre retirar a delegação e uma gravação em andamento.
- **Navegador:** uma suíte por área, entrando como a pessoa delegada.
- **Retorno:** conferir o que o par anterior faz com as linhas novas e registrar a condição de retorno da etapa, somada às já existentes.

## 6. Estado e retomada

- **Etapa A, mesclada em 07/12/2026:** PR #180, commit de merge `70efec4`, com o CI verde em `0c696d0`. O responsável testou a demonstração de Comissões e deu tudo certo. Publicada em 08/12/2026 com a etapa B. Branch `feat/delegar-comissoes` e worktree `C:/wt/delegar-comissoes` preservadas.
- **Etapa B, mesclada em 08/12/2026:** PR #181, commit de merge `96d2ef3`, com o CI verde em `15d4b3b` (run 47888869805) e Auto-Deploy desligado. Palavras do responsável: "Testei a Visão geral e deu certo." O registro é só esse. Publicada em 08/12/2026. Branch `feat/delegar-visao-geral` e worktree `C:/wt/delegar-visao-geral` preservadas.
- **Provas da etapa A:**
  - `backend/test/delegar-comissoes-postgres.db-e2e-spec.ts`: por HTTP, com a sessão da pessoa aberta antes de cada mudança. Dependências, adicional, restrição do dono, todas as rotas de configuração para quem só consulta, próprias comissões, retirada (inclusive com uma prévia em massa válida já aberta), consultas exigidas sem nenhuma escrita, apurações intactas, LEGADO e outro estabelecimento;
  - `tests/browser/delegar-comissoes-flow.spec.ts` (`npm run test:browser:delegar-comissoes`): conceder, consultar, configurar e retirar, pela tela. A retirada é conferida no pedido da tela que já estava aberta, sem recarregar: salvar uma regra e atualizar o relatório;
  - retorno: ensaio manual com as versões de destino, na seção 4.2. Não há teste automático dele;
  - a comparação geral de acessos e a equivalência do LEGADO e do dono passaram sem mudar a referência; só a lista de quem usa as políticas (`consumidores-das-politicas.json`) foi atualizada.
- **Provas da etapa B:**
  - `backend/src/dashboard/dashboard-access.spec.ts`: quem abre e o que cada combinação recebe;
  - `backend/test/delegar-visao-geral-postgres.db-e2e-spec.ts`: por HTTP, com a sessão da pessoa aberta antes de cada mudança. Concessão, dono restrito, combinações parciais com busca por dados indevidos no corpo da resposta, recurso fora do plano, retirada, LEGADO e outro estabelecimento;
  - `tests/browser/delegar-visao-geral-flow.spec.ts` (`npm run test:browser:delegar-visao-geral`): conceder pela tela, página sem números, com parte deles e com todos menos plano e vagas; retirada com a página aberta, sem recarregar;
  - `visao-geral-flow.spec.ts`, a suíte do dono, passou sem mudança;
  - retorno: ensaio manual com as versões de destino, na seção 4.4. Não há teste automático dele;
  - na comparação geral de acessos, a área nova `VISAO_GERAL` é conferida contra a regra que já valia (só o dono que vê a agenda). A referência do piloto não mudou.
- **Só neste computador,** em `AgendaCloud-operacoes`: as demonstrações `teste-comissoes-delegadas` e `teste-visao-geral-delegada` (PostgreSQL descartável, dados fictícios) e os ensaios de retorno das duas etapas (`ensaio-retorno-comissoes-2026-12-07` e `ensaio-retorno-visao-geral-2026-12-07`).
- **Próximo passo:** o lote foi publicado em 08/12/2026 (`docs/runbooks/publicacao-permissoes-pdv.md`, seção 8); falta a conferência das telas com login pelo responsável. Por decisão do responsável em 08/12/2026, Equipe (etapa C) e configurações delegadas ficam para uma atualização posterior e não foram iniciadas.
