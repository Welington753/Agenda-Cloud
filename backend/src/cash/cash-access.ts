// Quem pode o quê no caixa (docs/plans/permissoes-individuais.md, seções 2.2,
// 2.3, 2.4 e 4.6). Funções puras, sem Nest e sem banco.
//
// OPERAR O PRÓPRIO CAIXA (abrir, fechar, entrada, sangria):
// - dono: pode, salvo `DENIED` na operação ou em abrir (dependência técnica);
// - modelo INDIVIDUAL: a operação e abrir em `GRANTED` (as concessões já com
//   a confirmação aplicada por quem leu o vínculo);
// - modelo LEGADO além do dono: nunca. O teto do papel antigo não comporta o
//   caixa; quem recebe passa a INDIVIDUAL na ativação (seção 4.1).
// Nenhuma destas decide se o controle de caixa está ativo no estabelecimento:
// isso é do serviço, que lê `tenants.cash_control_enabled_at`.
//
// SANGRIA tem três níveis (seção 2.4): `actionMode` com `canWithdrawCash`.
//
// CONSULTAR caixas de outras pessoas e caixas fechados, encerrar o caixa de
// outra pessoa e ativar ou desativar o controle: só o dono. Nenhuma
// permissão concede (decisão de 26/11/2026), nem "Liberar tudo".
import { EstablishmentRole } from '../entities/enums/establishment-role.enum.js';
import type { Permission } from '../entities/enums/permission.enum.js';
import { PermissionMode } from '../entities/enums/permission-mode.enum.js';
import type { AccessSubject } from '../common/access-evaluation.js';
import { algumaNegada, type PermissionOverrideLike } from '../common/tenant-authorization.js';

/** As operações do próprio caixa, na ordem do catálogo. */
export const CASH_OPERATIONS = ['CAIXA_ABRIR', 'CAIXA_FECHAR', 'CAIXA_ENTRADA', 'CAIXA_SANGRIA'] as const;
export type CashOperation = (typeof CASH_OPERATIONS)[number];

/** Dependência técnica (seção 2.3): fechar, entrada e sangria exigem abrir,
 * porque só a própria pessoa abre o caixa dela. */
export const CASH_REQUIRES: Readonly<Record<CashOperation, readonly CashOperation[]>> = {
  CAIXA_ABRIR: [],
  CAIXA_FECHAR: ['CAIXA_ABRIR'],
  CAIXA_ENTRADA: ['CAIXA_ABRIR'],
  CAIXA_SANGRIA: ['CAIXA_ABRIR'],
};

export function isCashOperation(valor: string): valor is CashOperation {
  return (CASH_OPERATIONS as readonly string[]).includes(valor);
}

const concedida = (overrides: readonly PermissionOverrideLike[], p: string) =>
  overrides.some((o) => o.permission === p && o.mode === PermissionMode.GRANTED) &&
  !overrides.some((o) => o.permission === p && o.mode === PermissionMode.DENIED);

/** Pode a operação no próprio caixa (sem olhar se o controle está ativo). */
export function canCash(subject: AccessSubject, overrides: readonly PermissionOverrideLike[], operacao: CashOperation): boolean {
  const exigidas = [operacao, ...CASH_REQUIRES[operacao]];
  if (subject.role === EstablishmentRole.DONO) return !algumaNegada(overrides, exigidas as readonly string[] as Permission[]);
  if (subject.accessModel !== 'INDIVIDUAL') return false;
  return exigidas.every((p) => concedida(overrides, p));
}

export const canOpenCash = (s: AccessSubject, o: readonly PermissionOverrideLike[]) => canCash(s, o, 'CAIXA_ABRIR');
export const canCloseCash = (s: AccessSubject, o: readonly PermissionOverrideLike[]) => canCash(s, o, 'CAIXA_FECHAR');
export const canAddCash = (s: AccessSubject, o: readonly PermissionOverrideLike[]) => canCash(s, o, 'CAIXA_ENTRADA');
export const canWithdrawCash = (s: AccessSubject, o: readonly PermissionOverrideLike[]) => canCash(s, o, 'CAIXA_SANGRIA');

/** Só o dono: consultar caixas de outras pessoas e caixas fechados (inclusive
 * o próprio), encerrar o de outra pessoa e ativar ou desativar o controle. */
export function isCashOwner(subject: AccessSubject): boolean {
  return subject.role === EstablishmentRole.DONO;
}

/** Entra na rota do próprio caixa aberto: quem pode abrir, ou quem tem um
 * caixa aberto (a concessão pode ter sido retirada com o caixa aberto: ainda
 * vê o próprio caixa e, com a permissão, fecha). Quem chama confere o caixa. */
export const canUseOwnCash = (s: AccessSubject, o: readonly PermissionOverrideLike[]) =>
  isCashOwner(s) || s.accessModel === 'INDIVIDUAL' || canOpenCash(s, o);

export const CASH_FORBIDDEN_MESSAGE = 'Você não tem permissão para operar caixa neste estabelecimento.';
export const CASH_OPEN_FORBIDDEN_MESSAGE = 'Você não tem permissão para abrir caixa neste estabelecimento.';
export const CASH_CLOSE_FORBIDDEN_MESSAGE = 'Você não tem permissão para fechar o caixa. Peça ao dono para encerrá-lo.';
export const CASH_ENTRY_FORBIDDEN_MESSAGE = 'Você não tem permissão para registrar entrada de dinheiro.';
export const CASH_WITHDRAWAL_FORBIDDEN_MESSAGE = 'Você não tem permissão para fazer sangria.';
export const CASH_OWNER_ONLY_MESSAGE = 'Só o dono do estabelecimento faz isto.';
