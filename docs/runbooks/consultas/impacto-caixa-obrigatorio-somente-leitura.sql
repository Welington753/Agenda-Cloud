-- Estabelecimentos afetados pelo caixa obrigatório para receber pelo PDV
-- (docs/plans/caixa-obrigatorio-no-pdv.md, seção 4), SOMENTE LEITURA.
--
-- Roda numa cópia restaurada de um backup, nunca no piloto. Uma linha por
-- estabelecimento com o adicional Vendas ou com alguma venda gravada.
-- Nenhum nome, e-mail, telefone, documento ou identificador: o
-- estabelecimento aparece como E1, E2... pela ordem de criação, que só vale
-- dentro da mesma cópia.
--
-- Colunas:
-- - vendas: o recurso VENDAS está liberado (a mesma regra de
--   commercial/commercial-gate.ts, FEATURE_ENABLED_SQL);
-- - caixa_ativo: tenants.cash_control_enabled_at preenchido;
-- - a_receber: vendas ATIVAS sem recebimento ativo (sales/sales-receivable.ts);
-- - receb_30d_sem_caixa / receb_30d_com_caixa: recebimentos de venda gravados
--   nos últimos 30 dias da cópia, sem e com caixa;
-- - estornos_30d_sem_caixa: estornos de recebimento de venda, mesmo período;
-- - agenda_30d_sem_caixa: recebimentos de atendimento sem caixa, mesmo
--   período (para a decisão D4, que mantém a regra atual);
-- - caixas_abertos: caixas sem fechamento;
-- - donos: vínculos DONO ativos (recebem salvo restrição gravada);
-- - legado_recebe / individual_recebe: outros vínculos ativos com receber,
--   receber de outras pessoas ou estornar recebimento de venda gravado como
--   GRANTED ou APPROVAL, por modelo;
-- - individual_recebe_com_caixa: desses, os INDIVIDUAL que já têm
--   CAIXA_ABRIR GRANTED.
--
-- "30 dias" conta a partir do recebimento mais recente da cópia, não do
-- relógio de quem roda, para que o resultado não mude com a data da leitura.

WITH referencia AS (
  SELECT COALESCE(
    GREATEST((SELECT max(recorded_at) FROM sale_payments), (SELECT max(recorded_at) FROM appointment_payments)),
    now()
  ) - interval '30 days' AS desde
),
vendas_liberadas AS (
  SELECT t.id AS tenant_id,
         COALESCE(
           (SELECT o.enabled FROM tenant_feature_overrides o JOIN features f ON f.id = o.feature_id
             WHERE o.tenant_id = t.id AND f.key::text = 'VENDAS'),
           EXISTS (SELECT 1 FROM plan_features pf JOIN features f ON f.id = pf.feature_id
                    WHERE pf.plan_id = t.plan_id AND f.key::text = 'VENDAS')
         ) AS vendas
    FROM tenants t
),
concessoes AS (
  SELECT o.tenant_id, o.membership_id, o.permission::text AS permissao, o.mode::text AS modo,
         m.access_model, m.role::text AS papel
    FROM membership_permission_overrides o
    JOIN memberships m ON m.id = o.membership_id AND m.tenant_id = o.tenant_id
   WHERE m.status = 'ACTIVE'
),
recebe AS (
  SELECT DISTINCT tenant_id, membership_id, access_model
    FROM concessoes
   WHERE papel <> 'DONO' AND modo IN ('GRANTED', 'APPROVAL')
     AND permissao IN ('VENDAS_RECEBER', 'VENDAS_RECEBER_OUTRAS', 'VENDAS_ESTORNAR_RECEBIMENTO')
),
abre_caixa AS (
  SELECT DISTINCT tenant_id, membership_id FROM concessoes WHERE permissao = 'CAIXA_ABRIR' AND modo = 'GRANTED'
),
linhas AS (
  SELECT t.created_at, t.id,
         t.is_test AS teste,
         t.status::text AS situacao,
         v.vendas,
         (t.cash_control_enabled_at IS NOT NULL) AS caixa_ativo,
         (SELECT count(*) FROM sales s WHERE s.tenant_id = t.id AND s.status = 'ATIVA'
             AND NOT EXISTS (SELECT 1 FROM sale_payments ap
                              WHERE ap.tenant_id = s.tenant_id AND ap.sale_id = s.id AND ap.refunded_at IS NULL)) AS a_receber,
         (SELECT count(*) FROM sale_payments p, referencia r
           WHERE p.tenant_id = t.id AND p.recorded_at >= r.desde AND p.cash_session_id IS NULL) AS receb_30d_sem_caixa,
         (SELECT count(*) FROM sale_payments p, referencia r
           WHERE p.tenant_id = t.id AND p.recorded_at >= r.desde AND p.cash_session_id IS NOT NULL) AS receb_30d_com_caixa,
         (SELECT count(*) FROM sale_payments p, referencia r
           WHERE p.tenant_id = t.id AND p.refunded_at >= r.desde AND p.refund_cash_session_id IS NULL) AS estornos_30d_sem_caixa,
         (SELECT count(*) FROM appointment_payments p, referencia r
           WHERE p.tenant_id = t.id AND p.recorded_at >= r.desde AND p.cash_session_id IS NULL) AS agenda_30d_sem_caixa,
         (SELECT count(*) FROM cash_sessions c WHERE c.tenant_id = t.id AND c.closed_at IS NULL) AS caixas_abertos,
         (SELECT count(*) FROM memberships m WHERE m.tenant_id = t.id AND m.role::text = 'DONO' AND m.status = 'ACTIVE') AS donos,
         (SELECT count(*) FROM recebe x WHERE x.tenant_id = t.id AND x.access_model = 'LEGADO') AS legado_recebe,
         (SELECT count(*) FROM recebe x WHERE x.tenant_id = t.id AND x.access_model = 'INDIVIDUAL') AS individual_recebe,
         (SELECT count(*) FROM recebe x JOIN abre_caixa a ON a.tenant_id = x.tenant_id AND a.membership_id = x.membership_id
           WHERE x.tenant_id = t.id AND x.access_model = 'INDIVIDUAL') AS individual_recebe_com_caixa
    FROM tenants t
    JOIN vendas_liberadas v ON v.tenant_id = t.id
   WHERE v.vendas OR EXISTS (SELECT 1 FROM sales s WHERE s.tenant_id = t.id)
)
SELECT 'E' || row_number() OVER (ORDER BY created_at, id) AS estabelecimento,
       teste, situacao, vendas, caixa_ativo,
       a_receber::int, receb_30d_sem_caixa::int, receb_30d_com_caixa::int, estornos_30d_sem_caixa::int,
       agenda_30d_sem_caixa::int, caixas_abertos::int,
       donos::int, legado_recebe::int, individual_recebe::int, individual_recebe_com_caixa::int
  FROM linhas
 ORDER BY created_at, id;
