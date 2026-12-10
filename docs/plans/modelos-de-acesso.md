# Modelos de acesso na Equipe

Plano do lote que acrescenta modelos de acesso ao formulário de "Equipe e acessos": Gerente, Profissional, Recepcionista e Personalizado. A tabela da seção 3 foi aprovada pelo responsável em 09/12/2026.

## 1. O que é um modelo

Um modelo é uma sugestão de permissões individuais. Ao escolher um modelo, o formulário fica preenchido com essa sugestão. O dono confere, marca ou desmarca o que quiser e salva.

- O catálogo de permissões continua inteiro à vista, qualquer que seja o modelo.
- Vale o que estiver marcado ao salvar. O modelo não concede nada escondido e não limita nada.
- O modelo não é gravado: o vínculo guarda só as permissões (linhas `GRANTED` e `APPROVAL`). Por isso, mudar um modelo no futuro não altera nenhum acesso já cadastrado. Não há migration.
- O modelo não mexe no cargo, e mudar o cargo não mexe nas permissões.
- Personalizado não é um modelo: não sugere nada e não mexe nas marcações.
- Nada aqui recria as regras antigas de perfil (`RECEPTIONIST_PERMISSIONS`, papel GERENTE do LEGADO). A conversão de um acesso LEGADO continua manual e não oferece modelo. Nenhum acesso é convertido automaticamente.

## 2. Onde fica cada regra

| Regra | Lugar |
|---|---|
| Conteúdo dos modelos | `backend/src/team/access-templates.ts` (`ACCESS_TEMPLATES`) |
| O que a visão da Equipe manda (`accessTemplates`) | `accessTemplatesView` no mesmo arquivo, chamado por `team/team.service.ts`. Sem o controle de caixa, os itens do caixa saem e voltam explicados em `omitted` |
| Conferência ao gravar | A mesma de qualquer conjunto: `validarConcessoesIndividuais` em `team/individual-team-access.ts`. Nenhuma rota nova |
| Aplicar um modelo, pedir confirmação, diferenças | `src/lib/equipe/modelos-de-acesso.ts` |
| Bloqueio por dependência e destaque de autorizar | `motivoDoBloqueio` e `autorizacoesConcedidas` em `src/lib/equipe/permissoes-individuais.ts` |
| Tela | `src/app/conta/configuracoes/equipe/seletor-de-modelo.tsx`, usado em `criar-acesso-individual.tsx` e `acesso-individual.tsx` (edição) |

Uma API anterior, sem `accessTemplates`, faz a tela esconder o seletor.

## 3. Sugestão de cada modelo (aprovada em 09/12/2026)

Legenda: **D** = permitida diretamente; **A** = somente com autorização; **—** = não sugerida (o dono marca, se quiser).

| Permissão | Escopo | Gerente | Profissional | Recepcionista |
|---|---|---|---|---|
| Ver a própria agenda ¹ | próprio | D | D | — |
| Iniciar, concluir e marcar falta nos próprios atendimentos ¹ | próprio | D | D | — |
| Ver as próprias comissões ¹ ² | próprio | D | D | — |
| Consultar a agenda | todos | D | — | D |
| Confirmar, iniciar, concluir e marcar falta | todos | D | — | D |
| Criar, remarcar e cancelar reservas | todos | D | — | D |
| Consultar e tratar solicitações | todos | D | — | D |
| Consultar e cadastrar clientes | todos | D | — | D |
| Consultar serviços | todos | D | — | D |
| Gerenciar serviços | todos | D | — | — |
| Consultar profissionais | todos | D | — | D |
| Gerenciar profissionais e horários | todos | D | — | — |
| Consultar e registrar recebimentos | todos | D | — | D |
| Estornar recebimento de atendimento | todos | D | — | **A** |
| Consultar as comissões de todos ² | todos | D | — | — |
| Configurar comissões ² | todos | — | — | — |
| Visão geral | o que a pessoa já consulta | D | — | — |
| Ver estoque ³ | todos | D | — | D |
| Produtos, movimentar, estornar, conferir ³ | todos | D | — | — |
| Registrar vendas ⁴ | próprias | D | D | D |
| Venda digitada ⁴ | próprias | D | — | — |
| Retomar esperas de outras pessoas ⁴ | outras | D | — | D |
| Receber as próprias vendas ⁴ | próprias | D | — | D |
| Receber vendas de outras pessoas ⁴ | outras | D | — | D |
| Preço diferente do sugerido ⁴ | próprias | D | — | **A** |
| Consultar todas as vendas ⁴ | todos | D | — | — |
| Cancelar vendas ⁴ | próprias; todas com a consulta | D | **A** | **A** |
| Estornar recebimento de venda ⁴ | todos | D | — | — |
| Abrir, fechar e registrar entrada no próprio caixa ⁵ | próprio caixa | D | — | D |
| Sangria ⁵ | próprio caixa | D | — | **A** |
| Autorizar preço, cancelamento e os dois estornos | pedidos de outra pessoa | D | — | — |
| Autorizar sangria ⁵ | pedidos de outra pessoa | D | — | — |
| Gerenciar equipe, configurações, unificar clientes | — | bloqueado ⁶ | bloqueado ⁶ | bloqueado ⁶ |

1. Só com um profissional da Agenda ligado ao acesso. Sem ele, os itens ficam de fora, com o motivo.
2. Exige o adicional Comissões.
3. Exige o adicional Estoque.
4. Exige o adicional Vendas.
5. Só com o controle de caixa ativo. Com ele ativo, receber e estornar trazem "abrir o próprio caixa" como dependência.
6. Continuam só do dono. A delegação da Equipe segue adiada.

Decisões do responsável (09/12/2026):

- Gerente recebe as cinco permissões de autorizar, destacadas no resumo antes de salvar. Comissões: consultar, sem configurar.
- Profissional registra vendas e cancela as próprias somente com autorização, sem receber pagamentos.
- Recepcionista consulta o estoque, sem alterar produtos ou quantidades. Visão geral desmarcada.
- Personalizado não tem sugestão.

## 4. Comportamento da tela

- **Criação:** começa em Personalizado, sem nada marcado.
- **Aplicar um modelo:** entram só os itens que este dono pode liberar agora, para este acesso, com as dependências fechadas. O resto aparece em "Sugeridas pelo modelo, mas não aplicadas", com o motivo: adicional, restrição do dono, dependência, profissional não ligado ou caixa desligado.
- **Edição:** abre com exatamente as permissões salvas, sem modelo escolhido. Nenhum modelo é reaplicado.
- **Trocar de modelo:**
  - a confirmação aparece quando a troca substituiria escolhas do dono, ou seja, ajustes feitos depois da última sugestão ou, na edição, as permissões salvas;
  - ela mostra o que entra, o que sai, os níveis que mudam e o que não será aplicado;
  - "Manter minhas escolhas" não muda nada, e a escolha do modelo só muda ao confirmar.
- **Nada é gravado antes de salvar.**
- **Na matriz:** um item cuja dependência não pode ser liberada fica bloqueado, com o motivo. O que ainda não existe por esta tela (gerenciar a equipe, configurações, unificar clientes e, com o controle desligado, o caixa) aparece na matriz, bloqueado e explicado.
- **Resumo:** as permissões de autorizar marcadas ficam destacadas no topo de "O que será concedido".

## 5. Testes

- `backend/src/team/access-templates.spec.ts`: forma dos modelos, as decisões da tabela, aceitação pelo servidor com e sem caixa e com e sem profissional, e o acesso efetivo depois de salvo pelas mesmas políticas das rotas (níveis, autorizar, Visão geral, estoque, recebimentos). O papel interno não muda nada. Com o caixa obrigatório no PDV (chave ligada e Vendas): controle desligado, receber e estornar venda ficam de fora com quem depende deles, o resto é aceito, e a sugestão inteira é recusada com `CAIXA_EXIGE_CONTROLE`; controle ativo, cada modelo é aceito como está.
- `src/lib/equipe/modelos-de-acesso.test.ts`: aplicar (adicional, restrição do dono, dependência, profissional, fora do catálogo), confirmação, diferenças com níveis, bloqueio por dependência e destaque de autorizar. Com o caixa obrigatório no PDV, receber e estornar venda bloqueados (`CAIXA_DESATIVADO`) não são marcados e voltam com o motivo, também quando sugeridos somente com autorização.
- `backend/test/modelos-de-acesso-postgres.db-e2e-spec.ts`, pelos serviços reais:
  - os modelos na visão, com e sem caixa;
  - linhas exatas gravadas para cada modelo;
  - nenhuma coluna de modelo no vínculo;
  - a edição devolve o salvo, e trocar só o cargo não muda permissão;
  - recusas por profissional e por adicional;
  - isolamento: 404 para outro estabelecimento.
- `tests/browser/modelos-de-acesso-flow.spec.ts` (`npm run test:browser:modelos-de-acesso`), pela tela:
  - criar com a sugestão, ajustar, confirmar a troca e manter as escolhas;
  - Personalizado não mexe em nada, e nada é gravado antes de criar;
  - a edição abre o salvo; trocar e cancelar não grava; trocar e salvar grava;
  - capturas em 1280, 390 e 360 px, claro e escuro.
- A suíte `equipe-individual` passou a conferir que o formulário começa em Personalizado, sem nada marcado.

## 6. Estado e retomada

- **09/12/2026:**
  - implementado na branch `feat/modelos-de-acesso` (worktree `C:/wt/modelos-acesso`), a partir de `0b8cc2d`;
  - PR para `integration/nestjs-typeorm-frontend`, sem merge e sem deploy até a revisão do responsável;
  - a obrigatoriedade do caixa aberto para receber pelo PDV é outra mudança, com plano próprio (`docs/plans/caixa-obrigatorio-no-pdv.md`, em PR separado).
  - PR #191 aberto no head `f3c25f8`. O CI passou inteiro na segunda execução do mesmo head.
- **Falhas observadas, nenhuma em código deste PR** (detalhe no PR #191):
  - `backend/test/caixa-adicional-postgres.db-e2e-spec.ts:246`, intermitente neste computador e também no CI. **Comprovado:**
    - nas falhas, a idade da confirmação de senha era negativa (-2 ms e -12 ms), vista com uma sonda local não commitada;
    - o `Date` do Node ficou atrás do `now()` do PostgreSQL em 2.996 de 3.000 leituras, por até 3 ms.

    - em 10/12/2026 falhou também no CI (Linux), no head `25cf1bb` deste PR (run 48535667811), com `REAUTENTICACAO_NECESSARIA`; os demais 741 testes passaram.

    **Hipótese descartada:** diferença de relógios só no Windows; a falha no CI mostra que não depende do sistema. **Correção (10/12/2026, só no teste):** a confirmação passou a ser gravada um minuto no passado, dentro da janela de 10 minutos, como no spec do #192. O teste verifica que a confirmação é exigida, não o limite de tempo. A validação da API (`backend/src/accounts/reauth.ts`, idade entre 0 e 10 minutos) não mudou.
  - `tests/browser/same-origin-proxy-flow.spec.ts:502`, intermitente no CI. **Comprovado:**
    - falhou na primeira tentativa deste PR (head `f3c25f8`) e de dois PRs anteriores (24/11 e 27/11/2026), e passou ao repetir;
    - falhou de novo no head `b52ce9e`, primeira tentativa, em 230 ms;
    - no trace dessa falha, o `GET /agenda_api/auth/me` recebeu 502 com `proxy-error=upstream-unavailable` e o endereço de acordar, cerca de 2 ms antes de o teste ver o pedido de partida contado pelo relé;
    - mesmo assim, a lista preenchida por `page.on("response")` ainda estava vazia na asserção (`leituras[0]` indefinido).

    **Hipóteses:**
    - ordem dos eventos: o relé conta o pedido antes de o evento `response` do Playwright chegar ao teste. O trace reforça esta hipótese, mas não a prova;
    - estado do relé herdado do teste anterior: o trace a enfraquece, porque o 502 esperado aconteceu neste teste.

    Sem correção.
- **Só neste computador:** os `node_modules` da worktree vieram de `C:/wt/caixa-liberacao`. Demonstração em `%USERPROFILE%/AgendaCloud-operacoes/teste-modelos-de-acesso`.
- **10/12/2026:**
  - o responsável concluiu a revisão da demonstração: feito;
  - merge autorizado, na ordem #192, #193, #190 e #191. Publicação não autorizada;
  - branch atualizada com a integração, que já tem o caixa obrigatório no PDV (#192, `bc6e2eb`), o aviso (#193, `9ed1532`) e o plano com o roteiro da chave (#190, `27a0891`), e com o teste permanente da interação entre os modelos e o caixa obrigatório (seção 5).
- **Próximo passo:** merge depois do CI verde no head final. Sem deploy.
