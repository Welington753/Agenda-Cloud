// Provedor da Cloud API oficial do WhatsApp (Meta). Contratos conferidos na
// documentação oficial em 10/12/2026 (ver docs/plans/whatsapp-oficial-etapa-1.md):
//
// - Envio: POST {base}/{versão}/{PHONE_NUMBER_ID}/messages, Bearer, corpo
//   JSON com `type: "template"` e parâmetros NOMEADOS (`parameter_name`).
// - Sucesso: `messages[0].id`. A resposta "only indicates that the API
//   successfully accepted your request — it does not indicate successful
//   delivery": aceita NÃO é entregue. `message_status` só vem em template
//   sob pacing (`accepted`, `held_for_quality_assessment`, `paused`).
// - A Cloud API NÃO documenta chave de idempotência para o envio: este
//   provedor é `idempotente = false`, então resultado incerto nunca é
//   reenviado sozinho.
// - `biz_opaque_callback_data` (até 512 caracteres) volta no webhook de
//   status: leva o id da tarefa, para a reconciliação futura.
// - Erro: `{error: {message, type, code, error_data: {details}, fbtrace_id}}`.
//   A documentação não mapeia HTTP status, e diz que os erros chegam "either
//   synchronously as a Graph API response, asynchronously via Webhook, or
//   sometimes through both methods", sem listar quais. Aqui só se trata a
//   recusa SÍNCRONA (resposta do POST); falha depois de aceita chega pelo
//   webhook (etapa futura) e, até lá, a tarefa fica `SENT`.
//
// Nada daqui vai para log: o resultado leva só códigos (`META_<código>`,
// `HTTP_<status>`, `REDE_<código>`, `TEMPO_ESGOTADO`). Nunca a `message` ou
// os `details` da Meta, o telefone, o texto ou o token. O provedor nunca
// lança: toda falha vira um resultado.
import { PARAMETROS_DO_MODELO } from './notification-messages.js';
import type { ConfiguracaoDoProvedorMeta } from './whatsapp-config.js';
import type { MensagemParaEnviar, ProvedorWhatsapp, ResultadoDoEnvio } from './whatsapp-provider.js';

/** Tamanho de `notification_jobs.provider_message_id`. */
const TAMANHO_MAXIMO_DO_ID = 160;

/**
 * Códigos da página oficial de erros (support/error-codes) com instrução
 * de nova tentativa: "Temporary due to downtime or due to being overloaded"
 * (2), "A service is temporarily unavailable" (131016), "Server is
 * temporarily unavailable" (133004), "Try again" (131000).
 */
export const CODIGOS_TEMPORARIOS: ReadonlySet<number> = new Set([2, 131000, 131016, 133004]);
/** Limite de taxa da conta ou do app — "Try again later or reduce the
 * frequency" (4, 80007, 130429). Continuar o lote só gastaria tentativas. */
export const CODIGOS_DE_LIMITE_DA_CONTA: ReadonlySet<number> = new Set([4, 80007, 130429]);
/** Limite por destinatário (1 mensagem a cada 6 s ao mesmo usuário) — "Wait
 * and retry". Não pausa o lote: os outros destinatários seguem. */
export const CODIGO_DE_LIMITE_DO_DESTINATARIO = 131056;
/**
 * Recusas do DESTINATÁRIO, sem sentido repetir no prazo de um lembrete:
 * 130403 e 131050 ("Do not retry"), 131049 ("wait at least 24 hours before
 * resending"), 131026 (não é WhatsApp, termos não aceitos, versão antiga) e
 * 131021 (remetente e destinatário iguais).
 */
export const CODIGOS_DEFINITIVOS_DO_DESTINATARIO: ReadonlySet<number> = new Set([
  130403, 131021, 131026, 131049, 131050,
]);

/** Erros de rede ANTES de abrir a conexão: comprovadamente não enviado. */
const REDE_ANTES_DE_CONECTAR: ReadonlySet<string> = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN']);

const MOTIVO_POR_STATUS: Readonly<Record<string, string>> = {
  held_for_quality_assessment: 'RETIDA_PELA_META',
  paused: 'PAUSADA_PELA_META',
};

function objeto(valor: unknown): Record<string, unknown> | null {
  return typeof valor === 'object' && valor !== null && !Array.isArray(valor)
    ? (valor as Record<string, unknown>)
    : null;
}

/** Código numérico do corpo de erro da Meta, ou `null` se o corpo não é um
 * erro da Graph API. */
function codigoDeErroDaMeta(corpo: unknown): number | null {
  const erro = objeto(objeto(corpo)?.error);
  const codigo = erro?.code;
  return typeof codigo === 'number' && Number.isSafeInteger(codigo) && codigo >= 0 ? codigo : null;
}

/**
 * Classifica a resposta HTTP já recebida. Pura: `corpo` é o JSON lido (ou
 * `null` quando ilegível ou vazio).
 */
export function classificarRespostaDaMeta(status: number, corpo: unknown): ResultadoDoEnvio {
  if (status >= 200 && status < 300) {
    const mensagem = objeto((objeto(corpo)?.messages as unknown[] | undefined)?.[0]);
    const id = mensagem?.id;
    if (typeof id !== 'string' || id.length === 0 || id.length > TAMANHO_MAXIMO_DO_ID) {
      // Respondeu sucesso sem um id utilizável: pode ter sido aceita.
      return { tipo: 'incerta', erro: 'RESPOSTA_SEM_ID' };
    }
    const statusDaMensagem = mensagem?.message_status;
    if (statusDaMensagem === undefined || statusDaMensagem === 'accepted') {
      return { tipo: 'aceita', idDaMensagem: id };
    }
    return {
      tipo: 'aceita',
      idDaMensagem: id,
      motivo:
        (typeof statusDaMensagem === 'string' ? MOTIVO_POR_STATUS[statusDaMensagem] : undefined) ??
        'STATUS_META_DESCONHECIDO',
    };
  }

  if (status >= 300 && status < 400) {
    // Redirecionamento nunca é seguido (o token não viaja para outro
    // destino): a requisição não foi processada pela Graph API.
    return { tipo: 'interromper', erro: `HTTP_${status}` };
  }

  const codigo = codigoDeErroDaMeta(corpo);
  if (codigo !== null) {
    const erro = `META_${codigo}`;
    if (CODIGOS_DE_LIMITE_DA_CONTA.has(codigo)) {
      return { tipo: 'recusada', definitiva: false, erro, pausarLote: true };
    }
    if (CODIGOS_TEMPORARIOS.has(codigo) || codigo === CODIGO_DE_LIMITE_DO_DESTINATARIO) {
      return { tipo: 'recusada', definitiva: false, erro };
    }
    if (CODIGOS_DEFINITIVOS_DO_DESTINATARIO.has(codigo)) {
      return { tipo: 'recusada', definitiva: true, erro };
    }
    // Conta, token, permissão, template, pagamento — ou código que ninguém
    // classificou: recusa explícita que não é do destinatário.
    return { tipo: 'interromper', erro };
  }

  if (status >= 400 && status < 500) {
    // Recusa explícita sem corpo da Graph API (proxy, URL errada).
    return { tipo: 'interromper', erro: `HTTP_${status}` };
  }
  // 5xx (ou status inesperado) sem corpo de erro da Meta: não dá para saber
  // se a mensagem foi aceita.
  return { tipo: 'incerta', erro: `HTTP_${status}` };
}

/** Código de sistema (ex.: ECONNREFUSED) do erro do `fetch`, procurando nas
 * causas encadeadas. */
function codigoDeRede(erro: unknown, profundidade = 0): string | null {
  const atual = objeto(erro);
  if (!atual || profundidade > 4) return null;
  if (typeof atual.code === 'string') return atual.code;
  const daCausa = codigoDeRede(atual.cause, profundidade + 1);
  if (daCausa) return daCausa;
  const lista = atual.errors;
  return Array.isArray(lista) && lista.length > 0 ? codigoDeRede(lista[0], profundidade + 1) : null;
}

/** Classifica a falha do `fetch` (sem resposta HTTP completa). */
export function classificarFalhaDeRede(erro: unknown): ResultadoDoEnvio {
  const nome = objeto(erro)?.name;
  if (nome === 'TimeoutError' || nome === 'AbortError') return { tipo: 'incerta', erro: 'TEMPO_ESGOTADO' };
  const codigo = codigoDeRede(erro);
  const seguro = codigo && /^[A-Z0-9_]{1,40}$/.test(codigo) ? codigo : 'DESCONHECIDO';
  if (REDE_ANTES_DE_CONECTAR.has(seguro)) return { tipo: 'recusada', definitiva: false, erro: `REDE_${seguro}` };
  // Conexão caiu (ou motivo desconhecido) depois que o pedido pode ter saído.
  return { tipo: 'incerta', erro: `REDE_${seguro}` };
}

export interface DependenciasDoProvedorMeta {
  fetch?: typeof fetch;
}

export class ProvedorWhatsappMeta implements ProvedorWhatsapp {
  readonly idempotente = false;
  private readonly fetch: typeof fetch;

  constructor(
    private readonly configuracao: ConfiguracaoDoProvedorMeta,
    dependencias: DependenciasDoProvedorMeta = {},
  ) {
    this.fetch = dependencias.fetch ?? globalThis.fetch;
  }

  /** Corpo do POST. Exportado para teste. */
  corpoDoEnvio(mensagem: MensagemParaEnviar): Record<string, unknown> {
    return {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: mensagem.para,
      type: 'template',
      template: {
        name: this.configuracao.modelos[mensagem.modelo],
        language: { code: this.configuracao.idioma },
        components: [
          {
            type: 'body',
            parameters: PARAMETROS_DO_MODELO[mensagem.modelo].map((nome) => ({
              type: 'text',
              parameter_name: nome,
              text: mensagem.parametrosNomeados[nome],
            })),
          },
        ],
      },
      biz_opaque_callback_data: mensagem.referencia,
    };
  }

  async enviar(mensagem: MensagemParaEnviar): Promise<ResultadoDoEnvio> {
    const { baseUrl, versao, idDoNumero, token, timeoutMs } = this.configuracao;
    let resposta: Response;
    try {
      resposta = await this.fetch(`${baseUrl}/${versao}/${idDoNumero}/messages`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(this.corpoDoEnvio(mensagem)),
        // Nunca seguir: o token não pode ir para outro destino.
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (erro) {
      return classificarFalhaDeRede(erro);
    }

    let texto: string;
    try {
      texto = await resposta.text();
    } catch (erro) {
      // Cabeçalho chegou, corpo não. Sucesso ou 5xx sem corpo: incerto.
      // Recusa (3xx/4xx): a Graph API não aceitou.
      if (resposta.status >= 300 && resposta.status < 500) {
        return { tipo: 'interromper', erro: `HTTP_${resposta.status}` };
      }
      const falha = classificarFalhaDeRede(erro);
      return { tipo: 'incerta', erro: falha.tipo === 'aceita' ? 'RESPOSTA_ILEGIVEL' : falha.erro };
    }

    let corpo: unknown = null;
    try {
      corpo = texto ? JSON.parse(texto) : null;
    } catch {
      corpo = null;
    }
    return classificarRespostaDaMeta(resposta.status, corpo);
  }
}
