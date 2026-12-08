# Liberação da ativação do caixa, por estabelecimento

Substitui os passos 2 e 3 da seção 7 de `publicacao-permissoes-pdv.md`. Nada aqui foi executado no piloto: publicar a API, criar a variável e ativar dependem, cada um, de autorização do responsável.

## 1. Como funciona

`CASH_CONTROL_ACTIVATION_TENANTS`, só na API: os identificadores (`tenants.id`) separados por vírgula. A regra está em `activationReleased` (`backend/src/cash/cash-control.ts`).

| Valor | Quem pode ativar |
|---|---|
| Ausente ou vazia | Ninguém |
| Com qualquer item fora do formato (`*`, `true`, slug, maiúsculas, vírgula sobrando) | Ninguém, nem os identificadores certos da mesma lista |
| Identificadores válidos | Só esses estabelecimentos |

- **Para os demais:** Configurações não mostra "Controle de caixa", e a API recusa a chamada direta com 409 `ATIVACAO_INDISPONIVEL`, sem gravar nada.
- **Caixa já ativo:** abrir, receber, movimentar, fechar e desativar não dependem da lista. Retirar o estabelecimento da lista só impede uma nova ativação.
- **Variável geral antiga** (`CASH_CONTROL_ACTIVATION_ENABLED`): esta versão não a lê. Ela não amplia a lista nem libera alguém sem a lista.

**Nunca crie a variável geral no Render.** A API `96d2ef3` ainda a lê: num retorno a essa versão, ela liberaria todos os estabelecimentos.

## 2. Os dois retornos

| | Para `96d2ef3` | Para `8f71335` |
|---|---|---|
| Condição | Nenhuma contagem. Mesmas 40 migrations | As 21 condições em zero (`consultas/retorno-permissoes-pdv-somente-leitura.sql`) e o ensaio da versão publicada |
| Com a lista criada e ninguém ativo | Possível | Continua possível |
| Depois da primeira ativação | Possível, inclusive com caixas abertos | Fechado enquanto alguma condição estiver acima de zero. Desativar não apaga caixas, movimentos nem acessos convertidos |
| O que se perde | `96d2ef3` ignora a lista: ninguém ativa até a API nova voltar. O caixa ativo continua operando e pode ser desativado | Não se aplica |

Se a equipe não tiver ninguém a converter e nenhum caixa for aberto, desativar leva as condições do caixa de volta a zero. Confira sempre pela consulta, nunca por suposição.

**Prova, com as três versões reais no ar sobre o mesmo banco fictício:**

```bash
# em backend/, com a API nova compilada (npm run build)
ATUAL_DIR=<worktree de 96d2ef3, compilada> ANTERIOR_DIR=<worktree de 8f71335, compilada> \
  node scripts/lote-permissoes-pdv/retorno-da-liberacao.mjs
```

`ATUAL_DIR` também precisa de `npm run build:migrations-runtime`. O programa cria e apaga o próprio PostgreSQL 17 e não lê o piloto nem backups. Executado em 08/12/2026: aprovado. Cobre:

- a lista, a variável geral junto com ela e a variável geral sozinha;
- `8f71335` em uso com a lista criada e ninguém ativo;
- a volta para `96d2ef3` com o caixa ativo e dois caixas abertos: as mesmas leituras, recebimento, entrada, sangria, fechamento, caixa novo e desativação;
- a volta para a API nova, que lê o que `96d2ef3` gravou.

Não substitui o ensaio numa cópia do piloto (seção 3).

## 3. Sequência, cada passo com autorização própria

1. O responsável escolhe o estabelecimento e decide, para cada pessoa que recebe ou estorna, se ela opera caixa e com quais ações.
2. Ensaio numa cópia local do backup com 40 migrations: a API nova no ar, só o escolhido ativa, com as escolhas do passo 1, e os outros são recusados. Inclui o ensaio de retorno desta versão para `8f71335`; sem ele, esse retorno não pode ser usado depois da publicação.
3. Publicar a API (e o web no mesmo commit, pela regra de `publicacao-piloto-render.md`), sem a variável. Não há migration. Conferir que ninguém vê a opção.
4. Backup novo e leitura das 21 condições. Se a ativação for fechar o retorno a `8f71335`, o responsável confirma que encerra essa janela.
5. Criar `CASH_CONTROL_ACTIVATION_TENANTS` com o identificador escolhido e reiniciar a API no mesmo commit. Conferir que a variável geral não existe e que só o dono escolhido vê a opção.
6. O dono ativa pela tela. Depois, retirar a variável: o caixa continua operando.

**Kit do lote:** `operar.mjs` e `ensaio.mjs` exigem o código de `96d2ef3` e param com `ERR_CODIGO_DIFERENTE_CANDIDATA` numa pasta com esta mudança. Faça o backup e a leitura das condições por uma worktree cujo código da aplicação seja o de `96d2ef3`.
