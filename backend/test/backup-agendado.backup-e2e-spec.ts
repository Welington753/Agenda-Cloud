// Caminho completo do backup agendado (lotes O1 e B1) com dados FICTÍCIOS,
// num PostgreSQL descartável com TLS. Nada aqui alcança Neon, B2 ou
// Healthchecks:
//
// - origem: banco `backup_origem_e2e`, lido por um papel só de leitura;
// - restauração: bancos criados e apagados pelo próprio backup no mesmo
//   servidor descartável;
// - armazenamento: simulador S3 local que confere a assinatura SigV4, o
//   Content-MD5 e o sha256 do corpo, guarda a retenção pedida, versiona cada
//   chave (como um bucket com Object Lock), lista por prefixo e lista as
//   versões (ListObjectVersions, paginado, com marcadores de exclusão);
// - monitor: simulador local do Healthchecks.io (checks `backup-diario`,
//   `backup-avisos` e `conferencia-mensal`), que guarda cada sinal e o
//   corpo enviado.
//
// O simulador S3 prova o que o script pede e confere, não o comportamento do
// B2 real (Object Lock, permissões da chave, arredondamento de datas). Isso
// fica para a primeira execução no repositório de operação.
//
// Requer DB_E2E_DIRECT_URL (superusuário do descartável, como no CI),
// NODE_EXTRA_CA_CERTS ou BACKUP_E2E_CA (certificado do descartável), PG_BIN e
// AGE_BIN. Com BACKUP_E2E_EXIGIR_FERRAMENTAS=true (o workflow), falta de
// qualquer um falha em vez de pular. Sem age instalado, BACKUP_E2E_AGE_SIMULADO
// troca o age por uma cifra de brinquedo e pula a recuperação, que precisa
// do age de verdade. A conferência mensal precisa também de initdb e
// pg_ctl em PG_BIN (pacote do servidor) e do openssl.
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { compararFotografias, fotografar } from '../scripts/operacao-piloto.mjs';
import {
  ARQUIVOS,
  assinarS3,
  clienteS3,
  executar,
  executarBackup,
  lerConfiguracao,
  type Configuracao,
  type Executar,
} from '../scripts/backup-agendado-lib.mjs';
import { chaveDeConsumo, ESTIMATIVA_PRESUMIDA_PADRAO_BYTES, lerChaveDeConsumo } from '../scripts/backup-consumo.mjs';

const URL_ADMIN = process.env.DB_E2E_DIRECT_URL ?? '';
const CA = process.env.BACKUP_E2E_CA ?? process.env.NODE_EXTRA_CA_CERTS ?? '';
const PG_BIN = process.env.PG_BIN ?? '';
const AGE_BIN = process.env.AGE_BIN ?? '';
const AGE_SIMULADO = process.env.BACKUP_E2E_AGE_SIMULADO === 'true';
const EXE = process.platform === 'win32' ? '.exe' : '';
const SERVIDOR_LOCAL = existsSync(path.join(PG_BIN, `initdb${EXE}`)) && existsSync(path.join(PG_BIN, `pg_ctl${EXE}`));
const ferramentas =
  URL_ADMIN !== '' &&
  existsSync(CA) &&
  existsSync(path.join(PG_BIN, `pg_dump${EXE}`)) &&
  (AGE_SIMULADO || existsSync(AGE_BIN));
if (process.env.BACKUP_E2E_EXIGIR_FERRAMENTAS === 'true' && (!ferramentas || AGE_SIMULADO || !SERVIDOR_LOCAL)) {
  throw new Error('backup-e2e: faltam DB_E2E_DIRECT_URL, o certificado, PG_BIN (com initdb e pg_ctl) ou AGE_BIN (age real)');
}

const ORIGEM = 'backup_origem_e2e';
const ESCRITOR = 'backup_escritor_e2e';
const RECUPERADO = 'backup_recuperado_e2e';
const LEITOR = 'backup_leitor_e2e';
const SENHA_LEITOR = `leitor-${randomBytes(9).toString('hex')}`;
const EMAIL_FICTICIO = 'cliente.ficticio.e2e@exemplo.invalid';
const SHA = 'f'.repeat(40);

const admin = ferramentas ? new URL(URL_ADMIN) : new URL('postgresql://x:y@127.0.0.1/z');
const urlDo = (usuario: string, senha: string, banco: string) =>
  `postgresql://${encodeURIComponent(usuario)}:${encodeURIComponent(senha)}@127.0.0.1:${admin.port || 5432}/${banco}?sslmode=verify-full`;

async function cliente(banco: string, usuario = decodeURIComponent(admin.username), senha = decodeURIComponent(admin.password)) {
  const c = new pg.Client({
    host: '127.0.0.1',
    port: Number(admin.port || 5432),
    user: usuario,
    password: senha,
    database: banco,
    ssl: { ca: readFileSync(CA, 'utf8'), servername: 'localhost', rejectUnauthorized: true },
  });
  await c.connect();
  return c;
}

// ---------- simuladores ----------

interface Objeto {
  corpo: Buffer;
  cabecalhos: Record<string, string>;
  criadoEm: Date;
  // Tamanho anunciado na listagem de versões, para simular um bucket grande
  // sem alocar o corpo.
  tamanho?: number;
}
// `objetos`: a versão atual de cada chave; `versoes`: todas, por
// `<chave>#<versão>`, na ordem de gravação; `marcadores`: marcadores de
// exclusão (o "hide" do B2), só listados.
const s3 = {
  objetos: new Map<string, Objeto>(),
  versoes: new Map<string, Objeto>(),
  marcadores: [] as string[],
  contador: 0,
  porPaginaDeVersoes: 1000,
  paginasDeVersoesPedidas: 0,
  falhaNoPut: 0,
  // Recusa só o registro de consumo (B2 recusando aquele PUT).
  recusarConsumo: false,
  falhaNaListagemDeVersoes: false,
  semRetencao: false,
  corromperDownload: false,
  assinaturasInvalidas: 0,
  // Grava e derruba a conexão sem responder (timeout depois de receber).
  perderRespostaDoPut: '',
  // Com a perda acima, os HEADs seguintes também ficam sem resposta.
  perderTambemOsHeads: false,
  headSemResposta: false,
};
const hc = { sinais: [] as { check: string; sinal: string; corpo: string }[], recusarOk: false };
const sinaisDe = (check: string) => hc.sinais.filter((x) => x.check === check).map((x) => x.sinal);
const corposDe = (check: string) => hc.sinais.filter((x) => x.check === check).map((x) => x.corpo);
let servidorS3: Server;
let servidorHc: Server;
let portaS3 = 0;
let portaHc = 0;
const BALDE = '/balde-ficticio-e2e/';
const urlHc = (check: string) => `http://127.0.0.1:${portaHc}/${check}`;

/** Chaves do backup no simulador (sem os registros de consumo). */
const doBackup = () => [...s3.objetos.keys()].filter((k) => !k.startsWith(`${BALDE}piloto/consumo/`));
/** Registros de consumo gravados, já lidos pela chave. */
const consumoGravado = () =>
  [...s3.objetos.keys()].filter((k) => k.startsWith(`${BALDE}piloto/consumo/`)).map((k) => ({ chave: k, ...lerChaveDeConsumo(k)! }));

/** Grava direto no simulador (estado anterior do bucket), sem HTTP. */
function semear(chave: string, corpo: Buffer, { criadoEm = new Date(), tamanho }: { criadoEm?: Date; tamanho?: number } = {}) {
  const nova = `v${++s3.contador}`;
  const objeto: Objeto = { corpo, cabecalhos: { 'x-amz-version-id': nova }, criadoEm, tamanho };
  s3.objetos.set(`${BALDE}${chave}`, objeto);
  s3.versoes.set(`${BALDE}${chave}#${nova}`, objeto);
}

const xml = (t: string) => t.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

const ler = (req: IncomingMessage) =>
  new Promise<Buffer>((resolve) => {
    const partes: Buffer[] = [];
    req.on('data', (p: Buffer) => partes.push(p));
    req.on('end', () => resolve(Buffer.concat(partes)));
  });

function assinaturaConfere(req: IncomingMessage, corpo: Buffer) {
  const autorizacao = String(req.headers.authorization ?? '');
  const assinados = /SignedHeaders=([^,]+)/.exec(autorizacao)?.[1].split(';') ?? [];
  const cabecalhos: Record<string, string> = {};
  for (const nome of assinados) if (nome !== 'host' && nome !== 'x-amz-date') cabecalhos[nome] = String(req.headers[nome] ?? '');
  const amz = String(req.headers['x-amz-date'] ?? '');
  const agora = new Date(`${amz.slice(0, 4)}-${amz.slice(4, 6)}-${amz.slice(6, 8)}T${amz.slice(9, 11)}:${amz.slice(11, 13)}:${amz.slice(13, 15)}Z`);
  const hash = createHash('sha256').update(corpo).digest('hex');
  if (req.headers['x-amz-content-sha256'] !== hash) return false;
  const esperado = assinarS3({
    metodo: req.method ?? '',
    url: `http://127.0.0.1:${portaS3}${req.url}`,
    cabecalhos,
    hashDoCorpo: hash,
    chaveId: 'chave-ficticia',
    chaveSecreta: 'segredo-ficticio-do-simulador',
    regiao: 'us-west-004',
    agora,
  });
  return esperado.authorization === autorizacao;
}

async function iniciarSimuladores() {
  servidorS3 = createServer(async (req, res) => {
    const corpo = await ler(req);
    if (!assinaturaConfere(req, corpo)) {
      s3.assinaturasInvalidas++;
      res.writeHead(403).end();
      return;
    }
    const url = new URL(req.url ?? '/', 'http://simulador');
    const chave = decodeURIComponent(url.pathname);
    const versao = url.searchParams.get('versionId');
    if (req.method === 'GET' && url.searchParams.has('versions')) {
      s3.paginasDeVersoesPedidas++;
      if (s3.falhaNaListagemDeVersoes) {
        res.writeHead(500).end();
        return;
      }
      const raiz = `${chave}/`;
      const prefixo = url.searchParams.get('prefix') ?? '';
      const todas = [...s3.versoes.entries()]
        .filter(([k]) => k.startsWith(raiz + prefixo))
        .map(([k, o]) => {
          const [nome, versao] = [k.slice(raiz.length, k.lastIndexOf('#')), k.slice(k.lastIndexOf('#') + 1)];
          return { nome, versao, o, atual: s3.objetos.get(`${raiz}${nome}`) === o };
        })
        .sort((a, b) => (a.nome === b.nome ? Number(b.versao.slice(1)) - Number(a.versao.slice(1)) : a.nome < b.nome ? -1 : 1));
      const [marcaChave, marcaVersao] = [url.searchParams.get('key-marker'), url.searchParams.get('version-id-marker')];
      const inicio = marcaChave ? todas.findIndex((v) => v.nome === marcaChave && v.versao === marcaVersao) + 1 : 0;
      const pagina = todas.slice(inicio, inicio + s3.porPaginaDeVersoes);
      const truncada = inicio + pagina.length < todas.length;
      const ultima = pagina.at(-1);
      const marcadores = inicio === 0 ? s3.marcadores.filter((k) => k.startsWith(prefixo)) : [];
      res.writeHead(200, { 'content-type': 'application/xml' }).end(
        `<ListVersionsResult><IsTruncated>${truncada}</IsTruncated>${truncada ? `<NextKeyMarker>${xml(ultima!.nome)}</NextKeyMarker><NextVersionIdMarker>${ultima!.versao}</NextVersionIdMarker>` : ''}` +
          pagina
            .map(
              (v) =>
                `<Version><Key>${xml(v.nome)}</Key><VersionId>${v.versao}</VersionId><IsLatest>${v.atual}</IsLatest><LastModified>${v.o.criadoEm.toISOString()}</LastModified><Size>${v.o.tamanho ?? v.o.corpo.length}</Size></Version>`,
            )
            .join('') +
          marcadores.map((k) => `<DeleteMarker><Key>${xml(k)}</Key><IsLatest>true</IsLatest></DeleteMarker>`).join('') +
          '</ListVersionsResult>',
      );
      return;
    }
    if (req.method === 'GET' && url.searchParams.get('list-type') === '2') {
      const raiz = `${chave}/`;
      const prefixo = url.searchParams.get('prefix') ?? '';
      const chaves = [...s3.objetos.keys()].filter((k) => k.startsWith(raiz + prefixo)).map((k) => k.slice(raiz.length));
      res.writeHead(200, { 'content-type': 'application/xml' }).end(`<ListBucketResult>${chaves.map((k) => `<Contents><Key>${k}</Key></Contents>`).join('')}</ListBucketResult>`);
      return;
    }
    if (req.method === 'PUT') {
      if (s3.falhaNoPut) {
        res.writeHead(s3.falhaNoPut).end();
        return;
      }
      if (s3.recusarConsumo && chave.startsWith(`${BALDE}piloto/consumo/`)) {
        res.writeHead(503).end();
        return;
      }
      const md5 = createHash('md5').update(corpo).digest('base64');
      if (req.headers['content-md5'] !== md5) {
        res.writeHead(400).end();
        return;
      }
      const nova = `v${++s3.contador}`;
      const objeto: Objeto = {
        corpo,
        criadoEm: new Date(),
        cabecalhos: {
          'x-amz-version-id': nova,
          'x-amz-meta-sha256': String(req.headers['x-amz-meta-sha256']),
          ...(s3.semRetencao
            ? {}
            : {
                'x-amz-object-lock-mode': String(req.headers['x-amz-object-lock-mode']),
                'x-amz-object-lock-retain-until-date': String(req.headers['x-amz-object-lock-retain-until-date']),
              }),
        },
      };
      s3.objetos.set(chave, objeto);
      s3.versoes.set(`${chave}#${nova}`, objeto);
      if (s3.perderRespostaDoPut && chave.endsWith(s3.perderRespostaDoPut)) {
        s3.headSemResposta = s3.perderTambemOsHeads;
        req.socket.destroy();
        return;
      }
      res.writeHead(200, { 'x-amz-version-id': nova }).end();
      return;
    }
    if (req.method === 'HEAD' && s3.headSemResposta) {
      req.socket.destroy();
      return;
    }
    const objeto = versao ? s3.versoes.get(`${chave}#${versao}`) : s3.objetos.get(chave);
    if (!objeto) {
      res.writeHead(404).end();
      return;
    }
    if (req.method === 'HEAD') {
      res.writeHead(200, { ...objeto.cabecalhos, 'content-length': String(objeto.corpo.length) }).end();
      return;
    }
    const enviado = s3.corromperDownload ? Buffer.concat([objeto.corpo.subarray(1), Buffer.from('x')]) : objeto.corpo;
    res.writeHead(200, { 'content-length': String(enviado.length) }).end(enviado);
  });
  // Healthchecks: POST /<check> (sucesso), /<check>/start, /<check>/fail.
  servidorHc = createServer(async (req, res) => {
    const corpo = (await ler(req)).toString('utf8');
    const [check, sinal = 'ok'] = new URL(req.url ?? '/', 'http://x').pathname.split('/').filter(Boolean);
    hc.sinais.push({ check, sinal, corpo });
    res.writeHead(req.method !== 'POST' || (sinal === 'ok' && check === 'backup-diario' && hc.recusarOk) ? 500 : 200).end('OK');
  });
  const ouvir = (s: Server) => new Promise<number>((r) => s.listen(0, '127.0.0.1', () => r((s.address() as { port: number }).port)));
  portaS3 = await ouvir(servidorS3);
  portaHc = await ouvir(servidorHc);
}

// ---------- age (real, ou simulado sem o binário) ----------

const CABECALHO_AGE = Buffer.from('age-encryption.org/v1\n');
const ageSimulado: Executar = async (exe, args) => {
  if (args[0] === '--version') return { codigo: 0, stdout: 'v0.0.0-simulado', stderr: '' };
  const [entrada, saida] = [args.at(-1)!, args[args.indexOf('-o') + 1]];
  const claro = readFileSync(entrada);
  if (args[0] === '-r') writeFileSync(saida, Buffer.concat([CABECALHO_AGE, Buffer.from(claro.map((b) => b ^ 0x5a))]));
  else writeFileSync(saida, Buffer.from(claro.subarray(CABECALHO_AGE.length).map((b) => b ^ 0x5a)));
  return { codigo: 0, stdout: '', stderr: '' };
};
const processoPadrao: Executar = (exe, args, env) => (AGE_SIMULADO && exe === 'age-simulado' ? ageSimulado(exe, args) : executar(exe, args, env));

// ---------- ambiente do ensaio ----------

let pasta: string;
let temporaria: string;
let identidade: string;
let destinatario: string;

function ambiente(ajuste: Record<string, string | undefined> = {}) {
  return {
    BACKUP_MODO: 'ensaio',
    PILOTO_BACKUP_URL: urlDo(LEITOR, SENHA_LEITOR, ORIGEM),
    BACKUP_ORIGEM_CA: CA,
    RESTAURACAO_URL: urlDo(decodeURIComponent(admin.username), decodeURIComponent(admin.password), admin.pathname.slice(1) || 'postgres'),
    RESTAURACAO_CA: CA,
    AGE_RECIPIENT: destinatario,
    AGE_BIN: AGE_SIMULADO ? 'age-simulado' : AGE_BIN,
    PG_BIN,
    B2_ENDPOINT: `http://127.0.0.1:${portaS3}`,
    B2_BUCKET: 'balde-ficticio-e2e',
    B2_KEY_ID: 'chave-ficticia',
    B2_APP_KEY: 'segredo-ficticio-do-simulador',
    HC_PING_BACKUP: urlHc('backup-diario'),
    HC_PING_AVISOS: urlHc('backup-avisos'),
    BACKUP_CODIGO_SHA: SHA,
    BACKUP_PASTA_TEMP: temporaria,
    ...ajuste,
  };
}

const config = (ajuste?: Record<string, string | undefined>): Configuracao => lerConfiguracao(ambiente(ajuste));

async function rodarBackup(deps: Parameters<typeof executarBackup>[1] = {}, ajuste?: Record<string, string | undefined>) {
  const linhas: string[] = [];
  try {
    const resumo = await executarBackup(config(ajuste), { executarProcesso: processoPadrao, log: (l) => linhas.push(l), esperar: async () => {}, ...deps });
    return { resumo, linhas, erro: null as string | null };
  } catch (erro) {
    return { resumo: null, linhas, erro: (erro as Error).message };
  }
}

const sobrasNaTemporaria = () => readdirSync(temporaria).filter((n) => n.startsWith('agenda-cloud-backup-'));
async function bancosDeConferencia() {
  const c = await cliente(admin.pathname.slice(1) || 'postgres');
  try {
    return (await c.query("SELECT count(*)::int AS n FROM pg_database WHERE datname LIKE 'conferencia_%'")).rows[0].n as number;
  } finally {
    await c.end();
  }
}

function semNadaSensivel(texto: string) {
  for (const proibido of [SENHA_LEITOR, decodeURIComponent(admin.password), 'segredo-ficticio-do-simulador', EMAIL_FICTICIO, 'clientes', 'agendamentos', 'postgresql://', 'AGE-SECRET-KEY-']) {
    expect(texto).not.toContain(proibido);
  }
}

/** Nada sensível nos sinais ao monitor nem nos registros de consumo. */
function monitorEConsumoLimpos() {
  for (const { corpo } of hc.sinais) {
    semNadaSensivel(corpo);
    expect(corpo).toMatch(/^([A-Z][A-Z0-9_-]{1,79})?( [A-Z][A-Z0-9_-]{1,79})*$/);
  }
  for (const { chave } of consumoGravado()) semNadaSensivel(s3.objetos.get(chave)!.corpo.toString('utf8'));
}

// Chave X25519 clássica: o age 1.4 gera pós-quântica por padrão, que o age
// do job (Ubuntu, 1.1) não cifra. Versões antigas não conhecem -pq=false.
function gerarIdentidade(arquivo: string) {
  const keygen = path.join(path.dirname(AGE_BIN), `age-keygen${EXE}`);
  if (spawnSync(keygen, ['-pq=false', '-o', arquivo]).status !== 0) expect(spawnSync(keygen, ['-o', arquivo]).status).toBe(0);
  return /# public key: (age1[0-9a-z]+)/.exec(readFileSync(arquivo, 'utf8'))![1];
}

const hojeUtc = (deslocamentoDias = 0) => new Date(Date.now() + deslocamentoDias * 86_400_000).toISOString().slice(0, 10);

describe.skipIf(!ferramentas)('backup agendado: caminho completo com dados fictícios', () => {
  beforeAll(async () => {
    pasta = mkdtempSync(path.join(tmpdir(), 'backup-e2e-'));
    temporaria = path.join(pasta, 'runner-temp');
    mkdirSync(temporaria);
    if (AGE_SIMULADO) {
      destinatario = 'age1ql3z7hjy54pw3hyww5ayyfg7zqgvc7w3j2elw8zmrj2kg5sfn9aqmcac8p';
    } else {
      identidade = path.join(pasta, 'identidade-de-teste.txt');
      destinatario = gerarIdentidade(identidade);
    }
    await iniciarSimuladores();

    const a = await cliente(admin.pathname.slice(1) || 'postgres');
    try {
      await a.query(`DROP DATABASE IF EXISTS ${ORIGEM} WITH (FORCE)`);
      await a.query(`DROP DATABASE IF EXISTS ${RECUPERADO} WITH (FORCE)`);
      await a.query(`DROP ROLE IF EXISTS ${LEITOR}`);
      await a.query(`DROP ROLE IF EXISTS ${ESCRITOR}`);
      await a.query(`CREATE DATABASE ${ORIGEM}`);
      await a.query(`CREATE DATABASE ${RECUPERADO}`);
      await a.query(`CREATE ROLE ${LEITOR} LOGIN PASSWORD '${SENHA_LEITOR}'`);
    } finally {
      await a.end();
    }
    const o = await cliente(ORIGEM);
    try {
      await o.query(`
        CREATE TABLE typeorm_migrations (id serial PRIMARY KEY, "timestamp" bigint NOT NULL, name varchar NOT NULL);
        INSERT INTO typeorm_migrations ("timestamp", name) SELECT 1700000000000 + g, 'MigrationFicticia' || g FROM generate_series(1, 11) g;
        CREATE TABLE clientes (id serial PRIMARY KEY, nome text NOT NULL, email text, criado_em timestamptz NOT NULL DEFAULT '2026-01-01T00:00:00Z');
        INSERT INTO clientes (nome, email) SELECT 'Cliente fictício ' || g, 'c' || g || '@exemplo.invalid' FROM generate_series(1, 500) g;
        INSERT INTO clientes (nome, email) VALUES ('Cliente marcador', '${EMAIL_FICTICIO}');
        CREATE TABLE agendamentos (id serial PRIMARY KEY, cliente_id int NOT NULL REFERENCES clientes(id), inicio timestamptz NOT NULL, valor_centavos bigint NOT NULL, observacao text);
        INSERT INTO agendamentos (cliente_id, inicio, valor_centavos, observacao)
          SELECT 1 + (g % 500), '2026-10-01T12:00:00Z'::timestamptz + g * interval '30 min', 4500 + g, 'Observação fictícia ' || g FROM generate_series(1, 2000) g;
        REVOKE CREATE ON SCHEMA public FROM PUBLIC;
        GRANT USAGE ON SCHEMA public TO ${LEITOR};
        GRANT SELECT ON ALL TABLES IN SCHEMA public TO ${LEITOR};
        GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO ${LEITOR};
      `);
    } finally {
      await o.end();
    }
  });

  afterAll(async () => {
    servidorS3?.close();
    servidorHc?.close();
    if (!ferramentas) return;
    const a = await cliente(admin.pathname.slice(1) || 'postgres');
    try {
      await a.query(`DROP DATABASE IF EXISTS ${ORIGEM} WITH (FORCE)`);
      await a.query(`DROP DATABASE IF EXISTS ${RECUPERADO} WITH (FORCE)`);
      await a.query(`DROP ROLE IF EXISTS ${LEITOR}`);
      await a.query(`DROP ROLE IF EXISTS ${ESCRITOR}`);
    } finally {
      await a.end();
    }
    rmSync(pasta, { recursive: true, force: true });
  });

  beforeEach(() => {
    s3.objetos.clear();
    s3.versoes.clear();
    Object.assign(s3, {
      marcadores: [],
      porPaginaDeVersoes: 1000,
      paginasDeVersoesPedidas: 0,
      falhaNoPut: 0,
      recusarConsumo: false,
      falhaNaListagemDeVersoes: false,
      semRetencao: false,
      corromperDownload: false,
      assinaturasInvalidas: 0,
      perderRespostaDoPut: '',
      perderTambemOsHeads: false,
      headSemResposta: false,
    });
    Object.assign(hc, { sinais: [], recusarOk: false });
  });

  async function esperarFalha(resultado: Awaited<ReturnType<typeof rodarBackup>>, codigo: string) {
    expect(resultado.erro).toBe(codigo);
    expect(resultado.linhas).not.toContain('RESULTADO: backup_ok');
    expect(sinaisDe('backup-diario')).toEqual(['start', 'fail']);
    expect(corposDe('backup-diario')[1]).toBe(codigo);
    expect([...s3.objetos.keys()].some((k) => k.endsWith(ARQUIVOS.resumo))).toBe(false);
    // A falha também conta no consumo do mês (tocou o Neon) e fecha os
    // avisos.
    expect(consumoGravado()).toHaveLength(1);
    expect(consumoGravado()[0].base).not.toBe('sem-neon');
    expect(sinaisDe('backup-avisos')).toHaveLength(1);
    monitorEConsumoLimpos();
    expect(sobrasNaTemporaria()).toEqual([]);
    expect(await bancosDeConferencia()).toBe(0);
    semNadaSensivel(resultado.linhas.join('\n'));
  }

  it('faz o backup, restaura, cifra, envia e confere; o check-in ok é o último passo', async () => {
    const inicio = performance.now();
    const { resumo, linhas, erro } = await rodarBackup();
    const duracao = Math.round(performance.now() - inicio);
    expect(erro).toBeNull();
    expect(linhas.at(-1)).toBe('RESULTADO: backup_ok');
    expect(linhas).toContain('PAPEL: somente leitura');
    expect(linhas).toContain('RESTAURACAO_IGUAL: true');
    expect(sinaisDe('backup-diario')).toEqual(['start', 'ok']);
    expect(sinaisDe('backup-avisos')).toEqual(['ok']);
    expect(linhas).toContain('AVISOS: nenhum');
    expect(s3.assinaturasInvalidas).toBe(0);

    // Consumo: estimativa (não medição) a partir do SQL plano, registrada
    // com o valor na chave, e somada ao mês.
    expect(linhas.some((l) => /^TRANSFERENCIA_ESTIMADA: \d+ bytes \(estimativa, nao medicao/.test(l))).toBe(true);
    expect(resumo!.consumo).toMatchObject({ nivel: 'normal', base: 'estimada', execucoesNoMes: 1, crescimento: 'sem base' });
    expect(consumoGravado()).toEqual([expect.objectContaining({ base: 'estimada', bytes: resumo!.consumo!.estimativaDestaExecucao })]);
    expect(s3.objetos.get(consumoGravado()[0].chave)!.cabecalhos['x-amz-object-lock-mode']).toBe('COMPLIANCE');
    // Armazenamento pelas versões (o dump e o manifesto; o resumo e o
    // registro de consumo vêm depois da contagem).
    expect(resumo!.armazenamento).toMatchObject({ versoes: 2, marcadores: 0, avisos: [] });
    monitorEConsumoLimpos();

    const chaves = doBackup().sort();
    expect(chaves).toHaveLength(3);
    expect(chaves.every((k) => k.startsWith(`/balde-ficticio-e2e/${resumo!.objetos.dump.chave.split('/').slice(0, -1).join('/')}/`))).toBe(true);
    for (const k of chaves) expect(s3.objetos.get(k)!.cabecalhos['x-amz-object-lock-mode']).toBe('COMPLIANCE');
    // O resumo aponta a versão exata de cada arquivo gravado.
    for (const nome of ['dump', 'manifesto'] as const) {
      expect(resumo!.objetos[nome].versao).toBe(s3.objetos.get(`/balde-ficticio-e2e/${resumo!.objetos[nome].chave}`)!.cabecalhos['x-amz-version-id']);
    }

    // Nada claro no armazenamento: nem dado de cliente nem nome de tabela.
    for (const o of s3.objetos.values()) {
      expect(o.corpo.includes(Buffer.from(EMAIL_FICTICIO))).toBe(false);
      expect(o.corpo.includes(Buffer.from('agendamentos'))).toBe(false);
    }
    const resumoGuardado = s3.objetos.get(`/balde-ficticio-e2e/${resumo!.objetos.dump.chave.replace(ARQUIVOS.dump, ARQUIVOS.resumo)}`)!;
    expect(JSON.parse(resumoGuardado.corpo.toString())).toMatchObject({ completo: true, tipo: resumo!.tipo, tabelas: 3, commit: SHA });
    semNadaSensivel(linhas.join('\n'));
    expect(sobrasNaTemporaria()).toEqual([]);
    expect(await bancosDeConferencia()).toBe(0);

    // Fora do console do Vitest, para aparecer no log do job.
    process.stdout.write(
      `MEDIDA_BACKUP_E2E: total=${duracao}ms etapas=${JSON.stringify(resumo!.duracoesMs)} dumpClaro=${resumo!.dumpClaroBytes}B dumpCifrado=${resumo!.objetos.dump.bytes}B manifestoCifrado=${resumo!.objetos.manifesto.bytes}B resumo=${resumoGuardado.corpo.length}B transferenciaEstimada=${resumo!.consumo!.estimativaDestaExecucao}B ageSimulado=${AGE_SIMULADO}\n`,
    );
  });

  it.skipIf(AGE_SIMULADO)('recupera com a chave offline num banco vazio, sem GitHub nem Neon (script de recuperação)', async () => {
    const { resumo } = await rodarBackup();
    const baixados = path.join(pasta, 'baixados-do-b2');
    mkdirSync(baixados, { recursive: true });
    // Como na emergência: o resumo da pasta diz a versão de cada arquivo, e
    // os arquivos vêm do armazenamento (GET assinado), não da memória do teste.
    const armazenamento = clienteS3({
      endpoint: `http://127.0.0.1:${portaS3}`,
      regiao: 'us-west-004',
      bucket: 'balde-ficticio-e2e',
      chaveId: 'chave-ficticia',
      chaveSecreta: 'segredo-ficticio-do-simulador',
    });
    const resumoGuardado = await armazenamento.baixar(resumo!.objetos.dump.chave.replace(ARQUIVOS.dump, ARQUIVOS.resumo));
    expect(resumoGuardado.status).toBe(200);
    writeFileSync(path.join(baixados, ARQUIVOS.resumo), resumoGuardado.corpo!);
    const doResumo = JSON.parse(resumoGuardado.corpo!.toString());
    for (const [nome, objeto] of [
      [ARQUIVOS.dump, doResumo.objetos.dump],
      [ARQUIVOS.manifesto, doResumo.objetos.manifesto],
    ] as const) {
      const baixado = await armazenamento.baixar(objeto.chave, objeto.versao);
      expect(baixado.status).toBe(200);
      writeFileSync(path.join(baixados, nome), baixado.corpo!);
    }
    const saida = await new Promise<{ codigo: number | null; texto: string }>((resolve) => {
      const filho = spawn(process.execPath, ['scripts/recuperar-backup-piloto.mjs'], {
        env: {
          SystemRoot: process.env.SystemRoot,
          RECUPERACAO_DUMP: path.join(baixados, ARQUIVOS.dump),
          RECUPERACAO_MANIFESTO: path.join(baixados, ARQUIVOS.manifesto),
          RECUPERACAO_RESUMO: path.join(baixados, ARQUIVOS.resumo),
          RECUPERACAO_IDENTIDADE: identidade,
          RECUPERACAO_URL: urlDo(decodeURIComponent(admin.username), decodeURIComponent(admin.password), RECUPERADO),
          RECUPERACAO_CA: CA,
          RECUPERACAO_PASTA: pasta,
          AGE_BIN,
          PG_BIN,
        },
      });
      let texto = '';
      filho.stdout.on('data', (d) => (texto += d));
      filho.stderr.on('data', (d) => (texto += d));
      filho.on('close', (codigo) => resolve({ codigo, texto }));
    });
    expect(saida.texto).toContain('CIFRADOS_CONFEREM_COM_RESUMO: true');
    expect(saida.texto).toContain('SHA256_CONFERE: true');
    expect(saida.texto).toContain('RESULTADO: recuperacao_conferida (3 tabelas, 11 migrations no histórico)');
    expect(saida.texto).toContain('DECIFRADOS_APAGADOS: true');
    expect(saida.codigo).toBe(0);
    semNadaSensivel(saida.texto);
    expect(readFileSync(identidade, 'utf8').split('\n').some((l) => l.startsWith('AGE-SECRET-KEY-') && saida.texto.includes(l))).toBe(false);

    // Prova independente do manifesto: o banco recuperado é igual à origem
    // (sem escrita desde o backup), tabela por tabela.
    const [o, r] = [await cliente(ORIGEM), await cliente(RECUPERADO)];
    try {
      await o.query('BEGIN TRANSACTION READ ONLY');
      await r.query('BEGIN TRANSACTION READ ONLY');
      const [daOrigem, doRecuperado] = [await fotografar(o), await fotografar(r)];
      expect(compararFotografias(daOrigem, doRecuperado).iguais).toBe(true);
      expect(doRecuperado.contagens).toEqual({ agendamentos: 2000, clientes: 501, typeorm_migrations: 11 });
    } finally {
      await o.end();
      await r.end();
    }

    // Destino não vazio (como o piloto em uso): recusado antes de restaurar.
    const segunda = spawnSync(process.execPath, ['scripts/recuperar-backup-piloto.mjs'], {
      env: {
        SystemRoot: process.env.SystemRoot,
        RECUPERACAO_DUMP: path.join(baixados, ARQUIVOS.dump),
        RECUPERACAO_MANIFESTO: path.join(baixados, ARQUIVOS.manifesto),
        RECUPERACAO_IDENTIDADE: identidade,
        RECUPERACAO_URL: urlDo(decodeURIComponent(admin.username), decodeURIComponent(admin.password), RECUPERADO),
        RECUPERACAO_CA: CA,
        RECUPERACAO_PASTA: pasta,
        AGE_BIN,
        PG_BIN,
      },
      encoding: 'utf8',
    });
    expect(segunda.status).toBe(1);
    expect(segunda.stdout).toContain('ERRO: ERR_BANCO_DE_DESTINO_NAO_ESTA_VAZIO');
  });

  it('escrita depois do snapshot não entra no backup nem quebra a conferência', async () => {
    const contar = async (banco: string) => {
      const c = await cliente(banco);
      try {
        return (await c.query('SELECT count(*)::int AS n FROM clientes')).rows[0].n as number;
      } finally {
        await c.end();
      }
    };
    const antes = await contar(ORIGEM);
    let restaurados = -1;
    const { resumo, erro } = await rodarBackup({
      aoExportarSnapshot: async () => {
        const o = await cliente(ORIGEM);
        await o.query("INSERT INTO clientes (nome) VALUES ('Escrita concorrente fictícia')");
        await o.end();
      },
      aposRestaurar: async (destino) => {
        restaurados = await contar(destino.database);
      },
    });
    expect(erro).toBeNull();
    expect(resumo!.tabelas).toBe(3);
    // O dump é do snapshot exportado (o mesmo da fotografia), não do momento
    // em que o pg_dump rodou.
    expect(restaurados).toBe(antes);
    expect(await contar(ORIGEM)).toBe(antes + 1);
    expect(sinaisDe('backup-diario')).toEqual(['start', 'ok']);
  });

  it('recusa papel que pode escrever, antes do dump', async () => {
    const r = await rodarBackup({}, { PILOTO_BACKUP_URL: urlDo(decodeURIComponent(admin.username), decodeURIComponent(admin.password), ORIGEM) });
    await esperarFalha(r, 'ERR_PAPEL_NAO_E_SOMENTE_LEITURA');
    expect(r.linhas.find((l) => l.startsWith('PAPEL:'))).toContain('ERR_PAPEL_SUPERUSUARIO');
  });

  it('recusa escrita efetiva que o nome do papel e o modo da transação não mostram: por coluna e por SET ROLE', async () => {
    const o = await cliente(ORIGEM);
    try {
      await o.query(`GRANT UPDATE (observacao) ON agendamentos TO ${LEITOR}`);
      const porColuna = await rodarBackup();
      await esperarFalha(porColuna, 'ERR_PAPEL_NAO_E_SOMENTE_LEITURA');
      expect(porColuna.linhas).toContain('PAPEL: ERR_PAPEL_PODE_ESCREVER');
      await o.query(`REVOKE UPDATE (observacao) ON agendamentos FROM ${LEITOR}`);

      hc.sinais = [];
      s3.objetos.clear();
      s3.versoes.clear();
      await o.query(`CREATE ROLE ${ESCRITOR} NOLOGIN`);
      await o.query(`GRANT INSERT ON clientes TO ${ESCRITOR}`);
      // Sem herança: has_table_privilege do leitor continua falso, mas ele
      // pode fazer SET ROLE e escrever.
      await o.query(`GRANT ${ESCRITOR} TO ${LEITOR} WITH INHERIT FALSE`);
      const porMembro = await rodarBackup();
      await esperarFalha(porMembro, 'ERR_PAPEL_NAO_E_SOMENTE_LEITURA');
      expect(porMembro.linhas).toContain('PAPEL: ERR_PAPEL_MEMBRO_DE_OUTRO_PAPEL');
    } finally {
      await o.query(`REVOKE UPDATE (observacao) ON agendamentos FROM ${LEITOR}`);
      await o.query(
        `DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${ESCRITOR}') THEN REVOKE ALL ON clientes FROM ${ESCRITOR}; REVOKE ${ESCRITOR} FROM ${LEITOR}; DROP ROLE ${ESCRITOR}; END IF; END $$`,
      );
      await o.end();
    }
  });

  it('erro inesperado: o /fail leva ERR_INESPERADO, nunca a mensagem livre do erro', async () => {
    // Um erro que não é uma parada conhecida, no meio do backup (o log é o
    // ponto de injeção mais simples; na vida real, um erro do driver).
    let lancou = false;
    const r = await rodarBackup({
      log: (linha) => {
        if (!lancou && linha.startsWith('DUMP: executando')) {
          lancou = true;
          throw new Error('ECONNRESET');
        }
      },
    });
    expect(lancou).toBe(true);
    expect(r.erro).toBe('ECONNRESET');
    expect(sinaisDe('backup-diario')).toEqual(['start', 'fail']);
    expect(corposDe('backup-diario')[1]).toBe('ERR_INESPERADO');
    expect(corposDe('backup-diario')[1]).not.toContain('ECONNRESET');
    monitorEConsumoLimpos();
    expect(sobrasNaTemporaria()).toEqual([]);
  });

  it('falha do pg_dump: nada é enviado, o detalhe sai sem a senha e o consumo entra presumido', async () => {
    const falhar: Executar = async (exe, args, env) =>
      args[0] === '-Fc' ? { codigo: 1, stdout: '', stderr: `pg_dump: erro de conexão para ${LEITOR} senha ${SENHA_LEITOR}` } : processoPadrao(exe, args, env);
    const r = await rodarBackup({ executarProcesso: falhar });
    await esperarFalha(r, 'ERR_PG_DUMP');
    expect(doBackup()).toEqual([]);
    // Sem execução medida no mês: o padrão conservador.
    expect(consumoGravado()).toEqual([expect.objectContaining({ base: 'presumida', bytes: ESTIMATIVA_PRESUMIDA_PADRAO_BYTES })]);

    // Com uma execução medida antes no mês, a falha conta a última estimativa.
    const bom = await rodarBackup();
    hc.sinais = [];
    const deNovo = await rodarBackup({ executarProcesso: falhar });
    expect(deNovo.erro).toBe('ERR_PG_DUMP');
    const presumidas = consumoGravado().filter((c) => c.base === 'presumida');
    expect(presumidas.map((c) => c.bytes)).toEqual([ESTIMATIVA_PRESUMIDA_PADRAO_BYTES, bom.resumo!.consumo!.estimativaDestaExecucao]);
    monitorEConsumoLimpos();
  });

  it('falha do pg_restore: nada é enviado e o banco de conferência é apagado', async () => {
    const falhar: Executar = async (exe, args, env) => (args[0] === '-d' ? { codigo: 1, stdout: '', stderr: 'pg_restore: erro simulado' } : processoPadrao(exe, args, env));
    const r = await rodarBackup({ executarProcesso: falhar });
    await esperarFalha(r, 'ERR_PG_RESTORE');
    expect(doBackup()).toEqual([]);
  });

  it('restauração diferente do snapshot: nada é enviado', async () => {
    const r = await rodarBackup({
      aposRestaurar: async (destino) => {
        const c = await cliente(destino.database);
        await c.query('DELETE FROM agendamentos WHERE id = 1');
        await c.end();
      },
    });
    await esperarFalha(r, 'ERR_RESTAURACAO_DIFERENTE_DO_SNAPSHOT');
    expect(r.linhas).toContain('DIVERGENCIAS: contagem=1 md5=0 ausentes=0 sobrando=0');
    expect(doBackup()).toEqual([]);
  });

  it('falha do age, ou age que não cifrou: nada é enviado', async () => {
    const falhar: Executar = async (exe, args, env) => (args[0] === '-r' ? { codigo: 1, stdout: '', stderr: 'age: erro simulado' } : processoPadrao(exe, args, env));
    await esperarFalha(await rodarBackup({ executarProcesso: falhar }), 'ERR_CRIPTOGRAFIA');
    hc.sinais = [];
    s3.objetos.clear();
    s3.versoes.clear();
    const copiar: Executar = async (exe, args, env) => {
      if (args[0] !== '-r') return processoPadrao(exe, args, env);
      writeFileSync(args[args.indexOf('-o') + 1], Buffer.concat([CABECALHO_AGE, readFileSync(args.at(-1)!)]));
      return { codigo: 0, stdout: '', stderr: '' };
    };
    await esperarFalha(await rodarBackup({ executarProcesso: copiar }), 'ERR_CRIPTOGRAFIA_FORMATO_INESPERADO');
    expect(doBackup()).toEqual([]);
  });

  it('armazenamento recusa o envio (e também o registro de consumo, que vira aviso)', async () => {
    s3.falhaNoPut = 503;
    const r = await rodarBackup();
    expect(r.erro).toBe('ERR_ENVIO');
    expect(sinaisDe('backup-diario')).toEqual(['start', 'fail']);
    expect(consumoGravado()).toEqual([]);
    expect(r.linhas).toContain('CONSUMO_REGISTRADO: nao');
    expect(corposDe('backup-avisos')[0]).toContain('CONSUMO_NAO_REGISTRADO');
    expect(sobrasNaTemporaria()).toEqual([]);
    monitorEConsumoLimpos();
  });

  it('objeto gravado sem retenção: falha e o resumo não é enviado', async () => {
    s3.semRetencao = true;
    const r = await rodarBackup();
    await esperarFalha(r, 'ERR_OBJETO_ENVIADO_NAO_CONFERE');
    expect(r.linhas.find((l) => l.startsWith('OBJETO piloto-neondb.dump.age:'))).toContain('ERR_OBJETO_SEM_RETENCAO_COMPLIANCE');
  });

  it('download diferente do enviado: falha e o resumo não é enviado', async () => {
    s3.corromperDownload = true;
    await esperarFalha(await rodarBackup(), 'ERR_DOWNLOAD_DIFERENTE_DO_ENVIADO');
  });

  it('sinal de sucesso não aceito: o backup continua concluído; é falha de monitoramento, sem /fail', async () => {
    hc.recusarOk = true;
    const r = await rodarBackup();
    expect(r.erro).toBeNull();
    expect(r.resumo!.monitoramento).toBe('falhou');
    expect(r.linhas).toContain('MONITORAMENTO: ERR_SINAL_OK_NAO_CONFIRMADO');
    expect(r.linhas.at(-1)).toBe('RESULTADO: backup_concluido_monitoramento_falhou');
    // Uma nova tentativa do sucesso e nenhum /fail, que marcaria um backup
    // bom como falho.
    expect(sinaisDe('backup-diario')).toEqual(['start', 'ok', 'ok']);
    const guardado = s3.objetos.get(`/balde-ficticio-e2e/${r.resumo!.objetos.dump.chave.replace(ARQUIVOS.dump, ARQUIVOS.resumo)}`)!;
    expect(JSON.parse(guardado.corpo.toString())).toMatchObject({ completo: true });
    expect(sobrasNaTemporaria()).toEqual([]);
  });

  it('resposta do envio do resumo perdida depois de gravado: confere pela versão e conclui, sem reenviar', async () => {
    s3.perderRespostaDoPut = ARQUIVOS.resumo;
    const r = await rodarBackup();
    expect(r.erro).toBeNull();
    expect(r.linhas).toContain(`OBJETO ${ARQUIVOS.resumo}: gravado apesar do envio sem resposta`);
    expect(r.linhas.at(-1)).toBe('RESULTADO: backup_ok');
    expect(sinaisDe('backup-diario')).toEqual(['start', 'ok']);
    expect([...s3.versoes.keys()].filter((k) => !k.startsWith(`${BALDE}piloto/consumo/`))).toHaveLength(3);
  });

  it('resposta perdida e conferência sem resposta: incerto, nunca ok nem "não gravado"', async () => {
    s3.perderRespostaDoPut = ARQUIVOS.resumo;
    s3.perderTambemOsHeads = true;
    const r = await rodarBackup();
    expect(r.erro).toBe('ERR_RESUMO_INCERTO');
    expect(r.linhas).not.toContain('RESULTADO: backup_ok');
    expect(sinaisDe('backup-diario')).toEqual(['start', 'fail']);
    expect(corposDe('backup-diario')[1]).toBe('ERR_RESUMO_INCERTO');
    // O resumo pode estar lá (aqui está): por isso "incerto", e nada tenta
    // apagá-lo.
    expect([...s3.objetos.keys()].some((k) => k.endsWith(ARQUIVOS.resumo))).toBe(true);
    expect(sobrasNaTemporaria()).toEqual([]);
    semNadaSensivel(r.linhas.join('\n'));
  });

  it('o primeiro backup completo do mês é o mensal; uma pasta incompleta não conta; o seguinte é diário', async () => {
    s3.semRetencao = true;
    expect((await rodarBackup()).erro).toBe('ERR_OBJETO_ENVIADO_NAO_CONFERE');
    expect([...s3.objetos.keys()].some((k) => k.includes('/piloto/mensal/'))).toBe(true);
    s3.semRetencao = false;
    const primeiro = await rodarBackup();
    const segundo = await rodarBackup();
    expect([primeiro.resumo!.tipo, segundo.resumo!.tipo]).toEqual(['mensal', 'diario']);
    expect(primeiro.resumo!.objetos.dump.chave).not.toBe(segundo.resumo!.objetos.dump.chave);
    const dias = (r: typeof segundo) => (Date.parse(r.resumo!.retencaoAte) - Date.parse(r.resumo!.pontoDeRecuperacao)) / 86_400_000;
    expect(dias(segundo)).toBe(35);
    expect(dias(primeiro)).toBeGreaterThanOrEqual(365 + 28 + 1);
  });

  it.skipIf(AGE_SIMULADO)('pela linha de comando: sai com 0 só no backup completo; recusa o modo piloto no repositório público', async () => {
    // Assíncrono: os simuladores rodam neste processo e precisam do event loop.
    const rodarCli = (env: Record<string, string | undefined>) =>
      new Promise<{ status: number | null; stdout: string; stderr: string }>((resolve) => {
        const filho = spawn(process.execPath, ['scripts/backup-agendado.mjs'], { env: { SystemRoot: process.env.SystemRoot, ...env } });
        let stdout = '';
        let stderr = '';
        filho.stdout.on('data', (d) => (stdout += d));
        filho.stderr.on('data', (d) => (stderr += d));
        filho.on('close', (status) => resolve({ status, stdout, stderr }));
      });
    const ok = await rodarCli(ambiente());
    expect(ok.stdout.trim().split('\n').at(-1)).toBe('RESULTADO: backup_ok');
    expect(ok.status).toBe(0);
    semNadaSensivel(ok.stdout + ok.stderr);

    hc.recusarOk = true;
    const semMonitor = await rodarCli(ambiente());
    expect(semMonitor.stdout.trim().split('\n').at(-1)).toBe('RESULTADO: backup_concluido_monitoramento_falhou');
    expect(semMonitor.status).toBe(1);
    hc.recusarOk = false;

    // Pausa e teste de falha saem com 1 e um resultado próprio.
    const pausado = await rodarCli({ ...ambiente(), BACKUP_PAUSA_ATE: hojeUtc() });
    expect(pausado.stdout).toContain('RESULTADO: backup_pausado');
    expect(pausado.status).toBe(1);
    const teste = await rodarCli({ ...ambiente(), BACKUP_TESTE: 'falha' });
    expect(teste.stdout).toContain('RESULTADO: teste_de_falha');
    expect(teste.status).toBe(1);
    semNadaSensivel(pausado.stdout + teste.stdout);

    s3.objetos.clear();
    hc.sinais = [];
    const publico = await rodarCli({ ...ambiente(), BACKUP_MODO: 'piloto', GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: 'Welington753/Agenda-Cloud' });
    expect(publico.status).toBe(1);
    expect(publico.stdout).toContain('ERRO: ERR_REPOSITORIO_PUBLICO');
    expect(publico.stdout).toContain('RESULTADO: backup_falhou');
    expect(s3.objetos.size).toBe(0);
    expect(hc.sinais).toEqual([]);
  });

  // ---------- B1: consumo, armazenamento, pausa, teste de falha ----------

  it('avisos de consumo nos três níveis: o backup roda inteiro em todos (a frequência nunca muda sozinha)', async () => {
    for (const [acumulado, nivel] of [
      [260_000_000, 'CONSUMO_ATENCAO'],
      [410_000_000, 'CONSUMO_ALTO'],
      [510_000_000, 'CONSUMO_ACIMA_DO_ORCAMENTO'],
    ] as const) {
      s3.objetos.clear();
      s3.versoes.clear();
      hc.sinais = [];
      // Execuções anteriores do mês (manuais, reexecuções), pelo registro.
      semear(chaveDeConsumo(new Date(), 'anterior-1', 'estimada', acumulado), Buffer.from('{}'));
      const r = await rodarBackup();
      expect(r.erro).toBeNull();
      expect(r.linhas).toContain('RESTAURACAO_IGUAL: true');
      expect(r.linhas.at(-1)).toBe('RESULTADO: backup_ok');
      expect(doBackup().filter((k) => k.endsWith(ARQUIVOS.resumo))).toHaveLength(1);
      expect(sinaisDe('backup-diario')).toEqual(['start', 'ok']);
      expect(sinaisDe('backup-avisos')).toEqual(['fail']);
      expect(corposDe('backup-avisos')[0]).toBe(nivel);
      expect(r.resumo!.consumo).toMatchObject({ execucoesNoMes: 2 });
      expect(r.resumo!.consumo!.acumuladoMes).toBe(acumulado + r.resumo!.consumo!.estimativaDestaExecucao!);
      expect(r.resumo!.avisos).toEqual([nivel]);
      monitorEConsumoLimpos();
    }
  });

  it('crescimento acima de 50% contra o mensal do mês anterior vira aviso', async () => {
    const agora = new Date();
    const anterior = new Date(Date.UTC(agora.getUTCFullYear(), agora.getUTCMonth() - 1, 1, 6, 17));
    const pastaAnterior = `piloto/mensal/${anterior.toISOString().slice(0, 10).replaceAll('-', '/')}/061700Z-anterior/`;
    semear(`${pastaAnterior}${ARQUIVOS.resumo}`, Buffer.from(JSON.stringify({ completo: true, consumo: { estimativaDestaExecucao: 100_000 } })));
    const r = await rodarBackup();
    expect(r.erro).toBeNull();
    expect(r.resumo!.consumo!.avisos).toContain('CRESCIMENTO');
    expect(r.resumo!.consumo!.crescimento).toBeGreaterThan(0.5);
    expect(corposDe('backup-avisos')[0]).toContain('CRESCIMENTO');
    expect(r.linhas.at(-1)).toBe('RESULTADO: backup_ok');
  });

  it('armazenamento: soma todas as versões (atuais, antigas e escondidas), pagina e avisa idade e tamanho', async () => {
    const dias = (n: number) => new Date(Date.now() - n * 86_400_000);
    // Uma diária antiga com duas versões (uma escondida pela regra) e um
    // marcador de exclusão: o ciclo de vida está atrasado.
    semear('piloto/diario/2020/01/01/061700Z-velha/piloto-neondb.dump.age', Buffer.from('a'), { criadoEm: dias(45) });
    semear('piloto/diario/2020/01/01/061700Z-velha/piloto-neondb.dump.age', Buffer.from('b'), { criadoEm: dias(44) });
    s3.marcadores.push('piloto/diario/2020/01/01/061700Z-velha/piloto-neondb.dump.age');
    // E um objeto grande o bastante para passar do limite (tamanho anunciado).
    semear('piloto/mensal/2020/01/01/061700Z-grande/piloto-neondb.dump.age', Buffer.from('c'), { criadoEm: dias(30), tamanho: 1_100_000_000 });
    s3.porPaginaDeVersoes = 2;
    const r = await rodarBackup();
    expect(r.erro).toBeNull();
    expect(r.linhas.at(-1)).toBe('RESULTADO: backup_ok');
    const a = r.resumo!.armazenamento!;
    expect(a.versoes).toBe(5);
    expect(a.marcadores).toBe(1);
    expect(a.bytesTotais).toBeGreaterThan(1_100_000_000);
    expect(a.maisAntigoDias.diario).toBeGreaterThan(44);
    expect(a.avisos).toEqual(['ARMAZENAMENTO_ACIMA_DO_LIMITE', 'ARMAZENAMENTO_CICLO_DE_VIDA_ATRASADO']);
    expect(s3.paginasDeVersoesPedidas).toBe(3);
    expect(corposDe('backup-avisos')[0]).toBe('ARMAZENAMENTO_ACIMA_DO_LIMITE ARMAZENAMENTO_CICLO_DE_VIDA_ATRASADO');

    // Listagem de versões fora do ar: aviso, nunca falha do backup.
    hc.sinais = [];
    s3.falhaNaListagemDeVersoes = true;
    const semLista = await rodarBackup();
    expect(semLista.linhas.at(-1)).toBe('RESULTADO: backup_ok');
    expect(corposDe('backup-avisos')[0]).toContain('ARMAZENAMENTO_NAO_AVALIADO');
  });

  it('consumo não registrado (B2 recusa só o registro): o backup conclui e o aviso sai', async () => {
    s3.recusarConsumo = true;
    const r = await rodarBackup();
    expect(r.erro).toBeNull();
    expect(r.linhas).toContain('CONSUMO_REGISTRADO: nao');
    expect(r.linhas.at(-1)).toBe('RESULTADO: backup_ok');
    expect(r.resumo!.avisos).toContain('CONSUMO_NAO_REGISTRADO');
    expect(sinaisDe('backup-diario')).toEqual(['start', 'ok']);
    expect(corposDe('backup-avisos')[0]).toBe('CONSUMO_NAO_REGISTRADO');
    expect(consumoGravado()).toEqual([]);
  });

  it('pausa explícita: não toca o Neon nem o dump, falha no monitor com a data e conta zero', async () => {
    const processos: string[] = [];
    const espiao: Executar = async (exe, args, env) => {
      processos.push(path.basename(exe));
      return processoPadrao(exe, args, env);
    };
    const ate = hojeUtc(3);
    const r = await rodarBackup({ executarProcesso: espiao }, { BACKUP_PAUSA_ATE: ate });
    expect(r.erro).toBe('BACKUP_PAUSADO');
    expect(processos).toEqual([]);
    expect(r.linhas.some((l) => l.startsWith('PAPEL:') || l.startsWith('MODO:'))).toBe(false);
    expect(sinaisDe('backup-diario')).toEqual(['start', 'fail']);
    expect(corposDe('backup-diario')[1]).toBe(`BACKUP_PAUSADO_ATE_${ate}`);
    expect(doBackup()).toEqual([]);
    expect(consumoGravado()).toEqual([expect.objectContaining({ base: 'sem-neon', bytes: 0 })]);
    expect(sinaisDe('backup-avisos')).toEqual(['ok']);
    monitorEConsumoLimpos();

    // Vencida (ontem): o backup volta sozinho.
    hc.sinais = [];
    const vencida = await rodarBackup({}, { BACKUP_PAUSA_ATE: hojeUtc(-1) });
    expect(vencida.erro).toBeNull();
    expect(vencida.linhas.at(-1)).toBe('RESULTADO: backup_ok');

    // Acima de 7 dias ou data inválida: falha, sem tocar nada.
    for (const [valor, codigo] of [
      [hojeUtc(8), 'ERR_PAUSA_ACIMA_DE_7_DIAS'],
      ['2026-02-30', 'ERR_PAUSA_INVALIDA'],
      ['amanha', 'ERR_PAUSA_INVALIDA'],
    ] as const) {
      hc.sinais = [];
      processos.length = 0;
      const antes = s3.objetos.size;
      const invalida = await rodarBackup({ executarProcesso: espiao }, { BACKUP_PAUSA_ATE: valor });
      expect(invalida.erro).toBe(codigo);
      expect(processos).toEqual([]);
      expect(s3.objetos.size).toBe(antes);
      expect(sinaisDe('backup-diario')).toEqual(['start', 'fail']);
      expect(corposDe('backup-diario')[1]).toBe(codigo);
    }
  });

  it('teste de falha (ativação): só o alerta; nada no Neon, no B2 nem no consumo', async () => {
    const processos: string[] = [];
    const r = await rodarBackup(
      {
        executarProcesso: async (exe, args, env) => {
          processos.push(path.basename(exe));
          return processoPadrao(exe, args, env);
        },
      },
      { BACKUP_TESTE: 'falha' },
    );
    expect(r.erro).toBe('TESTE_DE_FALHA');
    expect(processos).toEqual([]);
    expect(sinaisDe('backup-diario')).toEqual(['start', 'fail']);
    expect(corposDe('backup-diario')[1]).toBe('TESTE_DE_FALHA');
    expect(sinaisDe('backup-avisos')).toEqual([]);
    expect(s3.objetos.size).toBe(0);
  });

  it.skipIf(AGE_SIMULADO || !SERVIDOR_LOCAL)('conferência mensal: restaura num PostgreSQL descartável próprio, registra sem dados e avisa o check', async () => {
    const { resumo } = await rodarBackup();
    const baixados = path.join(pasta, 'conferencia-baixados');
    mkdirSync(baixados, { recursive: true });
    const pastaDoBackup = `${BALDE}${resumo!.objetos.dump.chave.replace(ARQUIVOS.dump, '')}`;
    for (const nome of Object.values(ARQUIVOS)) writeFileSync(path.join(baixados, nome), s3.objetos.get(`${pastaDoBackup}${nome}`)!.corpo);
    const ops = path.join(pasta, 'operacoes');
    // Temporária própria, para provar que nada da conferência sobra nela.
    const tempDaConferencia = path.join(pasta, 'tmp-conferencia');
    mkdirSync(tempDaConferencia, { recursive: true });
    const conferir = (chave: string, extra: Record<string, string> = {}) =>
      new Promise<{ codigo: number | null; texto: string }>((resolve) => {
        const filho = spawn(process.execPath, ['scripts/conferencia-mensal-backup.mjs'], {
          env: {
            SystemRoot: process.env.SystemRoot,
            PATH: process.env.PATH,
            TMPDIR: tempDaConferencia,
            TEMP: tempDaConferencia,
            TMP: tempDaConferencia,
            CONFERENCIA_MODO: 'ensaio',
            CONFERENCIA_PASTA: baixados,
            RECUPERACAO_IDENTIDADE: chave,
            AGE_BIN,
            PG_BIN,
            HC_PING_CONFERENCIA: urlHc('conferencia-mensal'),
            AGENDA_OPS_DIR: ops,
            ...extra,
          },
        });
        let texto = '';
        filho.stdout.on('data', (d) => (texto += d));
        filho.stderr.on('data', (d) => (texto += d));
        filho.on('close', (codigo) => resolve({ codigo, texto }));
      });
    const registros = () => (existsSync(ops) ? readdirSync(ops).filter((n) => n.startsWith('conferencia-mensal-')).sort() : []);

    const ok = await conferir(identidade);
    expect(ok.texto).toContain('DESTINO: PostgreSQL descartável local (127.0.0.1, TLS)');
    expect(ok.texto).toContain('RESULTADO: conferencia_aprovada (3 tabelas, 11 migrations)');
    expect(ok.codigo).toBe(0);
    expect(sinaisDe('conferencia-mensal')).toEqual(['ok']);
    semNadaSensivel(ok.texto);
    const [primeiro] = registros();
    const registro = JSON.parse(readFileSync(path.join(ops, primeiro, 'registro.json'), 'utf8'));
    expect(registro).toMatchObject({ resultado: 'aprovada', codigo: null, tabelas: 3, migrations: 11, servidorApagado: true, decifradosApagados: true, destino: 'descartavel_local' });
    semNadaSensivel(JSON.stringify(registro));
    expect(readdirSync(path.join(ops, primeiro))).toEqual(['registro.json']);

    // Chave errada: reprovada, servidor apagado do mesmo jeito, /fail com o código.
    const outra = path.join(pasta, 'outra-identidade.txt');
    gerarIdentidade(outra);
    hc.sinais = [];
    await new Promise((r) => setTimeout(r, 1100));
    const errada = await conferir(outra);
    expect(errada.codigo).toBe(1);
    expect(errada.texto).toContain('RESULTADO: conferencia_reprovada');
    expect(sinaisDe('conferencia-mensal')).toEqual(['fail']);
    expect(corposDe('conferencia-mensal')[0]).toBe('ERR_DECIFRAR');
    const reprovado = JSON.parse(readFileSync(path.join(ops, registros().at(-1)!, 'registro.json'), 'utf8'));
    expect(reprovado).toMatchObject({ resultado: 'reprovada', codigo: 'ERR_DECIFRAR', servidorApagado: true, decifradosApagados: true });
    semNadaSensivel(errada.texto);
    expect(readdirSync(tempDaConferencia)).toEqual([]);

    // RECUPERACAO_URL herdada do ambiente, apontando para um banco vazio que
    // existe: ignorada. A conferência passa no descartável próprio e o banco
    // herdado continua sem nenhuma tabela.
    const ALVO_HERDADO = 'backup_alvo_herdado_e2e';
    const a = await cliente(admin.pathname.slice(1) || 'postgres');
    try {
      await a.query(`DROP DATABASE IF EXISTS ${ALVO_HERDADO} WITH (FORCE)`);
      await a.query(`CREATE DATABASE ${ALVO_HERDADO}`);
    } finally {
      await a.end();
    }
    try {
      hc.sinais = [];
      await new Promise((r) => setTimeout(r, 1100));
      const herdada = await conferir(identidade, { RECUPERACAO_URL: urlDo(decodeURIComponent(admin.username), decodeURIComponent(admin.password), ALVO_HERDADO), RECUPERACAO_CA: CA });
      expect(herdada.texto).toContain('AVISO: RECUPERACAO_URL/RECUPERACAO_CA do ambiente ignoradas');
      expect(herdada.texto).toContain('DESTINO: PostgreSQL descartável local (127.0.0.1, TLS)');
      expect(herdada.codigo).toBe(0);
      expect(sinaisDe('conferencia-mensal')).toEqual(['ok']);
      semNadaSensivel(herdada.texto);
      const alvo = await cliente(ALVO_HERDADO);
      try {
        const { rows } = await alvo.query("SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace s ON s.oid = c.relnamespace WHERE s.nspname = 'public'");
        expect(rows[0].n).toBe(0);
      } finally {
        await alvo.end();
      }
    } finally {
      const b = await cliente(admin.pathname.slice(1) || 'postgres');
      try {
        await b.query(`DROP DATABASE IF EXISTS ${ALVO_HERDADO} WITH (FORCE)`);
      } finally {
        await b.end();
      }
    }

    // Falha antes do servidor (arquivo ausente): /fail pelo script real.
    hc.sinais = [];
    await new Promise((r) => setTimeout(r, 1100));
    const incompleta = path.join(pasta, 'conferencia-incompleta');
    mkdirSync(incompleta, { recursive: true });
    writeFileSync(path.join(incompleta, ARQUIVOS.resumo), readFileSync(path.join(baixados, ARQUIVOS.resumo)));
    const ausente = await conferir(identidade, { CONFERENCIA_PASTA: incompleta });
    expect(ausente.codigo).toBe(1);
    expect(sinaisDe('conferencia-mensal')).toEqual(['fail']);
    expect(corposDe('conferencia-mensal')[0]).toBe('ERR_ARQUIVO_AUSENTE');
    expect(readdirSync(tempDaConferencia)).toEqual([]);
  });
});
