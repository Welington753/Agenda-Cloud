// Base comum de avaliação de permissões (docs/plans/permissoes-individuais.md,
// etapas 1 e 3). Função pura, sem Nest e sem banco.
//
// MODELO DE ACESSO (etapa 3): cada vínculo é avaliado pelo modelo marcado em
// `memberships.access_model` (`AccessSubject`). As políticas recebem sempre o
// sujeito inteiro, nunca só o papel: o papel sozinho não diz qual regra vale.
//
// DONO, nos dois modelos: tudo, salvo `DENIED` na ação ou numa dependência
// (`algumaNegada`). Os códigos novos barram o dono pelos `DENIED` das ações
// de hoje que eles substituem (`LEGACY_EQUIVALENTS`).
//
// LEGADO = o cálculo de hoje, sem mudança, por papel:
// - GERENTE: só `GRANTED` sem `DENIED` da lista de gerente (`managerGranted`).
//   A confirmação do dono continua aplicada ANTES, por quem lê os ajustes
//   (`effectiveOverrides` descarta os `GRANTED` do gerente não confirmado);
// - RECEPCIONISTA: só `GRANTED` sem `DENIED` da lista dela
//   (`receptionistGranted`); o resto gravado é ignorado;
// - PROFISSIONAL e qualquer outro papel: nenhuma concessão de gerente.
// Uma ação exige a permissão dela e as dependências de
// `MANAGER_PERMISSION_REQUIRES`, como em `managerCan`/`receptionistCan`. Os
// códigos novos valem quando as ações equivalentes de hoje valem (seção 5.2):
// uma linha gravada com um código novo nunca é lida no LEGADO. Os códigos que
// só o INDIVIDUAL concede (`VENDAS_DIGITAR`, comissões de todos, Visão geral)
// nunca valem no LEGADO fora do dono.
//
// INDIVIDUAL = só as concessões explícitas do catálogo novo, com as
// dependências técnicas dele (common/individual-permissions.ts). Sem teto por
// papel e sem nenhuma regra do LEGADO: um código fora do catálogo
// (`ESTOQUE_GERENCIAR`, `*_AUTORIZAR`, áreas administrativas) não libera
// nada, e `APPROVAL` não é `GRANTED`. A confirmação também vale aqui
// (`requiresConfirmation`), para qualquer papel.
//
// ALCANCE PRÓPRIO (permissões de funcionário, `STAFF_PERMISSIONS`): no LEGADO,
// só PROFISSIONAL e GERENTE, cada uma com `GRANTED` sem `DENIED`, como em
// `staffPermissionGranted`; o dono e a recepcionista nunca. No INDIVIDUAL,
// qualquer papel com a concessão e com a agenda própria (dependência técnica,
// seção 2.3). O profissional ligado e ativo é conferido por quem chama.
//
// AGENDA PRÓPRIA (`ownAgenda`): no LEGADO, o PROFISSIONAL sempre e o GERENTE
// só confirmado, sem depender de ajuste nenhum; no INDIVIDUAL, a concessão
// `ATENDIMENTO_PROPRIO_VER` (escolha 7).
//
// `staffCan` é a pergunta única: permissão de funcionário pelo alcance
// próprio (`accessCanOwn`), de área por `accessCan`. As políticas cuja lista
// do dono difere das dependências continuam em `accessAllows`.
import { EstablishmentRole } from '../entities/enums/establishment-role.enum.js';
import type { Permission } from '../entities/enums/permission.enum.js';
import { PermissionMode } from '../entities/enums/permission-mode.enum.js';
import {
  MANAGER_PERMISSION_REQUIRES,
  isManagerPermission,
  managerGrantedPermissions,
  receptionistGrantedPermissions,
  type ManagerPermission,
} from './manager-permissions.js';
import {
  INDIVIDUAL_GRANTS,
  INDIVIDUAL_PERMISSION_REQUIRES,
  INDIVIDUAL_ONLY_OWNER_DENIALS,
  LEGACY_EQUIVALENTS,
  OWN_AGENDA_PERMISSION,
  isIndividualGrant,
  isIndividualOnlyPermission,
  type IndividualGrant,
  type ModelPermission,
  type OwnAgendaPermission,
} from './individual-permissions.js';
import { STAFF_PERMISSIONS, isStaffPermission, type StaffPermission } from './staff-permissions.js';
import { algumaNegada, type PermissionOverrideLike } from './tenant-authorization.js';

/** Modelos de `memberships.access_model` (migration 30). */
export const ACCESS_MODELS = ['LEGADO', 'INDIVIDUAL'] as const;
export type AccessModel = (typeof ACCESS_MODELS)[number];

/** Quem está sendo avaliado: o papel e o modelo do vínculo. */
export interface AccessSubject {
  readonly role: EstablishmentRole;
  readonly accessModel: AccessModel;
}

/** Sujeito a partir do que o banco devolveu. Um modelo desconhecido não cai
 * em regra nenhuma: a requisição falha (o CHECK do banco já o impede). */
export function accessSubject(role: EstablishmentRole | string, accessModel: unknown): AccessSubject {
  if (accessModel !== 'LEGADO' && accessModel !== 'INDIVIDUAL') {
    throw new Error('Modelo de acesso desconhecido no vínculo.');
  }
  return { role: role as EstablishmentRole, accessModel };
}

/** Sujeito no modelo LEGADO, para as comparações com a regra de antes. */
export function legacySubject(role: EstablishmentRole | string): AccessSubject {
  return { role: role as EstablishmentRole, accessModel: 'LEGADO' };
}

/** Os `GRANTED` deste vínculo só valem depois de o dono confirmar
 * (`permissions_confirmed_at`): o GERENTE no LEGADO, como hoje, e qualquer
 * papel no INDIVIDUAL, que a passagem marca como confirmado. O dono nunca. */
export function requiresConfirmation(subject: AccessSubject): boolean {
  if (subject.role === EstablishmentRole.DONO) return false;
  return subject.accessModel === 'INDIVIDUAL' || subject.role === EstablishmentRole.GERENTE;
}

/** Acesso efetivo de um vínculo, já calculado. As políticas perguntam a
 * `accessCan`, `accessAllows` ou `accessCanOwn`, nunca ao papel diretamente. */
export type EffectiveAccess =
  | { readonly kind: 'OWNER'; readonly overrides: readonly PermissionOverrideLike[] }
  | {
      readonly kind: 'GRANTS';
      readonly model: AccessModel;
      /** LEGADO: as concessões de gerente (ou da recepcionista) que o papel
       * aceita. INDIVIDUAL: as concessões de área do catálogo novo. */
      readonly granted: ReadonlySet<ManagerPermission | IndividualGrant>;
      /** Permissões de funcionário concedidas (alcance próprio). */
      readonly own: ReadonlySet<StaffPermission>;
      /** Agenda própria (sem o profissional ligado e ativo, conferido por
       * quem chama). */
      readonly ownAgenda: boolean;
    };

/** Opções do cálculo LEGADO que não vêm dos ajustes. */
export interface EffectiveAccessOptions {
  /** Confirmação do dono para o GERENTE (`permissions_confirmed_at`). Só
   * decide a agenda própria do LEGADO; as concessões seguem
   * `effectiveOverrides`. */
  readonly permissionsConfirmed?: boolean;
}

const concedida = (overrides: readonly PermissionOverrideLike[], p: string) =>
  overrides.some((o) => o.permission === p && o.mode === PermissionMode.GRANTED) &&
  !overrides.some((o) => o.permission === p && o.mode === PermissionMode.DENIED);

/** Concessões de gerente que valem no modelo LEGADO, pela regra do papel. */
export function legacyGrantedPermissions(
  role: EstablishmentRole | string,
  overrides: readonly PermissionOverrideLike[],
): ReadonlySet<ManagerPermission> {
  if (role === EstablishmentRole.GERENTE) return new Set(managerGrantedPermissions(role, overrides));
  if (role === EstablishmentRole.RECEPCIONISTA) return new Set(receptionistGrantedPermissions(role, overrides));
  return new Set();
}

/** Permissões de funcionário que valem no modelo LEGADO: só PROFISSIONAL e
 * GERENTE, `GRANTED` sem `DENIED`. */
export function legacyOwnPermissions(
  role: EstablishmentRole | string,
  overrides: readonly PermissionOverrideLike[],
): ReadonlySet<StaffPermission> {
  if (role !== EstablishmentRole.PROFISSIONAL && role !== EstablishmentRole.GERENTE) return new Set();
  return new Set(STAFF_PERMISSIONS.filter((p) => concedida(overrides, p)));
}

/** Agenda própria no modelo LEGADO: o PROFISSIONAL sempre; o GERENTE só
 * confirmado. */
export function legacyOwnAgenda(role: EstablishmentRole | string, permissionsConfirmed: boolean): boolean {
  if (role === EstablishmentRole.PROFISSIONAL) return true;
  return role === EstablishmentRole.GERENTE && permissionsConfirmed;
}

/** Acesso efetivo do vínculo pelo modelo dele. `overrides` são os ajustes que
 * valem (`effectiveOverrides` já aplicado por quem leu o vínculo). */
export function effectiveAccess(
  subject: AccessSubject,
  overrides: readonly PermissionOverrideLike[] = [],
  options: EffectiveAccessOptions = {},
): EffectiveAccess {
  const { role } = subject;
  if (role === EstablishmentRole.DONO) return { kind: 'OWNER', overrides };
  if (subject.accessModel === 'INDIVIDUAL') {
    return {
      kind: 'GRANTS',
      model: 'INDIVIDUAL',
      granted: new Set(INDIVIDUAL_GRANTS.filter((p) => concedida(overrides, p))),
      own: new Set(STAFF_PERMISSIONS.filter((p) => concedida(overrides, p))),
      ownAgenda: concedida(overrides, OWN_AGENDA_PERMISSION),
    };
  }
  return {
    kind: 'GRANTS',
    model: 'LEGADO',
    granted: legacyGrantedPermissions(role, overrides),
    own: legacyOwnPermissions(role, overrides),
    ownAgenda: legacyOwnAgenda(role, options.permissionsConfirmed ?? false),
  };
}

/** A permissão de gerente e as dependências dela (LEGADO), na ordem em que
 * são conferidas. */
export function requiredFor(permissao: ManagerPermission): readonly ManagerPermission[] {
  return [permissao, ...MANAGER_PERMISSION_REQUIRES[permissao]];
}

/** Os `DENIED` que barram o dono numa ação: a permissão de hoje e as
 * dependências; num código novo, os das ações equivalentes de hoje. */
function ownerDenialsFor(permissao: ModelPermission): readonly Permission[] {
  if (isIndividualOnlyPermission(permissao)) return INDIVIDUAL_ONLY_OWNER_DENIALS[permissao] as readonly string[] as Permission[];
  const legadas = isManagerPermission(permissao) ? [permissao] : LEGACY_EQUIVALENTS[permissao];
  return [...new Set(legadas.flatMap((p) => requiredFor(p)))] as readonly string[] as Permission[];
}

/** Pode a ação desta permissão: o dono sem nenhuma negada; os demais pelo
 * modelo do vínculo, com as dependências. */
export function accessCan(access: EffectiveAccess, permissao: ModelPermission): boolean {
  if (access.kind === 'OWNER') return !algumaNegada(access.overrides, ownerDenialsFor(permissao));
  if (access.model === 'INDIVIDUAL') {
    if (!isIndividualGrant(permissao)) return false;
    return [permissao, ...INDIVIDUAL_PERMISSION_REQUIRES[permissao]].every((p) => access.granted.has(p));
  }
  if (isManagerPermission(permissao)) return requiredFor(permissao).every((p) => access.granted.has(p));
  // Só o INDIVIDUAL concede: no LEGADO, ninguém além do dono.
  if (isIndividualOnlyPermission(permissao)) return false;
  return LEGACY_EQUIVALENTS[permissao].every((p) => accessCan(access, p));
}

/** Ação com regra própria do dono. Algumas políticas antigas conferem no dono
 * uma lista de DENIED diferente das dependências exigidas de quem recebe
 * concessões (ver a agenda não olha `PROFISSIONAIS_VISUALIZAR` no dono, mas o
 * gerente precisa dela concedida), e algumas ações são só de um dos lados. A
 * lista do dono fica literal, como estava, para não mudar regra. Quando as
 * duas coincidem, basta `accessCan`. */
export interface LegacyAction {
  /** Concessões exigidas de quem não é dono, cada uma com as dependências do
   * modelo do vínculo. `null` ou vazia: ninguém além do dono. */
  readonly grants: readonly ModelPermission[] | null;
  /** DENIED que barram o dono. `null`: o dono não faz esta ação por aqui. */
  readonly ownerDenials: readonly Permission[] | null;
}

/** Pode esta ação: o dono sem nenhuma negada da lista dele; os demais com
 * todas as concessões exigidas (e as dependências delas) efetivas. */
export function accessAllows(access: EffectiveAccess, acao: LegacyAction): boolean {
  if (access.kind === 'OWNER') return acao.ownerDenials !== null && !algumaNegada(access.overrides, acao.ownerDenials);
  const grants = acao.grants ?? [];
  return grants.length > 0 && grants.every((p) => accessCan(access, p));
}

/** Pode no alcance PRÓPRIO: a permissão de funcionário efetiva; no
 * INDIVIDUAL, também a agenda própria concedida (dependência técnica). O dono
 * nunca (ele não tem alcance próprio; vê o de todos pelas outras políticas).
 * Quem chama confere o profissional ligado e ativo e a agenda própria. */
export function accessCanOwn(access: EffectiveAccess, permissao: StaffPermission): boolean {
  if (access.kind !== 'GRANTS' || !access.own.has(permissao)) return false;
  return access.model === 'LEGADO' || access.ownAgenda;
}

/** Tem a agenda própria (o dono nunca). Quem chama confere o profissional
 * ligado e ativo. */
export function accessHasOwnAgenda(access: EffectiveAccess): boolean {
  return access.kind === 'GRANTS' && access.ownAgenda;
}

/** A pergunta única das políticas: permissão de funcionário pelo alcance
 * próprio, permissão de área com as dependências (o dono, sem negadas). */
export function staffCan(access: EffectiveAccess, permissao: ModelPermission | StaffPermission): boolean {
  return isStaffPermission(permissao) ? accessCanOwn(access, permissao) : accessCan(access, permissao);
}

/** Uma concessão que vale, para mostrar. */
export type EffectivePermission = StaffPermission | ManagerPermission | IndividualGrant | OwnAgendaPermission;

/** As concessões que valem, para mostrar: no LEGADO, as de funcionário e
 * depois as de gerente (ou da recepcionista), cada grupo na ordem do
 * catálogo; no INDIVIDUAL, a agenda própria, as de funcionário e as de área
 * do catálogo novo. O dono não tem concessões (tem tudo, salvo o que estiver
 * negado). */
export function accessGrantedPermissions(access: EffectiveAccess): EffectivePermission[] {
  if (access.kind === 'OWNER') return [];
  if (access.model === 'INDIVIDUAL') {
    const agenda: EffectivePermission[] = access.ownAgenda ? [OWN_AGENDA_PERMISSION] : [];
    return [...agenda, ...access.own, ...access.granted];
  }
  return [...access.own, ...access.granted];
}

/** Recorte de campos da resposta (contato, preço): no LEGADO só o GERENTE tem
 * recorte (das rotas recortadas, os outros papéis que chegam lá são o dono,
 * que vê tudo); no INDIVIDUAL, qualquer papel que não seja o dono, porque a
 * consulta pode ter sido concedida a qualquer um. */
export function trimsResponseFields(subject: AccessSubject): boolean {
  if (subject.role === EstablishmentRole.DONO) return false;
  return subject.accessModel === 'INDIVIDUAL' || subject.role === EstablishmentRole.GERENTE;
}
