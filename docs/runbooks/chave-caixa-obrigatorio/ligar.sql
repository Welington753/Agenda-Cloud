-- LIGA a chave do caixa obrigatório no PDV (docs/runbooks/chave-caixa-obrigatorio-no-pdv.md).
--
-- Só com a autorização explícita do responsável e as pré-condições do roteiro
-- cumpridas. A data do aviso não liga nada: ligar é sempre este passo.
--
-- Uso: node docs/runbooks/chave-caixa-obrigatorio/chave.mjs ligar.sql "<nota>",
-- com as variáveis da seção 3 do roteiro. Só pelo lançador: ele abre a conexão
-- com sslmode=verify-full e comprova o TLS pelo cliente antes deste passo;
-- ambiente.sql recusa o psql chamado direto.
--
-- - Uma transação: confere o ambiente, trava a linha da chave (FOR UPDATE),
--   muda e confere antes do COMMIT. Qualquer erro desfaz tudo.
-- - Repetir é seguro: com a chave já ligada, nada muda (nem a data, nem a
--   nota) e o resultado diz JA_ESTAVA_LIGADA.
-- - lock_timeout: recebimentos em andamento leem a chave com FOR SHARE. Se a
--   trava não vier em 5 segundos, o passo falha sem mudar nada; repita depois.

\set ON_ERROR_STOP on
\if :{?nota}
\else
  DO $$ BEGIN RAISE EXCEPTION 'Falta -v nota=''<motivo e data da autorização, sem acentos, nomes nem e-mails>''.'; END $$;
\endif

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL idle_in_transaction_session_timeout = '60s';
\ir ambiente.sql

SELECT set_config('chave.nota', :'nota', true) AS nota \gset ligar_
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
     SET enabled_at = clock_timestamp(), change_note = trim(current_setting('chave.nota'))
   WHERE id AND enabled_at IS NULL
  RETURNING enabled_at
)
SELECT CASE WHEN EXISTS (SELECT 1 FROM mudou) THEN 'LIGADA_AGORA' ELSE 'JA_ESTAVA_LIGADA' END AS resultado;

DO $$
BEGIN
  IF (SELECT enabled_at FROM pdv_cash_requirement WHERE id) IS NULL THEN
    RAISE EXCEPTION 'A chave não ficou ligada; nada foi gravado.';
  END IF;
END $$;

COMMIT;

SELECT CASE WHEN enabled_at IS NULL THEN 'DESLIGADA' ELSE 'LIGADA' END AS depois_do_commit,
       to_char(enabled_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS "UTC"') AS ligada_em,
       change_note AS nota
  FROM pdv_cash_requirement WHERE id;
\echo 'LIGAR: concluído. Siga a verificação posterior do roteiro.'
