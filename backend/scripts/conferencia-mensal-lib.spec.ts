// Conferência mensal do backup (lote B1): falhas, sinal único ao
// Healthchecks, isolamento do destino e limpeza. Cada passo externo
// (servidor, recuperação, monitor, registro) é simulado: nada aqui cria
// PostgreSQL, decifra ou fala com a rede. O caminho real está em
// test/backup-agendado.backup-e2e-spec.ts.
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Parada } from './entrada-oculta.mjs';
import { executarConferencia, type DependenciasDaConferencia, type ServidorDescartavel } from './conferencia-mensal-lib.mjs';

const HC_REAL = 'https://hc-ping.com/00000000-0000-4000-8000-0000000c0f1a';
const HC_ENSAIO = 'http://127.0.0.1:9/conferencia-mensal';
const SENHA_DO_SERVIDOR = 'senha-ficticia-do-descartavel-0001';
const URL_HERDADA = 'postgresql://dono:senha-ficticia-herdada@banco-existente.exemplo.invalid/producao?sslmode=verify-full';

let raiz: string;
let baixados: string;
let identidade: string;
let ops: string;
let temporaria: string;
let linhas: string[];
let sinais: { sinal: string; codigos: string[] }[];
let recuperacoes: Record<string, string>[];
let descartes: string[];

const RESUMO = {
  formato: 'agenda-cloud-backup-resumo/1',
  completo: true,
  tipo: 'diario',
  pontoDeRecuperacao: '2026-12-16T06:20:00.000Z',
  execucao: '1-1',
  commit: 'f'.repeat(40),
};

beforeEach(() => {
  raiz = mkdtempSync(path.join(tmpdir(), 'conferencia-spec-'));
  baixados = path.join(raiz, 'baixados');
  mkdirSync(baixados);
  writeFileSync(path.join(baixados, 'resumo.json'), JSON.stringify(RESUMO));
  writeFileSync(path.join(baixados, 'piloto-neondb.dump.age'), 'cifrado-ficticio');
  writeFileSync(path.join(baixados, 'manifesto.json.age'), 'cifrado-ficticio');
  identidade = path.join(raiz, 'identidade.txt');
  writeFileSync(identidade, 'identidade-ficticia');
  ops = path.join(raiz, 'operacoes');
  temporaria = path.join(raiz, 'tmp');
  mkdirSync(temporaria);
  linhas = [];
  sinais = [];
  recuperacoes = [];
  descartes = [];
});

afterEach(() => rmSync(raiz, { recursive: true, force: true }));

const envBase = (extra: Record<string, string> = {}) => ({
  CONFERENCIA_MODO: 'ensaio',
  CONFERENCIA_PASTA: baixados,
  RECUPERACAO_IDENTIDADE: identidade,
  AGE_BIN: path.join(raiz, 'age'),
  PG_BIN: path.join(raiz, 'pg-bin'),
  HC_PING_CONFERENCIA: HC_ENSAIO,
  AGENDA_OPS_DIR: ops,
  ...extra,
});

const criarServidorFalso = async (pasta: string): Promise<ServidorDescartavel> => {
  mkdirSync(path.join(pasta, 'dados'), { recursive: true });
  return { pasta, porta: 54999, usuario: 'postgres', senha: SENHA_DO_SERVIDOR, ca: path.join(pasta, 'servidor.crt') };
};

/** Recuperação simulada: deixa um "decifrado" na pasta de trabalho, como a real. */
const recuperarFalso =
  (saida: { codigo: number; texto: string } = { codigo: 0, texto: 'DECIFRADOS_APAGADOS: true\nRESULTADO: recuperacao_conferida (3 tabelas, 43 migrations no histórico)' }) =>
  async (variaveis: Record<string, string>) => {
    recuperacoes.push(variaveis);
    writeFileSync(path.join(variaveis.RECUPERACAO_PASTA, 'piloto-neondb.dump'), 'decifrado-ficticio');
    return saida;
  };

function dependencias(extra: DependenciasDaConferencia = {}): DependenciasDaConferencia {
  return {
    log: (l) => linhas.push(l),
    criarServidor: criarServidorFalso,
    descartarServidor: (servidor) => {
      descartes.push(servidor.pasta);
      rmSync(servidor.pasta, { recursive: true, force: true });
      return true;
    },
    criarBanco: async () => {},
    recuperar: recuperarFalso(),
    sinalizar: async (_url, sinal, opcoes) => {
      sinais.push({ sinal, codigos: opcoes?.codigos ?? [] });
      return true;
    },
    pastaTemporaria: temporaria,
    ...extra,
  };
}

const registros = () => (existsSync(ops) ? readdirSync(ops).filter((n) => n.startsWith('conferencia-mensal-')) : []);
const ultimoRegistro = () => JSON.parse(readFileSync(path.join(ops, registros().at(-1)!, 'registro.json'), 'utf8'));
/** Nada da conferência ficou na pasta temporária: nem servidor, nem decifrado. */
const semSobras = () => expect(readdirSync(temporaria)).toEqual([]);
const texto = () => linhas.join('\n');

function semSegredo() {
  for (const s of [SENHA_DO_SERVIDOR, 'senha-ficticia-herdada', 'banco-existente', 'identidade-ficticia', 'decifrado-ficticio']) {
    expect(texto()).not.toContain(s);
    for (const nome of registros()) expect(readFileSync(path.join(ops, nome, 'registro.json'), 'utf8')).not.toContain(s);
  }
}

describe('conferência mensal: caminho aprovado', () => {
  it('restaura no descartável, apaga tudo, registra e manda um único sinal de sucesso', async () => {
    const r = await executarConferencia(envBase(), dependencias());
    expect(r).toMatchObject({ aprovada: true, codigo: null, outrosCodigos: [] });
    expect(sinais).toEqual([{ sinal: 'ok', codigos: [] }]);
    expect(ultimoRegistro()).toMatchObject({ resultado: 'aprovada', codigo: null, tabelas: 3, migrations: 43, servidorApagado: true, decifradosApagados: true, destino: 'descartavel_local' });
    expect(texto()).toContain('RESULTADO: conferencia_aprovada (3 tabelas, 43 migrations)');
    semSobras();
    semSegredo();
  });
});

describe('conferência mensal: isolamento do destino', () => {
  it('ignora RECUPERACAO_URL e RECUPERACAO_CA herdadas e só restaura no descartável que criou', async () => {
    const ca = path.join(raiz, 'ca-herdada.crt');
    const r = await executarConferencia(envBase({ RECUPERACAO_URL: URL_HERDADA, RECUPERACAO_CA: ca }), dependencias());
    expect(r.aprovada).toBe(true);
    expect(recuperacoes).toHaveLength(1);
    const [v] = recuperacoes;
    const destino = new URL(v.RECUPERACAO_URL);
    expect(destino.hostname).toBe('127.0.0.1');
    expect(destino.port).toBe('54999');
    expect(destino.pathname).toBe('/conferencia');
    expect(v.RECUPERACAO_CA).not.toBe(ca);
    expect(v.RECUPERACAO_CA.startsWith(temporaria)).toBe(true);
    expect(texto()).toContain('AVISO: RECUPERACAO_URL/RECUPERACAO_CA do ambiente ignoradas');
    semSegredo();
  });

  it('passa ao processo de recuperação só as variáveis necessárias, nada do ambiente', async () => {
    await executarConferencia(envBase({ RECUPERACAO_URL: URL_HERDADA, PGHOST: 'banco-existente.exemplo.invalid', NODE_EXTRA_CA_CERTS: 'x' }), dependencias());
    expect(Object.keys(recuperacoes[0]).sort()).toEqual(
      ['AGE_BIN', 'PG_BIN', 'RECUPERACAO_CA', 'RECUPERACAO_DUMP', 'RECUPERACAO_IDENTIDADE', 'RECUPERACAO_MANIFESTO', 'RECUPERACAO_PASTA', 'RECUPERACAO_RESUMO', 'RECUPERACAO_URL'].sort(),
    );
  });

  it('sem PostgreSQL descartável não há conferência, mesmo com RECUPERACAO_URL no ambiente', async () => {
    const r = await executarConferencia(
      envBase({ RECUPERACAO_URL: URL_HERDADA }),
      dependencias({
        criarServidor: async () => {
          throw new Parada('ERR_PG_BIN_SEM_INITDB_OU_PG_CTL');
        },
      }),
    );
    expect(r).toMatchObject({ aprovada: false, codigo: 'ERR_PG_BIN_SEM_INITDB_OU_PG_CTL' });
    expect(recuperacoes).toEqual([]);
    expect(sinais).toEqual([{ sinal: 'fail', codigos: ['ERR_PG_BIN_SEM_INITDB_OU_PG_CTL'] }]);
  });
});

describe('conferência mensal: toda falha manda um único /fail com o primeiro erro', () => {
  it('arquivo ausente', async () => {
    rmSync(path.join(baixados, 'manifesto.json.age'));
    const r = await executarConferencia(envBase(), dependencias());
    expect(r).toMatchObject({ aprovada: false, codigo: 'ERR_ARQUIVO_AUSENTE' });
    expect(sinais).toEqual([{ sinal: 'fail', codigos: ['ERR_ARQUIVO_AUSENTE'] }]);
    expect(ultimoRegistro()).toMatchObject({ resultado: 'reprovada', codigo: 'ERR_ARQUIVO_AUSENTE', backup: null });
    expect(texto()).toContain('RESULTADO: conferencia_reprovada');
    semSobras();
  });

  it('chave privada ausente', async () => {
    rmSync(identidade);
    const r = await executarConferencia(envBase(), dependencias());
    expect(r.codigo).toBe('ERR_ARQUIVO_AUSENTE');
    expect(sinais).toEqual([{ sinal: 'fail', codigos: ['ERR_ARQUIVO_AUSENTE'] }]);
  });

  it('variável obrigatória ausente', async () => {
    const r = await executarConferencia(envBase({ AGE_BIN: '' }), dependencias());
    expect(r.codigo).toBe('ERR_VARIAVEL_AUSENTE_AGE_BIN');
    expect(sinais).toEqual([{ sinal: 'fail', codigos: ['ERR_VARIAVEL_AUSENTE_AGE_BIN'] }]);
  });

  it.each([
    ['JSON inválido', '{'],
    ['formato desconhecido', JSON.stringify({ ...RESUMO, formato: 'outro/1' })],
    ['pasta incompleta', JSON.stringify({ ...RESUMO, completo: false })],
  ])('resumo inválido: %s', async (_nome, conteudo) => {
    writeFileSync(path.join(baixados, 'resumo.json'), conteudo);
    const r = await executarConferencia(envBase(), dependencias());
    expect(r.codigo).toBe('ERR_RESUMO_FORMATO_INESPERADO');
    expect(sinais).toEqual([{ sinal: 'fail', codigos: ['ERR_RESUMO_FORMATO_INESPERADO'] }]);
    expect(recuperacoes).toEqual([]);
  });

  it('falha ao criar o PostgreSQL descartável no meio do caminho: apaga o que ficou', async () => {
    let pastaCriada = '';
    const r = await executarConferencia(
      envBase(),
      dependencias({
        criarServidor: async (pasta) => {
          pastaCriada = pasta;
          mkdirSync(path.join(pasta, 'dados'), { recursive: true });
          throw new Parada('ERR_SERVIDOR_DESCARTAVEL_NAO_LIGOU');
        },
      }),
    );
    expect(r.codigo).toBe('ERR_SERVIDOR_DESCARTAVEL_NAO_LIGOU');
    expect(sinais).toEqual([{ sinal: 'fail', codigos: ['ERR_SERVIDOR_DESCARTAVEL_NAO_LIGOU'] }]);
    expect(descartes).toEqual([pastaCriada]);
    expect(ultimoRegistro()).toMatchObject({ servidorApagado: true, decifradosApagados: true });
    semSobras();
  });

  it('falha ao criar o banco de conferência: servidor apagado', async () => {
    const r = await executarConferencia(
      envBase(),
      dependencias({
        criarBanco: async () => {
          throw new Parada('ERR_CONEXAO');
        },
      }),
    );
    expect(r.codigo).toBe('ERR_CONEXAO');
    expect(descartes).toHaveLength(1);
    expect(sinais).toHaveLength(1);
    semSobras();
  });

  it('falha de restauração: o código do processo de recuperação, e os decifrados apagados', async () => {
    const r = await executarConferencia(
      envBase(),
      dependencias({ recuperar: recuperarFalso({ codigo: 1, texto: 'ERRO: ERR_SHA256_DIFERENTE_DO_MANIFESTO\nDECIFRADOS_APAGADOS: true' }) }),
    );
    expect(r.codigo).toBe('ERR_SHA256_DIFERENTE_DO_MANIFESTO');
    expect(sinais).toEqual([{ sinal: 'fail', codigos: ['ERR_SHA256_DIFERENTE_DO_MANIFESTO'] }]);
    expect(ultimoRegistro()).toMatchObject({ resultado: 'reprovada', tabelas: null, decifradosApagados: true });
    semSobras();
  });

  it('recuperação que sai 0 sem a linha de resultado não é aprovada', async () => {
    const r = await executarConferencia(envBase(), dependencias({ recuperar: recuperarFalso({ codigo: 0, texto: 'DECIFRADOS_APAGADOS: true' }) }));
    expect(r.codigo).toBe('ERR_RECUPERACAO_FALHOU');
    expect(sinais).toEqual([{ sinal: 'fail', codigos: ['ERR_RECUPERACAO_FALHOU'] }]);
  });

  it('falha de limpeza do servidor depois de uma restauração conferida', async () => {
    const r = await executarConferencia(envBase(), dependencias({ descartarServidor: () => false }));
    expect(r).toMatchObject({ aprovada: false, codigo: 'ERR_SERVIDOR_NAO_APAGADO' });
    expect(sinais).toEqual([{ sinal: 'fail', codigos: ['ERR_SERVIDOR_NAO_APAGADO'] }]);
    expect(ultimoRegistro()).toMatchObject({ resultado: 'reprovada', servidorApagado: false });
  });

  it('falha de limpeza dos decifrados depois de uma restauração conferida', async () => {
    const r = await executarConferencia(
      envBase(),
      dependencias({
        apagarPasta: () => {
          throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
        },
      }),
    );
    expect(r).toMatchObject({ aprovada: false, codigo: 'ERR_DECIFRADOS_NAO_APAGADOS' });
    expect(sinais).toEqual([{ sinal: 'fail', codigos: ['ERR_DECIFRADOS_NAO_APAGADOS'] }]);
    expect(ultimoRegistro()).toMatchObject({ decifradosApagados: false });
  });

  it('erro de restauração e limpeza que falha: o erro original vem primeiro, a limpeza depois', async () => {
    const r = await executarConferencia(
      envBase(),
      dependencias({
        recuperar: recuperarFalso({ codigo: 1, texto: 'ERRO: ERR_DECIFRAR' }),
        descartarServidor: () => {
          throw new Error('pg_ctl travou');
        },
      }),
    );
    expect(r).toMatchObject({ codigo: 'ERR_DECIFRAR', outrosCodigos: ['ERR_SERVIDOR_NAO_APAGADO'] });
    expect(sinais).toEqual([{ sinal: 'fail', codigos: ['ERR_DECIFRAR', 'ERR_SERVIDOR_NAO_APAGADO'] }]);
    expect(ultimoRegistro()).toMatchObject({ codigo: 'ERR_DECIFRAR', outrosCodigos: ['ERR_SERVIDOR_NAO_APAGADO'], servidorApagado: false });
  });

  it('erro inesperado: ERR_INESPERADO, detalhe sem segredo, servidor apagado', async () => {
    const r = await executarConferencia(
      envBase({ RECUPERACAO_URL: URL_HERDADA }),
      dependencias({
        recuperar: async () => {
          throw new Error(`spawn falhou com ${SENHA_DO_SERVIDOR} e ${URL_HERDADA}`);
        },
      }),
    );
    expect(r.codigo).toBe('ERR_INESPERADO');
    expect(sinais).toEqual([{ sinal: 'fail', codigos: ['ERR_INESPERADO'] }]);
    expect(texto()).toContain('DETALHE:');
    expect(descartes).toHaveLength(1);
    semSobras();
    semSegredo();
  });

  it('registro que não grava reprova uma conferência que tinha passado', async () => {
    const r = await executarConferencia(
      envBase(),
      dependencias({
        gravarRegistro: () => {
          throw new Error('disco cheio');
        },
      }),
    );
    expect(r).toMatchObject({ aprovada: false, codigo: 'ERR_REGISTRO_NAO_GRAVADO', pastaRegistro: null });
    expect(sinais).toEqual([{ sinal: 'fail', codigos: ['ERR_REGISTRO_NAO_GRAVADO'] }]);
  });

  it('modo inválido com URL válida do Healthchecks: avisa o check', async () => {
    const r = await executarConferencia(envBase({ CONFERENCIA_MODO: 'producao', HC_PING_CONFERENCIA: HC_REAL }), dependencias());
    expect(r.codigo).toBe('ERR_CONFERENCIA_MODO_INVALIDO');
    expect(sinais).toEqual([{ sinal: 'fail', codigos: ['ERR_CONFERENCIA_MODO_INVALIDO'] }]);
  });

  it('monitor recusando ou fora do ar não muda o resultado nem repete o sinal', async () => {
    let chamadas = 0;
    const r = await executarConferencia(
      envBase(),
      dependencias({
        sinalizar: async () => {
          chamadas += 1;
          throw new Error('rede');
        },
      }),
    );
    expect(r.aprovada).toBe(true);
    expect(chamadas).toBe(1);
    expect(texto()).toContain('MONITOR: sinal NAO confirmado');
  });
});

describe('conferência mensal: monitor ausente ou inválido', () => {
  it('sem HC_PING_CONFERENCIA: nenhum sinal, mas a limpeza e o registro acontecem', async () => {
    const r = await executarConferencia(envBase({ HC_PING_CONFERENCIA: '' }), dependencias({ recuperar: recuperarFalso({ codigo: 1, texto: 'ERRO: ERR_DECIFRAR' }) }));
    expect(r.codigo).toBe('ERR_DECIFRAR');
    expect(sinais).toEqual([]);
    expect(ultimoRegistro()).toMatchObject({ codigo: 'ERR_DECIFRAR' });
    semSobras();
  });

  it('URL de loopback no modo real é recusada e não recebe sinal', async () => {
    const r = await executarConferencia(envBase({ CONFERENCIA_MODO: 'real' }), dependencias());
    expect(r.codigo).toBe('ERR_HC_PING_CONFERENCIA_URL_INESPERADA');
    expect(sinais).toEqual([]);
    expect(recuperacoes).toEqual([]);
  });
});

describe('conferência mensal: interrupção', () => {
  it('Ctrl+C no meio da restauração: apaga tudo, manda um único /fail e sai com 1', async () => {
    const processo = Object.assign(new EventEmitter(), { exitCode: undefined as number | undefined, saidas: [] as number[], exit(codigo: number) {
      this.saidas.push(codigo);
    } });
    let liberar: () => void = () => {};
    const r = executarConferencia(
      envBase(),
      dependencias({
        processo,
        recuperar: async (variaveis) => {
          recuperacoes.push(variaveis);
          writeFileSync(path.join(variaveis.RECUPERACAO_PASTA, 'piloto-neondb.dump'), 'decifrado-ficticio');
          await new Promise<void>((ok) => (liberar = ok));
          return { codigo: 0, texto: 'RESULTADO: recuperacao_conferida (3 tabelas, 43 migrations no histórico)' };
        },
      }),
    );
    await new Promise((ok) => setTimeout(ok, 20));
    processo.emit('SIGINT');
    await new Promise((ok) => setTimeout(ok, 20));
    semSobras();
    expect(processo.saidas).toEqual([1]);
    liberar();
    const resultado = await r;
    expect(resultado).toMatchObject({ aprovada: false, codigo: 'ERR_CONFERENCIA_INTERROMPIDA' });
    expect(sinais).toEqual([{ sinal: 'fail', codigos: ['ERR_CONFERENCIA_INTERROMPIDA'] }]);
    expect(processo.exitCode).toBe(1);
    expect(processo.listenerCount('SIGINT')).toBe(0);
    expect(processo.listenerCount('SIGTERM')).toBe(0);
  });
});
