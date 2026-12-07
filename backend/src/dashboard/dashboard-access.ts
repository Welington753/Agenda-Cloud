// Quem abre a Visão geral e o que cada pessoa vê nela. Funções puras, no molde
// de commissions/commission-access.ts.
//
// DONO: como sempre, com a política de VER A AGENDA, e vê tudo.
//
// MODELO ANTERIOR (LEGADO): nenhum outro papel abre, nem com `GRANTED`
// gravado.
//
// PERMISSÕES INDIVIDUAIS (docs/plans/delegacoes-administrativas.md, etapa B):
// o dono concede `DASHBOARD_VISUALIZAR`, que abre a página e nada mais. Cada
// indicador só vem com a MESMA política (e o mesmo recurso do plano) da rota
// que mostra aqueles dados:
// - atendimentos e clientes do dia e do período, e os próximos: ver a agenda;
// - solicitações aguardando: ver as solicitações;
// - recebimentos do período: ver os recebimentos;
// - plano e vagas: só o dono, sem permissão que os libere.
// A própria agenda não basta: os números são do estabelecimento inteiro.
import { canViewAppointments, canViewBookingRequests } from '../appointments/appointment-access.js';
import { areaFeatures } from '../commercial/feature-areas.js';
import { accessCan, effectiveAccess, type AccessSubject } from '../common/access-evaluation.js';
import type { PermissionOverrideLike } from '../common/tenant-authorization.js';
import { EstablishmentRole } from '../entities/enums/establishment-role.enum.js';
import { canViewPayments } from '../payments/payment-access.js';

export const DASHBOARD_FORBIDDEN_MESSAGE = 'Você não tem permissão para ver a visão geral deste estabelecimento.';

/** Abrir a Visão geral. Não diz o que aparece nela (`dashboardScope`). */
export function canViewDashboard(subject: AccessSubject, overrides: readonly PermissionOverrideLike[] = []): boolean {
  return accessCan(effectiveAccess(subject, overrides), 'DASHBOARD_VISUALIZAR');
}

/** As partes da Visão geral que a resposta pode trazer para quem pediu. */
export interface DashboardScope {
  agenda: boolean;
  requests: boolean;
  payments: boolean;
  /** Plano, vagas e o adicional dos indicadores: situação comercial. */
  plan: boolean;
}

/** `enabledFeatures`: os recursos ligados no estabelecimento. No dono, que já
 * passou por `canViewDashboard`, nada é recortado, como antes da delegação. */
export function dashboardScope(
  subject: AccessSubject,
  overrides: readonly PermissionOverrideLike[],
  enabledFeatures: ReadonlySet<string>,
): DashboardScope {
  if (subject.role === EstablishmentRole.DONO) return { agenda: true, requests: true, payments: true, plan: true };
  const contratada = (area: string) => areaFeatures(area).every((recurso) => enabledFeatures.has(recurso));
  return {
    agenda: canViewAppointments(subject, overrides) && contratada('AGENDA_VER'),
    requests: canViewBookingRequests(subject, overrides) && contratada('SOLICITACOES_VER'),
    payments: canViewPayments(subject, overrides) && contratada('RECEBIMENTOS_VER'),
    plan: false,
  };
}
