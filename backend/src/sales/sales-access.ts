// Quem registra, recebe, consulta, cancela e estorna vendas
// (docs/plans/vendas-v1.md, seção 3). Funções puras, sem Nest e sem banco.
//
// DONO: tudo, salvo `DENIED` gravado pela administração (cada ação exige não
// ter negada nenhuma das permissões dela nem as dependências).
// GERENTE: só com o que o dono concedeu e confirmou em "Equipe e acessos"
// (`managerCan`, com as dependências de MANAGER_PERMISSION_REQUIRES).
// RECEPCIONISTA: só `VENDAS_REGISTRAR`, `VENDAS_RECEBER` e
// `VENDAS_ALTERAR_PRECO`, cada uma concedida pelo dono (`receptionistCan`).
// Nunca consulta todas as vendas, cancela nem estorna.
// PROFISSIONAL (funcionário): nunca.
//
// RECEBER: a venda que a própria pessoa registrou, com `VENDAS_RECEBER`; a
// venda de outra pessoa, com `VENDAS_RECEBER_OUTRAS`. No LEGADO esse código
// vale só com `VENDAS_RECEBER` E `VENDAS_VISUALIZAR`, como antes; no
// INDIVIDUAL é concessão explícita (docs/plans/permissoes-individuais.md,
// seção 2.5). A consulta geral sozinha não recebe.
//
// MODELO INDIVIDUAL (etapa 3): as mesmas perguntas, avaliadas pela base
// comum com o catálogo novo e sem o teto por papel. Cancelar continua
// exigindo a consulta geral até a rota distinguir a venda própria (escolha 6).
//
// RECURSO DO ADICIONAL (seção 3.1), conferido pela rota antes da política:
// - nova venda (catálogo, busca de cliente, confirmar): VENDAS e ESTOQUE
//   (`SALES_NEW_SALE_FEATURES`);
// - manutenção das vendas já registradas (consultar, receber, estornar,
//   cancelar): nenhum recurso (`SALES_MAINTENANCE_FEATURES`), só a validade
//   do acesso. Retirar VENDAS bloqueia novas vendas sem prender as antigas.
import { FeatureKey } from '../entities/enums/feature-key.enum.js';
import { accessCan, effectiveAccess, type AccessSubject } from '../common/access-evaluation.js';
import type { PermissionOverrideLike } from '../common/tenant-authorization.js';
import type { ModelPermission } from '../common/individual-permissions.js';

export const SALES_NEW_SALE_FEATURES: readonly FeatureKey[] = [FeatureKey.VENDAS, FeatureKey.ESTOQUE];
export const SALES_MAINTENANCE_FEATURES = null;

export const SALES_FORBIDDEN_MESSAGE = 'Você não tem permissão para esta operação de vendas neste estabelecimento.';

type SalesPermission = Extract<ModelPermission, `VENDAS_${string}`>;

// Toda decisão passa pela base comum (common/access-evaluation.ts), que
// calcula o acesso efetivo pelo modelo LEGADO: as mesmas regras por papel de
// antes (managerCan, receptionistCan e algumaNegada do dono).
function pode(subject: AccessSubject, overrides: readonly PermissionOverrideLike[], permissao: SalesPermission): boolean {
  return accessCan(effectiveAccess(subject, overrides), permissao);
}

/** Abrir o catálogo de venda, procurar o cliente, confirmar a venda e
 * consultar as próprias operações. */
export function canRegisterSales(subject: AccessSubject, overrides: readonly PermissionOverrideLike[] = []): boolean {
  return pode(subject, overrides, 'VENDAS_REGISTRAR');
}

/** Preço diferente do sugerido (ou produto sem sugerido) numa venda NOVA. */
export function canOverrideSalePrice(subject: AccessSubject, overrides: readonly PermissionOverrideLike[] = []): boolean {
  return pode(subject, overrides, 'VENDAS_ALTERAR_PRECO');
}

/** Todas as vendas, os recebimentos de vendas e as compras na ficha. */
export function canViewAllSales(subject: AccessSubject, overrides: readonly PermissionOverrideLike[] = []): boolean {
  return pode(subject, overrides, 'VENDAS_VISUALIZAR');
}

/** Receber a venda: a própria com `VENDAS_RECEBER`; a de outra pessoa com
 * `VENDAS_RECEBER_OUTRAS`. No LEGADO esse código vale quando receber e a
 * consulta geral valem, que é a regra de antes; no INDIVIDUAL é a concessão
 * explícita, sem exigir a consulta geral (seção 2.5). */
export function canReceiveSale(
  subject: AccessSubject,
  overrides: readonly PermissionOverrideLike[],
  venda: { ownSale: boolean },
): boolean {
  return pode(subject, overrides, venda.ownSale ? 'VENDAS_RECEBER' : 'VENDAS_RECEBER_OUTRAS');
}

/** Alguma venda pode ser recebida por esta pessoa (a rota confere a venda). */
export function canReceiveSales(subject: AccessSubject, overrides: readonly PermissionOverrideLike[] = []): boolean {
  return pode(subject, overrides, 'VENDAS_RECEBER');
}

export function canCancelSales(subject: AccessSubject, overrides: readonly PermissionOverrideLike[] = []): boolean {
  return pode(subject, overrides, 'VENDAS_CANCELAR');
}

export function canRefundSalePayments(subject: AccessSubject, overrides: readonly PermissionOverrideLike[] = []): boolean {
  return pode(subject, overrides, 'VENDAS_ESTORNAR_RECEBIMENTO');
}

/** Consultar alguma coisa de vendas: as próprias operações ou todas. */
export function canAccessSalesHistory(subject: AccessSubject, overrides: readonly PermissionOverrideLike[] = []): boolean {
  return canRegisterSales(subject, overrides) || canViewAllSales(subject, overrides);
}
