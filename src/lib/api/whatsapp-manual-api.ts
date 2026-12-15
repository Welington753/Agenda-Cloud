// Central de mensagens da Agenda: envio MANUAL pelo WhatsApp do funcionário
// (etapa 3, docs/plans/whatsapp-semiautomatico-etapa-3.md). Espelha
// backend/src/notifications/manual-whatsapp.service.ts.
//
// Nada aqui envia mensagem: `abrir` só reserva a mensagem para quem pede e
// devolve o telefone atual, com que a tela monta o link oficial `wa.me`.
// Nenhuma chamada é feita em segundo plano nem repetida sozinha.
import { apiRequest, mensagemDoBackend } from "./http-client";

export type TipoDaMensagem = "CONFIRMATION" | "REMINDER_DAY_BEFORE" | "REMINDER_2H";
export type GrupoDaMensagem = "PENDENTES" | "PROXIMAS" | "ENVIADAS" | "VENCIDAS";
export type TipoDoAlerta = "SEM_CONFIRMACAO" | "DECLARADA_FORA_DA_RESERVA" | "NUMERO_ANTERIOR";

export interface ReservaDaMensagem {
  por: string;
  desde: string;
  expiraEm: string;
  /** Só quando a reserva é de quem pediu a lista. */
  tentativaId: string | null;
  minha: boolean;
}

export interface AlertaDaMensagem {
  tipo: TipoDoAlerta;
  por: string;
  em: string;
}

export interface MensagemDaCentral {
  id: string;
  tipo: TipoDaMensagem;
  grupo: GrupoDaMensagem;
  cliente: string;
  inicio: string;
  programadaPara: string;
  prazo: string;
  reserva: ReservaDaMensagem | null;
  alerta: AlertaDaMensagem | null;
  declarada: { por: string; em: string } | null;
}

export interface MinhaAbertura {
  tentativaId: string;
  tarefaId: string;
  tipo: TipoDaMensagem;
  cliente: string;
  inicio: string;
  abertaEm: string;
  expiraEm: string;
  vigente: boolean;
}

export interface CentralDeMensagens {
  /** Relógio do servidor no momento da leitura. */
  agora: string;
  fusoHorario: string | null;
  pendentes: MensagemDaCentral[];
  proximas: MensagemDaCentral[];
  enviadas: MensagemDaCentral[];
  vencidas: MensagemDaCentral[];
  minhasAberturas: MinhaAbertura[];
}

export interface AberturaDaMensagem {
  tentativaId: string;
  expiraEm: string;
  telefone: string;
  tipo: TipoDaMensagem;
  cliente: string;
  estabelecimento: string;
  inicio: string;
  fusoHorario: string;
  /** Relógio do servidor nesta conferência: decide "hoje" e "amanhã" no texto. */
  conferidoEm: string;
  substituida: string | null;
}

export interface RespostaDaDeclaracao {
  situacao: "ENVIADA" | "FORA_DA_RESERVA" | "JA_RESPONDIDA";
  desfecho: "DECLARED_SENT" | "RELEASED" | "LATE_DECLARED_SENT" | "SENT_TO_PREVIOUS_PHONE";
}

/** Recusas que a tela distingue pelo `code` (409). */
export type CodigoDaRecusa =
  | "TAREFA_INVALIDADA"
  | "JA_ENVIADA"
  | "AUTORIZACAO_RETIRADA"
  | "SEM_AUTORIZACAO"
  | "SEM_TELEFONE"
  | "FORA_DO_PRAZO"
  | "AINDA_NAO_E_HORA"
  | "EM_ENVIO_POR_OUTRA_PESSOA"
  | "EM_ENVIO_POR_VOCE"
  | "ABERTA_ANTES_SEM_CONFIRMACAO"
  | "TELEFONE_ALTERADO"
  | "ABERTURA_ENCERRADA"
  | "OUTRA_DECLARACAO_DE_ENVIO";

const CODIGOS: readonly string[] = [
  "ABERTURA_ENCERRADA",
  "OUTRA_DECLARACAO_DE_ENVIO",
  "TAREFA_INVALIDADA",
  "JA_ENVIADA",
  "AUTORIZACAO_RETIRADA",
  "SEM_AUTORIZACAO",
  "SEM_TELEFONE",
  "FORA_DO_PRAZO",
  "AINDA_NAO_E_HORA",
  "EM_ENVIO_POR_OUTRA_PESSOA",
  "EM_ENVIO_POR_VOCE",
  "ABERTA_ANTES_SEM_CONFIRMACAO",
  "TELEFONE_ALTERADO",
];

export interface RecusaDaCentral {
  code: CodigoDaRecusa;
  mensagem: string | null;
  /** Quem está com a mensagem (`EM_ENVIO_POR_OUTRA_PESSOA`). */
  por: string | null;
  desde: string | null;
  /** A própria tentativa ainda aberta (`EM_ENVIO_POR_VOCE`). */
  tentativaId: string | null;
  alerta: AlertaDaMensagem | null;
  /** A declaração ficou registrada na tentativa, mesmo recusada. */
  registrada: boolean;
}

export type FalhaDaCentral =
  | { tipo: "nao_autenticado" }
  | { tipo: "sem_acesso" }
  | { tipo: "sem_permissao" }
  | { tipo: "recusa"; recusa: RecusaDaCentral }
  | { tipo: "conflito"; mensagem: string | null }
  | { tipo: "dados_invalidos"; mensagem: string | null }
  | { tipo: "falha_comunicacao" }
  | { tipo: "indisponivel" };

export type ResultadoDaCentral<T> = { ok: true; dados: T } | { ok: false; falha: FalhaDaCentral };

const objeto = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const texto = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const textoOuNulo = (v: unknown): v is string | null => v === null || typeof v === "string";
const TIPOS: readonly string[] = ["CONFIRMATION", "REMINDER_DAY_BEFORE", "REMINDER_2H"];
const GRUPOS: readonly string[] = ["PENDENTES", "PROXIMAS", "ENVIADAS", "VENCIDAS"];
const ALERTAS: readonly string[] = ["SEM_CONFIRMACAO", "DECLARADA_FORA_DA_RESERVA", "NUMERO_ANTERIOR"];

function ehAlerta(v: unknown): v is AlertaDaMensagem {
  return objeto(v) && texto(v.tipo) && ALERTAS.includes(v.tipo) && texto(v.por) && texto(v.em);
}

function ehReserva(v: unknown): v is ReservaDaMensagem {
  return (
    objeto(v) &&
    texto(v.por) &&
    texto(v.desde) &&
    texto(v.expiraEm) &&
    textoOuNulo(v.tentativaId) &&
    typeof v.minha === "boolean"
  );
}

function ehMensagem(v: unknown): v is MensagemDaCentral {
  return (
    objeto(v) &&
    texto(v.id) &&
    texto(v.tipo) &&
    TIPOS.includes(v.tipo) &&
    texto(v.grupo) &&
    GRUPOS.includes(v.grupo) &&
    typeof v.cliente === "string" &&
    texto(v.inicio) &&
    texto(v.programadaPara) &&
    texto(v.prazo) &&
    (v.reserva === null || ehReserva(v.reserva)) &&
    (v.alerta === null || ehAlerta(v.alerta)) &&
    (v.declarada === null || (objeto(v.declarada) && texto(v.declarada.por) && texto(v.declarada.em)))
  );
}

function ehMinhaAbertura(v: unknown): v is MinhaAbertura {
  return (
    objeto(v) &&
    texto(v.tentativaId) &&
    texto(v.tarefaId) &&
    texto(v.tipo) &&
    TIPOS.includes(v.tipo) &&
    typeof v.cliente === "string" &&
    texto(v.inicio) &&
    texto(v.abertaEm) &&
    texto(v.expiraEm) &&
    typeof v.vigente === "boolean"
  );
}

export function ehCentralDeMensagens(v: unknown): v is CentralDeMensagens {
  const lista = (x: unknown) => Array.isArray(x) && x.every(ehMensagem);
  return (
    objeto(v) &&
    texto(v.agora) &&
    textoOuNulo(v.fusoHorario) &&
    lista(v.pendentes) &&
    lista(v.proximas) &&
    lista(v.enviadas) &&
    lista(v.vencidas) &&
    Array.isArray(v.minhasAberturas) &&
    v.minhasAberturas.every(ehMinhaAbertura)
  );
}

export function ehAbertura(v: unknown): v is AberturaDaMensagem {
  return (
    objeto(v) &&
    texto(v.tentativaId) &&
    texto(v.expiraEm) &&
    texto(v.telefone) &&
    texto(v.tipo) &&
    TIPOS.includes(v.tipo) &&
    typeof v.cliente === "string" &&
    typeof v.estabelecimento === "string" &&
    texto(v.inicio) &&
    texto(v.fusoHorario) &&
    texto(v.conferidoEm) &&
    textoOuNulo(v.substituida)
  );
}

function ehDeclaracao(v: unknown): v is RespostaDaDeclaracao {
  return (
    objeto(v) &&
    (v.situacao === "ENVIADA" || v.situacao === "FORA_DA_RESERVA" || v.situacao === "JA_RESPONDIDA") &&
    texto(v.desfecho)
  );
}

function ehLiberacao(v: unknown): v is { liberada: boolean } {
  return objeto(v) && typeof v.liberada === "boolean";
}

/** Falha pelo status; o 409 com `code` conhecido vira recusa com os dados que a tela mostra. */
export function falhaDaCentral(status: number, corpo: unknown): FalhaDaCentral {
  const mensagem = mensagemDoBackend(corpo);
  if (status === 401) return { tipo: "nao_autenticado" };
  if (status === 403) return { tipo: "sem_permissao" };
  if (status === 404) return { tipo: "sem_acesso" };
  if (status === 400) return { tipo: "dados_invalidos", mensagem };
  if (status === 409) {
    const c = objeto(corpo) ? corpo : {};
    if (texto(c.code) && CODIGOS.includes(c.code)) {
      return {
        tipo: "recusa",
        recusa: {
          code: c.code as CodigoDaRecusa,
          mensagem,
          por: texto(c.por) ? c.por : null,
          desde: texto(c.desde) ? c.desde : null,
          tentativaId: texto(c.tentativaId) ? c.tentativaId : null,
          alerta: ehAlerta(c.alerta) ? c.alerta : null,
          registrada: c.registrada === true,
        },
      };
    }
    return { tipo: "conflito", mensagem };
  }
  return { tipo: "indisponivel" };
}

async function chamar<T>(
  caminho: string,
  init: Parameters<typeof apiRequest>[1],
  valida: (corpo: unknown) => corpo is T,
): Promise<ResultadoDaCentral<T>> {
  const resultado = await apiRequest<unknown>(caminho, init);
  if (resultado.kind === "network-error") return { ok: false, falha: { tipo: "falha_comunicacao" } };
  if (resultado.kind === "http-error") return { ok: false, falha: falhaDaCentral(resultado.status, resultado.data) };
  return valida(resultado.data) ? { ok: true, dados: resultado.data } : { ok: false, falha: { tipo: "indisponivel" } };
}

const base = (tenantId: string) => `/tenants/${encodeURIComponent(tenantId)}/whatsapp-manual`;
const daMensagem = (tenantId: string, id: string) => `${base(tenantId)}/${encodeURIComponent(id)}`;

/** Lida ao abrir a central, ao voltar à tela ou pelo botão Atualizar. */
export function lerCentralDeMensagens(tenantId: string, signal?: AbortSignal) {
  return chamar(base(tenantId), { method: "GET", signal }, ehCentralDeMensagens);
}

export interface OpcoesDaAbertura {
  /** Substituir a PRÓPRIA tentativa ainda ativa por uma nova. A tela usa
   * `reabrirMensagem` (mesma tentativa, sem renovar o prazo); fica para
   * compatibilidade da rota. */
  substituirTentativa?: string;
  /** Ciente de que a mensagem foi aberta antes sem confirmação. */
  cienteDaAberturaAnterior?: true;
}

export function abrirMensagem(tenantId: string, id: string, opcoes: OpcoesDaAbertura = {}) {
  return chamar(`${daMensagem(tenantId, id)}/abrir`, { method: "POST", body: opcoes }, ehAbertura);
}

/**
 * "Reabrir WhatsApp": a MESMA tentativa, conferida de novo no servidor
 * (permissão, tentativa vigente, outra declaração, reserva, autorização e
 * telefone). Não renova o prazo. O link nunca é reaproveitado sem passar aqui.
 */
export function reabrirMensagem(tenantId: string, id: string, tentativaId: string) {
  return chamar(`${daMensagem(tenantId, id)}/reabrir`, { method: "POST", body: { tentativaId } }, ehAbertura);
}

/** "Sim, enviei": sempre com a tentativa que esta tela abriu. */
export function declararEnvio(tenantId: string, id: string, tentativaId: string) {
  return chamar(`${daMensagem(tenantId, id)}/enviada`, { method: "POST", body: { tentativaId } }, ehDeclaracao);
}

/** "Ainda não": devolve a mensagem para a fila. */
export function liberarMensagem(tenantId: string, id: string, tentativaId: string) {
  return chamar(`${daMensagem(tenantId, id)}/liberar`, { method: "POST", body: { tentativaId } }, ehLiberacao);
}
