-- Estado da chave do caixa obrigatório no PDV e quem ela alcança, SOMENTE
-- LEITURA (docs/runbooks/chave-caixa-obrigatorio-no-pdv.md).
--
-- Uso: node docs/runbooks/chave-caixa-obrigatorio/chave.mjs conferir.sql, com
-- as variáveis da seção 3 do roteiro. Só pelo lançador: ele abre a conexão com
-- sslmode=verify-full e comprova o TLS pelo cliente; ambiente.sql recusa o
-- psql chamado direto.
--
-- Roda numa transação READ ONLY: não escreve nada, nem trava a chave. Por
-- isso não chama pdv_cash_required (ela lê a chave com FOR SHARE, que uma
-- transação somente leitura recusa) e repete a regra dela por extenso: chave
-- ligada e recurso VENDAS liberado (a mesma regra de
-- commercial/commercial-gate.ts, FEATURE_ENABLED_SQL).
--
-- Os estabelecimentos aparecem como E1, E2... na mesma ordem e com o mesmo
-- filtro de docs/runbooks/consultas/impacto-caixa-obrigatorio-somente-leitura.sql
-- (adicional Vendas ou alguma venda gravada, por ordem de criação), sem nome
-- nem identificador. Um estabelecimento criado depois do backup do
-- levantamento pode deslocar a numeração: compare também as colunas.

\set ON_ERROR_STOP on
BEGIN READ ONLY;
\ir ambiente.sql

SELECT CASE WHEN enabled_at IS NULL THEN 'DESLIGADA' ELSE 'LIGADA' END AS chave,
       to_char(enabled_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS "UTC"') AS ligada_em,
       to_char(changed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS "UTC"') AS ultima_mudanca,
       change_note AS nota
  FROM pdv_cash_requirement WHERE id;

WITH vendas_liberadas AS (
  SELECT t.id AS tenant_id,
         COALESCE(
           (SELECT o.enabled FROM tenant_feature_overrides o JOIN features f ON f.id = o.feature_id
             WHERE o.tenant_id = t.id AND f.key::text = 'VENDAS'),
           EXISTS (SELECT 1 FROM plan_features pf JOIN features f ON f.id = pf.feature_id
                    WHERE pf.plan_id = t.plan_id AND f.key::text = 'VENDAS')
         ) AS vendas
    FROM tenants t
),
linhas AS (
  SELECT t.created_at, t.id, t.is_test AS teste, t.status::text AS situacao, v.vendas,
         (t.cash_control_enabled_at IS NOT NULL) AS caixa_ativo,
         (SELECT count(*) FROM sales s WHERE s.tenant_id = t.id AND s.status = 'ATIVA'
             AND NOT EXISTS (SELECT 1 FROM sale_payments ap
                              WHERE ap.tenant_id = s.tenant_id AND ap.sale_id = s.id AND ap.refunded_at IS NULL)) AS a_receber,
         (SELECT count(*) FROM cash_sessions c WHERE c.tenant_id = t.id AND c.closed_at IS NULL) AS caixas_abertos
    FROM tenants t
    JOIN vendas_liberadas v ON v.tenant_id = t.id
   WHERE v.vendas OR EXISTS (SELECT 1 FROM sales s WHERE s.tenant_id = t.id)
)
SELECT 'E' || row_number() OVER (ORDER BY created_at, id) AS estabelecimento,
       teste, situacao, vendas, caixa_ativo,
       CASE
         WHEN NOT vendas THEN 'fora (sem Vendas)'
         WHEN caixa_ativo THEN 'não pode mais desligar o controle'
         ELSE 'receber e estornar venda recusados até ativar o controle'
       END AS com_a_chave_ligada,
       a_receber::int, caixas_abertos::int
  FROM linhas
 ORDER BY created_at, id;

SELECT count(*) FILTER (WHERE v.vendas AND t.cash_control_enabled_at IS NULL)::int AS com_vendas_e_controle_desligado,
       count(*) FILTER (WHERE v.vendas AND t.cash_control_enabled_at IS NOT NULL)::int AS com_vendas_e_controle_ativo,
       count(*) FILTER (WHERE NOT v.vendas)::int AS sem_vendas
  FROM tenants t
  JOIN LATERAL (
    SELECT COALESCE(
             (SELECT o.enabled FROM tenant_feature_overrides o JOIN features f ON f.id = o.feature_id
               WHERE o.tenant_id = t.id AND f.key::text = 'VENDAS'),
             EXISTS (SELECT 1 FROM plan_features pf JOIN features f ON f.id = pf.feature_id
                      WHERE pf.plan_id = t.plan_id AND f.key::text = 'VENDAS')) AS vendas
  ) v ON true;

COMMIT;
\echo 'CONFERIR: concluído, nada foi alterado.'
