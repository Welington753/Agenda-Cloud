// Cliente das rotas PÚBLICAS do agendamento online — espelha
// backend/src/public-booking/public-booking.controller.ts. Sem sessão: o
// estabelecimento vem do slug.
//
// O ENVIO distingue com cuidado o que se sabe do resultado:
// - 201/200: o pedido está gravado (200 = era o MESMO envio, repetido);
// - 4xx com mensagem: o servidor respondeu e RECUSOU — nada foi gravado;
// - sem resposta, 5xx ou resposta ilegível: `incerto`. O pedido PODE ter
//   sido gravado. A tela nunca afirma que não foi, e nunca reenvia sozinha:
//   quem decide "verificar o envio" é a pessoa, com a MESMA chave, e o
//   servidor devolve o pedido já gravado em vez de criar outro.
import { apiRequest, mensagemDoBackend } from "./http-client";

export interface PaginaPublica {
  establishment: { name: string; slug: string; timezone: string };
  services: {
    id: string;
    name: string;
    description: string;
    durationMinutes: number;
    priceCents: number | null;
    priceVisible: boolean;
  }[];
  professionals: { id: string; name: string; initials: string; serviceIds: string[] }[];
  /** `false` só para estabelecimento de teste: a página funciona, mas fica
   * fora da busca. Ausente numa API anterior (indexável, como antes). */
  indexable?: boolean;
}

export interface HorariosPublicos {
  date: string;
  timezone: string;
  slots: { startAt: string; localStart: string; offsetLabel: string }[];
  emptyReason: string | null;
}

export interface ReciboPedido {
  status: "PENDING" | "CONFIRMED" | "CANCELED" | "IN_PROGRESS" | "COMPLETED" | "NO_SHOW";
  startAt: string;
  localDate: string;
  localStart: string;
  timezone: string;
  serviceName: string;
  /** Os serviços pedidos, com os valores congelados na reserva. Ausentes
   * numa API anterior. */
  services?: { name: string; durationMinutes: number; priceCents: number | null; priceVisible: boolean }[];
  totalDurationMinutes?: number;
  /** `null` quando algum serviço não mostra preço ou é sob consulta. */
  totalPriceCents?: number | null;
  professionalName: string;
  establishmentName: string;
  replayed: boolean;
}

export interface DadosPedidoPublico {
  /** Um ou mais serviços do MESMO profissional, na ordem do atendimento. */
  serviceIds: string[];
  professionalId: string;
  startAt: string;
  name: string;
  whatsapp: string;
  idempotencyKey: string;
  /** Só vai no corpo quando a pessoa marcou a caixa (ver `corpoDoPedidoPublico`). */
  aceitaWhatsapp?: boolean;
}

/** Corpo enviado: `aceitaWhatsapp` só aparece quando é `true`. Sem a caixa
 * marcada, o pedido é idêntico ao de antes (mesma impressão na API). */
export function corpoDoPedidoPublico(dados: DadosPedidoPublico): DadosPedidoPublico {
  const { aceitaWhatsapp, ...resto } = dados;
  return aceitaWhatsapp === true ? { ...resto, aceitaWhatsapp: true } : resto;
}

export type FalhaPublica =
  /** 404: página inexistente, desligada ou estabelecimento inativo. */
  | { tipo: "nao_encontrada" }
  /** 400: opção indisponível ou dado recusado. */
  | { tipo: "recusado"; mensagem: string | null }
  /** 409: horário ocupado, ou chave de envio usada com outros dados. */
  | { tipo: "conflito"; mensagem: string | null }
  /** 429: limite de tentativas. */
  | { tipo: "limite"; mensagem: string | null }
  /** Leitura: a API não respondeu (rede, hospedagem acordando). Só esta
   * falha é repetida sozinha (ver leitura-com-recuperacao.ts). */
  | { tipo: "falha_comunicacao" }
  /** Leitura: a API respondeu com erro inesperado ou resposta ilegível.
   * Repetir sozinho não resolve. */
  | { tipo: "indisponivel" }
  /** Envio: não dá para saber se foi gravado. */
  | { tipo: "incerto" };

export type ResultadoPublico<T> = { ok: true; dados: T } | { ok: false; falha: FalhaPublica };

function falhaHttp(status: number, data: unknown): FalhaPublica | null {
  if (status === 404) return { tipo: "nao_encontrada" };
  if (status === 400) return { tipo: "recusado", mensagem: mensagemDoBackend(data) };
  if (status === 409) return { tipo: "conflito", mensagem: mensagemDoBackend(data) };
  if (status === 429) return { tipo: "limite", mensagem: mensagemDoBackend(data) };
  return null;
}

const base = (slug: string) => `/public/${encodeURIComponent(slug)}`;

function ehPagina(v: unknown): v is PaginaPublica {
  if (typeof v !== "object" || v === null) return false;
  const p = v as Record<string, unknown>;
  const e = p.establishment as Record<string, unknown> | undefined;
  return (
    typeof e?.name === "string" &&
    typeof e?.timezone === "string" &&
    Array.isArray(p.services) &&
    Array.isArray(p.professionals) &&
    (p.indexable === undefined || typeof p.indexable === "boolean")
  );
}

function ehHorarios(v: unknown): v is HorariosPublicos {
  if (typeof v !== "object" || v === null) return false;
  const h = v as Record<string, unknown>;
  return (
    typeof h.date === "string" &&
    typeof h.timezone === "string" &&
    Array.isArray(h.slots) &&
    h.slots.every(
      (s) =>
        typeof s === "object" &&
        s !== null &&
        typeof (s as Record<string, unknown>).startAt === "string" &&
        typeof (s as Record<string, unknown>).localStart === "string",
    )
  );
}

function ehRecibo(v: unknown): v is ReciboPedido {
  if (typeof v !== "object" || v === null) return false;
  const r = v as Record<string, unknown>;
  return (
    typeof r.status === "string" &&
    typeof r.localDate === "string" &&
    typeof r.localStart === "string" &&
    typeof r.establishmentName === "string" &&
    typeof r.replayed === "boolean"
  );
}

/** Página pública do corpo de `GET /public/:slug`, ou `null` se a forma não
 * confere. Também usada pela leitura no servidor (metadados e 404 da página,
 * ver lib/agendamento-publico/pagina-no-servidor.ts). */
export function paginaDoCorpo(corpo: unknown): PaginaPublica | null {
  const perfil = (corpo as { profile?: unknown } | null)?.profile;
  return ehPagina(perfil) ? perfil : null;
}

export async function obterPaginaPublica(
  slug: string,
  signal?: AbortSignal,
): Promise<ResultadoPublico<PaginaPublica>> {
  const r = await apiRequest<unknown>(base(slug), { signal });
  if (r.kind === "network-error") return { ok: false, falha: { tipo: "falha_comunicacao" } };
  if (r.kind === "http-error") {
    return { ok: false, falha: falhaHttp(r.status, r.data) ?? { tipo: "indisponivel" } };
  }
  const pagina = paginaDoCorpo(r.data);
  if (pagina === null) return { ok: false, falha: { tipo: "indisponivel" } };
  return { ok: true, dados: pagina };
}

export async function consultarHorariosPublicos(
  slug: string,
  consulta: { serviceIds: readonly string[]; professionalId: string; date: string },
  signal?: AbortSignal,
): Promise<ResultadoPublico<HorariosPublicos>> {
  // Um serviço: `serviceId` (o contrato de sempre); vários: `serviceIds=a,b`.
  const servicos: Record<string, string> =
    consulta.serviceIds.length === 1
      ? { serviceId: consulta.serviceIds[0] }
      : { serviceIds: consulta.serviceIds.join(",") };
  const q = new URLSearchParams({ ...servicos, professionalId: consulta.professionalId, date: consulta.date }).toString();
  const r = await apiRequest<unknown>(`${base(slug)}/availability?${q}`, { signal });
  if (r.kind === "network-error") return { ok: false, falha: { tipo: "falha_comunicacao" } };
  if (r.kind === "http-error") {
    return { ok: false, falha: falhaHttp(r.status, r.data) ?? { tipo: "indisponivel" } };
  }
  const corpo = r.data as { availability?: unknown };
  if (!ehHorarios(corpo?.availability)) return { ok: false, falha: { tipo: "indisponivel" } };
  return { ok: true, dados: corpo.availability };
}

export async function enviarPedidoPublico(
  slug: string,
  dados: DadosPedidoPublico,
): Promise<ResultadoPublico<ReciboPedido>> {
  const r = await apiRequest<unknown>(`${base(slug)}/booking-requests`, {
    method: "POST",
    body: corpoDoPedidoPublico(dados),
  });
  if (r.kind === "network-error") return { ok: false, falha: { tipo: "incerto" } };
  if (r.kind === "http-error") {
    return { ok: false, falha: falhaHttp(r.status, r.data) ?? { tipo: "incerto" } };
  }
  const corpo = r.data as { request?: unknown };
  // Resposta 2xx ilegível: o servidor aceitou algo, mas não sabemos o quê.
  if (!ehRecibo(corpo?.request)) return { ok: false, falha: { tipo: "incerto" } };
  return { ok: true, dados: corpo.request };
}
