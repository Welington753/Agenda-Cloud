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
}
