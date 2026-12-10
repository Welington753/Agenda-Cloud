-- Conferência do banco e do ambiente, comum aos três passos da chave do caixa
-- obrigatório no PDV (docs/runbooks/chave-caixa-obrigatorio-no-pdv.md).
--
-- Não roda sozinho: conferir.sql, ligar.sql e desligar.sql o incluem dentro da
-- transação deles. Só lê. Para no primeiro problema (ON_ERROR_STOP), e a
-- transação de quem incluiu é desfeita.
--
-- TLS: quem garante é o cliente, não esta conferência. O banco não tem como
-- comprovar o TLS da conexão: no piloto (Neon), o TLS termina num
-- intermediário antes do PostgreSQL, e pg_stat_ssl mostra a sessão como sem
-- TLS mesmo cifrada e com o certificado verificado (10/12/2026). Por isso os
-- passos rodam pelo lançador chave.mjs, que abre a conexão só com
-- sslmode=verify-full (sem nada de fora que o sobrescreva) e comprova o TLS
-- pelo cliente antes do passo. Este arquivo recusa seguir sem a variável que
-- o lançador passa (lancador_verify_full), para que ninguém rode os passos
-- pelo psql direto por engano.
--
-- Variáveis do psql, obrigatórias (-v nome=valor):
-- - endpoint:  identificador do endpoint do piloto, que precisa aparecer no
--              host da conexão;
-- - proibido:  identificador do endpoint que nunca pode ser usado;
-- - migracoes: quantas migrations o banco precisa ter agora (41 quando o
--              código do PR #192 estiver publicado; outro número só se o
--              roteiro de publicação vigente disser).

\if :{?lancador_verify_full}
\else
  DO $$ BEGIN RAISE EXCEPTION 'PARE: rode este passo pelo lançador chave.mjs, que exige sslmode=verify-full na conexão (seção 3 do roteiro).'; END $$;
\endif
\if :{?endpoint}
\else
  DO $$ BEGIN RAISE EXCEPTION 'Falta -v endpoint=<identificador do endpoint do piloto>.'; END $$;
\endif
\if :{?proibido}
\else
  DO $$ BEGIN RAISE EXCEPTION 'Falta -v proibido=<identificador do endpoint proibido>.'; END $$;
\endif
\if :{?migracoes}
\else
  DO $$ BEGIN RAISE EXCEPTION 'Falta -v migracoes=<quantidade esperada de migrations>.'; END $$;
\endif

-- Os valores entram como configuração da transação: o psql não substitui
-- variáveis dentro dos blocos DO.
SELECT set_config('chave.endpoint', :'endpoint', true) AS endpoint,
       set_config('chave.proibido', :'proibido', true) AS proibido,
       set_config('chave.migracoes', :'migracoes', true) AS migracoes,
       set_config('chave.host', :'HOST', true) AS host \gset ambiente_

DO $$
DECLARE
  host text := lower(current_setting('chave.host'));
  endpoint text := lower(trim(current_setting('chave.endpoint')));
  proibido text := lower(trim(current_setting('chave.proibido')));
  esperadas int;
  aplicadas int;
  linhas int;
  gatilhos int;
BEGIN
  IF length(endpoint) < 3 OR length(proibido) < 3 THEN
    RAISE EXCEPTION 'endpoint e proibido precisam ter pelo menos 3 caracteres.';
  END IF;
  IF position(endpoint IN proibido) > 0 OR position(proibido IN endpoint) > 0 THEN
    RAISE EXCEPTION 'endpoint e proibido não podem conter um ao outro.';
  END IF;
  IF position(proibido IN host) > 0 THEN
    RAISE EXCEPTION 'PARE: a conexão é com o endpoint proibido.';
  END IF;
  IF position(endpoint IN host) = 0 THEN
    RAISE EXCEPTION 'PARE: o host da conexão não é o do endpoint informado.';
  END IF;
  IF position('-pooler' IN host) > 0 THEN
    RAISE EXCEPTION 'PARE: use a URL direta, sem pooler.';
  END IF;

  BEGIN
    esperadas := current_setting('chave.migracoes')::int;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'migracoes precisa ser um número.';
  END;
  IF to_regclass('public.typeorm_migrations') IS NULL THEN
    RAISE EXCEPTION 'PARE: o banco não tem typeorm_migrations.';
  END IF;
  SELECT count(*) INTO aplicadas FROM typeorm_migrations;
  IF aplicadas <> esperadas THEN
    RAISE EXCEPTION 'PARE: o banco tem % migrations, e o esperado era %.', aplicadas, esperadas;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM typeorm_migrations WHERE name = 'PdvCashRequirement1795737600000') THEN
    RAISE EXCEPTION 'PARE: a migration 41 (PdvCashRequirement1795737600000) não está aplicada.';
  END IF;

  IF to_regclass('public.pdv_cash_requirement') IS NULL THEN
    RAISE EXCEPTION 'PARE: a tabela pdv_cash_requirement não existe.';
  END IF;
  SELECT count(*) INTO linhas FROM pdv_cash_requirement;
  IF linhas <> 1 OR NOT EXISTS (SELECT 1 FROM pdv_cash_requirement WHERE id) THEN
    RAISE EXCEPTION 'PARE: pdv_cash_requirement precisa ter exatamente uma linha (id = true); tem %.', linhas;
  END IF;

  SELECT count(*) INTO gatilhos
    FROM pg_trigger
   WHERE NOT tgisinternal AND tgenabled = 'O'
     AND (tgrelid, tgname) IN (
       ('public.pdv_cash_requirement'::regclass, 'trg_pdv_cash_requirement_guard'),
       ('public.sale_payments'::regclass, 'trg_sale_payments_pdv_cash_guard'),
       ('public.tenants'::regclass, 'trg_tenants_pdv_cash_guard'));
  IF gatilhos <> 3 THEN
    RAISE EXCEPTION 'PARE: dos 3 gatilhos da migration 41, só % existem e estão ativos.', gatilhos;
  END IF;
  IF to_regprocedure('public.pdv_cash_required(character varying)') IS NULL THEN
    RAISE EXCEPTION 'PARE: a função pdv_cash_required não existe.';
  END IF;
END $$;

\echo 'AMBIENTE: conferido (lançador verify-full, endpoint, migrations, tabela da chave e gatilhos).'
\conninfo
