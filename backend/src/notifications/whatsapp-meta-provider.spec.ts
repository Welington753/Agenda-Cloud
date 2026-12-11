// Provedor da Cloud API contra um servidor HTTP FALSO em 127.0.0.1. Nenhum
// pedido sai da máquina; telefone, nome, token e textos são fictícios.
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { montarMensagem } from './notification-messages.js';
import type { TipoDeNotificacao } from './notification-policy.js';
import {
  iniciarServidorMetaFalso,
  respostaAceita,
  respostaDeErro,
  type ServidorMetaFalso,
} from './testing/servidor-meta-falso.js';
import type { ConfiguracaoDoProvedorMeta } from './whatsapp-config.js';
import { classificarFalhaDeRede, classificarRespostaDaMeta, ProvedorWhatsappMeta } from './whatsapp-meta-provider.js';
import type { MensagemParaEnviar, ResultadoDoEnvio } from './whatsapp-provider.js';

const TELEFONE = '5511987654321';
const TOKEN = 'TOKENFICTICIO0123456789abcdefghij';
const NOME = 'Gertrudes';

function mensagem(modelo: TipoDeNotificacao = 'CONFIRMATION'): MensagemParaEnviar {
  const { parametros, parametrosNomeados, texto } = montarMensagem(modelo, {
    nomeDoCliente: `${NOME} Fictícia`,
    estabelecimento: 'Estúdio Fictício',
    inicio: new Date('2027-03-07T13:00:00.000Z'),
    timezone: 'America/Sao_Paulo',
  });
  return {
    para: TELEFONE,
    modelo,
    parametros,
    parametrosNomeados,
    texto,
    chaveDeIdempotencia: `reserva-ficticia:${modelo}`,
    referencia: 'tarefaficticia0001',
  };
}

function configuracao(baseUrl: string, timeoutMs = 2_000): ConfiguracaoDoProvedorMeta {
  return {
    baseUrl,
    versao: 'v27.0',
    idDoNumero: '123456789012345',
    token: TOKEN,
    idioma: 'pt_BR',
    modelos: {
      CONFIRMATION: 'confirmacao_agendamento',
      REMINDER_DAY_BEFORE: 'lembrete_vespera',
      REMINDER_2H: 'lembrete_2h',
    },
    timeoutMs,
  };
}

/** Nenhum dado pessoal, texto, token ou texto vindo da Meta no resultado. */
function semVazamento(resultado: ResultadoDoEnvio): void {
  const serializado = JSON.stringify(resultado);
  const m = mensagem();
  for (const proibido of [TELEFONE, TOKEN, NOME, m.texto, 'Estúdio', 'não pode vazar', 'TRACEFICTICIO']) {
    expect(serializado).not.toContain(proibido);
  }
}

/** Porta onde ninguém escuta. */
async function portaFechada(): Promise<number> {
  const servidor = createServer();
  await new Promise<void>((resolve) => servidor.listen(0, '127.0.0.1', resolve));
  const { port } = servidor.address() as AddressInfo;
  await new Promise<void>((resolve) => servidor.close(() => resolve()));
  return port;
}

describe('provedor da Cloud API (servidor falso)', () => {
  let servidor: ServidorMetaFalso;
  let provedor: ProvedorWhatsappMeta;
  const espioes: ReturnType<typeof vi.spyOn>[] = [];

  beforeAll(async () => {
    servidor = await iniciarServidorMetaFalso();
    provedor = new ProvedorWhatsappMeta(configuracao(servidor.url));
    for (const metodo of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      espioes.push(vi.spyOn(console, metodo));
    }
  });

  afterEach(() => {
    servidor.limpar();
    // O provedor nunca escreve em log.
    for (const espiao of espioes) expect(espiao).not.toHaveBeenCalled();
  });

  afterAll(async () => {
    await servidor.fechar();
    for (const espiao of espioes) espiao.mockRestore();
  });

  it('não é idempotente: resultado incerto nunca é reenviado sozinho', () => {
    expect(provedor.idempotente).toBe(false);
  });

  it('pedido: POST na versão e no número fixados, Bearer, template com parâmetros nomeados e referência da tarefa', async () => {
    servidor.responder(respostaAceita('wamid.ACEITA1'));
    const resultado = await provedor.enviar(mensagem());
    expect(resultado).toEqual({ tipo: 'aceita', idDaMensagem: 'wamid.ACEITA1' });

    expect(servidor.pedidos).toHaveLength(1);
    const [pedido] = servidor.pedidos;
    expect(pedido.metodo).toBe('POST');
    expect(pedido.caminho).toBe('/v27.0/123456789012345/messages');
    expect(pedido.cabecalhos.authorization).toBe(`Bearer ${TOKEN}`);
    expect(pedido.cabecalhos['content-type']).toBe('application/json');
    expect(pedido.corpo).toEqual({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: TELEFONE,
      type: 'template',
      template: {
        name: 'confirmacao_agendamento',
        language: { code: 'pt_BR' },
        components: [
          {
            type: 'body',
            parameters: [
              { type: 'text', parameter_name: 'nome', text: NOME },
              { type: 'text', parameter_name: 'estabelecimento', text: 'Estúdio Fictício' },
              { type: 'text', parameter_name: 'data', text: '07/03/2027' },
              { type: 'text', parameter_name: 'hora', text: '10:00' },
            ],
          },
        ],
      },
      biz_opaque_callback_data: 'tarefaficticia0001',
    });
  });

  it('lembrete de 2 h: template próprio com 3 parâmetros (sem data)', async () => {
    await provedor.enviar(mensagem('REMINDER_2H'));
    const corpo = servidor.pedidos[0].corpo as { template: { name: string; components: { parameters: { parameter_name: string }[] }[] } };
    expect(corpo.template.name).toBe('lembrete_2h');
    expect(corpo.template.components[0].parameters.map((p) => p.parameter_name)).toEqual([
      'nome',
      'estabelecimento',
      'hora',
    ]);
  });

  it('aceita com ressalva: retida, pausada ou status desconhecido — aceita (não entregue), com motivo', async () => {
    servidor.responder(
      respostaAceita('wamid.R', 'held_for_quality_assessment'),
      respostaAceita('wamid.P', 'paused'),
      respostaAceita('wamid.N', 'novo_status'),
      respostaAceita('wamid.A', 'accepted'),
    );
    expect(await provedor.enviar(mensagem())).toEqual({ tipo: 'aceita', idDaMensagem: 'wamid.R', motivo: 'RETIDA_PELA_META' });
    expect(await provedor.enviar(mensagem())).toEqual({ tipo: 'aceita', idDaMensagem: 'wamid.P', motivo: 'PAUSADA_PELA_META' });
    expect(await provedor.enviar(mensagem())).toEqual({
      tipo: 'aceita',
      idDaMensagem: 'wamid.N',
      motivo: 'STATUS_META_DESCONHECIDO',
    });
    expect(await provedor.enviar(mensagem())).toEqual({ tipo: 'aceita', idDaMensagem: 'wamid.A' });
  });

  it('sucesso sem id utilizável: incerta (pode ter sido aceita)', async () => {
    servidor.responder(
      { tipo: 'json', status: 200, corpo: { messages: [] } },
      { tipo: 'texto', status: 200, corpo: 'não é json' },
      { tipo: 'json', status: 200, corpo: { messages: [{ id: 'x'.repeat(161) }] } },
    );
    for (let i = 0; i < 3; i += 1) {
      expect(await provedor.enviar(mensagem())).toEqual({ tipo: 'incerta', erro: 'RESPOSTA_SEM_ID' });
    }
  });

  it('tempo esgotado (servidor não responde): incerta, sem nova chamada', async () => {
    const lento = new ProvedorWhatsappMeta(configuracao(servidor.url, 300));
    servidor.responder({ tipo: 'pendurar' });
    const resultado = await lento.enviar(mensagem());
    expect(resultado).toEqual({ tipo: 'incerta', erro: 'TEMPO_ESGOTADO' });
    expect(servidor.pedidos).toHaveLength(1);
  });

  it('resposta atrasada além do tempo: incerta', async () => {
    const lento = new ProvedorWhatsappMeta(configuracao(servidor.url, 300));
    servidor.responder({ ...respostaAceita('wamid.TARDE'), atrasoMs: 800 });
    expect(await lento.enviar(mensagem())).toEqual({ tipo: 'incerta', erro: 'TEMPO_ESGOTADO' });
  });

  it('conexão derrubada depois de receber o pedido: incerta', async () => {
    servidor.responder({ tipo: 'derrubar' });
    const resultado = await provedor.enviar(mensagem());
    expect(resultado.tipo).toBe('incerta');
    expect(servidor.pedidos).toHaveLength(1);
    semVazamento(resultado);
  });

  it('porta fechada (nem conectou): recusa temporária, comprovadamente não enviada', async () => {
    const porta = await portaFechada();
    const semServidor = new ProvedorWhatsappMeta(configuracao(`http://127.0.0.1:${porta}`));
    expect(await semServidor.enviar(mensagem())).toEqual({
      tipo: 'recusada',
      definitiva: false,
      erro: 'REDE_ECONNREFUSED',
    });
  });

  it.each([4, 80007, 130429])('limite da conta %i: temporária e pausa o lote', async (codigo) => {
    servidor.responder(respostaDeErro(codigo === 130429 ? 429 : 400, codigo));
    expect(await provedor.enviar(mensagem())).toEqual({
      tipo: 'recusada',
      definitiva: false,
      erro: `META_${codigo}`,
      pausarLote: true,
    });
  });

  it.each([2, 131000, 131016, 133004, 131056])('código %i: temporária, sem pausar o lote', async (codigo) => {
    servidor.responder(respostaDeErro(500, codigo));
    expect(await provedor.enviar(mensagem())).toEqual({ tipo: 'recusada', definitiva: false, erro: `META_${codigo}` });
  });

  it.each([130403, 131050, 131049, 131026, 131021])('código %i: recusa definitiva do destinatário', async (codigo) => {
    servidor.responder(respostaDeErro(400, codigo));
    const resultado = await provedor.enviar(mensagem());
    expect(resultado).toEqual({ tipo: 'recusada', definitiva: true, erro: `META_${codigo}` });
    semVazamento(resultado);
  });

  it.each([0, 3, 10, 100, 190, 368, 131005, 131008, 131009, 131042, 131045, 131047, 131048, 131057, 131064, 132000, 132001, 132015, 132018, 133010, 130472, 999999])(
    'código %i: interrompe o lote (conta, template, permissão ou desconhecido)',
    async (codigo) => {
      servidor.responder(respostaDeErro(codigo === 190 ? 401 : 400, codigo));
      const resultado = await provedor.enviar(mensagem());
      expect(resultado).toEqual({ tipo: 'interromper', erro: `META_${codigo}` });
      semVazamento(resultado);
    },
  );

  it('4xx sem corpo da Graph API: interrompe', async () => {
    servidor.responder({ tipo: 'texto', status: 404, corpo: '<html>não encontrado</html>' });
    expect(await provedor.enviar(mensagem())).toEqual({ tipo: 'interromper', erro: 'HTTP_404' });
  });

  it('redirecionamento: interrompe e nunca segue (o token não viaja)', async () => {
    servidor.responder({
      tipo: 'texto',
      status: 302,
      corpo: '',
      cabecalhos: { Location: `${servidor.url}/outro-destino` },
    });
    expect(await provedor.enviar(mensagem())).toEqual({ tipo: 'interromper', erro: 'HTTP_302' });
    expect(servidor.pedidos.map((p) => p.caminho)).toEqual(['/v27.0/123456789012345/messages']);
  });

  it('5xx sem corpo da Graph API: incerta', async () => {
    servidor.responder({ tipo: 'texto', status: 502, corpo: '<html>Bad Gateway</html>' });
    expect(await provedor.enviar(mensagem())).toEqual({ tipo: 'incerta', erro: 'HTTP_502' });
  });
});

describe('classificação pura', () => {
  it('erro de rede desconhecido: incerta; código estranho é saneado', () => {
    expect(classificarFalhaDeRede(Object.assign(new Error('x'), { code: 'ECONNRESET' }))).toEqual({
      tipo: 'incerta',
      erro: 'REDE_ECONNRESET',
    });
    expect(classificarFalhaDeRede(new TypeError('fetch failed', { cause: { code: 'EAI_AGAIN' } }))).toEqual({
      tipo: 'recusada',
      definitiva: false,
      erro: 'REDE_EAI_AGAIN',
    });
    expect(classificarFalhaDeRede(new Error(`falhou para ${TELEFONE}`))).toEqual({
      tipo: 'incerta',
      erro: 'REDE_DESCONHECIDO',
    });
    expect(classificarFalhaDeRede({ code: `+${TELEFONE}` })).toEqual({ tipo: 'incerta', erro: 'REDE_DESCONHECIDO' });
  });

  it('corpo de erro com código inválido não conta como erro da Meta', () => {
    expect(classificarRespostaDaMeta(400, { error: { code: '190' } })).toEqual({ tipo: 'interromper', erro: 'HTTP_400' });
    expect(classificarRespostaDaMeta(503, { error: { code: -1 } })).toEqual({ tipo: 'incerta', erro: 'HTTP_503' });
    expect(classificarRespostaDaMeta(500, { error: { code: 131000 } })).toEqual({
      tipo: 'recusada',
      definitiva: false,
      erro: 'META_131000',
    });
  });
});
