// Contratos da agenda própria (profissional e gerente com profissional
// ligado), espelhando backend/src/team/my-agenda.service.ts. Reexportados por
// contratos.ts. Validação de forma em cada resposta.

export type AcaoDoFuncionario = "start" | "complete" | "no-show";

export interface AtendimentoProprio {
  id: string;
  startAt: string;
  localDate: string;
  localStart: string;
  localServiceEnd: string;
  durationMinutes: number;
  status: "PENDING" | "CONFIRMED" | "IN_PROGRESS" | "COMPLETED" | "CANCELED" | "NO_SHOW";
  service: { name: string };
  consumer: { name: string };
  actions: AcaoDoFuncionario[];
}

export interface MinhaAgenda {
  professional: { id: string; name: string };
  timezone: string;
  date: string;
  permissions: Record<AcaoDoFuncionario, boolean>;
  appointments: AtendimentoProprio[];
  complete: boolean;
}

/** Calendário do funcionário (GET /tenants/:id/my-agenda/range). */
export interface MinhaAgendaDoPeriodo {
  professional: { id: string; name: string };
  timezone: string;
  from: string;
  to: string;
  appointments: AtendimentoProprio[];
  complete: boolean;
}

const objeto = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const texto = (v: unknown): v is string => typeof v === "string";
const inteiro = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const lista = (v: unknown): v is unknown[] => Array.isArray(v);
const ACOES: readonly AcaoDoFuncionario[] = ["start", "complete", "no-show"];

function ehAtendimento(v: unknown): v is AtendimentoProprio {
  return (
    objeto(v) &&
    [v.id, v.startAt, v.localDate, v.localStart, v.localServiceEnd, v.status].every(texto) &&
    inteiro(v.durationMinutes) &&
    objeto(v.service) &&
    texto(v.service.name) &&
    objeto(v.consumer) &&
    texto(v.consumer.name) &&
    lista(v.actions) &&
    v.actions.every((a) => ACOES.includes(a as AcaoDoFuncionario))
  );
}

export function ehMinhaAgenda(v: unknown): v is MinhaAgenda {
  return (
    objeto(v) &&
    objeto(v.professional) &&
    texto(v.professional.id) &&
    texto(v.professional.name) &&
    texto(v.timezone) &&
    texto(v.date) &&
    objeto(v.permissions) &&
    ACOES.every((a) => typeof (v.permissions as Record<string, unknown>)[a] === "boolean") &&
    lista(v.appointments) &&
    v.appointments.every(ehAtendimento) &&
    typeof v.complete === "boolean"
  );
}

export function ehMinhaAgendaDoPeriodo(v: unknown): v is MinhaAgendaDoPeriodo {
  return (
    objeto(v) &&
    objeto(v.professional) &&
    texto(v.professional.id) &&
    texto(v.professional.name) &&
    texto(v.timezone) &&
    texto(v.from) &&
    texto(v.to) &&
    lista(v.appointments) &&
    v.appointments.every(ehAtendimento) &&
    typeof v.complete === "boolean"
  );
}

export function ehAtendimentoAlterado(v: unknown): v is { appointment: AtendimentoProprio } {
  return objeto(v) && ehAtendimento(v.appointment);
}

export const ROTULO_ACAO: Record<AcaoDoFuncionario, string> = {
  start: "Iniciar atendimento",
  complete: "Concluir atendimento",
  "no-show": "Marcar falta",
};

/** Confirmação de cada ação, com o horário e o cliente da reserva. */
export function perguntaDaAcao(acao: AcaoDoFuncionario, atendimento: AtendimentoProprio): string {
  const quem = `${atendimento.consumer.name}, ${atendimento.localStart}`;
  if (acao === "start") return `Iniciar o atendimento de ${quem}?`;
  if (acao === "complete") return `Concluir o atendimento de ${quem}?`;
  return `Marcar falta de ${quem}? A reserva fica registrada como "Não compareceu".`;
}
