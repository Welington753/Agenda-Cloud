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
-- Variáveis do psql, obrigatórias (-v nome=valor), todas passadas pelo
-- lançador:
-- - endpoint:            identificador do endpoint do piloto, que precisa
--                        aparecer no host da conexão;
-- - proibido:            identificador do endpoint que nunca pode ser usado;
-- - migracoes_esperadas: as migrations do manifesto da versão PUBLICADA
--                        (CHAVE_SHA_PUBLICADO), separadas por vírgula, na
--                        ordem do manifesto. O banco precisa ter exatamente
--                        essa lista, na mesma ordem (desde 15/12/2026; antes
--                        era só a quantidade);
-- - contratos:           as impressões de contrato.sql aceitas para essa
--                        versão, como <versão maior do PostgreSQL>:<md5>,
--                        separadas por vírgula (contrato.json).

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
\if :{?migracoes_esperadas}
\else
  DO $$ BEGIN RAISE EXCEPTION 'Falta -v migracoes_esperadas=<lista do manifesto publicado>. Rode pelo lançador chave.mjs.'; END $$;
\endif
\if :{?contratos}
\else
  DO $$ BEGIN RAISE EXCEPTION 'Falta -v contratos=<impressões aceitas>. Rode pelo lançador chave.mjs.'; END $$;
\endif

-- O contrato não pode depender de quem conecta: o search_path fica fixo
-- durante a transação (as tabelas da chave ficam em public).
SET LOCAL search_path = public;

-- Impressão estrutural da chave (contrato.sql, só catálogo).
\ir contrato.sql

-- Os valores entram como configuração da transação: o psql não substitui
-- variáveis dentro dos blocos DO.
SELECT set_config('chave.endpoint', :'endpoint', true) AS endpoint,
       set_config('chave.proibido', :'proibido', true) AS proibido,
       set_config('chave.migracoes_esperadas', :'migracoes_esperadas', true) AS migracoes_esperadas,
       set_config('chave.contratos', :'contratos', true) AS contratos,
       set_config('chave.contrato', :'contrato_md5', true) AS contrato,
       set_config('chave.host', :'HOST', true) AS host \gset ambiente_

DO $$
DECLARE
  host text := lower(current_setting('chave.host'));
  endpoint text := lower(trim(current_setting('chave.endpoint')));
  proibido text := lower(trim(current_setting('chave.proibido')));
  esperadas text[] := string_to_array(current_setting('chave.migracoes_esperadas'), ',');
  aplicadas text[];
  n_esperadas int;
  n_aplicadas int;
  pos int;
  timestamps_errados int;
  maior int := current_setting('server_version_num')::int / 10000;
  contrato text := current_setting('chave.contrato');
  aceitos text[];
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

  -- Migrations: exatamente as do manifesto publicado, na mesma ordem.
  n_esperadas := coalesce(cardinality(esperadas), 0);
  IF n_esperadas = 0 OR EXISTS (SELECT 1 FROM unnest(esperadas) e WHERE e !~ '^[A-Z][A-Za-z0-9]*[0-9]{13}$') THEN
    RAISE EXCEPTION 'PARE: migracoes_esperadas malformada. Rode pelo lançador chave.mjs.';
  END IF;
  IF NOT ('PdvCashRequirement1795737600000' = ANY (esperadas)) THEN
    RAISE EXCEPTION 'PARE: a versão publicada informada não tem a migration 41 (PdvCashRequirement1795737600000).';
  END IF;
  IF to_regclass('public.typeorm_migrations') IS NULL THEN
    RAISE EXCEPTION 'PARE: o banco não tem typeorm_migrations.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM typeorm_migrations WHERE name = 'PdvCashRequirement1795737600000') THEN
    RAISE EXCEPTION 'PARE: a migration 41 (PdvCashRequirement1795737600000) não está aplicada.';
  END IF;
  SELECT coalesce(array_agg(name ORDER BY id), '{}') INTO aplicadas FROM typeorm_migrations;
  n_aplicadas := cardinality(aplicadas);
  IF aplicadas IS DISTINCT FROM esperadas THEN
    IF n_aplicadas < n_esperadas AND aplicadas = esperadas[1:n_aplicadas] THEN
      RAISE EXCEPTION 'PARE: o banco está ATRÁS da versão publicada: tem % migrations e ela exige %; a primeira que falta é %.',
        n_aplicadas, n_esperadas, esperadas[n_aplicadas + 1];
    END IF;
    IF n_aplicadas > n_esperadas AND aplicadas[1:n_esperadas] = esperadas THEN
      RAISE EXCEPTION 'PARE: o banco está À FRENTE da versão publicada: tem % migrations e ela exige %; a primeira a mais é %. Confira CHAVE_SHA_PUBLICADO no Render.',
        n_aplicadas, n_esperadas, aplicadas[n_esperadas + 1];
    END IF;
    IF n_aplicadas = n_esperadas
       AND (SELECT array_agg(x ORDER BY x COLLATE "C") FROM unnest(aplicadas) x)
         = (SELECT array_agg(x ORDER BY x COLLATE "C") FROM unnest(esperadas) x) THEN
      RAISE EXCEPTION 'PARE: o banco tem as mesmas migrations da versão publicada, mas em OUTRA ORDEM.';
    END IF;
    SELECT min(i) INTO pos
      FROM generate_series(1, greatest(n_aplicadas, n_esperadas)) i
     WHERE aplicadas[i] IS DISTINCT FROM esperadas[i];
    RAISE EXCEPTION 'PARE: as migrations do banco não são as da versão publicada: na posição %, o banco tem % e a versão publicada espera %.',
      pos, coalesce(aplicadas[pos], '(nada)'), coalesce(esperadas[pos], '(nada)');
  END IF;
  SELECT count(*) INTO timestamps_errados
    FROM typeorm_migrations
   WHERE "timestamp"::text IS DISTINCT FROM substring(name FROM '([0-9]{13})$');
  IF timestamps_errados > 0 THEN
    RAISE EXCEPTION 'PARE: % linha(s) de typeorm_migrations com timestamp diferente do sufixo do nome.', timestamps_errados;
  END IF;

  -- Contrato estrutural da chave (contrato.sql contra contrato.json).
  SELECT array_agg(substring(c FROM position(':' IN c) + 1))
    INTO aceitos
    FROM unnest(string_to_array(current_setting('chave.contratos'), ',')) c
   WHERE split_part(c, ':', 1) = maior::text;
  IF aceitos IS NULL THEN
    RAISE EXCEPTION 'PARE: contrato.json não tem impressão da chave para o PostgreSQL % nesta versão publicada.', maior;
  END IF;
  IF NOT (contrato = ANY (aceitos)) THEN
    RAISE EXCEPTION 'PARE: a estrutura da chave (tabela, gatilhos ou funções) difere do contrato: banco %, esperado %.',
      contrato, array_to_string(aceitos, ' ou ');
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

\echo 'AMBIENTE: conferido (lançador verify-full, endpoint, migrations iguais às da versão publicada, contrato da chave, linha única e gatilhos).'
\echo 'CONTRATO:' :contrato_md5
\conninfo
