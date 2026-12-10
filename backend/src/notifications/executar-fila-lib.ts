// Comando avulso da fila de notificações: regras puras e orquestração, com
// tudo o que toca o mundo (banco, provedor, relógio, saída) injetado. A
// entrada do processo é `executar-fila.ts`.
//
// Garantias:
// - Envio DESLIGADO (padrão): imprime `{"envio":"desligado"}` e termina sem
//   abrir conexão com o banco, sem chamar a Meta e sem tocar em tarefa.
// - Configuração ou argumentos inválidos: código 2, sem conectar.
// - Limites: no máximo `--max-mensagens` tarefas e `--tempo-maximo-s`
//   segundos. Nenhum envio começa sem caber inteiro no tempo restante e na
//   concessão da própria tarefa; o que foi reservado e não começou volta à
//   fila sem gastar tentativa.
// - Saída: uma linha JSON só com contagens e códigos. Nunca telefone,
//   nome, texto da mensagem, token ou URL do banco.
import {
  CONCESSAO_PADRAO_MS,
  MARGEM_DE_FINALIZACAO_PADRAO_MS,
  resumoVazio,
  type ResumoDoLote,
} from './notification-dispatcher.js';
import {
  ConfiguracaoInvalida,
  lerConfiguracaoDoWhatsapp,
  TIMEOUT_HTTP_MAXIMO_MS,
  type ConfiguracaoDoProvedorMeta,
} from './whatsapp-config.js';

export const MENSAGENS_PADRAO = 50;
export const MENSAGENS_TETO = 200;
export const TEMPO_PADRAO_S = 120;
export const TEMPO_TETO_S = 180;
/** Abaixo disto nenhum envio caberia: o maior tempo de uma chamada (20 s)
 * mais a margem de gravação (30 s) precisam caber no tempo do comando. */
export const TEMPO_MINIMO_S = 60;
/** Tarefas reservadas por vez: reserva curta, concessão folgada. */
export const TAMANHO_DO_LOTE = 10;

export const SAIDA = {
  OK: 0,
  ERRO_INESPERADO: 1,
  CONFIGURACAO_INVALIDA: 2,
  INTERROMPIDO: 3,
  PAUSADO_POR_LIMITE: 4,
} as const;

export interface Limites {
  maxMensagens: number;
  tempoMaximoS: number;
}

export class ArgumentosInvalidos extends Error {
  constructor(readonly argumento: string) {
    super(`Argumento inválido: ${argumento}.`);
    this.name = 'ArgumentosInvalidos';
  }
}

const OPCOES = { '--max-mensagens': 'maxMensagens', '--tempo-maximo-s': 'tempoMaximoS' } as const;
const TETOS: Record<keyof Limites, number> = { maxMensagens: MENSAGENS_TETO, tempoMaximoS: TEMPO_TETO_S };
const PISOS: Record<keyof Limites, number> = { maxMensagens: 1, tempoMaximoS: TEMPO_MINIMO_S };

/**
 * `--max-mensagens N` e `--tempo-maximo-s N` (ou `--opcao=N`). Inteiros
 * entre o piso e o teto (mensagens de 1 a 200; tempo de 60 a 180 s). O
 * tempo mínimo comporta uma chamada inteira e a gravação. O máximo, somado
 * ao maior tempo de uma chamada e à margem de gravação, cabe na concessão de
 * uma reserva: uma tarefa nunca fica à mercê de outro executor no meio do
 * envio.
 */
export function lerArgumentos(argv: readonly string[]): Limites {
  const limites: Limites = { maxMensagens: MENSAGENS_PADRAO, tempoMaximoS: TEMPO_PADRAO_S };
  for (let i = 0; i < argv.length; i += 1) {
    const [nome, valorInline] = argv[i].split('=', 2) as [string, string | undefined];
    // O nome desconhecido não é ecoado: pode ser qualquer texto.
    if (!Object.hasOwn(OPCOES, nome)) throw new ArgumentosInvalidos('desconhecido');
    const campo = OPCOES[nome as keyof typeof OPCOES];
    const valor = valorInline ?? argv[++i];
    if (valor === undefined || !/^\d{1,6}$/.test(valor)) throw new ArgumentosInvalidos(nome);
    const numero = Number(valor);
    if (numero < PISOS[campo] || numero > TETOS[campo]) throw new ArgumentosInvalidos(nome);
    limites[campo] = numero;
  }
  if (
    limites.tempoMaximoS * 1000 < TIMEOUT_HTTP_MAXIMO_MS + MARGEM_DE_FINALIZACAO_PADRAO_MS ||
    limites.tempoMaximoS * 1000 + TIMEOUT_HTTP_MAXIMO_MS + MARGEM_DE_FINALIZACAO_PADRAO_MS > CONCESSAO_PADRAO_MS
  ) {
    throw new ArgumentosInvalidos('--tempo-maximo-s');
  }
  return limites;
}

export type MotivoDoFim = 'fila_vazia' | 'limite_de_mensagens' | 'tempo' | 'interrompido' | 'pausado' | 'sinal';

export interface ResumoDaExecucao extends Omit<ResumoDoLote, 'desativado' | 'interrompido' | 'pausadoPorLimite' | 'semTempoOuParado'> {
  envio: 'ligado';
  fim: MotivoDoFim;
  lotes: number;
}

export interface DependenciasDaOrquestracao {
  agora: () => Date;
  deveParar: () => boolean;
  /** Um lote do executor (sempre o mesmo `locked_by`). */
  processarLote: (opcoes: { limite: number; prazoFinal: Date }) => Promise<ResumoDoLote>;
}

const CONTADORES = [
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
] as const;
type Contador = (typeof CONTADORES)[number];

/** Lotes até o limite de mensagens, o fim do tempo, a fila vazia, uma
 * interrupção, uma pausa ou um sinal. */
export async function orquestrar(deps: DependenciasDaOrquestracao, limites: Limites): Promise<ResumoDaExecucao> {
  const prazoFinal = new Date(deps.agora().getTime() + limites.tempoMaximoS * 1000);
  const vazio = resumoVazio();
  const total: ResumoDaExecucao = {
    envio: 'ligado',
    fim: 'fila_vazia',
    lotes: 0,
    ...(Object.fromEntries(CONTADORES.map((campo) => [campo, vazio[campo]])) as Record<Contador, number>),
    ocorrencias: {},
  };

  let restante = limites.maxMensagens;
  for (;;) {
    if (deps.deveParar()) {
      total.fim = 'sinal';
      break;
    }
    if (restante <= 0) {
      total.fim = 'limite_de_mensagens';
      break;
    }
    if (deps.agora().getTime() >= prazoFinal.getTime()) {
      total.fim = 'tempo';
      break;
    }
    const lote = await deps.processarLote({ limite: Math.min(TAMANHO_DO_LOTE, restante), prazoFinal });
    total.lotes += 1;
    for (const campo of CONTADORES) total[campo] += lote[campo];
    for (const [codigo, n] of Object.entries(lote.ocorrencias)) {
      total.ocorrencias[codigo] = (total.ocorrencias[codigo] ?? 0) + n;
    }
    const iniciadas = lote.reservadas - lote.devolvidas;
    restante -= iniciadas;

    if (lote.interrompido) {
      total.fim = 'interrompido';
      break;
    }
    if (lote.pausadoPorLimite) {
      total.fim = 'pausado';
      break;
    }
    if (lote.semTempoOuParado) {
      total.fim = deps.deveParar() ? 'sinal' : 'tempo';
      break;
    }
    if (lote.reservadas === 0) {
      total.fim = 'fila_vazia';
      break;
    }
    if (iniciadas === 0) {
      // Reservou e não conseguiu começar nada: tempo ou sinal.
      total.fim = deps.deveParar() ? 'sinal' : 'tempo';
      break;
    }
  }
  return total;
}

export function codigoDeSaida(resumo: Pick<ResumoDaExecucao, 'fim'>): number {
  if (resumo.fim === 'interrompido') return SAIDA.INTERROMPIDO;
  if (resumo.fim === 'pausado') return SAIDA.PAUSADO_POR_LIMITE;
  return SAIDA.OK;
}

/** Recursos do comando quando o envio está ligado. */
export interface RecursosDoComando {
  /** Abre o banco e devolve o lote do executor e o encerramento. */
  conectar: (
    databaseUrl: string,
    provedor: ConfiguracaoDoProvedorMeta,
  ) => Promise<{
    processarLote: DependenciasDaOrquestracao['processarLote'];
    encerrar: () => Promise<void>;
  }>;
  agora: () => Date;
  deveParar: () => boolean;
  /** Uma linha de saída (stdout). */
  escrever: (linha: string) => void;
  /** Uma linha de erro (stderr). */
  escreverErro: (linha: string) => void;
}

/** Código seguro de um erro inesperado: só a classe e um código de sistema
 * ou SQLSTATE. Nunca a mensagem (pode conter URL, valor ou SQL). */
function codigoDoErro(erro: unknown): string {
  const atual = typeof erro === 'object' && erro !== null ? (erro as Record<string, unknown>) : {};
  const nome = typeof atual.name === 'string' && /^[A-Za-z]{1,40}$/.test(atual.name) ? atual.name : 'Erro';
  const codigo = typeof atual.code === 'string' && /^[A-Z0-9_]{1,40}$/.test(atual.code) ? `_${atual.code}` : '';
  return `${nome}${codigo}`;
}

/** O comando inteiro. Devolve o código de saída. */
export async function executarComando(
  env: Record<string, string | undefined>,
  argv: readonly string[],
  recursos: RecursosDoComando,
): Promise<number> {
  let limites: Limites;
  try {
    limites = lerArgumentos(argv);
  } catch (erro) {
    if (!(erro instanceof ArgumentosInvalidos)) throw erro;
    recursos.escreverErro(JSON.stringify({ erro: 'ARGUMENTOS_INVALIDOS', argumento: erro.argumento }));
    return SAIDA.CONFIGURACAO_INVALIDA;
  }

  let configuracao;
  try {
    configuracao = lerConfiguracaoDoWhatsapp(env);
  } catch (erro) {
    if (!(erro instanceof ConfiguracaoInvalida)) throw erro;
    recursos.escreverErro(JSON.stringify({ erro: 'CONFIGURACAO_INVALIDA', campos: erro.campos }));
    return SAIDA.CONFIGURACAO_INVALIDA;
  }

  if (configuracao.envio === 'desligado') {
    recursos.escrever(JSON.stringify({ envio: 'desligado' }));
    return SAIDA.OK;
  }

  let conexao: Awaited<ReturnType<RecursosDoComando['conectar']>> | null = null;
  try {
    conexao = await recursos.conectar(configuracao.databaseUrl, configuracao.provedor);
    const resumo = await orquestrar(
      { agora: recursos.agora, deveParar: recursos.deveParar, processarLote: conexao.processarLote },
      limites,
    );
    recursos.escrever(JSON.stringify(resumo));
    return codigoDeSaida(resumo);
  } catch (erro) {
    recursos.escreverErro(JSON.stringify({ erro: 'FALHA_INESPERADA', tipo: codigoDoErro(erro) }));
    return SAIDA.ERRO_INESPERADO;
  } finally {
    if (conexao) {
      try {
        await conexao.encerrar();
      } catch {
        // Encerrar a conexão não muda o resultado já decidido.
      }
    }
  }
}
