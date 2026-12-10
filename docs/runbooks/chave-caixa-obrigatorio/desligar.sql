-- DESLIGA a chave do caixa obrigatório no PDV (docs/runbooks/chave-caixa-obrigatorio-no-pdv.md).
--
-- Desligar é uma decisão explícita do responsável, nunca um retorno
-- automático, nem depois de uma falha. Suspende só a obrigatoriedade global:
-- não desativa o controle de caixa de ninguém, não fecha caixas e não reverte
-- permissões. Com o controle ativo, receber e estornar continuam exigindo o
-- caixa aberto; só onde o controle está desligado voltam a ser aceitos sem
-- caixa. Num retorno de versão, vem ANTES de voltar API e web
-- (docs/plans/caixa-obrigatorio-no-pdv.md, seção 4.4).
-- Nunca rode o down da migration 41 no piloto.
--
-- Uso: node docs/runbooks/chave-caixa-obrigatorio/chave.mjs desligar.sql "<nota>",
-- com as variáveis da seção 3 do roteiro. Só pelo lançador, como o ligar.sql.
--
-- Mesma transação, travas e repetição segura do ligar.sql: com a chave já
-- desligada, nada muda e o resultado diz JA_ESTAVA_DESLIGADA.

\set ON_ERROR_STOP on
\if :{?nota}
\else
  DO $$ BEGIN RAISE EXCEPTION 'Falta -v nota=''<motivo e data da decisão, sem acentos, nomes nem e-mails>''.'; END $$;
\endif

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL idle_in_transaction_session_timeout = '60s';
\ir ambiente.sql

SELECT set_config('chave.nota', :'nota', true) AS nota \gset desligar_
DO $$
DECLARE
  nota text := trim(current_setting('chave.nota'));
BEGIN
  IF length(nota) < 10 OR length(nota) > 300 THEN
    RAISE EXCEPTION 'A nota precisa ter de 10 a 300 caracteres.';
  END IF;
  IF position('@' IN nota) > 0 THEN
    RAISE EXCEPTION 'A nota não leva e-mail.';
  END IF;
  -- Só ASCII imprimível: no Windows, o psql recebe o argumento na página de
  -- código do sistema, e um acento chega corrompido.
  IF nota !~ '^[ -~]+$' THEN
    RAISE EXCEPTION 'A nota vai sem acentos nem caracteres especiais (só ASCII).';
  END IF;
END $$;

-- A espera pela trava acontece aqui (lock_timeout).
SELECT CASE WHEN enabled_at IS NULL THEN 'DESLIGADA' ELSE 'LIGADA' END AS antes
  FROM pdv_cash_requirement WHERE id FOR UPDATE;

WITH mudou AS (
  UPDATE pdv_cash_requirement
     SET enabled_at = NULL, change_note = trim(current_setting('chave.nota'))
   WHERE id AND enabled_at IS NOT NULL
  RETURNING id
)
SELECT CASE WHEN EXISTS (SELECT 1 FROM mudou) THEN 'DESLIGADA_AGORA' ELSE 'JA_ESTAVA_DESLIGADA' END AS resultado;

DO $$
BEGIN
  IF (SELECT enabled_at FROM pdv_cash_requirement WHERE id) IS NOT NULL THEN
    RAISE EXCEPTION 'A chave não ficou desligada; nada foi gravado.';
  END IF;
END $$;

COMMIT;

SELECT CASE WHEN enabled_at IS NULL THEN 'DESLIGADA' ELSE 'LIGADA' END AS depois_do_commit,
       to_char(changed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS "UTC"') AS desligada_em,
       change_note AS nota
  FROM pdv_cash_requirement WHERE id;
\echo 'DESLIGAR: concluído. Siga a verificação posterior do roteiro.'
