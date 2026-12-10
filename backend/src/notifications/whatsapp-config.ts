// Configuração do comando avulso da fila de notificações
// (executar-fila.ts). Independente do env da API: o comando só precisa do
// banco e do WhatsApp.
//
// Envio DESLIGADO por padrão. `WHATSAPP_SEND_ENABLED` ausente ou "false":
// desligado, e NENHUMA outra variável é lida — nem a do banco. Só "true"
// liga. Qualquer outro valor ("1", "yes", "TRUE", "") é configuração
// inválida: o comando recusa subir em vez de adivinhar.
//
// O provedor simulado NÃO é uma opção daqui: só os testes o instanciam
// (testing/whatsapp-provider-simulado.ts, fora do build de produção).
//
// Erros listam só o NOME do campo, nunca o valor (token, URL do banco).
import { z } from 'zod';
import { postgresUrl } from '../config/env.validation.js';
import type { TipoDeNotificacao } from './notification-policy.js';

/** Base oficial da Graph API. */
export const BASE_DA_GRAPH_API = 'https://graph.facebook.com';
export const TIMEOUT_HTTP_PADRAO_MS = 10_000;
export const TIMEOUT_HTTP_MAXIMO_MS = 20_000;

export interface ConfiguracaoDoProvedorMeta {
  baseUrl: string;
  versao: string;
  idDoNumero: string;
  token: string;
  idioma: string;
  modelos: Record<TipoDeNotificacao, string>;
  timeoutMs: number;
}

export type ConfiguracaoDoWhatsapp =
  | { envio: 'desligado' }
  | { envio: 'ligado'; databaseUrl: string; provedor: ConfiguracaoDoProvedorMeta };

export class ConfiguracaoInvalida extends Error {
  constructor(readonly campos: string[]) {
    super(`Configuração do WhatsApp inválida ou incompleta. Campos com problema: ${campos.join(', ')}.`);
    this.name = 'ConfiguracaoInvalida';
  }
}

/** Só servidor local de teste: `http://127.0.0.1:<porta>` ou
 * `http://localhost:<porta>`, sem caminho. */
function ehBaseLocalDeTeste(valor: string): boolean {
  try {
    const url = new URL(valor);
    return (
      url.protocol === 'http:' &&
      (url.hostname === '127.0.0.1' || url.hostname === 'localhost') &&
      url.origin === valor
    );
  } catch {
    return false;
  }
}

const nomeDeModelo = z.string().regex(/^[a-z0-9_]{1,512}$/);

const camposDoLigado = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: postgresUrl,
  WHATSAPP_GRAPH_API_VERSION: z.string().regex(/^v\d{2}\.0$/),
  WHATSAPP_PHONE_NUMBER_ID: z.string().regex(/^\d{5,30}$/),
  WHATSAPP_ACCESS_TOKEN: z.string().regex(/^\S{20,4096}$/),
  WHATSAPP_TEMPLATE_LANGUAGE: z
    .string()
    .regex(/^[a-z]{2,3}(_[A-Z]{2})?$/)
    .default('pt_BR'),
  WHATSAPP_TEMPLATE_CONFIRMATION: nomeDeModelo,
  WHATSAPP_TEMPLATE_REMINDER_DAY_BEFORE: nomeDeModelo,
  WHATSAPP_TEMPLATE_REMINDER_2H: nomeDeModelo,
  WHATSAPP_HTTP_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(1_000)
    .max(TIMEOUT_HTTP_MAXIMO_MS)
    .default(TIMEOUT_HTTP_PADRAO_MS),
  // Só para o servidor HTTP falso dos testes. Proibida em production.
  WHATSAPP_API_BASE_URL: z.string().optional(),
});

const ligadoSchema = camposDoLigado.superRefine((env, ctx) => {
  if (env.WHATSAPP_API_BASE_URL === undefined) return;
  if (env.NODE_ENV === 'production' || !ehBaseLocalDeTeste(env.WHATSAPP_API_BASE_URL)) {
    ctx.addIssue({ code: 'custom', path: ['WHATSAPP_API_BASE_URL'], message: 'só servidor local de teste' });
  }
});

/** Lê a configuração a partir do ambiente. Lança `ConfiguracaoInvalida`. */
export function lerConfiguracaoDoWhatsapp(env: Record<string, string | undefined>): ConfiguracaoDoWhatsapp {
  const chave = env.WHATSAPP_SEND_ENABLED;
  if (chave === undefined || chave === 'false') return { envio: 'desligado' };
  if (chave !== 'true') throw new ConfiguracaoInvalida(['WHATSAPP_SEND_ENABLED']);

  // Variáveis vazias contam como ausentes (padrões valem; obrigatórias faltam).
  const valores = Object.fromEntries(
    Object.keys(camposDoLigado.shape).map((nome) => [nome, env[nome] === '' ? undefined : env[nome]]),
  );
  const resultado = ligadoSchema.safeParse(valores);
  if (!resultado.success) {
    throw new ConfiguracaoInvalida([...new Set(resultado.error.issues.map((issue) => issue.path.join('.')))]);
  }
  const lido = resultado.data;
  return {
    envio: 'ligado',
    databaseUrl: lido.DATABASE_URL,
    provedor: {
      baseUrl: lido.WHATSAPP_API_BASE_URL ?? BASE_DA_GRAPH_API,
      versao: lido.WHATSAPP_GRAPH_API_VERSION,
      idDoNumero: lido.WHATSAPP_PHONE_NUMBER_ID,
      token: lido.WHATSAPP_ACCESS_TOKEN,
      idioma: lido.WHATSAPP_TEMPLATE_LANGUAGE,
      modelos: {
        CONFIRMATION: lido.WHATSAPP_TEMPLATE_CONFIRMATION,
        REMINDER_DAY_BEFORE: lido.WHATSAPP_TEMPLATE_REMINDER_DAY_BEFORE,
        REMINDER_2H: lido.WHATSAPP_TEMPLATE_REMINDER_2H,
      },
      timeoutMs: lido.WHATSAPP_HTTP_TIMEOUT_MS,
    },
  };
}
