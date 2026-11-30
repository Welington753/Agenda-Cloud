-- Impacto da confirmação do gerente em Serviços, SOMENTE LEITURA.
--
-- Até 8f71335, a rota de serviços entregava à política os ajustes GRAVADOS, sem
-- a confirmação do dono (memberships.permissions_confirmed_at). Com a
-- correção, ela passa por resolveAuthorizedTenant, como as outras áreas, e um
-- GERENTE não confirmado deixa de consultar e de gerenciar serviços pela API,
-- mesmo com SERVICOS_* em GRANTED gravado. A tela já não mostrava a área para
-- ele: a mudança é só na API.
--
-- Esta consulta lista quem perde esse acesso. Mesma regra de
-- backend/src/services/service-access.ts:
--   consultar: SERVICOS_VISUALIZAR em GRANTED, sem DENIED nela;
--   gerenciar: SERVICOS_GERENCIAR e SERVICOS_VISUALIZAR em GRANTED, sem DENIED
--              em nenhuma das duas.
-- Inclui o vínculo suspenso (hoje não opera; reativado, já entra sem o acesso
-- antigo). Só ids, slug, situação e marcas: nenhum nome, e-mail, login,
-- telefone ou senha.
--
-- Depois que o dono confirmar as permissões na tela de Equipe, o acesso volta
-- a valer pelo que ele confirmar. Nada aqui altera dados.
--
-- O teste backend/test/services-manager-postgres.db-e2e-spec.ts roda este
-- arquivo contra PostgreSQL descartável. NUNCA execute no piloto: o
-- levantamento roda numa cópia restaurada (docs/plans/permissoes-individuais.md).

BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '30s';

-- 1. Vínculos afetados, um por linha.
SELECT m.tenant_id, t.slug::text AS slug, t.status::text AS situacao_do_estabelecimento,
       m.id AS membership_id, m.status::text AS situacao_do_vinculo,
       a.perde_consultar, a.perde_gerenciar
  FROM memberships m
  JOIN tenants t ON t.id = m.tenant_id
  CROSS JOIN LATERAL (
    SELECT
      (g.sv AND NOT d.sv) AS perde_consultar,
      (g.sv AND g.sg AND NOT d.sv AND NOT d.sg) AS perde_gerenciar
      FROM (
        SELECT bool_or(o.permission = 'SERVICOS_VISUALIZAR') AS sv, bool_or(o.permission = 'SERVICOS_GERENCIAR') AS sg
          FROM membership_permission_overrides o
         WHERE o.tenant_id = m.tenant_id AND o.membership_id = m.id AND o.mode = 'GRANTED'
      ) g(sv, sg),
      (
        SELECT coalesce(bool_or(o.permission = 'SERVICOS_VISUALIZAR'), false), coalesce(bool_or(o.permission = 'SERVICOS_GERENCIAR'), false)
          FROM membership_permission_overrides o
         WHERE o.tenant_id = m.tenant_id AND o.membership_id = m.id AND o.mode = 'DENIED'
      ) d(sv, sg)
  ) a
 WHERE m.role = 'GERENTE'
   AND m.permissions_confirmed_at IS NULL
   AND a.perde_consultar
 ORDER BY t.created_at, m.tenant_id, m.id;

-- 2. Totais.
SELECT count(*) FILTER (WHERE situacao_do_vinculo = 'ACTIVE')::int AS afetados_ativos,
       count(*) FILTER (WHERE situacao_do_vinculo <> 'ACTIVE')::int AS afetados_suspensos,
       count(*) FILTER (WHERE perde_gerenciar)::int AS perdem_gerenciar,
       count(DISTINCT tenant_id)::int AS estabelecimentos,
       (SELECT count(*) FROM memberships WHERE role = 'GERENTE')::int AS gerentes,
       (SELECT count(*) FROM memberships WHERE role = 'GERENTE' AND permissions_confirmed_at IS NULL)::int AS gerentes_nao_confirmados
  FROM (
    SELECT m.tenant_id, m.status::text AS situacao_do_vinculo,
           EXISTS (SELECT 1 FROM membership_permission_overrides o WHERE o.membership_id = m.id AND o.tenant_id = m.tenant_id
                     AND o.mode = 'GRANTED' AND o.permission = 'SERVICOS_GERENCIAR')
           AND NOT EXISTS (SELECT 1 FROM membership_permission_overrides o WHERE o.membership_id = m.id AND o.tenant_id = m.tenant_id
                     AND o.mode = 'DENIED' AND o.permission IN ('SERVICOS_VISUALIZAR', 'SERVICOS_GERENCIAR')) AS perde_gerenciar
      FROM memberships m
     WHERE m.role = 'GERENTE'
       AND m.permissions_confirmed_at IS NULL
       AND EXISTS (SELECT 1 FROM membership_permission_overrides o WHERE o.membership_id = m.id AND o.tenant_id = m.tenant_id
                     AND o.mode = 'GRANTED' AND o.permission = 'SERVICOS_VISUALIZAR')
       AND NOT EXISTS (SELECT 1 FROM membership_permission_overrides o WHERE o.membership_id = m.id AND o.tenant_id = m.tenant_id
                     AND o.mode = 'DENIED' AND o.permission = 'SERVICOS_VISUALIZAR')
  ) afetados;

ROLLBACK;
