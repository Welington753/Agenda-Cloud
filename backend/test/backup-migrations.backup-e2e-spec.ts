// Backup agendado contra o schema REAL (lote B1): todas as migrations do
// manifesto (required-migrations.ts) aplicadas pelo mesmo runtime compilado
// da produção, num PostgreSQL descartável com TLS, e o papel `agenda_backup`
// criado pelo MESMO arquivo do roteiro
// (docs/runbooks/backup-piloto/papel-agenda-backup.sql), trocando só a linha
// interativa do \password. Prova que:
//
// - o backup lê o schema inteiro (nenhuma tabela fora do alcance do papel) e
//   a restauração sai igual;
// - o manifesto cifrado guarda exatamente as migrations do manifesto, sem
//   número fixo neste teste;
// - o papel é só de leitura de fato;
// - uma tabela que uma migration futura criar (dono `neondb_owner`) já entra
//   no backup, pelos privilégios padrão.
//
// Os dados são os que as próprias migrations semeiam (catálogo de planos) e
// linhas fictícias numa tabela nova. Armazenamento e monitor são simulados em memória
// (o caminho HTTP completo está em backup-agendado.backup-e2e-spec.ts).
//
// Mesmos requisitos do outro spec: DB_E2E_DIRECT_URL (superusuário do
// descartável), BACKUP_E2E_CA ou NODE_EXTRA_CA_CERTS (certificado com
// 127.0.0.1), PG_BIN e AGE_BIN (age real). Cria e apaga o banco `neondb` e os
// papéis `neondb_owner` e `agenda_backup` desse servidor descartável.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { executarBackup, lerConfiguracao, type Buscar } from '../scripts/backup-agendado-lib.mjs';
import { REQUIRED_MIGRATIONS } from '../src/database/required-migrations.js';

const URL_ADMIN = process.env.DB_E2E_DIRECT_URL ?? '';
const CA = process.env.BACKUP_E2E_CA ?? process.env.NODE_EXTRA_CA_CERTS ?? '';
const PG_BIN = process.env.PG_BIN ?? '';
const AGE_BIN = process.env.AGE_BIN ?? '';
const EXE = process.platform === 'win32' ? '.exe' : '';
const ferramentas = URL_ADMIN !== '' && existsSync(CA) && existsSync(path.join(PG_BIN, `pg_dump${EXE}`)) && existsSync(AGE_BIN);
if (process.env.BACKUP_E2E_EXIGIR_FERRAMENTAS === 'true' && !ferramentas) {
  throw new Error('backup-e2e (migrations): faltam DB_E2E_DIRECT_URL, o certificado, PG_BIN ou AGE_BIN');
}

const BACKEND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SQL_DO_PAPEL = path.resolve(BACKEND, '../docs/runbooks/backup-piloto/papel-agenda-backup.sql');
const SENHA_DONO = `dono-${randomBytes(9).toString('hex')}`;
const SENHA_BACKUP = `backup-${randomBytes(9).toString('hex')}`;
const MARCADOR = 'Fictício migrations e2e';

const admin = ferramentas ? new URL(URL_ADMIN) : new URL('postgresql://x:y@127.0.0.1/z');
const porta = Number(admin.port || 5432);
const urlDo = (usuario: string, senha: string, banco: string) =>
  `postgresql://${encodeURIComponent(usuario)}:${encodeURIComponent(senha)}@127.0.0.1:${porta}/${banco}?sslmode=verify-full`;

async function cliente(banco: string, usuario = decodeURIComponent(admin.username), senha = decodeURIComponent(admin.password)) {
  const c = new pg.Client({
    host: '127.0.0.1',
    port: porta,
    user: usuario,
    password: senha,
    database: banco,
    ssl: { ca: readFileSync(CA, 'utf8'), servername: 'localhost', rejectUnauthorized: true },
  });
  await c.connect();
  return c;
}

async function comoAdmin(sql: string[]) {
  const a = await cliente(admin.pathname.slice(1) || 'postgres');
  try {
    for (const comando of sql) await a.query(comando);
  } finally {
    await a.end();
  }
}

// ---------- armazenamento e monitor em memória (via `buscar`) ----------

interface Guardado {
  corpo: Buffer;
  cabecalhos: Record<string, string>;
}
const objetos = new Map<string, Guardado>();
const sinais: string[] = [];
let versao = 0;

const buscarSimulado: Buscar = async (entrada, init) => {
  const url = new URL(entrada);
  const metodo = init?.method ?? 'GET';
  if (url.port === '9') {
    sinais.push(`${url.pathname} ${init?.body ? init.body.toString() : ''}`.trim());
    return new Response('OK', { status: 200 });
  }
  const chave = decodeURIComponent(url.pathname);
  const cabecalhos = Object.fromEntries(Object.entries(init?.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  if (metodo === 'PUT') {
    const v = `v${++versao}`;
    objetos.set(chave, {
      corpo: Buffer.from(init!.body!),
      cabecalhos: {
        'x-amz-version-id': v,
        'x-amz-meta-sha256': cabecalhos['x-amz-meta-sha256'],
        'x-amz-object-lock-mode': cabecalhos['x-amz-object-lock-mode'],
        'x-amz-object-lock-retain-until-date': cabecalhos['x-amz-object-lock-retain-until-date'],
      },
    });
    return new Response(null, { status: 200, headers: { 'x-amz-version-id': v } });
  }
  if (metodo === 'GET' && (url.searchParams.has('versions') || url.searchParams.get('list-type') === '2')) {
    const prefixo = `${chave}/${url.searchParams.get('prefix') ?? ''}`;
    const nomes = [...objetos.keys()].filter((k) => k.startsWith(prefixo)).map((k) => k.slice(chave.length + 1));
    const corpo = url.searchParams.has('versions')
      ? nomes
          .map((k) => {
            const o = objetos.get(`${chave}/${k}`)!;
            return `<Version><Key>${k}</Key><VersionId>${o.cabecalhos['x-amz-version-id']}</VersionId><IsLatest>true</IsLatest><LastModified>${new Date().toISOString()}</LastModified><Size>${o.corpo.length}</Size></Version>`;
          })
          .join('')
      : nomes.map((k) => `<Contents><Key>${k}</Key></Contents>`).join('');
    return new Response(`<R><IsTruncated>false</IsTruncated>${corpo}</R>`, { status: 200 });
  }
  const o = objetos.get(chave);
  if (!o) return new Response(null, { status: 404 });
  if (metodo === 'HEAD') return new Response(null, { status: 200, headers: { ...o.cabecalhos, 'content-length': String(o.corpo.length) } });
  return new Response(new Uint8Array(o.corpo), { status: 200 });
};

let pasta: string;
let identidade: string;
let destinatario: string;

function configuracao() {
  return lerConfiguracao({
    BACKUP_MODO: 'ensaio',
    PILOTO_BACKUP_URL: urlDo('agenda_backup', SENHA_BACKUP, 'neondb'),
    BACKUP_ORIGEM_CA: CA,
    RESTAURACAO_URL: urlDo(decodeURIComponent(admin.username), decodeURIComponent(admin.password), admin.pathname.slice(1) || 'postgres'),
    RESTAURACAO_CA: CA,
    AGE_RECIPIENT: destinatario,
    AGE_BIN,
    PG_BIN,
    B2_ENDPOINT: 'http://127.0.0.1:8',
    B2_BUCKET: 'balde-ficticio-migrations',
    B2_KEY_ID: 'chave-ficticia',
    B2_APP_KEY: 'segredo-ficticio-migrations',
    HC_PING_BACKUP: 'http://127.0.0.1:9/backup-diario',
    HC_PING_AVISOS: 'http://127.0.0.1:9/backup-avisos',
    BACKUP_CODIGO_SHA: 'e'.repeat(40),
    BACKUP_PASTA_TEMP: pasta,
  });
}

async function backup() {
  objetos.clear();
  sinais.length = 0;
  const linhas: string[] = [];
  try {
    const resumo = await executarBackup(configuracao(), { buscar: buscarSimulado, log: (l) => linhas.push(l), esperar: async () => {} });
    return { resumo, linhas, erro: null as string | null };
  } catch (erro) {
    return { resumo: null, linhas, erro: (erro as Error).message };
  }
}

/** Decifra o manifesto guardado com a chave do teste (como na recuperação). */
function manifestoGuardado(): { migrations: string[]; contagens: Record<string, number> } {
  const [chave] = [...objetos.keys()].filter((k) => k.endsWith('/manifesto.json.age'));
  const claro = path.join(pasta, `manifesto-${randomBytes(4).toString('hex')}.json`);
  try {
    expect(spawnSync(AGE_BIN, ['-d', '-i', identidade, '-o', claro], { input: objetos.get(chave)!.corpo }).status).toBe(0);
    return JSON.parse(readFileSync(claro, 'utf8'));
  } finally {
    rmSync(claro, { force: true });
  }
}

describe.skipIf(!ferramentas)('backup agendado: schema real com todas as migrations e o papel do roteiro', () => {
  beforeAll(async () => {
    pasta = mkdtempSync(path.join(tmpdir(), 'backup-migrations-e2e-'));
    identidade = path.join(pasta, 'identidade-de-teste.txt');
    const keygen = path.join(path.dirname(AGE_BIN), `age-keygen${EXE}`);
    if (spawnSync(keygen, ['-pq=false', '-o', identidade]).status !== 0) expect(spawnSync(keygen, ['-o', identidade]).status).toBe(0);
    destinatario = /# public key: (age1[0-9a-z]+)/.exec(readFileSync(identidade, 'utf8'))![1];

    // Como no Neon: o banco `neondb` é do `neondb_owner`, que não é
    // superusuário e aplica as migrations.
    await comoAdmin([
      'DROP DATABASE IF EXISTS neondb WITH (FORCE)',
      'DROP ROLE IF EXISTS agenda_backup',
      'DROP ROLE IF EXISTS neondb_owner',
      `CREATE ROLE neondb_owner LOGIN CREATEROLE NOSUPERUSER PASSWORD '${SENHA_DONO}'`,
      'CREATE DATABASE neondb OWNER neondb_owner',
    ]);

    // O mesmo runtime compilado que a produção usa para migrar.
    const tsc = spawnSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.migrations.json'], { cwd: BACKEND, encoding: 'utf8' });
    expect(tsc.status, tsc.stdout + tsc.stderr).toBe(0);
    const migrar = spawnSync(process.execPath, ['node_modules/typeorm/cli.js', 'migration:run', '-d', 'dist-migrations/database/migrations-data-source.js'], {
      cwd: BACKEND,
      encoding: 'utf8',
      env: {
        SystemRoot: process.env.SystemRoot,
        PATH: process.env.PATH,
        DIRECT_URL: `postgresql://neondb_owner:${encodeURIComponent(SENHA_DONO)}@127.0.0.1:${porta}/neondb`,
        NODE_EXTRA_CA_CERTS: CA,
      },
    });
    expect(migrar.status, (migrar.stdout + migrar.stderr).replaceAll(SENHA_DONO, '***').slice(-3000)).toBe(0);

    // O papel pelo arquivo do roteiro, como o dono, trocando só o \password.
    const linhas = readFileSync(SQL_DO_PAPEL, 'utf8').split(/\r?\n/);
    const meta = linhas.filter((l) => l.trimStart().startsWith('\\'));
    expect(meta).toEqual(['\\password agenda_backup']);
    const sql = linhas.map((l) => (l === '\\password agenda_backup' ? `ALTER ROLE agenda_backup PASSWORD '${SENHA_BACKUP}';` : l)).join('\n');
    const dono = await cliente('neondb', 'neondb_owner', SENHA_DONO);
    try {
      await dono.query(sql);
    } finally {
      await dono.end();
    }
  }, 300_000);

  afterAll(async () => {
    if (!ferramentas) return;
    await comoAdmin(['DROP DATABASE IF EXISTS neondb WITH (FORCE)', 'DROP ROLE IF EXISTS agenda_backup', 'DROP ROLE IF EXISTS neondb_owner']);
    rmSync(pasta, { recursive: true, force: true });
  });

  it('todas as migrations do manifesto aplicadas, na ordem', async () => {
    const dono = await cliente('neondb', 'neondb_owner', SENHA_DONO);
    try {
      const nomes = (await dono.query('SELECT name FROM typeorm_migrations ORDER BY id')).rows.map((r) => r.name as string);
      expect(nomes).toEqual([...REQUIRED_MIGRATIONS]);
    } finally {
      await dono.end();
    }
  });

  it('o papel do roteiro é só de leitura de fato, mesmo desligando o modo da transação', async () => {
    const leitor = await cliente('neondb', 'agenda_backup', SENHA_BACKUP);
    try {
      expect((await leitor.query("SELECT current_setting('default_transaction_read_only') AS v")).rows[0].v).toBe('on');
      await leitor.query('SET default_transaction_read_only = off');
      await expect(leitor.query('DELETE FROM typeorm_migrations')).rejects.toThrow(/permission denied/);
      await expect(leitor.query('CREATE TABLE intrusa (x int)')).rejects.toThrow(/permission denied/);
    } finally {
      await leitor.end();
    }
  });

  it('backup e restauração do schema inteiro; o manifesto cifrado guarda as migrations do manifesto', async () => {
    const r = await backup();
    expect(r.erro).toBeNull();
    expect(r.linhas).toContain('PAPEL: somente leitura');
    expect(r.linhas).toContain('RESTAURACAO_IGUAL: true');
    expect(r.linhas.at(-1)).toBe('RESULTADO: backup_ok');
    expect(sinais).toEqual(['/backup-diario/start', '/backup-diario', '/backup-avisos']);
    const dono = await cliente('neondb', 'neondb_owner', SENHA_DONO);
    let tabelas: number;
    try {
      tabelas = (await dono.query("SELECT count(*)::int AS n FROM pg_tables WHERE schemaname = 'public'")).rows[0].n;
    } finally {
      await dono.end();
    }
    expect(r.resumo!.tabelas).toBe(tabelas);
    const manifesto = manifestoGuardado();
    expect(manifesto.migrations).toEqual([...REQUIRED_MIGRATIONS]);
    expect(Object.keys(manifesto.contagens)).toHaveLength(tabelas);
    // O catálogo de planos semeado pelas migrations está no backup.
    expect(Object.values(manifesto.contagens).some((n) => n > 0)).toBe(true);
    // Nada do schema no texto claro do que foi guardado.
    for (const o of objetos.values()) expect(o.corpo.includes(Buffer.from('typeorm_migrations'))).toBe(false);
  });

  it('tabela criada depois por uma migration futura (dono neondb_owner) já entra no backup', async () => {
    const dono = await cliente('neondb', 'neondb_owner', SENHA_DONO);
    try {
      await dono.query('CREATE TABLE migration_futura_e2e (id serial PRIMARY KEY, nota text NOT NULL)');
      await dono.query(`INSERT INTO migration_futura_e2e (nota) SELECT '${MARCADOR} ' || g FROM generate_series(1, 25) g`);
    } finally {
      await dono.end();
    }
    const r = await backup();
    expect(r.erro).toBeNull();
    expect(r.linhas.at(-1)).toBe('RESULTADO: backup_ok');
    expect(manifestoGuardado().contagens.migration_futura_e2e).toBe(25);
    expect(r.linhas.join('\n')).not.toContain(MARCADOR);
    expect(r.linhas.join('\n')).not.toContain(SENHA_BACKUP);
  });
});
