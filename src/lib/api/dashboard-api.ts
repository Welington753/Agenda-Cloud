// Cliente tipado dos indicadores da Visão geral — espelha
// backend/src/dashboard/dashboard.service.ts. Todos os números vêm contados
// pelo servidor sobre o período inteiro; a tela só apresenta.
//
// O dono recebe tudo. Quem ele liberou recebe só as partes que já pode
// consultar: as outras vêm `null`, e nunca viram zero na tela.
import { apiRequest, mensagemDoBackend } from "./http-client";

export const SITUACOES_ATENDIMENTO = ["PENDING", "CONFIRMED", "IN_PROGRESS", "COMPLETED", "NO_SHOW", "CANCELED"] as const;
export type SituacaoAtendimento = (typeof SITUACOES_ATENDIMENTO)[number];

export interface ProximoAtendimentoDoPainel {
  id: string;
  startAt: string;
  localDate: string;
  localStart: string;
  status: SituacaoAtendimento;
  consumer: { name: string };
  service: { name: string };
  professional: { name: string };
}

/** `null` numa parte: fora do acesso de quem pediu (nunca no dono). */
export interface PainelDoEstabelecimento {
  timezone: string;
  today: string;
  generatedAt: string;
  period: { from: string; to: string };
  todaySummary: {
    expectedClients: number;
    appointmentsByStatus: Record<SituacaoAtendimento, number>;
  } | null;
  /** Indicadores (adicional "Indicadores avançados"): `null` também sem o
   * adicional. A parte operacional (hoje, solicitações, próximos) não
   * depende dele. */
  periodSummary: {
    servedClients: number;
    appointmentsByStatus: Record<SituacaoAtendimento, number>;
    appointmentsTotal: number;
  } | null;
  pendingRequests: number | null;
  upcoming: ProximoAtendimentoDoPainel[] | null;
  /** Recebimentos registrados no período. `averageTicketCents` é `null`
   * quando não há atendimento pago (nunca um zero inventado). */
  finance: {
    receivedCents: number;
    refundedCents: number;
    netCents: number;
    paidAppointments: number;
    paidTotalCents: number;
    averageTicketCents: number | null;
  } | null;
  /** Ausente numa API anterior (indicadores sempre presentes). `addonName`:
   * nome atual do adicional no catálogo (ausente numa API anterior).
   * `null` para quem não é o dono: é situação comercial, como o plano. */
  indicators?: { contracted: boolean; addonName?: string | null } | null;
  plan: {
    name: string;
    /** `null`: sem limite contratual de profissionais. */
    maxProfessionals: number | null;
    activeProfessionals: number;
    staffSeats: { used: number; pending: number; available: number; limit: number };
  } | null;
}

export type FalhaPainel =
  | { tipo: "nao_autenticado" }
  | { tipo: "sem_acesso" }
  | { tipo: "sem_permissao" }
  | { tipo: "periodo_invalido"; mensagem: string | null }
  | { tipo: "falha_comunicacao" }
  | { tipo: "indisponivel" };

export type ResultadoPainel = { ok: true; dados: PainelDoEstabelecimento } | { ok: false; falha: FalhaPainel };

const numero = (v: unknown) => typeof v === "number" && Number.isFinite(v);
const texto = (v: unknown) => typeof v === "string";

function porSituacao(v: unknown): v is Record<SituacaoAtendimento, number> {
  if (typeof v !== "object" || v === null) return false;
  return SITUACOES_ATENDIMENTO.every((s) => numero((v as Record<string, unknown>)[s]));
}

function ehProximo(v: unknown): v is ProximoAtendimentoDoPainel {
  if (typeof v !== "object" || v === null) return false;
  const p = v as Record<string, unknown>;
  const nome = (o: unknown) => typeof o === "object" && o !== null && texto((o as Record<string, unknown>).name);
  return (
    texto(p.id) &&
    texto(p.startAt) &&
    texto(p.localDate) &&
    texto(p.localStart) &&
    (SITUACOES_ATENDIMENTO as readonly unknown[]).includes(p.status) &&
    nome(p.consumer) &&
    nome(p.service) &&
    nome(p.professional)
  );
}

type Objeto = Record<string, unknown>;
const objeto = (v: unknown): v is Objeto => typeof v === "object" && v !== null;

const ehResumoDeHoje = (v: unknown) => objeto(v) && numero(v.expectedClients) && porSituacao(v.appointmentsByStatus);
const ehResumoDoPeriodo = (v: unknown) =>
  objeto(v) && numero(v.servedClients) && numero(v.appointmentsTotal) && porSituacao(v.appointmentsByStatus);
const ehFinanceiro = (v: unknown) =>
  objeto(v) &&
  ["receivedCents", "refundedCents", "netCents", "paidAppointments", "paidTotalCents"].every((k) => numero(v[k])) &&
  (v.averageTicketCents === null || numero(v.averageTicketCents));
const ehListaDeProximos = (v: unknown) => Array.isArray(v) && v.every(ehProximo);
const ehPlano = (v: unknown) =>
  objeto(v) &&
  texto(v.name) &&
  (v.maxProfessionals === null || numero(v.maxProfessionals)) &&
  numero(v.activeProfessionals) &&
  objeto(v.staffSeats) &&
  ["used", "pending", "available", "limit"].every((k) => numero((v.staffSeats as Objeto)[k]));
const ehIndicadores = (v: unknown) =>
  v === undefined ||
  (objeto(v) && typeof v.contracted === "boolean" && (v.addonName === undefined || v.addonName === null || texto(v.addonName)));

/** Painel do dono: inteiro. Sem o adicional de indicadores, `periodSummary` e
 * `finance` vêm `null` (e só então). */
function ehPainelDoDono(p: Objeto): boolean {
  if (!ehIndicadores(p.indicators)) return false;
  const semIndicadores = (p.indicators as Objeto | undefined)?.contracted === false;
  return (
    ehPlano(p.plan) &&
    ehResumoDeHoje(p.todaySummary) &&
    numero(p.pendingRequests) &&
    ehListaDeProximos(p.upcoming) &&
    (semIndicadores
      ? p.periodSummary === null && p.finance === null
      : ehResumoDoPeriodo(p.periodSummary) && ehFinanceiro(p.finance))
  );
}

/** Painel de quem o dono liberou: cada parte inteira ou `null`. Uma parte
 * ausente não conta como "sem acesso": a resposta é recusada. */
function ehPainelRecortado(p: Objeto): boolean {
  const ouNulo = (confere: (v: unknown) => boolean, v: unknown) => v === null || confere(v);
  return (
    p.plan === null &&
    p.indicators === null &&
    ouNulo(ehResumoDeHoje, p.todaySummary) &&
    ouNulo(ehResumoDoPeriodo, p.periodSummary) &&
    ouNulo(numero, p.pendingRequests) &&
    ouNulo(ehListaDeProximos, p.upcoming) &&
    ouNulo(ehFinanceiro, p.finance)
  );
}

/** Confere a forma inteira: um painel pela metade nunca vira número na tela. */
export function ehPainel(v: unknown): v is PainelDoEstabelecimento {
  if (!objeto(v)) return false;
  return (
    texto(v.timezone) &&
    texto(v.today) &&
    texto(v.generatedAt) &&
    objeto(v.period) &&
    texto(v.period.from) &&
    texto(v.period.to) &&
    (v.plan === null ? ehPainelRecortado(v) : ehPainelDoDono(v))
  );
}

export async function obterPainel(
  tenantId: string,
  periodo: { from: string; to: string } | null,
  signal?: AbortSignal,
): Promise<ResultadoPainel> {
  const busca = periodo ? `?${new URLSearchParams({ from: periodo.from, to: periodo.to }).toString()}` : "";
  const resultado = await apiRequest<unknown>(`/tenants/${encodeURIComponent(tenantId)}/dashboard${busca}`, {
    method: "GET",
    signal,
  });
  if (resultado.kind === "network-error") return { ok: false, falha: { tipo: "falha_comunicacao" } };
  if (resultado.kind === "http-error") {
    if (resultado.status === 401) return { ok: false, falha: { tipo: "nao_autenticado" } };
    if (resultado.status === 403) return { ok: false, falha: { tipo: "sem_permissao" } };
    if (resultado.status === 404) return { ok: false, falha: { tipo: "sem_acesso" } };
    if (resultado.status === 400) {
      return { ok: false, falha: { tipo: "periodo_invalido", mensagem: mensagemDoBackend(resultado.data) } };
    }
    return { ok: false, falha: { tipo: "indisponivel" } };
  }
  if (!ehPainel(resultado.data)) return { ok: false, falha: { tipo: "indisponivel" } };
  return { ok: true, dados: resultado.data };
}
