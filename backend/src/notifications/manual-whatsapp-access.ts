// Quem usa a central de mensagens (envio manual pelo WhatsApp; etapa 3,
// docs/plans/whatsapp-semiautomatico-etapa-3.md): quem vê a agenda E o
// telefone do cliente na agenda — a mesma regra do atalho "WhatsApp" do
// cartão da reserva. Nenhuma permissão nova; nenhum dado novo exposto.
//
// Quem só tem a própria agenda (team/my-agenda.service.ts) não vê telefone e
// fica de fora. Relido a cada requisição pelo `resolveAuthorizedTenant`.
import type { AccessSubject } from '../common/access-evaluation.js';
import type { PermissionOverrideLike } from '../common/tenant-authorization.js';
import { canSeeAppointmentContact, canViewAppointments } from '../appointments/appointment-access.js';

export const MANUAL_WHATSAPP_FORBIDDEN_MESSAGE =
  'Você não tem acesso às mensagens da agenda deste estabelecimento.';

export function canUseManualWhatsapp(
  subject: AccessSubject,
  overrides: readonly PermissionOverrideLike[] = [],
): boolean {
  return canViewAppointments(subject, overrides) && canSeeAppointmentContact(subject, overrides);
}
