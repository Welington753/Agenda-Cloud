// Quem consulta e opera o estoque (docs/plans/estoque-v1.md). Funções puras;
// o recurso do adicional (`ESTOQUE`) é conferido antes, pela rota
// (common/tenant-authorization.ts): sem o adicional contratado, nenhuma
// destas políticas chega a ser consultada.
//
// DONO: consulta e opera, salvo `DENIED` gravado pela administração (operar
// exige também não ter a consulta negada; um `DENIED` em `ESTOQUE_GERENCIAR`
// barra as quatro operações).
// LEGADO: o GERENTE só com o que o dono concedeu e confirmou em "Equipe e
// acessos": `ESTOQUE_VISUALIZAR` para consultar; `ESTOQUE_GERENCIAR` (que
// inclui a consulta, ver MANAGER_PERMISSION_REQUIRES) vale como as quatro
// operações. RECEPCIONISTA e PROFISSIONAL: nunca.
// INDIVIDUAL (docs/plans/permissoes-individuais.md, seção 5.3): cada operação
// pelo próprio código, com `ESTOQUE_VISUALIZAR`; `ESTOQUE_GERENCIAR` gravado
// não libera nada.
//
// Toda decisão passa pela base comum (common/access-evaluation.ts).
import { accessCan, effectiveAccess, type AccessSubject } from '../common/access-evaluation.js';
import type { PermissionOverrideLike } from '../common/tenant-authorization.js';

export const STOCK_FORBIDDEN_MESSAGE = 'Você não tem permissão para ver o estoque deste estabelecimento.';
export const STOCK_MANAGE_FORBIDDEN_MESSAGE = 'Você não tem permissão para operar o estoque deste estabelecimento.';

/** As quatro operações do estoque (códigos da migration 29):
 * - `ESTOQUE_PRODUTOS`: produtos, categorias e subcategorias;
 * - `ESTOQUE_MOVIMENTAR`: entradas, saídas e o saldo inicial do produto;
 * - `ESTOQUE_ESTORNAR`: estornar um movimento;
 * - `ESTOQUE_CONFERIR`: registrar uma conferência. */
export const STOCK_OPERATIONS = ['ESTOQUE_PRODUTOS', 'ESTOQUE_MOVIMENTAR', 'ESTOQUE_ESTORNAR', 'ESTOQUE_CONFERIR'] as const;
export type StockOperation = (typeof STOCK_OPERATIONS)[number];

export function canViewStock(subject: AccessSubject, overrides: readonly PermissionOverrideLike[] = []): boolean {
  return accessCan(effectiveAccess(subject, overrides), 'ESTOQUE_VISUALIZAR');
}

/** Pode esta operação do estoque. */
export function canOperateStock(
  subject: AccessSubject,
  overrides: readonly PermissionOverrideLike[],
  operacao: StockOperation,
): boolean {
  return accessCan(effectiveAccess(subject, overrides), operacao);
}

/** Opera alguma parte do estoque (o menu "Operar o estoque"). No LEGADO e no
 * dono, as quatro operações valem juntas, então é a regra de antes. */
export function canManageStock(subject: AccessSubject, overrides: readonly PermissionOverrideLike[] = []): boolean {
  const acesso = effectiveAccess(subject, overrides);
  return STOCK_OPERATIONS.some((operacao) => accessCan(acesso, operacao));
}
