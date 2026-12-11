import { describe, expect, it, vi } from 'vitest';
import { resumoVazio, type ResumoDoLote } from './notification-dispatcher.js';
import {
  ArgumentosInvalidos,
  codigoDeSaida,
  executarComando,
  lerArgumentos,
  orquestrar,
  SAIDA,
  TAMANHO_DO_LOTE,
  type RecursosDoComando,
} from './executar-fila-lib.js';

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

function lote(parcial: Partial<ResumoDoLote>): ResumoDoLote {
  return { ...resumoVazio(), ...parcial };
}

function argumentosInvalidos(argv: string[]): string {
  try {
    lerArgumentos(argv);
  } catch (erro) {
    if (erro instanceof ArgumentosInvalidos) return erro.argumento;
    throw erro;
  }
  throw new Error('esperava argumentos inválidos');
}

describe('argumentos do comando', () => {
  it('padrão: 50 mensagens e 120 s', () => {
    expect(lerArgumentos([])).toEqual({ maxMensagens: 50, tempoMaximoS: 120 });
  });

  it('aceita as duas formas e respeita os tetos (200 mensagens, 180 s)', () => {
    expect(lerArgumentos(['--max-mensagens', '200', '--tempo-maximo-s=180'])).toEqual({
      maxMensagens: 200,
      tempoMaximoS: 180,
    });
    expect(argumentosInvalidos(['--max-mensagens', '201'])).toBe('--max-mensagens');
    expect(argumentosInvalidos(['--tempo-maximo-s', '181'])).toBe('--tempo-maximo-s');
    expect(argumentosInvalidos(['--tempo-maximo-s', '600'])).toBe('--tempo-maximo-s');
    expect(argumentosInvalidos(['--max-mensagens', '0'])).toBe('--max-mensagens');
    // Abaixo de 60 s nenhum envio caberia (20 s de chamada + 30 s de gravação).
    expect(argumentosInvalidos(['--tempo-maximo-s', '59'])).toBe('--tempo-maximo-s');
    expect(lerArgumentos(['--tempo-maximo-s', '60']).tempoMaximoS).toBe(60);
    expect(argumentosInvalidos(['--max-mensagens', '1.5'])).toBe('--max-mensagens');
    expect(argumentosInvalidos(['--max-mensagens'])).toBe('--max-mensagens');
  });

  it('argumento desconhecido não é ecoado', () => {
    expect(argumentosInvalidos([`--token=${TOKEN}`])).toBe('desconhecido');
    expect(argumentosInvalidos(['toString'])).toBe('desconhecido');
  });
});

describe('orquestração dos lotes', () => {
  function relogio(inicio = 0) {
    let agora = inicio;
    return {
      agora: () => new Date(agora),
      avancar: (ms: number) => {
        agora += ms;
      },
    };
  }

  it('lote que nem reservou por falta de tempo: termina como tempo, não como fila vazia', async () => {
    const r = relogio();
    const resumo = await orquestrar(
      { agora: r.agora, deveParar: () => false, processarLote: async () => lote({ semTempoOuParado: true }) },
      { maxMensagens: 50, tempoMaximoS: 60 },
    );
    expect(resumo.fim).toBe('tempo');
  });

  it('respeita o limite de mensagens: lotes de até 10, o último menor', async () => {
    const r = relogio();
    const limites: number[] = [];
    const resumo = await orquestrar(
      {
        agora: r.agora,
        deveParar: () => false,
        processarLote: async ({ limite }) => {
          limites.push(limite);
          return lote({ reservadas: limite, aceitas: limite });
        },
      },
      { maxMensagens: 25, tempoMaximoS: 120 },
    );
    expect(limites).toEqual([TAMANHO_DO_LOTE, TAMANHO_DO_LOTE, 5]);
    expect(resumo).toMatchObject({ fim: 'limite_de_mensagens', aceitas: 25, reservadas: 25, lotes: 3 });
    expect(codigoDeSaida(resumo)).toBe(SAIDA.OK);
  });

  it('para quando a fila esvazia', async () => {
    const r = relogio();
    const respostas = [lote({ reservadas: 3, aceitas: 3 }), lote({})];
    const resumo = await orquestrar(
      { agora: r.agora, deveParar: () => false, processarLote: async () => respostas.shift()! },
      { maxMensagens: 50, tempoMaximoS: 120 },
    );
    expect(resumo).toMatchObject({ fim: 'fila_vazia', aceitas: 3, lotes: 2 });
  });

  it('passa o prazo final ao executor e para quando o tempo acaba', async () => {
    const r = relogio(1_000_000);
    const prazos: number[] = [];
    const resumo = await orquestrar(
      {
        agora: r.agora,
        deveParar: () => false,
        processarLote: async ({ limite, prazoFinal }) => {
          prazos.push(prazoFinal.getTime());
          r.avancar(70_000);
          return lote({ reservadas: limite, aceitas: limite });
        },
      },
      { maxMensagens: 200, tempoMaximoS: 120 },
    );
    expect(prazos).toEqual([1_120_000, 1_120_000]);
    expect(resumo.fim).toBe('tempo');
  });

  it('tudo devolvido (sem tempo para começar): para, sem laço infinito', async () => {
    const r = relogio();
    const processarLote = vi.fn(async ({ limite }: { limite: number }) => lote({ reservadas: limite, devolvidas: limite }));
    const resumo = await orquestrar(
      { agora: r.agora, deveParar: () => false, processarLote },
      { maxMensagens: 50, tempoMaximoS: 120 },
    );
    expect(processarLote).toHaveBeenCalledTimes(1);
    expect(resumo).toMatchObject({ fim: 'tempo', devolvidas: 10 });
  });

  it('interrupção (conta/template) e pausa (limite da Meta) param e mudam o código de saída', async () => {
    const r = relogio();
    const interrompido = await orquestrar(
      {
        agora: r.agora,
        deveParar: () => false,
        processarLote: async () =>
          lote({ reservadas: 10, interrompidas: 1, devolvidas: 9, interrompido: true, ocorrencias: { META_190: 1 } }),
      },
      { maxMensagens: 50, tempoMaximoS: 120 },
    );
    expect(interrompido).toMatchObject({ fim: 'interrompido', ocorrencias: { META_190: 1 }, lotes: 1 });
    expect(codigoDeSaida(interrompido)).toBe(SAIDA.INTERROMPIDO);

    const pausado = await orquestrar(
      {
        agora: r.agora,
        deveParar: () => false,
        processarLote: async () =>
          lote({ reservadas: 10, reprogramadas: 1, devolvidas: 9, pausadoPorLimite: true, ocorrencias: { META_130429: 1 } }),
      },
      { maxMensagens: 50, tempoMaximoS: 120 },
    );
    expect(pausado.fim).toBe('pausado');
    expect(codigoDeSaida(pausado)).toBe(SAIDA.PAUSADO_POR_LIMITE);
  });

  it('sinal de parada: não começa outro lote', async () => {
    const r = relogio();
    let parar = false;
    const processarLote = vi.fn(async ({ limite }: { limite: number }) => {
      parar = true;
      return lote({ reservadas: limite, aceitas: 1, devolvidas: limite - 1 });
    });
    const resumo = await orquestrar(
      { agora: r.agora, deveParar: () => parar, processarLote },
      { maxMensagens: 50, tempoMaximoS: 120 },
    );
    expect(processarLote).toHaveBeenCalledTimes(1);
    expect(resumo.fim).toBe('sinal');
  });

  it('o resumo só tem contagens e códigos', async () => {
    const r = relogio();
    const resumo = await orquestrar(
      { agora: r.agora, deveParar: () => false, processarLote: async () => lote({}) },
      { maxMensagens: 50, tempoMaximoS: 120 },
    );
    expect(Object.keys(resumo).sort()).toEqual(
      [
        'envio',
        'fim',
        'lotes',
        'reservadas',
        'aceitas',
        'puladas',
        'falhas',
        'incertas',
        'reprogramadas',
        'perdidas',
        'interrompidas',
        'devolvidas',
        'abandonadasResolvidas',
        'ocorrencias',
      ].sort(),
    );
  });
});

describe('comando', () => {
  function recursos(parcial: Partial<RecursosDoComando> = {}) {
    const saidas: string[] = [];
    const erros: string[] = [];
    const conectar = vi.fn<RecursosDoComando['conectar']>(async () => ({
      processarLote: async () => lote({}),
      encerrar: async () => {},
    }));
    const r: RecursosDoComando = {
      conectar,
      agora: () => new Date(0),
      deveParar: () => false,
      escrever: (linha) => saidas.push(linha),
      escreverErro: (linha) => erros.push(linha),
      ...parcial,
    };
    return { r, saidas, erros, conectar };
  }

  it('desligado (ausente ou "false"): código 0, sem conectar ao banco', async () => {
    for (const env of [{}, { WHATSAPP_SEND_ENABLED: 'false', DATABASE_URL: URL_DO_BANCO }]) {
      const { r, saidas, erros, conectar } = recursos();
      expect(await executarComando(env, [], r)).toBe(SAIDA.OK);
      expect(conectar).not.toHaveBeenCalled();
      expect(saidas).toEqual(['{"envio":"desligado"}']);
      expect(erros).toEqual([]);
    }
  });

  it('configuração ou argumento inválido: código 2, sem conectar, sem ecoar valores', async () => {
    const invalido = recursos();
    expect(await executarComando({ ...LIGADO, WHATSAPP_ACCESS_TOKEN: 'x y' }, [], invalido.r)).toBe(
      SAIDA.CONFIGURACAO_INVALIDA,
    );
    expect(invalido.conectar).not.toHaveBeenCalled();
    expect(JSON.parse(invalido.erros[0])).toEqual({ erro: 'CONFIGURACAO_INVALIDA', campos: ['WHATSAPP_ACCESS_TOKEN'] });

    const valorEstranho = recursos();
    expect(await executarComando({ WHATSAPP_SEND_ENABLED: 'sim' }, [], valorEstranho.r)).toBe(SAIDA.CONFIGURACAO_INVALIDA);
    expect(valorEstranho.conectar).not.toHaveBeenCalled();

    // Argumento inválido recusa mesmo com o envio desligado.
    const argumento = recursos();
    expect(await executarComando({}, ['--tempo-maximo-s', '600'], argumento.r)).toBe(SAIDA.CONFIGURACAO_INVALIDA);
    expect(argumento.saidas).toEqual([]);
  });

  it('ligado: conecta com a URL e a configuração, imprime uma linha JSON e encerra a conexão', async () => {
    const encerrar = vi.fn(async () => {});
    const { r, saidas } = recursos({
      conectar: vi.fn(async () => ({
        processarLote: async ({ limite }: { limite: number }) =>
          lote({ reservadas: Math.min(limite, 2), aceitas: Math.min(limite, 2) }),
        encerrar,
      })),
    });
    const codigo = await executarComando(LIGADO, ['--max-mensagens', '2'], r);
    expect(codigo).toBe(SAIDA.OK);
    expect(r.conectar).toHaveBeenCalledWith(URL_DO_BANCO, expect.objectContaining({ versao: 'v27.0' }));
    expect(encerrar).toHaveBeenCalledTimes(1);
    expect(saidas).toHaveLength(1);
    expect(JSON.parse(saidas[0])).toMatchObject({ envio: 'ligado', fim: 'limite_de_mensagens', aceitas: 2 });
    expect(saidas[0]).not.toContain(TOKEN);
    expect(saidas[0]).not.toContain('senha_ficticia');
  });

  it('erro inesperado: código 1, só a classe e o código, nunca a mensagem; a conexão é encerrada', async () => {
    const encerrar = vi.fn(async () => {});
    const { r, erros } = recursos({
      conectar: async () => ({
        processarLote: async () => {
          throw Object.assign(new Error(`falha com ${URL_DO_BANCO} e ${TOKEN}`), { code: '57P01' });
        },
        encerrar,
      }),
    });
    expect(await executarComando(LIGADO, [], r)).toBe(SAIDA.ERRO_INESPERADO);
    expect(JSON.parse(erros[0])).toEqual({ erro: 'FALHA_INESPERADA', tipo: 'Error_57P01' });
    expect(erros.join('')).not.toContain('senha_ficticia');
    expect(erros.join('')).not.toContain(TOKEN);
    expect(encerrar).toHaveBeenCalledTimes(1);
  });

  it('falha ao conectar: código 1, sem vazar a URL', async () => {
    const { r, erros } = recursos({
      conectar: async () => {
        throw new Error(`conexão recusada em ${URL_DO_BANCO}`);
      },
    });
    expect(await executarComando(LIGADO, [], r)).toBe(SAIDA.ERRO_INESPERADO);
    expect(erros.join('')).not.toContain('senha_ficticia');
  });
});
