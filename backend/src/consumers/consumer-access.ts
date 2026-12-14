// Política de acesso aos clientes do estabelecimento (Lote 6D.5) — função
// pura, sem Nest e sem banco, no mesmo molde de availability-access.ts e
// professional-access.ts.
//
// DONO: buscar com `CONSUMIDORES_VISUALIZAR` não negada; cadastrar e editar
// com `CONSUMIDORES_VISUALIZAR` e `CONSUMIDORES_GERENCIAR` não negadas.
// GERENTE: as mesmas permissões concedidas pelo dono (`GRANTED` confirmado).
// RECEPCIONISTA e PROFISSIONAL: nunca, nem com `GRANTED` gravado. A busca
// limitada de clientes da venda é outra regra (`sales/sales.service.ts`,
// `searchConsumers`, com a política de registrar vendas).
//
// UNIFICAR cadastros: SÓ o dono (decisão do responsável, 19/11/2026), nem com
// permissão concedida ao gerente. Um `DENIED` do próprio dono em visualizar
// ou gerenciar clientes tira também a unificação.
//
// BASE COMUM (docs/plans/permissoes-individuais.md, etapa 1): cada política
// decide só pela base comum, sem mudança de regra. Buscar e cadastrar usam
// `accessCan`, porque a lista do dono é igual às dependências exigidas do
// gerente (`CONSUMIDORES_GERENCIAR` exige `CONSUMIDORES_VISUALIZAR`).
// Unificar usa `accessAllows` com a lista literal do dono e nenhuma
// concessão. Equivalência com a regra anterior em
// consumer-access.equivalence.spec.ts.
import { Permission } from '../entities/enums/permission.enum.js';
import { accessAllows, accessCan, effectiveAccess, type LegacyAction, type AccessSubject } from '../common/access-evaluation.js';
import type { PermissionOverrideLike } from '../common/tenant-authorization.js';

export const CONSUMERS_FORBIDDEN_MESSAGE =
  'Você não tem permissão para acessar os clientes deste estabelecimento.';

export function canViewConsumers(
  subject: AccessSubject,
  overrides: readonly PermissionOverrideLike[] = [],
): boolean {
  return accessCan(effectiveAccess(subject, overrides), 'CONSUMIDORES_VISUALIZAR');
}

/** Cadastrar exige as duas: quem não pode nem ver a lista também não cadastra. */
export function canManageConsumers(
  subject: AccessSubject,
  overrides: readonly PermissionOverrideLike[] = [],
): boolean {
  return accessCan(effectiveAccess(subject, overrides), 'CONSUMIDORES_GERENCIAR');
}

/**
 * Registrar que o CLIENTE pediu para não receber mais mensagens automáticas
 * pelo WhatsApp (etapa 2 do consentimento, D6): quem só consulta clientes
 * também pode, porque a retirada só restringe e deve ser atendida logo. É a
 * ÚNICA escrita liberada para quem só consulta, e só para essa finalidade:
 * aceite e nova autorização seguem `canManageConsumers`. Mesma decisão de
 * `canViewConsumers`, numa função própria para que nenhuma outra rota de
 * escrita herde esta regra.
 */
export function canRecordWhatsappOptOut(
  subject: AccessSubject,
  overrides: readonly PermissionOverrideLike[] = [],
): boolean {
  return canViewConsumers(subject, overrides);
}

export const CONSUMERS_MERGE_FORBIDDEN_MESSAGE = 'Só o dono do estabelecimento unifica cadastros de clientes.';

/** Só o dono, com a lista dele literal; nenhuma concessão unifica. */
const UNIFICAR: LegacyAction = {
  grants: null,
  ownerDenials: [Permission.CONSUMIDORES_VISUALIZAR, Permission.CONSUMIDORES_GERENCIAR],
};

/**
 * Unificar cadastros: SÓ o dono, nem com permissão concedida ao gerente. Um
 * `DENIED` do próprio dono em visualizar ou gerenciar clientes tira também a
 * unificação.
 */
export function canMergeConsumers(
  subject: AccessSubject,
  overrides: readonly PermissionOverrideLike[] = [],
): boolean {
  return accessAllows(effectiveAccess(subject, overrides), UNIFICAR);
}
