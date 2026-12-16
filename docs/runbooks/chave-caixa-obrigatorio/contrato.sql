-- Impressão estrutural da chave do caixa obrigatório no PDV (migration 41,
-- PdvCashRequirement1795737600000). SOMENTE LEITURA: lê só o catálogo.
--
-- Devolve uma linha, coluna md5, sobre:
-- - as colunas (nome, tipo, NOT NULL, padrão) e as restrições de
--   pdv_cash_requirement;
-- - TODOS os gatilhos não internos de pdv_cash_requirement e os gatilhos
--   trg_sale_payments_pdv_cash_guard e trg_tenants_pdv_cash_guard (tabela,
--   tipo, função, colunas, condição, argumentos e se está ativo);
-- - o texto completo (pg_get_functiondef) de todas as funções de public com
--   os nomes das 4 funções da migration 41;
-- - nome, tipo e NOT NULL das colunas das outras tabelas que essas funções e
--   conferir.sql leem (uma coluna ausente entra como "ausente").
--
-- O resultado precisa ser igual ao de contrato.json para a versão publicada e
-- a versão maior do PostgreSQL (chave.mjs e ambiente.sql). Uma migration que
-- mude qualquer item acima muda o md5: backend/test/chave-caixa-contrato.
-- db-e2e-spec.ts reprova o CI até alguém revisar e acrescentar a entrada nova
-- em contrato.json (sem apagar as antigas).
--
-- Determinismo: nenhum item depende do search_path (esquema e nome vêm do
-- catálogo) e a ordem usa a colação "C". A última linha é do psql: guarda o
-- md5 na variável contrato_md5 para ambiente.sql, que inclui este arquivo. O
-- teste com banco roda a consulta sem ela.
SELECT md5(string_agg(parte, E'\n' ORDER BY ordem, parte COLLATE "C")) AS md5
  FROM (
    SELECT 1 AS ordem,
           format('coluna %s %s notnull=%s padrao=%s', a.attname, format_type(a.atttypid, a.atttypmod),
                  a.attnotnull, coalesce(pg_get_expr(d.adbin, d.adrelid), '-')) AS parte
      FROM pg_attribute a
      LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
     WHERE a.attrelid = to_regclass('public.pdv_cash_requirement') AND a.attnum > 0 AND NOT a.attisdropped
    UNION ALL
    SELECT 2, format('restricao %s %s', c.conname, pg_get_constraintdef(c.oid))
      FROM pg_constraint c
     WHERE c.conrelid = to_regclass('public.pdv_cash_requirement')
    UNION ALL
    SELECT 3, format('gatilho %s.%s %s tipo=%s funcao=%s.%s ativo=%s colunas=%s condicao=%s argumentos=%s',
                     tn.nspname, tc.relname, t.tgname, t.tgtype, fn.nspname, f.proname, t.tgenabled,
                     t.tgattr::text, coalesce(pg_get_expr(t.tgqual, t.tgrelid), '-'), encode(t.tgargs, 'hex'))
      FROM pg_trigger t
      JOIN pg_class tc ON tc.oid = t.tgrelid
      JOIN pg_namespace tn ON tn.oid = tc.relnamespace
      JOIN pg_proc f ON f.oid = t.tgfoid
      JOIN pg_namespace fn ON fn.oid = f.pronamespace
     WHERE NOT t.tgisinternal
       AND (t.tgrelid = to_regclass('public.pdv_cash_requirement')
            OR (t.tgrelid, t.tgname) IN ((to_regclass('public.sale_payments'), 'trg_sale_payments_pdv_cash_guard'),
                                         (to_regclass('public.tenants'), 'trg_tenants_pdv_cash_guard')))
    UNION ALL
    SELECT 4, format('funcao %s', pg_get_functiondef(p.oid))
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.proname IN ('pdv_cash_requirement_guard', 'pdv_cash_required',
                         'sale_payments_pdv_cash_guard', 'tenants_pdv_cash_guard')
    UNION ALL
    SELECT 5, format('referencia %s.%s %s', r.tabela, r.coluna,
                     coalesce(format('%s notnull=%s', format_type(a.atttypid, a.atttypmod), a.attnotnull), 'ausente'))
      FROM (VALUES ('cash_sessions', 'closed_at'), ('cash_sessions', 'tenant_id'),
                   ('features', 'id'), ('features', 'key'),
                   ('plan_features', 'feature_id'), ('plan_features', 'plan_id'),
                   ('sale_payments', 'cash_session_id'), ('sale_payments', 'refund_cash_session_id'),
                   ('sale_payments', 'refunded_at'), ('sale_payments', 'sale_id'), ('sale_payments', 'tenant_id'),
                   ('sales', 'id'), ('sales', 'status'), ('sales', 'tenant_id'),
                   ('tenant_feature_overrides', 'enabled'), ('tenant_feature_overrides', 'feature_id'),
                   ('tenant_feature_overrides', 'tenant_id'),
                   ('tenants', 'cash_control_enabled_at'), ('tenants', 'created_at'), ('tenants', 'id'),
                   ('tenants', 'is_test'), ('tenants', 'plan_id'), ('tenants', 'status')) AS r(tabela, coluna)
      LEFT JOIN pg_attribute a
        ON a.attrelid = to_regclass('public.' || r.tabela) AND a.attname = r.coluna AND a.attnum > 0 AND NOT a.attisdropped
  ) AS partes
\gset contrato_
