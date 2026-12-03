// Permissão dentro de um tenant: espelha EXATAMENTE o enum `permission` do
// PostgreSQL, depois de todas as migrations (conferido em
// permission.enum.spec.ts, contra as migrations, e em
// test/permission-enum-postgres.db-e2e-spec.ts, contra o banco migrado).
//
// Ter um valor aqui não concede nada: quem decide são as políticas
// (`*-access.ts`) e as listas explícitas de concessão e de restrição
// (`MANAGER_PERMISSIONS`, `STAFF_PERMISSIONS`, `EFFECTIVE_TENANT_PERMISSIONS`).
// Nenhuma delas é derivada deste enum.
//
// Os 17 valores originais do schema.prisma continuam inalterados;
// `COMISSOES_VISUALIZAR`/`COMISSOES_GERENCIAR` são novos nesta revisão do
// plano (seção 3.1), espelhando `"comissoes.visualizar"`/`"comissoes.gerenciar"`
// já existentes no union `Permission` de src/lib/types.ts desde a feature de
// comissões do frontend.
export enum Permission {
  DASHBOARD_VISUALIZAR = 'DASHBOARD_VISUALIZAR',
  AGENDA_VISUALIZAR = 'AGENDA_VISUALIZAR',
  AGENDA_GERENCIAR = 'AGENDA_GERENCIAR',
  AGENDAMENTO_CRIAR = 'AGENDAMENTO_CRIAR',
  AGENDAMENTO_EDITAR = 'AGENDAMENTO_EDITAR',
  AGENDAMENTO_CANCELAR = 'AGENDAMENTO_CANCELAR',
  PROFISSIONAIS_VISUALIZAR = 'PROFISSIONAIS_VISUALIZAR',
  PROFISSIONAIS_GERENCIAR = 'PROFISSIONAIS_GERENCIAR',
  SERVICOS_VISUALIZAR = 'SERVICOS_VISUALIZAR',
  SERVICOS_GERENCIAR = 'SERVICOS_GERENCIAR',
  CONSUMIDORES_VISUALIZAR = 'CONSUMIDORES_VISUALIZAR',
  CONSUMIDORES_GERENCIAR = 'CONSUMIDORES_GERENCIAR',
  RELATORIOS_VISUALIZAR = 'RELATORIOS_VISUALIZAR',
  EQUIPE_VISUALIZAR = 'EQUIPE_VISUALIZAR',
  EQUIPE_GERENCIAR = 'EQUIPE_GERENCIAR',
  // Novos nesta revisão (ver docs/plans/migracao-nestjs-typeorm-neon.md, seção 3.1).
  COMISSOES_VISUALIZAR = 'COMISSOES_VISUALIZAR',
  COMISSOES_GERENCIAR = 'COMISSOES_GERENCIAR',
  PERSONALIZACAO_GERENCIAR = 'PERSONALIZACAO_GERENCIAR',
  CONFIGURACOES_GERENCIAR = 'CONFIGURACOES_GERENCIAR',
  // Estoque (migration StockEnumValues1794009600000, docs/plans/estoque-v1.md).
  ESTOQUE_VISUALIZAR = 'ESTOQUE_VISUALIZAR',
  ESTOQUE_GERENCIAR = 'ESTOQUE_GERENCIAR',
  // Vendas (migration SalesEnumValues1794528000000, docs/plans/vendas-v1.md).
  VENDAS_REGISTRAR = 'VENDAS_REGISTRAR',
  VENDAS_RECEBER = 'VENDAS_RECEBER',
  VENDAS_ALTERAR_PRECO = 'VENDAS_ALTERAR_PRECO',
  VENDAS_VISUALIZAR = 'VENDAS_VISUALIZAR',
  VENDAS_CANCELAR = 'VENDAS_CANCELAR',
  VENDAS_ESTORNAR_RECEBIMENTO = 'VENDAS_ESTORNAR_RECEBIMENTO',
  // Alcance próprio do funcionário (migration TeamAccess1792886400000;
  // concedidas só pela lista `STAFF_PERMISSIONS`, common/staff-permissions.ts).
  ATENDIMENTO_PROPRIO_INICIAR = 'ATENDIMENTO_PROPRIO_INICIAR',
  ATENDIMENTO_PROPRIO_CONCLUIR = 'ATENDIMENTO_PROPRIO_CONCLUIR',
  ATENDIMENTO_PROPRIO_FALTA = 'ATENDIMENTO_PROPRIO_FALTA',
  // Gerente (migration TeamManagerAccess1793145600000; concedidas só pela
  // lista `MANAGER_PERMISSIONS`, common/manager-permissions.ts).
  SOLICITACOES_VISUALIZAR = 'SOLICITACOES_VISUALIZAR',
  SOLICITACOES_TRATAR = 'SOLICITACOES_TRATAR',
  RECEBIMENTOS_VISUALIZAR = 'RECEBIMENTOS_VISUALIZAR',
  RECEBIMENTOS_REGISTRAR = 'RECEBIMENTOS_REGISTRAR',
  RECEBIMENTOS_ESTORNAR = 'RECEBIMENTOS_ESTORNAR',
  // Próprias comissões do funcionário (migration
  // ProfessionalCommissions1793491200000; lista `STAFF_PERMISSIONS`).
  COMISSOES_PROPRIAS_VISUALIZAR = 'COMISSOES_PROPRIAS_VISUALIZAR',
  // Permissões individuais, etapa 2 (migration
  // PermissionModelEnumValues1794700800000; docs/plans/permissoes-individuais.md,
  // seção 5.1). Só existem no banco: nenhuma lista de concessão ou de
  // restrição as inclui e nenhuma política as lê até as etapas 3 e 4.
  ESTOQUE_PRODUTOS = 'ESTOQUE_PRODUTOS',
  ESTOQUE_MOVIMENTAR = 'ESTOQUE_MOVIMENTAR',
  ESTOQUE_ESTORNAR = 'ESTOQUE_ESTORNAR',
  ESTOQUE_CONFERIR = 'ESTOQUE_CONFERIR',
  VENDAS_RECEBER_OUTRAS = 'VENDAS_RECEBER_OUTRAS',
  VENDAS_ALTERAR_PRECO_AUTORIZAR = 'VENDAS_ALTERAR_PRECO_AUTORIZAR',
  VENDAS_CANCELAR_AUTORIZAR = 'VENDAS_CANCELAR_AUTORIZAR',
  VENDAS_ESTORNAR_RECEBIMENTO_AUTORIZAR = 'VENDAS_ESTORNAR_RECEBIMENTO_AUTORIZAR',
  RECEBIMENTOS_ESTORNAR_AUTORIZAR = 'RECEBIMENTOS_ESTORNAR_AUTORIZAR',
  ATENDIMENTO_PROPRIO_VER = 'ATENDIMENTO_PROPRIO_VER',
  // Caixa, etapa 5 (migration CashEnumValues1794960000000;
  // docs/plans/permissoes-individuais.md, seção 4). Nenhuma lista de concessão
  // ou de restrição de hoje as inclui; só a política do caixa
  // (cash/cash-access.ts) as lê, e só com o controle de caixa ativo.
  CAIXA_ABRIR = 'CAIXA_ABRIR',
  CAIXA_FECHAR = 'CAIXA_FECHAR',
  CAIXA_ENTRADA = 'CAIXA_ENTRADA',
  CAIXA_SANGRIA = 'CAIXA_SANGRIA',
  CAIXA_SANGRIA_AUTORIZAR = 'CAIXA_SANGRIA_AUTORIZAR',
  // Venda digitada (migration TypedSaleEnumValues1795219200000;
  // docs/plans/pdv-balcao.md, seção 3.3). Só o modelo INDIVIDUAL a concede; no
  // LEGADO, só o dono a tem (common/individual-permissions.ts).
  VENDAS_DIGITAR = 'VENDAS_DIGITAR',
  // Venda em espera de outra pessoa (migration SaleDraftEnumValues1795392000000;
  // docs/plans/pdv-balcao.md, seção 3.4). Só o modelo INDIVIDUAL a concede; no
  // LEGADO, só o dono vê as esperas de todos (common/individual-permissions.ts).
  VENDAS_ESPERA_OUTRAS = 'VENDAS_ESPERA_OUTRAS',
}
