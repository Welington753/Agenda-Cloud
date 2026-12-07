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
// A RECEBER (seção 2.5): o alcance de receber sai de uma única função
// (`receivableScope`), usada pela lista "A receber", pelo detalhe limitado e
// pelo recebimento, para que a lista nunca mostre uma venda que a pessoa não
// pode receber. Nenhuma das duas concessões inclui a consulta geral.
//
// CANCELAR: a própria venda com `VENDAS_CANCELAR`; a de outra pessoa também
// com a consulta geral (`canCancelSale`). No LEGADO `VENDAS_CANCELAR` já
// exige a consulta geral, então as duas dão o mesmo resultado de antes; no
// INDIVIDUAL a própria venda não exige a consulta geral (escolha 6).
//
// VENDA DIGITADA (docs/plans/pdv-balcao.md, seção 3.3): `VENDAS_DIGITAR`,
// com a dependência técnica em `VENDAS_REGISTRAR`. No LEGADO só o dono (salvo
// `DENIED` numa das duas); no INDIVIDUAL só por concessão explícita. Registrar
// produtos nunca dá a venda digitada, e a venda digitada usa os mesmos
// recursos da nova venda (VENDAS e ESTOQUE). Receber, cancelar e estornar
// seguem as regras de qualquer venda.
//
// MODELO INDIVIDUAL (etapa 3): as mesmas perguntas, avaliadas pela base
// comum com o catálogo novo e sem o teto por papel.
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

/** Registrar uma venda digitada (valor informado, sem produto e sem
 * estoque). */
export function canTypeSales(subject: AccessSubject, overrides: readonly PermissionOverrideLike[] = []): boolean {
  return pode(subject, overrides, 'VENDAS_DIGITAR');
}

/** Ver, retomar, atualizar e descartar a espera de OUTRA pessoa
 * (`VENDAS_ESPERA_OUTRAS`; docs/plans/pdv-balcao.md, seção 3.4). No LEGADO,
 * só o dono (salvo `DENIED` de registrar vendas); no INDIVIDUAL, só por
 * concessão explícita, nunca automática. */
export function canHandleOthersSaleDrafts(subject: AccessSubject, overrides: readonly PermissionOverrideLike[] = []): boolean {
  return pode(subject, overrides, 'VENDAS_ESPERA_OUTRAS');
}

/** Alguma espera pode ser guardada ou retomada por esta pessoa: a de produtos
 * com registrar vendas, a digitada com a venda digitada. A rota confere cada
 * espera por `canHandleSaleDraft`. */
export function canUseSaleDrafts(subject: AccessSubject, overrides: readonly PermissionOverrideLike[] = []): boolean {
  return canRegisterSales(subject, overrides) || canTypeSales(subject, overrides);
}

/** A única fonte do alcance de uma espera: o tipo exige a permissão da venda
 * correspondente AGORA (a de produtos, registrar; a digitada, a venda
 * digitada), e a espera de outra pessoa exige também
 * `VENDAS_ESPERA_OUTRAS`. Fora do alcance, a rota responde 404. */
export function canHandleSaleDraft(
  subject: AccessSubject,
  overrides: readonly PermissionOverrideLike[],
  espera: { kind: 'PRODUTOS' | 'DIGITADA'; ownDraft: boolean },
): boolean {
  const doTipo = espera.kind === 'DIGITADA' ? canTypeSales(subject, overrides) : canRegisterSales(subject, overrides);
  if (!doTipo) return false;
  return espera.ownDraft || canHandleOthersSaleDrafts(subject, overrides);
}

/** Preço diferente do sugerido (ou produto sem sugerido) numa venda NOVA. */
export function canOverrideSalePrice(subject: AccessSubject, overrides: readonly PermissionOverrideLike[] = []): boolean {
  return pode(subject, overrides, 'VENDAS_ALTERAR_PRECO');
}

/** Todas as vendas, os recebimentos de vendas e as compras na ficha. */
export function canViewAllSales(subject: AccessSubject, overrides: readonly PermissionOverrideLike[] = []): boolean {
  return pode(subject, overrides, 'VENDAS_VISUALIZAR');
}

/** Alcance de receber: as próprias vendas (`VENDAS_RECEBER`) e as de outras
 * pessoas (`VENDAS_RECEBER_OUTRAS`, que no LEGADO vale com receber e a
 * consulta geral, a regra de antes; no INDIVIDUAL é a concessão explícita). */
export interface ReceivableScope {
  readonly own: boolean;
  readonly others: boolean;
}

/** A única fonte do alcance de receber (lista, detalhe e recebimento). */
export function receivableScope(subject: AccessSubject, overrides: readonly PermissionOverrideLike[] = []): ReceivableScope {
  return { own: pode(subject, overrides, 'VENDAS_RECEBER'), others: pode(subject, overrides, 'VENDAS_RECEBER_OUTRAS') };
}

/** A venda está no alcance de receber desta pessoa (sem olhar a situação da
 * venda, que a rota confere). */
export function inReceivableScope(scope: ReceivableScope, venda: { ownSale: boolean }): boolean {
  return venda.ownSale ? scope.own : scope.others;
}

/** Receber a venda: a própria com `VENDAS_RECEBER`; a de outra pessoa com
 * `VENDAS_RECEBER_OUTRAS`, sem exigir a consulta geral no INDIVIDUAL. */
export function canReceiveSale(
  subject: AccessSubject,
  overrides: readonly PermissionOverrideLike[],
  venda: { ownSale: boolean },
): boolean {
  return inReceivableScope(receivableScope(subject, overrides), venda);
}

/** Alguma venda pode ser recebida por esta pessoa (a rota confere a venda).
 * Também abre a lista "A receber" e "Meus recebimentos". */
export function canReceiveSales(subject: AccessSubject, overrides: readonly PermissionOverrideLike[] = []): boolean {
  return pode(subject, overrides, 'VENDAS_RECEBER');
}

/** Receber vendas de outras pessoas (o item da tela). */
export function canReceiveOthersSales(subject: AccessSubject, overrides: readonly PermissionOverrideLike[] = []): boolean {
  return pode(subject, overrides, 'VENDAS_RECEBER_OUTRAS');
}

/** Alguma venda pode ser cancelada por esta pessoa (a rota confere a venda). */
export function canCancelSales(subject: AccessSubject, overrides: readonly PermissionOverrideLike[] = []): boolean {
  return pode(subject, overrides, 'VENDAS_CANCELAR');
}

/** Cancelar esta venda: a própria com `VENDAS_CANCELAR`; a de outra pessoa
 * também com a consulta geral. */
export function canCancelSale(
  subject: AccessSubject,
  overrides: readonly PermissionOverrideLike[],
  venda: { ownSale: boolean },
): boolean {
  if (!canCancelSales(subject, overrides)) return false;
  return venda.ownSale || canViewAllSales(subject, overrides);
}

export function canRefundSalePayments(subject: AccessSubject, overrides: readonly PermissionOverrideLike[] = []): boolean {
  return pode(subject, overrides, 'VENDAS_ESTORNAR_RECEBIMENTO');
}

/** Os próprios recebimentos ("Meus recebimentos"): quem consulta as próprias
 * operações ou quem recebe. No LEGADO receber já exige registrar, então é a
 * regra de antes. */
export function canListOwnSalePayments(subject: AccessSubject, overrides: readonly PermissionOverrideLike[] = []): boolean {
  return canAccessSalesHistory(subject, overrides) || canReceiveSales(subject, overrides);
}

/** Consultar alguma coisa de vendas: as próprias operações ou todas. */
export function canAccessSalesHistory(subject: AccessSubject, overrides: readonly PermissionOverrideLike[] = []): boolean {
  return canRegisterSales(subject, overrides) || canViewAllSales(subject, overrides);
}
