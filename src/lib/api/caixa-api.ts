// Cliente das rotas do caixa (backend/src/cash/cash.controller.ts). Só tipos,
// validação da forma de cada resposta, caminhos e corpos: as leituras passam
// por useLeituraPlataforma e as escritas por acaoAdministrativa, que
// classifica a recusa pelo status e pelo `code`, nunca pelo texto.
//
// Valores em centavos inteiros. Recebido (bruto, estornado, líquido) não é
// vendido, e a gaveta só conta dinheiro. Nada aqui reenvia sozinho.
import type { Aprovacao } from "@/lib/conta/autorizacao";

export type TipoDeMovimento = "RECEBIMENTO" | "ESTORNO" | "ENTRADA" | "SANGRIA";
export type OrigemDoMovimento = "VENDA" | "ATENDIMENTO";
export type NivelDaSangria = "DIRETO" | "COM_AUTORIZACAO" | "BLOQUEADO";

export interface TotalPorForma {
  origin: OrigemDoMovimento;
  method: string;
  grossCents: number;
  grossCount: number;
  refundedCents: number;
  refundedCount: number;
}

export interface ResumoDoCaixa {
  openingCents: number;
  grossCents: number;
  grossCount: number;
  refundedCents: number;
  refundedCount: number;
  netCents: number;
  cashReceivedCents: number;
  cashRefundedCents: number;
  entriesCents: number;
  entriesCount: number;
  withdrawalsCents: number;
  withdrawalsCount: number;
  expectedCashCents: number;
  sales: { count: number; totalCents: number; receivableCount: number; receivableCents: number; averageTicketCents: number | null };
  appointments: { grossCents: number; refundedCents: number; count: number };
  byMethod: TotalPorForma[];
}

export interface MovimentoDoCaixa {
  id: string;
  kind: TipoDeMovimento;
  origin: OrigemDoMovimento | null;
  amountCents: number;
  method: string;
  createdAt: string;
  actor: { name: string };
  approvedBy: { name: string } | null;
  note: string | null;
  saleId: string | null;
  appointmentId: string | null;
  tenderedCents: number | null;
  changeCents: number | null;
  refundReason: string | null;
}

export interface Caixa {
  id: string;
  number: number;
  operator: { membershipId: string; name: string };
  status: "ABERTO" | "FECHADO";
  openedAt: string;
  openingCents: number;
  closedAt: string | null;
  closedBy: { name: string } | null;
  closedWithoutCount: boolean;
  countedCents: number | null;
  differenceCents: number | null;
  closingNote: string | null;
  summary: ResumoDoCaixa;
  version: string | null;
  movements: MovimentoDoCaixa[];
  movementsComplete: boolean;
}

export interface MeuCaixa {
  cashControl: boolean;
  abilities: { open: boolean; close: boolean; entry: boolean; withdrawal: NivelDaSangria };
  session: Caixa | null;
  lastClosed: { number: number; closedAt: string } | null;
}

export interface ConferenciaDoCaixa {
  number: number;
  summary: ResumoDoCaixa;
  version: string;
}

export interface ItemDaListaDeCaixas {
  id: string;
  number: number;
  operator: { membershipId: string; name: string };
  status: "ABERTO" | "FECHADO";
  openedAt: string;
  closedAt: string | null;
  closedWithoutCount: boolean;
  netCents: number;
  expectedCashCents: number;
  differenceCents: number | null;
}

export interface ListaDeCaixas {
  cashControl: boolean;
  activationReleased: boolean;
  sessions: ItemDaListaDeCaixas[];
  complete: boolean;
  operators: { membershipId: string; name: string }[];
}

export interface EstadoDoControle {
  enabled: boolean;
  enabledAt: string | null;
  enabledBy: { name: string } | null;
  activationReleased: boolean;
  addonContracted: boolean;
  /** Caixa obrigatório no PDV (chave ligada e adicional Vendas). Ausente numa API anterior. */
  pdvCashRequired?: boolean;
  openSessions: { id: string; number: number; operator: { name: string } }[];
}

export interface PessoaDaAtivacao {
  membershipId: string;
  name: string;
  accessModel: string;
  status: string;
  receives: {
    salesReceive: boolean;
    salesRefund: "DIRETO" | "COM_AUTORIZACAO" | null;
    appointmentsReceive: boolean;
    appointmentsRefund: "DIRETO" | "COM_AUTORIZACAO" | null;
  };
  current: { granted: string[]; approval: string[] };
  version: string;
}

export interface PreviaDaAtivacao {
  activationReleased: boolean;
  people: PessoaDaAtivacao[];
  version: string;
}

export type EscolhaDaAtivacao =
  | { membershipId: string; choice: "CAIXA"; close: boolean; entry: boolean; withdrawal: NivelDaSangria }
  | { membershipId: string; choice: "SEM_CAIXA" };

// ------------------------------------------------------------ formas

const objeto = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const numero = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const texto = (v: unknown): v is string => typeof v === "string";
const textoOuNulo = (v: unknown) => v === null || texto(v);
const numeroOuNulo = (v: unknown) => v === null || numero(v);
const nome = (v: unknown) => objeto(v) && texto(v.name);

function ehResumo(v: unknown): v is ResumoDoCaixa {
  if (!objeto(v) || !objeto(v.sales) || !objeto(v.appointments) || !Array.isArray(v.byMethod)) return false;
  return (
    ["openingCents", "grossCents", "refundedCents", "netCents", "cashReceivedCents", "cashRefundedCents", "entriesCents", "withdrawalsCents", "expectedCashCents"].every(
      (k) => numero(v[k]),
    ) &&
    numero(v.sales.count) &&
    numero(v.sales.totalCents) &&
    numeroOuNulo(v.sales.averageTicketCents) &&
    v.byMethod.every((t: unknown) => objeto(t) && texto(t.origin) && texto(t.method) && numero(t.grossCents) && numero(t.refundedCents))
  );
}

export function ehMovimento(v: unknown): v is MovimentoDoCaixa {
  return (
    objeto(v) &&
    texto(v.id) &&
    texto(v.kind) &&
    numero(v.amountCents) &&
    texto(v.method) &&
    texto(v.createdAt) &&
    nome(v.actor) &&
    (v.approvedBy === null || nome(v.approvedBy)) &&
    textoOuNulo(v.note) &&
    numeroOuNulo(v.tenderedCents) &&
    numeroOuNulo(v.changeCents)
  );
}

export function ehCaixa(v: unknown): v is Caixa {
  return (
    objeto(v) &&
    texto(v.id) &&
    numero(v.number) &&
    objeto(v.operator) &&
    texto(v.operator.name) &&
    (v.status === "ABERTO" || v.status === "FECHADO") &&
    texto(v.openedAt) &&
    numero(v.openingCents) &&
    numeroOuNulo(v.countedCents) &&
    numeroOuNulo(v.differenceCents) &&
    ehResumo(v.summary) &&
    textoOuNulo(v.version) &&
    Array.isArray(v.movements) &&
    v.movements.every(ehMovimento)
  );
}

export function ehMeuCaixa(v: unknown): v is MeuCaixa {
  return (
    objeto(v) &&
    typeof v.cashControl === "boolean" &&
    objeto(v.abilities) &&
    typeof v.abilities.open === "boolean" &&
    typeof v.abilities.close === "boolean" &&
    typeof v.abilities.entry === "boolean" &&
    texto(v.abilities.withdrawal) &&
    (v.session === null || ehCaixa(v.session)) &&
    (v.lastClosed === null || (objeto(v.lastClosed) && numero(v.lastClosed.number) && texto(v.lastClosed.closedAt)))
  );
}

export function ehConferencia(v: unknown): v is ConferenciaDoCaixa {
  return objeto(v) && numero(v.number) && ehResumo(v.summary) && texto(v.version);
}

export function ehListaDeCaixas(v: unknown): v is ListaDeCaixas {
  return (
    objeto(v) &&
    typeof v.cashControl === "boolean" &&
    Array.isArray(v.sessions) &&
    v.sessions.every(
      (s: unknown) => objeto(s) && texto(s.id) && numero(s.number) && objeto(s.operator) && texto(s.operator.name) && texto(s.status) && numero(s.netCents),
    ) &&
    Array.isArray(v.operators)
  );
}

export function ehDetalheDoCaixa(v: unknown): v is { session: Caixa } {
  return objeto(v) && ehCaixa(v.session);
}

export function ehEstadoDoControle(v: unknown): v is EstadoDoControle {
  return (
    objeto(v) &&
    typeof v.enabled === "boolean" &&
    typeof v.activationReleased === "boolean" &&
    Array.isArray(v.openSessions) &&
    (v.pdvCashRequired === undefined || typeof v.pdvCashRequired === "boolean")
  );
}

export function ehPreviaDaAtivacao(v: unknown): v is PreviaDaAtivacao {
  return (
    objeto(v) &&
    texto(v.version) &&
    Array.isArray(v.people) &&
    v.people.every((p: unknown) => objeto(p) && texto(p.membershipId) && texto(p.name) && objeto(p.receives) && objeto(p.current))
  );
}

export function ehCaixaAberto(v: unknown): v is { created: boolean; session: Caixa } {
  return objeto(v) && typeof v.created === "boolean" && ehCaixa(v.session);
}

export function ehMovimentoGravado(v: unknown): v is { created: boolean; movement: MovimentoDoCaixa } {
  return objeto(v) && typeof v.created === "boolean" && ehMovimento(v.movement);
}

export function ehFechamento(v: unknown): v is { created: boolean; closed: { number: number; closedAt: string }; session: Caixa | null } {
  return objeto(v) && typeof v.created === "boolean" && objeto(v.closed) && numero(v.closed.number) && (v.session === null || ehCaixa(v.session));
}

// ------------------------------------------------------------ caminhos

const id = encodeURIComponent;
export const caminhoCaixas = (tenantId: string) => `/tenants/${id(tenantId)}/cash-sessions`;
export const caminhoMeuCaixa = (tenantId: string) => `${caminhoCaixas(tenantId)}/current`;
export const caminhoConferencia = (tenantId: string) => `${caminhoMeuCaixa(tenantId)}/closing`;
export const caminhoMovimento = (tenantId: string) => `${caminhoMeuCaixa(tenantId)}/movements`;
export const caminhoFecharMeuCaixa = (tenantId: string) => `${caminhoMeuCaixa(tenantId)}/close`;
export const caminhoDoCaixa = (tenantId: string, sessionId: string) => `${caminhoCaixas(tenantId)}/${id(sessionId)}`;
export const caminhoEncerrarCaixa = (tenantId: string, sessionId: string) => `${caminhoDoCaixa(tenantId, sessionId)}/close`;
export const caminhoControle = (tenantId: string) => `/tenants/${id(tenantId)}/cash-control`;
export const caminhoPreviaDaAtivacao = (tenantId: string) => `${caminhoControle(tenantId)}/activation-preview`;
export const caminhoAtivar = (tenantId: string) => `${caminhoControle(tenantId)}/activate`;
export const caminhoDesativar = (tenantId: string) => `${caminhoControle(tenantId)}/deactivate`;

export function caminhoListaDeCaixas(
  tenantId: string,
  filtro: { status?: "ALL" | "OPEN" | "CLOSED"; membershipId?: string | null; from?: string | null; to?: string | null },
): string {
  const p = new URLSearchParams();
  p.set("status", filtro.status ?? "ALL");
  if (filtro.membershipId) p.set("membershipId", filtro.membershipId);
  if (filtro.from) p.set("from", filtro.from);
  if (filtro.to) p.set("to", filtro.to);
  return `${caminhoCaixas(tenantId)}?${p.toString()}`;
}

// ------------------------------------------------------------ corpos

export interface CorpoDaAbertura {
  requestKey: string;
  openingCents: number;
}

export interface CorpoDoMovimento {
  requestKey: string;
  kind: "ENTRADA" | "SANGRIA";
  amountCents: number;
  note?: string;
  approval?: Aprovacao;
}

export interface CorpoDoFechamento {
  requestKey: string;
  expectedVersion: string;
  countedCents: number | null;
  withoutCount?: boolean;
  note?: string;
}
