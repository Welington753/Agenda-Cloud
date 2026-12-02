// As políticas e os recursos de cada ação com três níveis
// (docs/plans/permissoes-individuais.md, seções 2.4 e 3.2), os mesmos das
// rotas. Função pura: usada pela lista de autorizadores e pelas áreas da
// sessão (o que a tela de quem executa mostra).
import type { AccessSubject } from '../common/access-evaluation.js';
import { APPROVABLE_ACTIONS, needsApproval, type ActionPolicy, type ApprovableAction } from '../common/approval-access.js';
import type { PermissionOverrideLike } from '../common/tenant-authorization.js';
import { FeatureKey } from '../entities/enums/feature-key.enum.js';
import { canWithdrawCash } from '../cash/cash-access.js';
import { canRefundPayments } from '../payments/payment-access.js';
import {
  SALES_NEW_SALE_FEATURES,
  canCancelSale,
  canCancelSales,
  canOverrideSalePrice,
  canRefundSalePayments,
} from '../sales/sales-access.js';

export interface RegraDaAcao {
  /** A política de quem executa, sem o registro (a rota fecha o registro). */
  executor: ActionPolicy;
  /** A política de quem autoriza, para um registro de outra pessoa. */
  autorizador: ActionPolicy;
  recurso: FeatureKey | readonly FeatureKey[] | null;
}

export const REGRAS_DAS_ACOES: Readonly<Record<ApprovableAction, RegraDaAcao>> = {
  VENDAS_ALTERAR_PRECO: { executor: canOverrideSalePrice, autorizador: canOverrideSalePrice, recurso: SALES_NEW_SALE_FEATURES },
  // Quem autoriza o cancelamento de uma venda que não registrou precisa
  // também da consulta geral, como na rota.
  VENDAS_CANCELAR: {
    executor: canCancelSales,
    autorizador: (s: AccessSubject, o: readonly PermissionOverrideLike[]) => canCancelSale(s, o, { ownSale: false }),
    recurso: null,
  },
  VENDAS_ESTORNAR_RECEBIMENTO: { executor: canRefundSalePayments, autorizador: canRefundSalePayments, recurso: null },
  RECEBIMENTOS_ESTORNAR: { executor: canRefundPayments, autorizador: canRefundPayments, recurso: FeatureKey.PAGAMENTOS },
  // A sangria segue a regra de manutenção do caixa (seção 4.7): sem recurso.
  // Quem autoriza não precisa de caixa aberto; o movimento fica no caixa de
  // quem executa.
  CAIXA_SANGRIA: { executor: canWithdrawCash, autorizador: canWithdrawCash, recurso: null },
};

/** Área da sessão de cada ação em "somente com autorização" (a tela troca o
 * botão direto pelo pedido de autorização). */
export const APPROVAL_AREA: Readonly<Record<ApprovableAction, string>> = {
  VENDAS_ALTERAR_PRECO: 'VENDAS_ALTERAR_PRECO_COM_AUTORIZACAO',
  VENDAS_CANCELAR: 'VENDAS_CANCELAR_COM_AUTORIZACAO',
  VENDAS_ESTORNAR_RECEBIMENTO: 'VENDAS_ESTORNAR_RECEBIMENTO_COM_AUTORIZACAO',
  RECEBIMENTOS_ESTORNAR: 'RECEBIMENTOS_ESTORNAR_COM_AUTORIZACAO',
  CAIXA_SANGRIA: 'CAIXA_SANGRIA_COM_AUTORIZACAO',
};

/** As áreas "com autorização" deste vínculo (sem os recursos do plano, que
 * quem chama confere como nas demais áreas). */
export function approvalAreas(subject: AccessSubject, overrides: readonly PermissionOverrideLike[]): string[] {
  return APPROVABLE_ACTIONS.filter((a) => needsApproval(subject, overrides, a, REGRAS_DAS_ACOES[a].executor)).map((a) => APPROVAL_AREA[a]);
}
