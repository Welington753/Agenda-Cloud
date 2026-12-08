-- Condições de retorno da candidata 96d2ef3 para o par 8f71335, SOMENTE LEITURA.
--
-- É a soma de todas as etapas entre as duas versões (migrations 29 a 40 e as
-- duas delegações sem migration). Roda num banco com as 40 migrations. Uma
-- linha por condição: `total` precisa ser 0 em TODAS. Com qualquer uma acima
-- de zero, a publicação é só para frente.
--
-- Zero é necessário, não suficiente: o retorno também exige o ensaio do par
-- 8f71335 sobre a cópia migrada (docs/runbooks/publicacao-permissoes-pdv.md).
--
-- Só contagens: nenhum nome, e-mail, telefone ou documento. O roteiro lê este
-- arquivo com scripts/lote-permissoes-pdv/operar.mjs retorno.

WITH concessoes AS (
  SELECT o.permission::text AS permissao, o.mode::text AS modo, m.role::text AS papel
    FROM membership_permission_overrides o
    JOIN memberships m ON m.id = o.membership_id AND m.tenant_id = o.tenant_id
)
SELECT condicao, total::int AS total FROM (VALUES
  -- Permissões individuais e autorização pontual (migrations 29 a 31).
  (1, 'acessos_individuais', (SELECT count(*) FROM memberships WHERE access_model <> 'LEGADO')),
  (2, 'acessos_com_cargo', (SELECT count(*) FROM memberships WHERE job_title IS NOT NULL)),
  (3, 'permissoes_com_autorizacao', (SELECT count(*) FROM concessoes WHERE modo = 'APPROVAL')),
  (4, 'permissoes_de_autorizar', (SELECT count(*) FROM concessoes WHERE permissao LIKE '%\_AUTORIZAR')),
  (5, 'permissoes_receber_outras_e_propria_agenda', (SELECT count(*) FROM concessoes
        WHERE permissao IN ('VENDAS_RECEBER_OUTRAS', 'ATENDIMENTO_PROPRIO_VER'))),
  (6, 'permissoes_de_estoque_por_operacao', (SELECT count(*) FROM concessoes
        WHERE permissao IN ('ESTOQUE_PRODUTOS', 'ESTOQUE_MOVIMENTAR', 'ESTOQUE_ESTORNAR', 'ESTOQUE_CONFERIR'))),
  (7, 'operacoes_com_autorizador',
        (SELECT count(*) FROM sales WHERE cancel_approved_by_user_id IS NOT NULL OR price_approved_by_user_id IS NOT NULL)
      + (SELECT count(*) FROM sale_payments WHERE refund_approved_by_user_id IS NOT NULL)
      + (SELECT count(*) FROM appointment_payments WHERE refund_approved_by_user_id IS NOT NULL)),
  -- Caixa (migrations 32 e 33). Com a ativação desligada, ficam em zero.
  (8, 'estabelecimentos_com_caixa_ativo', (SELECT count(*) FROM tenants WHERE cash_control_enabled_at IS NOT NULL)),
  (9, 'caixas_e_movimentos', (SELECT count(*) FROM cash_sessions) + (SELECT count(*) FROM cash_movements)),
  (10, 'registros_ligados_a_caixa',
        (SELECT count(*) FROM sales WHERE cash_session_id IS NOT NULL)
      + (SELECT count(*) FROM sale_payments WHERE cash_session_id IS NOT NULL OR refund_cash_session_id IS NOT NULL)
      + (SELECT count(*) FROM appointment_payments WHERE cash_session_id IS NOT NULL OR refund_cash_session_id IS NOT NULL)),
  (11, 'recebimentos_com_valor_entregue', (SELECT count(*) FROM sale_payments WHERE tendered_cents IS NOT NULL)),
  (12, 'permissoes_de_caixa', (SELECT count(*) FROM concessoes WHERE permissao LIKE 'CAIXA\_%')),
  -- Cadastro rápido de cliente (migration 34).
  (13, 'clientes_sem_telefone', (SELECT count(*) FROM consumers WHERE whatsapp IS NULL OR whatsapp_normalized IS NULL)),
  (14, 'clientes_com_documento', (SELECT count(*) FROM consumers WHERE tax_document IS NOT NULL)),
  -- Venda digitada (migrations 35 e 36).
  (15, 'vendas_digitadas',
        (SELECT count(*) FROM sales WHERE kind <> 'PRODUTOS') + (SELECT count(*) FROM sale_items WHERE kind <> 'PRODUTOS')),
  (16, 'permissoes_de_venda_digitada', (SELECT count(*) FROM concessoes WHERE permissao = 'VENDAS_DIGITAR')),
  -- Venda em espera (migrations 37 e 38). A 40 não acrescenta condição.
  (17, 'vendas_em_espera', (SELECT count(*) FROM sale_drafts)),
  (18, 'permissoes_de_espera_de_outras', (SELECT count(*) FROM concessoes WHERE permissao = 'VENDAS_ESPERA_OUTRAS')),
  -- Disponível no PDV (migration 39).
  (19, 'produtos_retirados_do_pdv', (SELECT count(*) FROM stock_products WHERE NOT pdv_available)),
  -- Delegações sem migration (#180 e #181). As restrições do dono não contam.
  (20, 'comissoes_de_todos_delegadas', (SELECT count(*) FROM concessoes
        WHERE permissao IN ('COMISSOES_VISUALIZAR', 'COMISSOES_GERENCIAR') AND modo <> 'DENIED' AND papel <> 'DONO')),
  (21, 'visao_geral_delegada', (SELECT count(*) FROM concessoes
        WHERE permissao = 'DASHBOARD_VISUALIZAR' AND modo <> 'DENIED' AND papel <> 'DONO'))
) AS c (ordem, condicao, total)
ORDER BY ordem;
