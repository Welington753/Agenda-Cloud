// "Equipe e acessos" no modelo INDIVIDUAL (docs/plans/permissoes-individuais.md,
// etapa 3, bloco 3): o catálogo que a tela do dono mostra, o que ESTE dono
// pode conceder, a conferência de um conjunto antes de gravar, a proposta de
// conversão de um vínculo LEGADO e as linhas que a gravação deixa no banco.
// Função pura, sem Nest e sem banco.
//
// O QUE SE OFERECE: só o que está implementado de ponta a ponta (rota, tela e
// política): a agenda própria, as ações próprias, as próprias comissões, as
// concessões de área do catálogo novo (`INDIVIDUAL_GRANTS`) e, desde a etapa
// 4, a autorização pontual: as quatro ações com três níveis
// (common/approval-access.ts) aceitam "somente com autorização" (`APPROVAL`)
// e os quatro `*_AUTORIZAR` são concessões. Ficam de fora, e por isso nunca
// entram por esta tela: a gestão da equipe e as configurações (escolha 2,
// delegação ainda não feita; as comissões de todos e a Visão geral já entram,
// em docs/plans/delegacoes-administrativas.md, etapas A e B), unificar clientes
// (só do dono) e `ESTOQUE_GERENCIAR` (no modelo novo valem os quatro códigos
// de estoque).
//
// TRÊS NÍVEIS (seção 2.4): cada ação com três níveis fica bloqueada (sem
// linha), "somente com autorização" (linha `APPROVAL`, com as dependências
// em `GRANTED`) ou permitida diretamente (`GRANTED`). Autorizar uma ação
// exige tê-la permitida diretamente (e, no cancelamento, consultar todas as
// vendas, porque a venda autorizada é de outra pessoa).
//
// CARGO E PAPEL INTERNO: nenhum dos dois entra aqui. O cargo é texto livre e
// o papel interno de um vínculo INDIVIDUAL é sempre GERENTE (seção 2.1), que
// no INDIVIDUAL não limita nem amplia nada (common/access-evaluation.ts).
//
// QUEM PODE O QUÊ, conferido no servidor sem confiar na lista do navegador:
// - só o que o próprio dono pode fazer (a política da rota aplicada a ele,
//   com os `DENIED` dele) e, quando a concessão depende de um adicional ou
//   recurso do plano, só com ele contratado;
// - a agenda própria, as ações próprias e as próprias comissões só com um
//   profissional da Agenda ligado ao acesso;
// - sempre com as dependências técnicas junto (seção 2.3). As sugestões de
//   conveniência ("costuma vir junto") nunca são impostas;
// - retirar é sempre possível: a conferência de "disponível" vale para o que
//   ENTRA, nunca para o que já estava concedido.
import { createHash } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { FeatureKey } from '../entities/enums/feature-key.enum.js';
import { MANAGER_AREA_LABELS, MANAGER_PERMISSION_META, type ManagerArea } from '../common/manager-permissions.js';
import {
  INDIVIDUAL_GRANTS,
  INDIVIDUAL_PERMISSION_REQUIRES,
  OWN_AGENDA_PERMISSION,
  type IndividualGrant,
  type OwnAgendaPermission,
} from '../common/individual-permissions.js';
import { STAFF_PERMISSIONS, isStaffPermission, type StaffPermission } from '../common/staff-permissions.js';
import {
  accessCan,
  accessCanOwn,
  accessHasOwnAgenda,
  effectiveAccess,
  type AccessSubject,
} from '../common/access-evaluation.js';
import type { PermissionOverrideLike } from '../common/tenant-authorization.js';
import { canManageAppointmentStatus, canViewAppointments } from '../appointments/appointment-access.js';
import { canManageCommissionRules, canViewCommissions } from '../commissions/commission-access.js';
import { canViewDashboard } from '../dashboard/dashboard-access.js';
import { canOperateStock } from '../stock/stock-access.js';
import { canHandleOthersSaleDrafts, canReceiveOthersSales, canTypeSales } from '../sales/sales-access.js';
import {
  APPROVABLE_ACTIONS,
  AUTHORIZE_PERMISSION,
  AUTHORIZE_PERMISSIONS,
  canAuthorize,
  isApprovableAction,
  isAuthorizePermission,
  type ApprovableAction,
  type AuthorizePermission,
} from '../common/approval-access.js';
import { REGRAS_DAS_ACOES } from '../approvals/approval-rules.js';
import { CASH_OPERATIONS, CASH_REQUIRES, canCash, isCashOperation, type CashOperation } from '../cash/cash-access.js';
import { POLITICA_DO_DONO, STAFF_PERMISSION_LABELS, canManageTeam, type PoliticaDoDono } from './staff-access.js';

/** Tudo o que a tela do dono oferece, na ordem em que aparece. */
export const INDIVIDUAL_OFFER = [OWN_AGENDA_PERMISSION, ...STAFF_PERMISSIONS, ...INDIVIDUAL_GRANTS, ...CASH_OPERATIONS, ...AUTHORIZE_PERMISSIONS] as const;
export type OfferedPermission = OwnAgendaPermission | StaffPermission | IndividualGrant | CashOperation | AuthorizePermission;

/** Itens do caixa (as operações e autorizar sangria): só se oferecem com o
 * controle de caixa ativo no estabelecimento (seção 4.1). */
export function isCashOffer(p: string): boolean {
  return isCashOperation(p) || p === AUTHORIZE_PERMISSION.CAIXA_SANGRIA;
}

/** As ações que a tela oferece em "somente com autorização". */
export const APPROVAL_OFFER: readonly ApprovableAction[] = APPROVABLE_ACTIONS;

export function isOfferedPermission(valor: string): valor is OfferedPermission {
  return (INDIVIDUAL_OFFER as readonly string[]).includes(valor);
}

export type IndividualArea = 'AGENDA_PROPRIA' | ManagerArea | 'COMISSOES' | 'VISAO_GERAL' | 'CAIXA';

export const INDIVIDUAL_AREA_LABELS: Readonly<Record<IndividualArea, string>> = {
  AGENDA_PROPRIA: 'Própria agenda',
  ...MANAGER_AREA_LABELS,
  COMISSOES: 'Comissões',
  VISAO_GERAL: 'Visão geral',
  CAIXA: 'Caixa',
};

interface Meta {
  area: IndividualArea;
  label: string;
  /** O alcance, em linguagem do dono: o que a pessoa passa a fazer e o que não. */
  detail: string;
  /** Conveniência (seção 2.3): a tela sugere, o dono decide. */
  suggests?: readonly OfferedPermission[];
}

const META_PROPRIA: Readonly<Record<OwnAgendaPermission | StaffPermission, Meta>> = {
  ATENDIMENTO_PROPRIO_VER: {
    area: 'AGENDA_PROPRIA',
    label: 'Ver a própria agenda',
    detail:
      'Só os atendimentos do profissional ligado a este acesso: data, horário, cliente, serviço e situação. Não mostra a agenda de outros profissionais.',
  },
  ATENDIMENTO_PROPRIO_INICIAR: {
    area: 'AGENDA_PROPRIA',
    label: STAFF_PERMISSION_LABELS.ATENDIMENTO_PROPRIO_INICIAR,
    detail: 'Só nos atendimentos do profissional ligado. Inclui ver a própria agenda.',
  },
  ATENDIMENTO_PROPRIO_CONCLUIR: {
    area: 'AGENDA_PROPRIA',
    label: STAFF_PERMISSION_LABELS.ATENDIMENTO_PROPRIO_CONCLUIR,
    detail: 'Só nos atendimentos do profissional ligado. Inclui ver a própria agenda.',
  },
  ATENDIMENTO_PROPRIO_FALTA: {
    area: 'AGENDA_PROPRIA',
    label: STAFF_PERMISSION_LABELS.ATENDIMENTO_PROPRIO_FALTA,
    detail: 'Só nos atendimentos do profissional ligado. Inclui ver a própria agenda.',
  },
  COMISSOES_PROPRIAS_VISUALIZAR: {
    area: 'AGENDA_PROPRIA',
    label: STAFF_PERMISSION_LABELS.COMISSOES_PROPRIAS_VISUALIZAR,
    detail: 'Só as comissões do profissional ligado, nunca as de outras pessoas. Inclui ver a própria agenda.',
  },
};

/** O alcance no modelo INDIVIDUAL difere do texto do gerente nestes itens
 * (receber e cancelar distinguem a venda própria; o estoque tem quatro
 * operações). Os demais repetem o catálogo do gerente. */
const META_DO_MODELO_NOVO: Readonly<Partial<Record<IndividualGrant, Omit<Meta, 'area'>>>> = {
  COMISSOES_VISUALIZAR: {
    label: 'Consultar as comissões de todos',
    detail:
      'Vê as comissões apuradas de todos os profissionais, com os atendimentos, os clientes e os valores. Não muda nenhuma regra.',
  },
  COMISSOES_GERENCIAR: {
    label: 'Configurar comissões',
    detail:
      'Define quem recebe comissão, a regra geral e as exceções por serviço, uma a uma ou para vários profissionais. Vale para as próximas conclusões: não altera comissões já apuradas.',
  },
  DASHBOARD_VISUALIZAR: {
    label: 'Ver a Visão geral',
    detail:
      'Abre a Visão geral só com o que esta pessoa já pode consultar: atendimentos, com a agenda; solicitações, com as solicitações; valores recebidos, com os recebimentos. Não libera nenhuma dessas áreas. Plano e vagas continuam só do dono.',
  },
  ESTOQUE_PRODUTOS: {
    label: 'Cadastrar produtos e categorias',
    detail:
      'Cria e edita produtos, categorias e subcategorias. O saldo inicial de um produto novo exige também lançar entradas e saídas.',
  },
  ESTOQUE_MOVIMENTAR: { label: 'Lançar entradas e saídas', detail: 'Registra entradas, saídas e ajustes de saldo dos produtos.' },
  ESTOQUE_ESTORNAR: { label: 'Estornar movimentações', detail: 'Desfaz uma movimentação já lançada, com motivo.' },
  ESTOQUE_CONFERIR: { label: 'Registrar conferências', detail: 'Conta o estoque e confirma os ajustes da conferência.' },
  VENDAS_REGISTRAR: {
    label: 'Registrar vendas',
    detail:
      'Vende produtos do catálogo pelo preço sugerido e consulta as próprias vendas. Não dá acesso ao estoque nem às vendas de outras pessoas.',
  },
  VENDAS_DIGITAR: {
    label: 'Registrar venda digitada',
    detail:
      'Registra uma venda por valor informado, com descrição e cliente opcionais, sem produto e sem estoque. Exige registrar vendas; registrar vendas não inclui a venda digitada.',
  },
  VENDAS_ESPERA_OUTRAS: {
    label: 'Retomar esperas de outras pessoas',
    detail:
      'Vê, retoma, atualiza e descarta as vendas em espera guardadas por outras pessoas. Sem ela, cada pessoa vê só as próprias esperas. Exige registrar vendas.',
  },
  VENDAS_RECEBER: {
    label: 'Receber as próprias vendas',
    detail: 'Registra o recebimento das vendas que a própria pessoa registrou, pela lista "A receber".',
    suggests: ['VENDAS_REGISTRAR'],
  },
  VENDAS_RECEBER_OUTRAS: {
    label: 'Receber vendas de outras pessoas',
    detail:
      'Também recebe as vendas registradas por outras pessoas, pela lista "A receber". Não mostra o histórico, os cancelamentos nem os recebimentos de outras pessoas.',
  },
  VENDAS_CANCELAR: {
    label: 'Cancelar vendas',
    detail:
      'Cancela as próprias vendas, com motivo e senha confirmada, devolvendo os itens ao estoque. As de outras pessoas, só junto com consultar todas as vendas.',
  },
  VENDAS_ESTORNAR_RECEBIMENTO: {
    label: 'Estornar recebimentos de vendas',
    detail: 'Estorna o recebimento de uma venda, com motivo e senha confirmada. Inclui consultar todas as vendas.',
  },
};

/** O próprio caixa (seção 4). Só aparecem depois que o dono ativa o controle
 * de caixa no estabelecimento. */
const META_CAIXA: Readonly<Record<CashOperation, Meta>> = {
  CAIXA_ABRIR: {
    area: 'CAIXA',
    label: 'Abrir o próprio caixa',
    detail:
      'Abre um caixa em nome desta pessoa, com valor inicial opcional, e recebe nele. Cada pessoa só abre e opera o próprio caixa. Sem fechar, depende do dono para encerrar.',
    suggests: ['CAIXA_FECHAR'],
  },
  CAIXA_FECHAR: {
    area: 'CAIXA',
    label: 'Fechar o próprio caixa',
    detail:
      'Confere o dinheiro contado e encerra o próprio caixa. Depois de fechado, só o dono consulta o resumo e as movimentações.',
  },
  CAIXA_ENTRADA: {
    area: 'CAIXA',
    label: 'Registrar entrada de dinheiro',
    detail: 'Registra dinheiro colocado na gaveta do próprio caixa, por exemplo para troco. Não é venda.',
  },
  CAIXA_SANGRIA: {
    area: 'CAIXA',
    label: 'Fazer sangria',
    detail: 'Registra dinheiro retirado da gaveta do próprio caixa, por exemplo para o cofre. Nunca maior que o dinheiro esperado na gaveta.',
  },
};

/** As permissões de autorizar (seção 3.2): só para pedidos de OUTRA pessoa. */
const META_AUTORIZAR: Readonly<Record<AuthorizePermission, Meta>> = {
  VENDAS_ALTERAR_PRECO_AUTORIZAR: {
    area: 'VENDAS',
    label: 'Autorizar preço diferente do sugerido',
    detail:
      'Confirma, com a própria senha, a venda de outra pessoa que tem "Vender com preço diferente" somente com autorização. Nunca a própria.',
  },
  VENDAS_CANCELAR_AUTORIZAR: {
    area: 'VENDAS',
    label: 'Autorizar cancelamentos de vendas',
    detail:
      'Confirma, com a própria senha, o cancelamento pedido por outra pessoa que tem "Cancelar vendas" somente com autorização. Nunca o próprio.',
  },
  VENDAS_ESTORNAR_RECEBIMENTO_AUTORIZAR: {
    area: 'VENDAS',
    label: 'Autorizar estornos de recebimentos de vendas',
    detail:
      'Confirma, com a própria senha, o estorno pedido por outra pessoa que tem "Estornar recebimentos de vendas" somente com autorização. Nunca o próprio.',
  },
  CAIXA_SANGRIA_AUTORIZAR: {
    area: 'CAIXA',
    label: 'Autorizar sangrias',
    detail:
      'Confirma, com a própria senha, a sangria de outra pessoa que tem "Fazer sangria" somente com autorização. O dinheiro sai do caixa de quem pediu. Nunca a própria.',
  },
  RECEBIMENTOS_ESTORNAR_AUTORIZAR: {
    area: 'RECEBIMENTOS',
    label: 'Autorizar estornos de recebimentos de atendimentos',
    detail:
      'Confirma, com a própria senha, o estorno pedido por outra pessoa que tem "Estornar recebimentos" somente com autorização. Nunca o próprio.',
  },
};

export function individualMeta(p: OfferedPermission): Meta {
  if (p === OWN_AGENDA_PERMISSION || isStaffPermission(p)) return META_PROPRIA[p];
  if (isAuthorizePermission(p)) return META_AUTORIZAR[p];
  if (isCashOperation(p)) return META_CAIXA[p];
  const proprio = META_DO_MODELO_NOVO[p];
  if (proprio) return { area: areaDe(p), ...proprio };
  const gerente = MANAGER_PERMISSION_META[p as keyof typeof MANAGER_PERMISSION_META];
  return { area: gerente.area, label: gerente.label, detail: gerente.detail };
}

function areaDe(p: IndividualGrant): IndividualArea {
  if (p.startsWith('COMISSOES_')) return 'COMISSOES';
  if (p === 'DASHBOARD_VISUALIZAR') return 'VISAO_GERAL';
  return p.startsWith('ESTOQUE_') ? 'ESTOQUE' : 'VENDAS';
}

/** Dependências técnicas (fechadas) de cada item oferecido: as do catálogo
 * novo, e a agenda própria para as ações próprias e as próprias comissões. */
export const OFFER_REQUIRES: Readonly<Record<OfferedPermission, readonly OfferedPermission[]>> = {
  ATENDIMENTO_PROPRIO_VER: [],
  ATENDIMENTO_PROPRIO_INICIAR: [OWN_AGENDA_PERMISSION],
  ATENDIMENTO_PROPRIO_CONCLUIR: [OWN_AGENDA_PERMISSION],
  ATENDIMENTO_PROPRIO_FALTA: [OWN_AGENDA_PERMISSION],
  COMISSOES_PROPRIAS_VISUALIZAR: [OWN_AGENDA_PERMISSION],
  ...INDIVIDUAL_PERMISSION_REQUIRES,
  // Autorizar exige a ação permitida diretamente, com as dependências dela;
  // o cancelamento autorizado é de venda de outra pessoa (consulta geral).
  VENDAS_ALTERAR_PRECO_AUTORIZAR: ['VENDAS_ALTERAR_PRECO', 'VENDAS_REGISTRAR'],
  VENDAS_CANCELAR_AUTORIZAR: ['VENDAS_CANCELAR', 'VENDAS_VISUALIZAR'],
  VENDAS_ESTORNAR_RECEBIMENTO_AUTORIZAR: ['VENDAS_ESTORNAR_RECEBIMENTO', 'VENDAS_VISUALIZAR'],
  RECEBIMENTOS_ESTORNAR_AUTORIZAR: ['RECEBIMENTOS_ESTORNAR', 'RECEBIMENTOS_VISUALIZAR', 'AGENDA_VISUALIZAR', 'PROFISSIONAIS_VISUALIZAR'],
  ...CASH_REQUIRES,
  CAIXA_SANGRIA_AUTORIZAR: ['CAIXA_SANGRIA', 'CAIXA_ABRIR'],
};

/** Dependência técnica CONDICIONAL (seção 2.3, `CASH_CONTROL_REQUIRES`): só com
 * o controle de caixa ativo. Receber e estornar entram no caixa aberto de quem
 * executa, então exigem abrir caixa; vale também para a ação em "somente com
 * autorização", porque o estorno autorizado sai do caixa de quem pediu. */
export const CASH_CONTROL_REQUIRES: Readonly<Partial<Record<OfferedPermission, readonly OfferedPermission[]>>> = {
  VENDAS_RECEBER: ['CAIXA_ABRIR'],
  VENDAS_RECEBER_OUTRAS: ['CAIXA_ABRIR'],
  VENDAS_ESTORNAR_RECEBIMENTO: ['CAIXA_ABRIR'],
  RECEBIMENTOS_REGISTRAR: ['CAIXA_ABRIR'],
  RECEBIMENTOS_ESTORNAR: ['CAIXA_ABRIR'],
};

/** Caixa obrigatório no PDV (docs/plans/caixa-obrigatorio-no-pdv.md, seção 3.4):
 * com a chave ligada e o adicional Vendas, receber e estornar venda exigem
 * caixa aberto sempre. Com o controle desligado não há caixa possível, então
 * estes itens ficam bloqueados (`CAIXA_DESATIVADO`), sem sumir do catálogo;
 * o que já estava gravado fica como está. Com o controle ativo, valem as
 * dependências de `CASH_CONTROL_REQUIRES`, como antes. */
export const PDV_CASH_REQUIRED_OFFERS: readonly OfferedPermission[] = ['VENDAS_RECEBER', 'VENDAS_RECEBER_OUTRAS', 'VENDAS_ESTORNAR_RECEBIMENTO'];

/** Itens que só valem com um profissional da Agenda ligado ao acesso. */
export const NEEDS_PROFESSIONAL: readonly OfferedPermission[] = [OWN_AGENDA_PERMISSION, ...STAFF_PERMISSIONS];

/** O adicional ou recurso do plano de que cada item depende para ser
 * concedido (uma concessão gravada antes de uma retirada fica guardada). */
export function offerFeature(p: OfferedPermission): FeatureKey | null {
  if (p.startsWith('COMISSOES_')) return FeatureKey.COMISSOES;
  if (p.startsWith('ESTOQUE_')) return FeatureKey.ESTOQUE;
  if (p.startsWith('VENDAS_')) return FeatureKey.VENDAS;
  // O caixa faz parte do adicional Vendas (seção 2.2).
  if (isCashOffer(p)) return FeatureKey.VENDAS;
  return null;
}

/** A política que o DONO precisa cumprir para conceder o item: a mesma que a
 * rota aplica a ele, com os `DENIED` dele. */
function politicaDoDono(p: OfferedPermission): PoliticaDoDono {
  if (p === OWN_AGENDA_PERMISSION) return canViewAppointments;
  if (p === 'COMISSOES_PROPRIAS_VISUALIZAR' || p === 'COMISSOES_VISUALIZAR') return canViewCommissions;
  if (p === 'COMISSOES_GERENCIAR') return canManageCommissionRules;
  if (p === 'DASHBOARD_VISUALIZAR') return canViewDashboard;
  if (isStaffPermission(p)) return canManageAppointmentStatus;
  if (p === 'VENDAS_RECEBER_OUTRAS') return canReceiveOthersSales;
  if (p === 'VENDAS_DIGITAR') return canTypeSales;
  if (p === 'VENDAS_ESPERA_OUTRAS') return canHandleOthersSaleDrafts;
  if (isCashOperation(p)) return (s, o) => canCash(s, o, p);
  if (isAuthorizePermission(p)) {
    // O dono concede autorizar só o que ele mesmo autoriza (sem restrição na
    // ação, nas dependências nem no `*_AUTORIZAR`).
    const acao = APPROVABLE_ACTIONS.find((a) => AUTHORIZE_PERMISSION[a] === p)!;
    return (s, o) => canAuthorize(s, o, acao, REGRAS_DAS_ACOES[acao].autorizador);
  }
  if (p === 'ESTOQUE_PRODUTOS' || p === 'ESTOQUE_MOVIMENTAR' || p === 'ESTOQUE_ESTORNAR' || p === 'ESTOQUE_CONFERIR') {
    return (s, o) => canOperateStock(s, o, p);
  }
  return POLITICA_DO_DONO[p as keyof typeof POLITICA_DO_DONO];
}

/** Por que um item não pode ser concedido agora por este dono. */
/** `CAIXA_DESATIVADO`: item do caixa num estabelecimento sem o controle de
 * caixa ativo (a tela nem o mostra); com o caixa obrigatório no PDV, também
 * receber e estornar venda (a tela mostra bloqueado, com o motivo). */
export type UnavailableReason = 'ADICIONAL' | 'DONO_SEM_PERMISSAO' | 'CAIXA_DESATIVADO';

/** O que ESTE dono pode conceder: `null` quando pode; senão o motivo. Sem a
 * gestão da equipe, nada. O profissional ligado é do acesso, não do dono:
 * confere-se em `validarConcessoesIndividuais`. */
export function individualAvailability(
  subject: AccessSubject,
  overrides: readonly PermissionOverrideLike[],
  contratados: ReadonlySet<FeatureKey>,
  caixaAtivo = false,
  pdvCaixaObrigatorio = false,
): ReadonlyMap<OfferedPermission, UnavailableReason | null> {
  const gerencia = canManageTeam(subject, overrides);
  return new Map(
    INDIVIDUAL_OFFER.map((p) => {
      const recurso = offerFeature(p);
      if (recurso && !contratados.has(recurso)) return [p, 'ADICIONAL'];
      if (!gerencia || !politicaDoDono(p)(subject, overrides)) return [p, 'DONO_SEM_PERMISSAO'];
      if (isCashOffer(p) && !caixaAtivo) return [p, 'CAIXA_DESATIVADO'];
      if (pdvCaixaObrigatorio && !caixaAtivo && PDV_CASH_REQUIRED_OFFERS.includes(p)) return [p, 'CAIXA_DESATIVADO'];
      return [p, null];
    }),
  );
}

/** O que ainda não se concede por esta tela, para o dono saber que existe e
 * por quê não aparece na lista. */
export const CASH_NOT_ENABLED_ITEM = {
  key: 'CAIXA',
  label: 'Abrir, operar e fechar caixa, e fazer sangria',
  reason: 'Aparecem depois que o dono ativar o controle de caixa neste estabelecimento.',
} as const;

/** O que ainda não se concede, conforme o controle de caixa. */
export function notYetAvailable(caixaAtivo: boolean): readonly { key: string; label: string; reason: string }[] {
  return caixaAtivo ? NOT_YET_AVAILABLE : [CASH_NOT_ENABLED_ITEM, ...NOT_YET_AVAILABLE];
}

export const NOT_YET_AVAILABLE: readonly { key: string; label: string; reason: string }[] = [
  {
    key: 'EQUIPE',
    label: 'Gerenciar a equipe e os acessos',
    reason: 'Continua só do dono nesta versão.',
  },
  {
    key: 'ADMINISTRACAO',
    label: 'Configurações, agendamento online e avisos',
    reason: 'Continuam só do dono nesta versão.',
  },
  { key: 'UNIFICAR_CLIENTES', label: 'Unificar clientes', reason: 'Só o dono unifica clientes.' },
];

/** Ordem do catálogo. */
export function ordenarOferta(conjunto: Iterable<string>): OfferedPermission[] {
  const tem = new Set(conjunto);
  return INDIVIDUAL_OFFER.filter((p) => tem.has(p));
}

/** Dependências que faltam no conjunto (vazio: o conjunto fecha). */
export function faltamNoConjunto(
  conjunto: readonly OfferedPermission[],
  caixaAtivo = false,
  comAutorizacao: readonly OfferedPermission[] = [],
): OfferedPermission[] {
  const tem = new Set(conjunto);
  const condicionais = caixaAtivo ? [...conjunto, ...comAutorizacao].flatMap((p) => CASH_CONTROL_REQUIRES[p] ?? []) : [];
  return ordenarOferta([...conjunto.flatMap((p) => OFFER_REQUIRES[p]), ...condicionais].filter((r) => !tem.has(r)));
}

const conflito = (code: string, message: string) => new ConflictException({ code, message });

/** Receber ou estornar venda bloqueado só pelo caixa obrigatório no PDV. */
const bloqueadoPeloCaixaNoPdv = (disponibilidade: ReadonlyMap<OfferedPermission, UnavailableReason | null>, p: OfferedPermission) =>
  PDV_CASH_REQUIRED_OFFERS.includes(p) && disponibilidade.get(p) === 'CAIXA_DESATIVADO';

const caixaExigeControle = () =>
  conflito('CAIXA_EXIGE_CONTROLE', 'Esta permissão exige o controle de caixa ativo. O dono ativa o controle em Configurações > Caixa.');

/** Ações em "somente com autorização" que o dono quer deixar no acesso.
 * `entram`: as que não estavam nem em autorização nem permitidas antes. */
export interface ApprovalChoice {
  lista: readonly ApprovableAction[];
  entram: readonly ApprovableAction[];
}

const SEM_AUTORIZACAO: ApprovalChoice = { lista: [], entram: [] };

/** Confere, no servidor, o conjunto que o dono quer deixar no acesso.
 * `entram`: o que não valia antes (só isso precisa estar disponível). */
export function validarConcessoesIndividuais(
  disponibilidade: ReadonlyMap<OfferedPermission, UnavailableReason | null>,
  alvo: { withProfessional: boolean; cashControl?: boolean },
  conjunto: readonly OfferedPermission[],
  entram: readonly OfferedPermission[] = conjunto,
  comAutorizacao: ApprovalChoice = SEM_AUTORIZACAO,
): void {
  validarAutorizacoes(disponibilidade, conjunto, comAutorizacao);
  if (new Set(conjunto).size !== conjunto.length || conjunto.some((p) => !isOfferedPermission(p))) {
    throw conflito('PERMISSAO_NAO_SE_APLICA', 'Há permissões repetidas ou que esta tela não concede.');
  }
  if (!alvo.withProfessional && conjunto.some((p) => NEEDS_PROFESSIONAL.includes(p))) {
    throw conflito(
      'PERMISSAO_NAO_SE_APLICA',
      'A própria agenda, as ações nos próprios atendimentos e as próprias comissões valem só com um profissional da Agenda ligado ao acesso.',
    );
  }
  if (entram.some((p) => disponibilidade.get(p) === 'ADICIONAL')) {
    throw conflito(
      'RECURSO_NAO_CONTRATADO',
      'Esta permissão depende de um adicional ou recurso que o estabelecimento não contratou (ex.: Estoque, Vendas ou Comissões).',
    );
  }
  if (entram.some((p) => bloqueadoPeloCaixaNoPdv(disponibilidade, p))) throw caixaExigeControle();
  if (entram.some((p) => disponibilidade.get(p) !== null)) {
    throw conflito('PERMISSAO_NAO_DISPONIVEL', 'Você só pode liberar o que você mesmo pode fazer neste estabelecimento.');
  }
  const faltam = faltamNoConjunto(conjunto, alvo.cashControl === true, comAutorizacao.lista);
  if (faltam.length) {
    throw conflito(
      'PERMISSOES_INCOMPLETAS',
      `Para valer, este conjunto precisa também de: ${faltam.map((p) => individualMeta(p).label.toLowerCase()).join('; ')}.`,
    );
  }
}

/** "Somente com autorização": só as ações com três níveis, sem repetir, nunca
 * junto com a mesma ação permitida diretamente, com as dependências
 * permitidas diretamente e, para o que entra, disponível para este dono. */
function validarAutorizacoes(
  disponibilidade: ReadonlyMap<OfferedPermission, UnavailableReason | null>,
  conjunto: readonly OfferedPermission[],
  { lista, entram }: ApprovalChoice,
): void {
  if (new Set(lista).size !== lista.length || lista.some((a) => !isApprovableAction(a) || conjunto.includes(a))) {
    throw conflito(
      'PERMISSAO_NAO_SE_APLICA',
      'Cada ação fica bloqueada, somente com autorização ou permitida diretamente: escolha um nível só, entre as ações que aceitam autorização.',
    );
  }
  if (entram.some((a) => disponibilidade.get(a) === 'ADICIONAL')) {
    throw conflito(
      'RECURSO_NAO_CONTRATADO',
      'Esta permissão depende de um adicional ou recurso que o estabelecimento não contratou (ex.: Estoque, Vendas ou Comissões).',
    );
  }
  if (entram.some((a) => bloqueadoPeloCaixaNoPdv(disponibilidade, a))) throw caixaExigeControle();
  if (entram.some((a) => disponibilidade.get(a) !== null)) {
    throw conflito('PERMISSAO_NAO_DISPONIVEL', 'Você só pode liberar o que você mesmo pode fazer neste estabelecimento.');
  }
  const tem = new Set(conjunto);
  const faltam = ordenarOferta(lista.flatMap((a) => OFFER_REQUIRES[a].filter((r) => !tem.has(r))));
  if (faltam.length) {
    throw conflito(
      'PERMISSOES_INCOMPLETAS',
      `Para valer com autorização, este conjunto precisa também de: ${faltam.map((p) => individualMeta(p).label.toLowerCase()).join('; ')}.`,
    );
  }
}

/** As ações em "somente com autorização" gravadas (linhas `APPROVAL`). */
export function individualApprovalFromRows(overrides: readonly { permission: string; mode: string }[]): ApprovableAction[] {
  const negadas = new Set(overrides.filter((o) => o.mode === 'DENIED').map((o) => o.permission));
  const comAutorizacao = new Set(overrides.filter((o) => o.mode === 'APPROVAL' && !negadas.has(o.permission)).map((o) => o.permission));
  return APPROVABLE_ACTIONS.filter((a) => comAutorizacao.has(a));
}

/** Ordem do catálogo das ações com três níveis. */
export function ordenarAutorizacoes(lista: Iterable<string>): ApprovableAction[] {
  const tem = new Set(lista);
  return APPROVABLE_ACTIONS.filter((a) => tem.has(a));
}

/** O acesso que um vínculo LEGADO tem HOJE, escrito no catálogo novo: é a
 * proposta da conversão. Sai das concessões efetivas (`overrides` com a
 * confirmação já aplicada), nunca das linhas gravadas: um `GRANTED` que o
 * papel antigo ignorava não entra. Sem profissional ligado, a agenda própria
 * e o que depende dela não têm efeito e não entram. */
export function legacyAccessAsIndividual(
  subject: AccessSubject,
  overrides: readonly PermissionOverrideLike[],
  options: { permissionsConfirmed: boolean; withProfessional: boolean },
): OfferedPermission[] {
  if (subject.accessModel !== 'LEGADO') throw new Error('Só um vínculo LEGADO tem proposta de conversão.');
  const acesso = effectiveAccess(subject, overrides, { permissionsConfirmed: options.permissionsConfirmed });
  if (acesso.kind === 'OWNER') return [];
  const areas = INDIVIDUAL_GRANTS.filter((p) => accessCan(acesso, p));
  if (!options.withProfessional || !accessHasOwnAgenda(acesso)) return ordenarOferta(areas);
  const proprias = STAFF_PERMISSIONS.filter((p) => accessCanOwn(acesso, p));
  return ordenarOferta([OWN_AGENDA_PERMISSION, ...proprias, ...areas]);
}

/** As linhas `GRANTED` que a gravação deixa: exatamente o conjunto, mais
 * `ESTOQUE_GERENCIAR` só quando as quatro operações de estoque estão
 * concedidas (seção 5.3: a aplicação anterior nunca dá mais estoque que a
 * matriz nova). Nenhum `DENIED` fica (seção 2.1). */
export function storedGrantsFor(conjunto: readonly OfferedPermission[]): string[] {
  const estoque = ['ESTOQUE_PRODUTOS', 'ESTOQUE_MOVIMENTAR', 'ESTOQUE_ESTORNAR', 'ESTOQUE_CONFERIR'] as const;
  const todas = estoque.every((p) => conjunto.includes(p));
  return [...ordenarOferta(conjunto), ...(todas ? ['ESTOQUE_GERENCIAR'] : [])];
}

/** Estado gravado de um vínculo que decide a versão esperada. */
export interface AccessState {
  role: string;
  accessModel: string;
  jobTitle: string | null;
  professionalId: string | null;
  status: string;
  permissionsConfirmed: boolean;
  overrides: readonly { permission: string; mode: string }[];
}

/** Versão do acesso: muda com qualquer alteração do vínculo ou das linhas de
 * ajuste. A tela manda a que leu; outra diferente na gravação é 409. */
export function accessVersion(estado: AccessState): string {
  const linhas = estado.overrides.map((o) => `${o.permission}:${o.mode}`).sort();
  const texto = JSON.stringify([
    estado.role,
    estado.accessModel,
    estado.jobTitle,
    estado.professionalId,
    estado.status,
    estado.permissionsConfirmed,
    linhas,
  ]);
  return createHash('sha256').update(texto).digest('hex').slice(0, 24);
}

/** As concessões INDIVIDUAL gravadas que a tela mostra e edita: os
 * `GRANTED` do catálogo oferecido, sem `DENIED` (a gravação nunca deixa um). */
export function individualGrantedFromRows(overrides: readonly { permission: string; mode: string }[]): OfferedPermission[] {
  const negadas = new Set(overrides.filter((o) => o.mode === 'DENIED').map((o) => o.permission));
  return ordenarOferta(overrides.filter((o) => o.mode === 'GRANTED' && !negadas.has(o.permission)).map((o) => o.permission));
}
