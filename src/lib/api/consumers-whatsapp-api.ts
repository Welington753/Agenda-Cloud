// Preferência de mensagens automáticas pelo WhatsApp na ficha do cliente:
// ler e registrar. Espelha `WhatsappConsentView` e o corpo de
// backend/src/consumers/consumer-whatsapp-consent.dto.ts. As falhas são as de
// consumers-api.ts (`FalhaClientesReal`), classificadas pelo `code`.
import { caminhoDoCliente, chamar } from "./consumers-api";
import { inteiro, objeto, texto, textoOuNulo, type RetiradaDoWhatsapp } from "./consumers-formatos";

export type { RetiradaDoWhatsapp };

/** Situação da preferência do número do cadastro neste estabelecimento. */
export type SituacaoDoWhatsapp = "AUTORIZADO" | "RETIRADO" | "SEM_REGISTRO" | "SEM_TELEFONE";
export type CanalDoAceite = "PRESENCIAL" | "TELEFONE" | "MENSAGEM";

export interface EventoDoWhatsapp {
  id: string;
  tipo: "OPT_IN" | "OPT_OUT";
  /** Código da origem (ex.: `AGENDAMENTO_PUBLICO`); rótulo na tela. */
  origem: string;
  em: string;
  registradoPor: string | null;
}

/** Espelha `WhatsappConsentView` (consumer-whatsapp-consent.service.ts). Nunca traz telefone. */
export interface ConsentimentoDoWhatsapp {
  situacao: SituacaoDoWhatsapp;
  atual: EventoDoWhatsapp | null;
  cadastrosComOMesmoNumero: number;
  historico: EventoDoWhatsapp[];
  totalNoHistorico: number;
  updatedAt: string;
  /** Enquanto `false`, nenhuma tela promete envio. */
  envioAutomaticoAtivo: boolean;
  /** Fuso do estabelecimento (IANA): datas e horas dos eventos são mostradas nele. */
  fusoHorario: string;
  gravado?: boolean;
}

export type RegistroDoWhatsapp =
  | {
      tipo: "OPT_IN";
      canal: CanalDoAceite;
      declaracao: true;
      expectedUpdatedAt: string;
      retomada?: { idDaRetirada: string; declaracao: true };
    }
  | { tipo: "OPT_OUT"; declaracao: true; expectedUpdatedAt: string };

const SITUACOES: readonly string[] = ["AUTORIZADO", "RETIRADO", "SEM_REGISTRO", "SEM_TELEFONE"];

function ehEventoDoWhatsapp(v: unknown): v is EventoDoWhatsapp {
  return (
    objeto(v) &&
    texto(v.id) &&
    (v.tipo === "OPT_IN" || v.tipo === "OPT_OUT") &&
    texto(v.origem) &&
    texto(v.em) &&
    textoOuNulo(v.registradoPor)
  );
}

export function ehConsentimentoDoWhatsapp(v: unknown): v is ConsentimentoDoWhatsapp {
  return (
    objeto(v) &&
    texto(v.situacao) &&
    SITUACOES.includes(v.situacao) &&
    (v.atual === null || ehEventoDoWhatsapp(v.atual)) &&
    inteiro(v.cadastrosComOMesmoNumero) &&
    Array.isArray(v.historico) &&
    v.historico.every(ehEventoDoWhatsapp) &&
    inteiro(v.totalNoHistorico) &&
    texto(v.updatedAt) &&
    typeof v.envioAutomaticoAtivo === "boolean" &&
    texto(v.fusoHorario) &&
    (v.gravado === undefined || typeof v.gravado === "boolean")
  );
}

/** Lida ao abrir a ficha e depois de cada registro; nunca em segundo plano. */
export function lerConsentimentoDoWhatsapp(tenantId: string, id: string, signal?: AbortSignal) {
  return chamar(`${caminhoDoCliente(tenantId, id)}/whatsapp-consent`, { method: "GET", signal }, ehConsentimentoDoWhatsapp);
}

/** Sem `signal` e nunca reenviado sozinho: repetir pela pessoa é seguro (o
 * servidor devolve a situação sem gravar de novo). */
export function registrarConsentimentoDoWhatsapp(tenantId: string, id: string, dados: RegistroDoWhatsapp) {
  return chamar(`${caminhoDoCliente(tenantId, id)}/whatsapp-consent`, { method: "POST", body: dados }, ehConsentimentoDoWhatsapp);
}
