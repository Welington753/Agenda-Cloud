# Delegações administrativas: Equipe, Visão geral e comissões de todos

Data: 07/12/2026. Situação: plano, sem código. Nenhuma etapa começa antes das decisões da seção 3 que ela exige.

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

## 2. O que existe no código (conferido em 07/12/2026)

| Área | Código no enum do banco | Quem decide hoje | O que a área mostra ou faz |
|---|---|---|---|
| Visão geral | `DASHBOARD_VISUALIZAR` | `dashboard/dashboard.service.ts`: só o dono, com a agenda visível | Atendimentos e clientes do dia e do período, próximos atendimentos com nome do cliente, recebimentos do período (com o adicional de indicadores), nome do plano e uso de vagas |
| Comissões de todos | `COMISSOES_VISUALIZAR` (consultar) e `COMISSOES_GERENCIAR` (regras) | `commissions/commission-access.ts`: só o dono | Relatório com atendimentos, clientes e dinheiro de todos os profissionais; regras por profissional e por serviço, e a aplicação em massa |
| Equipe | `EQUIPE_GERENCIAR` | `team/team-authorization.ts` (`resolveTeamManager`): só o dono | Criar acesso, editar permissões, converter do modelo anterior, definir senha, suspender, reativar, remover e convites |

- **Sem migration prevista:** os quatro códigos já existem no enum `permission` desde antes deste lote.
- **Hoje nenhum deles tem efeito num funcionário:** estão fora de `INDIVIDUAL_GRANTS`. A tela os mostra como "Continua só do dono" (`NOT_YET_AVAILABLE`).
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
3. **Comissões: consultar e configurar juntas ou separadas?** O banco já tem os dois códigos. O relatório mostra atendimentos, clientes e dinheiro.
   Recomendação: duas permissões, e a consulta exigindo também ver a agenda e os recebimentos, como no acesso do dono.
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
| A. Comissões de todos | Decisão 3 | Incluir os códigos no catálogo individual e nas políticas de `commission-access.ts`, com as dependências decididas | Menu e páginas pela área `COMISSOES_VER`, que a sessão já informa |
| B. Visão geral | Decisão 2 | Política própria no lugar da checagem do papel, e o recorte da resposta feito no servidor | Entrada no menu de quem recebeu; hoje a página e o começo pressupõem o dono |
| C. Equipe | Decisões 4 e 5 | `resolveTeamManager` aceita o delegado; as travas valem em **todas** as rotas da equipe, com o vínculo alvo travado | Equipe e acessos sem as ações que o delegado não tem; nada sobre ele mesmo nem sobre o dono |

Na etapa C, revisar também:

- as rotas antigas (`staff-accounts`, `invites`, `members/:id/access` e `permissions`), que usam a mesma autorização e ficariam abertas ao delegado sem uma recusa própria;
- as mensagens e o atalho da recusa ao remover acesso (`team/membership-removal.ts`), escritos para o dono.

## 5. Provas exigidas em cada etapa

- **Sem ganho de acesso:** a comparação geral de acessos (`test/access-fingerprint`) não muda para o LEGADO nem para quem não recebeu a permissão nova.
- **Servidor decide:** db-e2e com a permissão concedida, retirada com a sessão aberta, e outro estabelecimento em 404.
- **Equipe:** db-e2e de cada trava, incluindo tentar ampliar o próprio acesso, agir sobre o dono e conceder o que não tem; e a corrida entre retirar a delegação e uma gravação em andamento.
- **Navegador:** uma suíte por área, entrando como a pessoa delegada.
- **Retorno:** conferir o que o par anterior faz com as linhas novas e registrar a condição de retorno da etapa, somada às já existentes.

## 6. Estado e retomada

- **Feito:** só este plano.
- **Próximo passo:** respostas da seção 3. A etapa A precisa só da decisão 3.
