// Acesso EFETIVO de um vínculo com estabelecimento, calculado pelas MESMAS
// funções de política que as rotas usam (`*-access.ts`). Nada aqui decide
// autorização por conta própria: se a política de uma rota mudar, a ficha da
// administração muda junto.
//
// As rotas do estabelecimento liberam o papel DONO, e para ele um override só
// RESTRINGE (`DENIED`). O papel PROFISSIONAL (funcionário, ver
// team/staff-access.ts) vê só a própria agenda e recebe do dono, uma a uma,
// as ações sobre os próprios atendimentos (`GRANTED`). Por isso:
// - a administração convida só DONO; funcionários são convidados pelo dono;
// - as permissões que a administração restringe são as `DENIED` que alguma
//   política de dono consulta (`EFFECTIVE_TENANT_PERMISSIONS`);
// - GERENTE (migration TeamManagerAccess) só tem as áreas que o dono
//   concedeu e confirmou em "Equipe e acessos"; sem isso, nenhuma;
// - RECEPCIONISTA só tem as áreas de vendas que o dono concedeu (vender,
//   receber as próprias vendas, alterar o preço numa venda nova).
import { EstablishmentRole } from '../entities/enums/establishment-role.enum.js';
import { Permission } from '../entities/enums/permission.enum.js';
import type { PermissionMode } from '../entities/enums/permission-mode.enum.js';
import type { AccessSubject } from '../common/access-evaluation.js';
import {
  canCancelAppointments,
  canCreateAppointments,
  canManageAppointmentStatus,
  canRescheduleAppointments,
  canViewAppointments,
} from '../appointments/appointment-access.js';
import { canViewDashboard } from '../dashboard/dashboard-access.js';
import { canViewAvailability } from '../availability/availability-access.js';
import { canManageConsumers, canViewConsumers } from '../consumers/consumer-access.js';
import { canRecordPayments, canRefundPayments, canViewPayments } from '../payments/payment-access.js';
import { canHandleBookingRequests, canViewBookingRequests } from '../appointments/appointment-access.js';
import { canManageProfessionals, canViewProfessionals } from '../professionals/professional-access.js';
import { canManagePublicBooking } from '../public-booking/public-booking-access.js';
import { canManageServices, canViewServices } from '../services/service-access.js';
import { canManageTeam, canViewOwnAgenda, staffPermissionGranted } from '../team/staff-access.js';
import { canManageCommissionRules, canViewCommissions, canViewOwnCommissions } from '../commissions/commission-access.js';
import { canManageStock, canOperateStock, canViewStock } from '../stock/stock-access.js';
import {
  canAccessSalesHistory,
  canCancelSales,
  canOverrideSalePrice,
  canReceiveOthersSales,
  canReceiveSales,
  canRefundSalePayments,
  canRegisterSales,
  canTypeSales,
  canViewAllSales,
} from '../sales/sales-access.js';

export interface OverrideLike {
  permission: Permission;
  mode: PermissionMode;
}

type Politica = (subject: AccessSubject, overrides: readonly OverrideLike[]) => boolean;

export const TENANT_AREAS: readonly { key: string; label: string; policy: Politica }[] = [
  { key: 'AGENDA_VER', label: 'Ver a agenda', policy: canViewAppointments },
  { key: 'AGENDA_CRIAR', label: 'Criar agendamentos', policy: canCreateAppointments },
  { key: 'AGENDA_REMARCAR', label: 'Remarcar agendamentos', policy: canRescheduleAppointments },
  { key: 'AGENDA_CANCELAR', label: 'Cancelar agendamentos', policy: canCancelAppointments },
  { key: 'AGENDA_ANDAMENTO', label: 'Confirmar, iniciar e concluir atendimentos', policy: canManageAppointmentStatus },
  { key: 'DISPONIBILIDADE', label: 'Consultar horários livres', policy: canViewAvailability },
  { key: 'SOLICITACOES_VER', label: 'Ver solicitações', policy: canViewBookingRequests },
  {
    key: 'SOLICITACOES_TRATAR',
    label: 'Aceitar e recusar solicitações',
    policy: (s, o) => canHandleBookingRequests(s, o) || (canManageAppointmentStatus(s, o) && canCancelAppointments(s, o)),
  },
  { key: 'RECEBIMENTOS_VER', label: 'Ver recebimentos', policy: canViewPayments },
  { key: 'RECEBIMENTOS_REGISTRAR', label: 'Registrar recebimentos', policy: canRecordPayments },
  { key: 'RECEBIMENTOS_ESTORNAR', label: 'Estornar recebimentos', policy: canRefundPayments },
  { key: 'COMISSOES_VER', label: 'Ver as comissões apuradas', policy: canViewCommissions },
  { key: 'COMISSOES_CONFIGURAR', label: 'Configurar as comissões', policy: canManageCommissionRules },
  // Só abrir a página: cada indicador segue a área dele (dashboard-access.ts).
  { key: 'VISAO_GERAL', label: 'Ver a visão geral', policy: canViewDashboard },
  { key: 'CLIENTES_VER', label: 'Ver clientes', policy: canViewConsumers },
  { key: 'CLIENTES_GERENCIAR', label: 'Cadastrar clientes', policy: canManageConsumers },
  { key: 'SERVICOS_VER', label: 'Ver serviços', policy: canViewServices },
  { key: 'SERVICOS_GERENCIAR', label: 'Gerenciar serviços', policy: canManageServices },
  { key: 'PROFISSIONAIS_VER', label: 'Ver profissionais', policy: canViewProfessionals },
  { key: 'PROFISSIONAIS_GERENCIAR', label: 'Gerenciar profissionais e horários', policy: canManageProfessionals },
  { key: 'ESTOQUE_VER', label: 'Ver o estoque', policy: canViewStock },
  // Operar alguma parte do estoque (o menu); cada operação tem a área dela,
  // a mesma regra da rota (stock/stock-common.ts, `autorizarOperacao`). No
  // LEGADO e no dono as quatro valem juntas, como `ESTOQUE_GERENCIAR`.
  { key: 'ESTOQUE_GERENCIAR', label: 'Operar o estoque', policy: canManageStock },
  { key: 'ESTOQUE_PRODUTOS', label: 'Cadastrar produtos e categorias', policy: (s, o) => canOperateStock(s, o, 'ESTOQUE_PRODUTOS') },
  { key: 'ESTOQUE_MOVIMENTAR', label: 'Lançar entradas e saídas', policy: (s, o) => canOperateStock(s, o, 'ESTOQUE_MOVIMENTAR') },
  { key: 'ESTOQUE_ESTORNAR', label: 'Estornar movimentações', policy: (s, o) => canOperateStock(s, o, 'ESTOQUE_ESTORNAR') },
  { key: 'ESTOQUE_CONFERIR', label: 'Registrar conferências', policy: (s, o) => canOperateStock(s, o, 'ESTOQUE_CONFERIR') },
  // Vendas (docs/plans/vendas-v1.md, seção 3.1): VENDAS_NOVA e
  // VENDAS_ALTERAR_PRECO pedem os adicionais VENDAS e ESTOQUE; as demais são
  // a manutenção das vendas já registradas (auth/session-areas.ts).
  { key: 'VENDAS_NOVA', label: 'Registrar vendas', policy: canRegisterSales },
  // Venda digitada (docs/plans/pdv-balcao.md, seção 3.3): os mesmos adicionais
  // da nova venda.
  { key: 'VENDAS_DIGITAR', label: 'Registrar venda digitada', policy: canTypeSales },
  { key: 'VENDAS_ALTERAR_PRECO', label: 'Alterar o preço numa venda nova', policy: canOverrideSalePrice },
  { key: 'VENDAS_HISTORICO', label: 'Consultar as próprias vendas', policy: canAccessSalesHistory },
  { key: 'VENDAS_VER_TODAS', label: 'Consultar todas as vendas', policy: canViewAllSales },
  { key: 'VENDAS_RECEBER', label: 'Receber vendas', policy: canReceiveSales },
  { key: 'VENDAS_RECEBER_OUTRAS', label: 'Receber vendas de outras pessoas', policy: canReceiveOthersSales },
  { key: 'VENDAS_CANCELAR', label: 'Cancelar vendas', policy: canCancelSales },
  { key: 'VENDAS_ESTORNAR_RECEBIMENTO', label: 'Estornar recebimentos de vendas', policy: canRefundSalePayments },
  { key: 'AGENDAMENTO_ONLINE', label: 'Configurar o agendamento online', policy: canManagePublicBooking },
  { key: 'EQUIPE', label: 'Gerenciar equipe e acessos', policy: canManageTeam },
  { key: 'AGENDA_PROPRIA_VER', label: 'Ver a própria agenda (funcionário)', policy: (s, o) => canViewOwnAgenda(s, o) },
  {
    key: 'AGENDA_PROPRIA_INICIAR',
    label: 'Iniciar os próprios atendimentos',
    policy: (s, o) => staffPermissionGranted(s, o, 'ATENDIMENTO_PROPRIO_INICIAR'),
  },
  {
    key: 'AGENDA_PROPRIA_CONCLUIR',
    label: 'Concluir os próprios atendimentos',
    policy: (s, o) => staffPermissionGranted(s, o, 'ATENDIMENTO_PROPRIO_CONCLUIR'),
  },
  {
    key: 'AGENDA_PROPRIA_FALTA',
    label: 'Marcar falta nos próprios atendimentos',
    policy: (s, o) => staffPermissionGranted(s, o, 'ATENDIMENTO_PROPRIO_FALTA'),
  },
  {
    key: 'AGENDA_PROPRIA_COMISSOES',
    label: 'Ver as próprias comissões',
    policy: canViewOwnCommissions,
  },
];

/** Papéis que alguma rota libera hoje. */
export const EFFECTIVE_TENANT_ROLES: readonly EstablishmentRole[] = [
  EstablishmentRole.DONO,
  EstablishmentRole.GERENTE,
  EstablishmentRole.PROFISSIONAL,
  EstablishmentRole.RECEPCIONISTA,
];

/** Papéis cujas áreas a administração RESTRINGE com `DENIED`. Funcionário e
 * gerente têm as liberações ajustadas pelo dono, em "Equipe e acessos". */
export const RESTRICTABLE_TENANT_ROLES: readonly EstablishmentRole[] = [EstablishmentRole.DONO];

/** Permissões cujo `DENIED` alguma política consulta (restringe de fato). */
export const EFFECTIVE_TENANT_PERMISSIONS: readonly Permission[] = [
  Permission.AGENDA_VISUALIZAR,
  Permission.AGENDA_GERENCIAR,
  Permission.AGENDAMENTO_CRIAR,
  Permission.AGENDAMENTO_EDITAR,
  Permission.AGENDAMENTO_CANCELAR,
  Permission.CONSUMIDORES_VISUALIZAR,
  Permission.CONSUMIDORES_GERENCIAR,
  Permission.SERVICOS_VISUALIZAR,
  Permission.SERVICOS_GERENCIAR,
  Permission.PROFISSIONAIS_VISUALIZAR,
  Permission.PROFISSIONAIS_GERENCIAR,
  Permission.CONFIGURACOES_GERENCIAR,
  Permission.EQUIPE_GERENCIAR,
  Permission.COMISSOES_VISUALIZAR,
  Permission.COMISSOES_GERENCIAR,
  Permission.ESTOQUE_VISUALIZAR,
  Permission.ESTOQUE_GERENCIAR,
  Permission.VENDAS_REGISTRAR,
  Permission.VENDAS_RECEBER,
  Permission.VENDAS_ALTERAR_PRECO,
  Permission.VENDAS_VISUALIZAR,
  Permission.VENDAS_CANCELAR,
  Permission.VENDAS_ESTORNAR_RECEBIMENTO,
  Permission.VENDAS_DIGITAR,
];

export interface AreaAccess {
  key: string;
  label: string;
  allowed: boolean;
}

export function tenantEffectiveAccess(
  subject: AccessSubject,
  overrides: readonly OverrideLike[],
): AreaAccess[] {
  return TENANT_AREAS.map((area) => ({
    key: area.key,
    label: area.label,
    allowed: area.policy(subject, overrides),
  }));
}
