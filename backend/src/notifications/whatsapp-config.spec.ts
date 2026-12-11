import { describe, expect, it } from 'vitest';
import { BASE_DA_GRAPH_API, ConfiguracaoInvalida, lerConfiguracaoDoWhatsapp } from './whatsapp-config.js';

// Valores fictícios.
const TOKEN = 'TOKENFICTICIO0123456789abcdefghij';
const URL_DO_BANCO = 'postgresql://usuario_ficticio:senha_ficticia@127.0.0.1:55999/banco_ficticio';

const LIGADO = {
  WHATSAPP_SEND_ENABLED: 'true',
  DATABASE_URL: URL_DO_BANCO,
  WHATSAPP_GRAPH_API_VERSION: 'v27.0',
  WHATSAPP_PHONE_NUMBER_ID: '123456789012345',
  WHATSAPP_ACCESS_TOKEN: TOKEN,
  WHATSAPP_TEMPLATE_CONFIRMATION: 'confirmacao_agendamento',
  WHATSAPP_TEMPLATE_REMINDER_DAY_BEFORE: 'lembrete_vespera',
  WHATSAPP_TEMPLATE_REMINDER_2H: 'lembrete_2h',
};

function erroDe(env: Record<string, string | undefined>): ConfiguracaoInvalida {
  try {
    lerConfiguracaoDoWhatsapp(env);
  } catch (erro) {
    if (erro instanceof ConfiguracaoInvalida) return erro;
    throw erro;
  }
  throw new Error('esperava configuração inválida');
}

describe('configuração do WhatsApp do comando da fila', () => {
  it('ausente ou "false": desligado, sem ler nenhuma outra variável (nem a do banco)', () => {
    const lidas: string[] = [];
    const espiao = new Proxy({ WHATSAPP_SEND_ENABLED: undefined } as Record<string, string | undefined>, {
      get(alvo, nome: string) {
        lidas.push(nome);
        return alvo[nome];
      },
    });
    expect(lerConfiguracaoDoWhatsapp(espiao)).toEqual({ envio: 'desligado' });
    expect(lidas).toEqual(['WHATSAPP_SEND_ENABLED']);

    lidas.length = 0;
    const desligadoExplicito = new Proxy(
      { WHATSAPP_SEND_ENABLED: 'false', DATABASE_URL: 'lixo' } as Record<string, string | undefined>,
      {
        get(alvo, nome: string) {
          lidas.push(nome);
          return alvo[nome];
        },
      },
    );
    expect(lerConfiguracaoDoWhatsapp(desligadoExplicito)).toEqual({ envio: 'desligado' });
    expect(lidas).toEqual(['WHATSAPP_SEND_ENABLED']);
  });

  it.each(['1', 'yes', 'TRUE', 'True', '', ' true', 'false '])('valor %j é inválido (não liga nem desliga)', (valor) => {
    expect(erroDe({ ...LIGADO, WHATSAPP_SEND_ENABLED: valor }).campos).toEqual(['WHATSAPP_SEND_ENABLED']);
  });

  it('"true" com tudo válido: liga com a base oficial e os padrões', () => {
    const lida = lerConfiguracaoDoWhatsapp(LIGADO);
    expect(lida).toEqual({
      envio: 'ligado',
      databaseUrl: URL_DO_BANCO,
      provedor: {
        baseUrl: BASE_DA_GRAPH_API,
        versao: 'v27.0',
        idDoNumero: '123456789012345',
        token: TOKEN,
        idioma: 'pt_BR',
        modelos: {
          CONFIRMATION: 'confirmacao_agendamento',
          REMINDER_DAY_BEFORE: 'lembrete_vespera',
          REMINDER_2H: 'lembrete_2h',
        },
        timeoutMs: 10_000,
      },
    });
  });

  it('ligado cobra cada campo obrigatório', () => {
    const obrigatorios = [
      'DATABASE_URL',
      'WHATSAPP_GRAPH_API_VERSION',
      'WHATSAPP_PHONE_NUMBER_ID',
      'WHATSAPP_ACCESS_TOKEN',
      'WHATSAPP_TEMPLATE_CONFIRMATION',
      'WHATSAPP_TEMPLATE_REMINDER_DAY_BEFORE',
      'WHATSAPP_TEMPLATE_REMINDER_2H',
    ];
    for (const campo of obrigatorios) {
      expect(erroDe({ ...LIGADO, [campo]: undefined }).campos).toEqual([campo]);
      // Vazio conta como ausente.
      expect(erroDe({ ...LIGADO, [campo]: '' }).campos).toEqual([campo]);
    }
  });

  it('formatos: versão fixada, id só dígitos, token sem espaço, modelo e idioma, timeout com teto', () => {
    expect(erroDe({ ...LIGADO, WHATSAPP_GRAPH_API_VERSION: 'latest' }).campos).toEqual(['WHATSAPP_GRAPH_API_VERSION']);
    expect(erroDe({ ...LIGADO, WHATSAPP_GRAPH_API_VERSION: 'v27' }).campos).toEqual(['WHATSAPP_GRAPH_API_VERSION']);
    expect(erroDe({ ...LIGADO, WHATSAPP_PHONE_NUMBER_ID: '12a45' }).campos).toEqual(['WHATSAPP_PHONE_NUMBER_ID']);
    expect(erroDe({ ...LIGADO, WHATSAPP_ACCESS_TOKEN: 'curto' }).campos).toEqual(['WHATSAPP_ACCESS_TOKEN']);
    expect(erroDe({ ...LIGADO, WHATSAPP_ACCESS_TOKEN: `${TOKEN} x` }).campos).toEqual(['WHATSAPP_ACCESS_TOKEN']);
    expect(erroDe({ ...LIGADO, WHATSAPP_TEMPLATE_REMINDER_2H: 'Lembrete 2h' }).campos).toEqual([
      'WHATSAPP_TEMPLATE_REMINDER_2H',
    ]);
    expect(erroDe({ ...LIGADO, WHATSAPP_TEMPLATE_LANGUAGE: 'portugues' }).campos).toEqual(['WHATSAPP_TEMPLATE_LANGUAGE']);
    expect(erroDe({ ...LIGADO, WHATSAPP_HTTP_TIMEOUT_MS: '60000' }).campos).toEqual(['WHATSAPP_HTTP_TIMEOUT_MS']);
    expect(erroDe({ ...LIGADO, WHATSAPP_HTTP_TIMEOUT_MS: '500' }).campos).toEqual(['WHATSAPP_HTTP_TIMEOUT_MS']);
    const lida = lerConfiguracaoDoWhatsapp({ ...LIGADO, WHATSAPP_HTTP_TIMEOUT_MS: '20000', WHATSAPP_TEMPLATE_LANGUAGE: 'en_US' });
    expect(lida.envio === 'ligado' && [lida.provedor.timeoutMs, lida.provedor.idioma]).toEqual([20_000, 'en_US']);
  });

  it('URL do banco que desliga a verificação TLS é recusada', () => {
    for (const sufixo of ['?sslmode=disable', '?sslmode=no-verify', '?ssl=false', '?uselibpqcompat=true']) {
      expect(erroDe({ ...LIGADO, DATABASE_URL: `${URL_DO_BANCO}${sufixo}` }).campos).toEqual(['DATABASE_URL']);
    }
    expect(erroDe({ ...LIGADO, DATABASE_URL: 'mysql://x@y/z' }).campos).toEqual(['DATABASE_URL']);
  });

  it('base de teste: só servidor local, e nunca em production', () => {
    const local = lerConfiguracaoDoWhatsapp({ ...LIGADO, NODE_ENV: 'test', WHATSAPP_API_BASE_URL: 'http://127.0.0.1:4010' });
    expect(local.envio === 'ligado' && local.provedor.baseUrl).toBe('http://127.0.0.1:4010');
    expect(
      lerConfiguracaoDoWhatsapp({ ...LIGADO, WHATSAPP_API_BASE_URL: 'http://localhost:4010' }).envio,
    ).toBe('ligado');

    for (const base of ['https://graph.facebook.com', 'http://10.0.0.1:4010', 'http://127.0.0.1:4010/v27.0', 'http://127.0.0.1.exemplo.test']) {
      expect(erroDe({ ...LIGADO, WHATSAPP_API_BASE_URL: base }).campos).toEqual(['WHATSAPP_API_BASE_URL']);
    }
    expect(
      erroDe({ ...LIGADO, NODE_ENV: 'production', WHATSAPP_API_BASE_URL: 'http://127.0.0.1:4010' }).campos,
    ).toEqual(['WHATSAPP_API_BASE_URL']);
    // Em production sem a base de teste: liga com a base oficial.
    const producao = lerConfiguracaoDoWhatsapp({ ...LIGADO, NODE_ENV: 'production' });
    expect(producao.envio === 'ligado' && producao.provedor.baseUrl).toBe(BASE_DA_GRAPH_API);
  });

  it('não existe opção de provedor simulado', () => {
    const lida = lerConfiguracaoDoWhatsapp({ ...LIGADO, WHATSAPP_PROVIDER: 'simulated' });
    expect(lida.envio === 'ligado' && lida.provedor.baseUrl).toBe(BASE_DA_GRAPH_API);
    expect(JSON.stringify(lida)).not.toMatch(/simula/i);
  });

  it('a mensagem de erro nunca contém o valor recebido', () => {
    const erro = erroDe({
      ...LIGADO,
      DATABASE_URL: `${URL_DO_BANCO}?sslmode=disable`,
      WHATSAPP_ACCESS_TOKEN: `${TOKEN} vazado`,
    });
    expect(erro.campos.sort()).toEqual(['DATABASE_URL', 'WHATSAPP_ACCESS_TOKEN']);
    for (const segredo of [TOKEN, 'senha_ficticia', 'usuario_ficticio', 'vazado']) {
      expect(erro.message).not.toContain(segredo);
      expect(JSON.stringify(erro.campos)).not.toContain(segredo);
    }
  });
});
