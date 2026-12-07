// Quem configura e consulta comissões. Funções puras, no molde de
// payments/payment-access.ts. O recurso do plano (`COMISSOES`) é conferido
// à parte, pela rota (common/tenant-authorization.ts e
// team/my-agenda.service.ts).
//
// DONO: consulta o relatório de todos com a mesma política de VER A AGENDA e
// de VER OS RECEBIMENTOS (o relatório mostra atendimentos, clientes e
// dinheiro) e sem `COMISSOES_VISUALIZAR` negado. Configura as regras se
// também vê profissionais e serviços e não tem `COMISSOES_GERENCIAR` negado.
//
// MODELO ANTERIOR (LEGADO): nenhum outro papel consulta ou configura, nem com
// `GRANTED` gravado.
//
// PERMISSÕES INDIVIDUAIS (docs/plans/delegacoes-administrativas.md, etapa A):
// o dono concede em separado a consulta de todas (`COMISSOES_VISUALIZAR`, que
// exige ver a agenda e os recebimentos) e a configuração
// (`COMISSOES_GERENCIAR`, que exige a consulta, os profissionais e os
// serviços). Ninguém recebe nenhuma das duas sozinho, e ver as próprias
// comissões não dá a consulta de todas. As dependências ficam em
// common/individual-permissions.ts.
//
// FUNCIONÁRIO (e gerente com profissional ligado e permissões confirmadas):
// só as PRÓPRIAS comissões, e só com `COMISSOES_PROPRIAS_VISUALIZAR` concedida
// pelo dono em "Equipe e acessos". Nunca as dos colegas, nunca o recebimento
// do cliente. O vínculo com profissional ligado e ativo e a agenda própria
// (`canViewOwnAgenda`) são conferidos por quem chama
// (team/my-agenda.service.ts, `resolveStaffAccess`).
//
// BASE COMUM (docs/plans/permissoes-individuais.md, etapa 1): a consulta de
// todos e a configuração decidem por `accessCan`; a lista que barra o dono é a
// de antes (`INDIVIDUAL_ONLY_OWNER_DENIALS`: a agenda e os recebimentos do
// dono olham só `AGENDA_VISUALIZAR`; profissionais e serviços, só a própria
// consulta). A consulta das próprias decide por `accessCanOwn`. Equivalência
// do LEGADO e do dono com a regra anterior em
// commission-access.equivalence.spec.ts.
import { accessCan, accessCanOwn, effectiveAccess, type AccessSubject } from '../common/access-evaluation.js';
import { OWN_COMMISSIONS_PERMISSION } from '../common/staff-permissions.js';
import type { PermissionOverrideLike } from '../common/tenant-authorization.js';

export const COMMISSIONS_FORBIDDEN_MESSAGE = 'Você não tem permissão para ver as comissões deste estabelecimento.';
export const COMMISSION_RULES_FORBIDDEN_MESSAGE =
  'Você não tem permissão para configurar as comissões deste estabelecimento.';
export const OWN_COMMISSIONS_FORBIDDEN_MESSAGE = 'O estabelecimento não liberou a consulta das suas comissões.';

/** As comissões de TODOS os profissionais. */
export function canViewCommissions(subject: AccessSubject, overrides: readonly PermissionOverrideLike[] = []): boolean {
  return accessCan(effectiveAccess(subject, overrides), 'COMISSOES_VISUALIZAR');
}

/** As regras de comissão (por profissional, por serviço e em massa). */
export function canManageCommissionRules(
  subject: AccessSubject,
  overrides: readonly PermissionOverrideLike[] = [],
): boolean {
  return accessCan(effectiveAccess(subject, overrides), 'COMISSOES_GERENCIAR');
}

/** As PRÓPRIAS comissões: a concessão do dono, com `DENIED` vencendo. Quem
 * chama confere antes a agenda própria e o profissional ligado e ativo. */
export function canViewOwnCommissions(
  subject: AccessSubject,
  overrides: readonly PermissionOverrideLike[] = [],
): boolean {
  return accessCanOwn(effectiveAccess(subject, overrides), OWN_COMMISSIONS_PERMISSION);
}
