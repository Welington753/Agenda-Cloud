// Contratos das PERMISSÕES INDIVIDUAIS em "Equipe e acessos" (espelha
// backend/src/team/individual-team-access.ts). Validação de forma em cada
// resposta, como em contratos.ts.
import type { PermissaoFuncionario, PermissaoGerente } from "./contratos";

/** Permissões individuais que a tela do dono concede (espelha
 * `INDIVIDUAL_OFFER` em backend/src/team/individual-team-access.ts). */
export type PermissaoIndividual =
  | "ATENDIMENTO_PROPRIO_VER"
  | PermissaoFuncionario
  | Exclude<PermissaoGerente, "ESTOQUE_GERENCIAR">
  | `ESTOQUE_${"PRODUTOS" | "MOVIMENTAR" | "ESTORNAR" | "CONFERIR"}`
  | "VENDAS_RECEBER_OUTRAS"
  // Venda digitada: só individual, nunca concedida sozinha.
  | "VENDAS_DIGITAR"
  // Esperas de outras pessoas (seção 3.4 do plano do PDV): só individual.
  | "VENDAS_ESPERA_OUTRAS"
  // Comissões de todos: consultar e configurar, em separado; só individual.
  | `COMISSOES_${"VISUALIZAR" | "GERENCIAR"}`
  // Abrir a Visão geral, só com o que a pessoa já consulta; só individual.
  | "DASHBOARD_VISUALIZAR"
  // O próprio caixa: só vem no catálogo com o controle de caixa ativo.
  | `CAIXA_${"ABRIR" | "FECHAR" | "ENTRADA" | "SANGRIA"}`
  | `${AcaoComAutorizacao}_AUTORIZAR`;

/** Ações que aceitam "somente com autorização" (espelha `APPROVABLE_ACTIONS`
 * em backend/src/common/approval-access.ts). A sangria só aparece com o
 * controle de caixa ativo. */
export const ACOES_COM_AUTORIZACAO = [
  "VENDAS_ALTERAR_PRECO",
  "VENDAS_CANCELAR",
  "VENDAS_ESTORNAR_RECEBIMENTO",
  "RECEBIMENTOS_ESTORNAR",
  "CAIXA_SANGRIA",
] as const;
export type AcaoComAutorizacao = (typeof ACOES_COM_AUTORIZACAO)[number];

export function ehAcaoComAutorizacao(v: unknown): v is AcaoComAutorizacao {
  return (ACOES_COM_AUTORIZACAO as readonly unknown[]).includes(v);
}

/** Por que o dono não pode conceder um item agora. */
/** `CAIXA_DESATIVADO`: receber ou estornar venda com o caixa obrigatório no PDV e
 * o controle desligado (docs/plans/caixa-obrigatorio-no-pdv.md, seção 3.4). */
export type MotivoIndisponivel = "ADICIONAL" | "DONO_SEM_PERMISSAO" | "CAIXA_DESATIVADO";

/** Um item do catálogo individual, calculado pelo servidor para ESTE dono. */
export interface ItemDoCatalogoIndividual {
  permission: PermissaoIndividual;
  area: string;
  areaLabel: string;
  label: string;
  /** O alcance, em linguagem do dono. */
  detail: string;
  /** Dependências técnicas (fechadas): entram junto. */
  requires: PermissaoIndividual[];
  /** Conveniência: a tela sugere, o dono decide. */
  suggests: PermissaoIndividual[];
  /** Só com um profissional da Agenda ligado ao acesso. */
  needsProfessional: boolean;
  /** Aceita "somente com autorização" (ausente numa API anterior: não). */
  approvable?: boolean;
  grantable: boolean;
  unavailableReason: MotivoIndisponivel | null;
}

/** O que a tela ainda não concede, com o motivo. */
export interface ItemIndisponivelNaVersao {
  key: string;
  label: string;
  reason: string;
}

const objeto = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const texto = (v: unknown): v is string => typeof v === "string";
const lista = (v: unknown): v is unknown[] => Array.isArray(v);

export function ehItemIndividual(v: unknown): v is ItemDoCatalogoIndividual {
  return (
    objeto(v) &&
    [v.permission, v.area, v.areaLabel, v.label, v.detail].every(texto) &&
    lista(v.requires) &&
    v.requires.every(texto) &&
    lista(v.suggests) &&
    v.suggests.every(texto) &&
    typeof v.needsProfessional === "boolean" &&
    (v.approvable === undefined || typeof v.approvable === "boolean") &&
    typeof v.grantable === "boolean" &&
    (v.unavailableReason === null ||
      v.unavailableReason === "ADICIONAL" ||
      v.unavailableReason === "DONO_SEM_PERMISSAO" ||
      v.unavailableReason === "CAIXA_DESATIVADO")
  );
}

export function ehItemIndisponivel(v: unknown): v is ItemIndisponivelNaVersao {
  return objeto(v) && texto(v.key) && texto(v.label) && texto(v.reason);
}

/** Modelo de acesso (Gerente, Profissional, Recepcionista): SUGESTÃO de
 * permissões que a tela aplica ao formulário. Nunca é gravado; o acesso vale
 * só pelas permissões salvas (espelha backend/src/team/access-templates.ts). */
export interface ModeloDeAcesso {
  key: string;
  label: string;
  description: string;
  /** Sugeridas como permitidas diretamente. */
  granted: PermissaoIndividual[];
  /** Sugeridas como "somente com autorização". */
  approval: AcaoComAutorizacao[];
  /** O que o modelo sugeriria, mas não existe neste estabelecimento agora
   * (ex.: o caixa com o controle desligado), com o motivo. */
  omitted: { label: string; reason: string }[];
}

export function ehModeloDeAcesso(v: unknown): v is ModeloDeAcesso {
  return (
    objeto(v) &&
    [v.key, v.label, v.description].every(texto) &&
    lista(v.granted) &&
    v.granted.every(texto) &&
    lista(v.approval) &&
    v.approval.every(ehAcaoComAutorizacao) &&
    lista(v.omitted) &&
    v.omitted.every((o) => objeto(o) && texto(o.label) && texto(o.reason))
  );
}

/** Campos do acesso (ausentes numa API anterior). */
export interface CamposIndividuaisDoAcesso {
  accessModel?: "LEGADO" | "INDIVIDUAL";
  /** Cargo: só texto, não concede nada. */
  jobTitle?: string | null;
  /** Versão que a edição e a conversão mandam de volta (409 se mudou). */
  accessVersion?: string;
  /** No individual, o que está concedido; no modelo anterior, o que vale hoje
   * escrito no catálogo novo (a proposta da conversão). */
  individualAccess?: PermissaoIndividual[];
  /** Ações em "somente com autorização" (só no individual). */
  individualApproval?: AcaoComAutorizacao[];
}

/** Campos da visão da equipe (ausentes numa API anterior: a tela usa só o
 * fluxo por perfil). */
export interface CamposIndividuaisDaVisao {
  individualCatalog?: ItemDoCatalogoIndividual[];
  notYetAvailable?: ItemIndisponivelNaVersao[];
  /** Modelos de acesso (ausentes numa API anterior: a tela não oferece modelo). */
  accessTemplates?: ModeloDeAcesso[];
}

export function ehCamposIndividuaisDoAcesso(a: Record<string, unknown>): boolean {
  return (
    (a.accessModel === undefined || a.accessModel === "LEGADO" || a.accessModel === "INDIVIDUAL") &&
    (a.jobTitle === undefined || a.jobTitle === null || texto(a.jobTitle)) &&
    (a.accessVersion === undefined || texto(a.accessVersion)) &&
    (a.individualAccess === undefined || (lista(a.individualAccess) && a.individualAccess.every(texto))) &&
    (a.individualApproval === undefined || (lista(a.individualApproval) && a.individualApproval.every(ehAcaoComAutorizacao)))
  );
}

export function ehCamposIndividuaisDaVisao(v: Record<string, unknown>): boolean {
  return (
    (v.individualCatalog === undefined || (lista(v.individualCatalog) && v.individualCatalog.every(ehItemIndividual))) &&
    (v.notYetAvailable === undefined || (lista(v.notYetAvailable) && v.notYetAvailable.every(ehItemIndisponivel))) &&
    (v.accessTemplates === undefined || (lista(v.accessTemplates) && v.accessTemplates.every(ehModeloDeAcesso)))
  );
}
