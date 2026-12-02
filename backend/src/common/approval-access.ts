// Três níveis e autorização pontual (docs/plans/permissoes-individuais.md,
// seções 2.4 e 3; etapa 4). Função pura, sem Nest e sem banco.
//
// AÇÕES COM TRÊS NÍVEIS: só as operações que já existem e que a etapa 4
// cobre de ponta a ponta (rota, gravação de quem autorizou, tela):
// - cancelar venda (`VENDAS_CANCELAR`);
// - estornar recebimento de venda (`VENDAS_ESTORNAR_RECEBIMENTO`);
// - estornar recebimento de atendimento (`RECEBIMENTOS_ESTORNAR`);
// - vender com preço diferente do sugerido (`VENDAS_ALTERAR_PRECO`).
// - fazer sangria no próprio caixa (`CAIXA_SANGRIA`, etapa 5).
//
// NÍVEL DE QUEM EXECUTA (`actionMode`), só no modelo INDIVIDUAL:
// - linha `GRANTED` (com as dependências): permitida diretamente, o caminho
//   de sempre, com a própria senha confirmada há pouco quando a rota exige;
// - linha `APPROVAL` (com as dependências em `GRANTED`): somente com a
//   autorização de outra pessoa, na mesma requisição;
// - sem linha: bloqueada.
// O dono e o modelo LEGADO não mudam: uma linha `APPROVAL` nunca é lida no
// LEGADO (só a tela individual a grava) e o dono decide só pelos `DENIED`.
//
// QUEM AUTORIZA (`canAuthorize`, seção 3.2): outra pessoa, ativa, do mesmo
// estabelecimento (conferido por quem lê o vínculo), que
// - sendo o dono: pode fazer a ação (sem `DENIED` nela nem nas dependências)
//   e não tem `DENIED` no `*_AUTORIZAR` correspondente;
// - nos demais: tem o vínculo INDIVIDUAL com a ação em `GRANTED` (a mesma
//   política da rota aplicada a ela, que só lê `GRANTED`) e o `*_AUTORIZAR`
//   em `GRANTED` (escolha 5). No LEGADO ninguém além do dono autoriza: o
//   `*_AUTORIZAR` não existe no catálogo de gerente.
import { EstablishmentRole } from '../entities/enums/establishment-role.enum.js';
import type { Permission } from '../entities/enums/permission.enum.js';
import { PermissionMode } from '../entities/enums/permission-mode.enum.js';
import type { AccessSubject } from './access-evaluation.js';
import { algumaNegada, type PermissionOverrideLike } from './tenant-authorization.js';

/** As ações que aceitam "somente com autorização". */
export const APPROVABLE_ACTIONS = [
  'VENDAS_ALTERAR_PRECO',
  'VENDAS_CANCELAR',
  'VENDAS_ESTORNAR_RECEBIMENTO',
  'RECEBIMENTOS_ESTORNAR',
  'CAIXA_SANGRIA',
] as const;
export type ApprovableAction = (typeof APPROVABLE_ACTIONS)[number];

/** A permissão de autorizar cada ação (valores das migrations 29 e 32). */
export const AUTHORIZE_PERMISSION = {
  VENDAS_ALTERAR_PRECO: 'VENDAS_ALTERAR_PRECO_AUTORIZAR',
  VENDAS_CANCELAR: 'VENDAS_CANCELAR_AUTORIZAR',
  VENDAS_ESTORNAR_RECEBIMENTO: 'VENDAS_ESTORNAR_RECEBIMENTO_AUTORIZAR',
  RECEBIMENTOS_ESTORNAR: 'RECEBIMENTOS_ESTORNAR_AUTORIZAR',
  CAIXA_SANGRIA: 'CAIXA_SANGRIA_AUTORIZAR',
} as const satisfies Record<ApprovableAction, string>;
export type AuthorizePermission = (typeof AUTHORIZE_PERMISSION)[ApprovableAction];
export const AUTHORIZE_PERMISSIONS: readonly AuthorizePermission[] = APPROVABLE_ACTIONS.map((a) => AUTHORIZE_PERMISSION[a]);

export function isApprovableAction(valor: string): valor is ApprovableAction {
  return (APPROVABLE_ACTIONS as readonly string[]).includes(valor);
}

export function isAuthorizePermission(valor: string): valor is AuthorizePermission {
  return (AUTHORIZE_PERMISSIONS as readonly string[]).includes(valor);
}

/** O modo que vale para quem executa. */
export type ActionMode = 'DIRETO' | 'COM_AUTORIZACAO' | 'BLOQUEADO';

/** A política da rota para a ação, aplicada a uma pessoa (com o registro já
 * fechado pela rota: de quem é a venda, por exemplo). */
export type ActionPolicy = (subject: AccessSubject, overrides: readonly PermissionOverrideLike[]) => boolean;

const negada = (overrides: readonly PermissionOverrideLike[], p: string) =>
  overrides.some((o) => o.permission === p && o.mode === PermissionMode.DENIED);

const temLinha = (overrides: readonly PermissionOverrideLike[], p: string, mode: PermissionMode) =>
  overrides.some((o) => o.permission === p && o.mode === mode) && !negada(overrides, p);

/** Os ajustes com a linha `APPROVAL` DESTA ação lida como `GRANTED`: é o
 * acesso que a pessoa teria se a operação fosse autorizada. As dependências
 * continuam exigindo `GRANTED` próprio. */
export function asIfApproved(overrides: readonly PermissionOverrideLike[], action: ApprovableAction): PermissionOverrideLike[] {
  return overrides.map((o) =>
    o.permission === action && o.mode === PermissionMode.APPROVAL ? { permission: o.permission, mode: PermissionMode.GRANTED } : o,
  );
}

/** Nível da ação para quem executa. `policy` é a política da rota (a mesma
 * do caminho direto), já com o registro fechado. */
export function actionMode(
  subject: AccessSubject,
  overrides: readonly PermissionOverrideLike[],
  action: ApprovableAction,
  policy: ActionPolicy,
): ActionMode {
  if (policy(subject, overrides)) return 'DIRETO';
  if (subject.role === EstablishmentRole.DONO || subject.accessModel !== 'INDIVIDUAL') return 'BLOQUEADO';
  if (!temLinha(overrides, action, PermissionMode.APPROVAL)) return 'BLOQUEADO';
  return policy(subject, asIfApproved(overrides, action)) ? 'COM_AUTORIZACAO' : 'BLOQUEADO';
}

/** A ação está em "somente com autorização" para esta pessoa em ALGUM
 * registro (a rota confere o registro). */
export function needsApproval(
  subject: AccessSubject,
  overrides: readonly PermissionOverrideLike[],
  action: ApprovableAction,
  policy: ActionPolicy,
): boolean {
  return actionMode(subject, overrides, action, policy) === 'COM_AUTORIZACAO';
}

/** Pode autorizar a ação de outra pessoa (seção 3.2). Situação, vínculo no
 * mesmo estabelecimento e "não é quem executa" são conferidos por quem lê. */
export function canAuthorize(
  subject: AccessSubject,
  overrides: readonly PermissionOverrideLike[],
  action: ApprovableAction,
  policy: ActionPolicy,
): boolean {
  const autorizar = AUTHORIZE_PERMISSION[action];
  if (subject.role === EstablishmentRole.DONO) {
    return policy(subject, overrides) && !algumaNegada(overrides, [autorizar as Permission]);
  }
  if (subject.accessModel !== 'INDIVIDUAL') return false;
  return temLinha(overrides, autorizar, PermissionMode.GRANTED) && policy(subject, overrides);
}
