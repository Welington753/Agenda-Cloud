// Peças do kit do lote: alvo (piloto, simulado ou cópia), PostgreSQL 17
// descartável local, fotografia e aplicação das migrations. TLS sempre
// verificado. Nada aqui imprime ou grava URL, senha do piloto ou conteúdo.
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import path from "node:path";
import { rootCertificates } from "node:tls";
import { fileURLToPath, pathToFileURL } from "node:url";
import { lerOculto } from "../entrada-oculta.mjs";
import {
  FORMATO_ENDPOINT_ID,
  RAIZ_DO_REPOSITORIO,
  ambienteLibpq,
  aplicarSomenteAPendente,
  conectar,
  conferirDestino,
  encerrar,
  parar,
  pastaForaDoRepositorio,
  rodar,
} from "../operacao-piloto.mjs";
import { ANTERIOR, CAMINHOS_PUBLICADOS, CANDIDATA, COLUNAS_NOVAS, MIGRATIONS_ANTES, PENDENTES } from "./lote.mjs";

export const RAIZ = RAIZ_DO_REPOSITORIO;
export const OPS = process.env.AGENDA_OPS_DIR ?? path.join(homedir(), "AgendaCloud-operacoes");
const PG_BIN = process.env.PG_BIN ?? path.join(homedir(), "AgendaCloud-ferramentas/pg17x/pgsql/bin");
const OPENSSL = process.env.OPENSSL ?? "C:/Program Files/Git/usr/bin/openssl.exe";
const APP = "agenda-cloud-lote-permissoes-pdv";
export const SQL_RETORNO = readFileSync(path.join(RAIZ, "docs/runbooks/consultas/retorno-permissoes-pdv-somente-leitura.sql"), "utf8");
export const SQL_SERVICOS = readFileSync(path.join(RAIZ, "docs/runbooks/consultas/impacto-servicos-gerente-somente-leitura.sql"), "utf8");

export const log = (linha) => console.log(linha);
const bin = (nome) => path.join(PG_BIN, `${nome}.exe`);
const ident = (nome) => `"${nome.replaceAll('"', '""')}"`;
export const lerJson = (arquivo) => JSON.parse(readFileSync(arquivo, "utf8"));
export const gravarJson = (arquivo, valor) => writeFileSync(arquivo, `${JSON.stringify(valor, null, 2)}\n`);

/** A pasta `dir` tem exatamente o código publicado de `sha`, sem mudança local. */
export function conferirCodigo(dir, sha, nome) {
  const git = (...args) => spawnSync("git", ["-C", dir, ...args], { encoding: "utf8" });
  if (git("cat-file", "-e", `${sha}^{commit}`).status !== 0) parar(`ERR_COMMIT_AUSENTE_${nome}`);
  if (git("diff", "--quiet", sha, "--", ...CAMINHOS_PUBLICADOS).status !== 0) parar(`ERR_CODIGO_DIFERENTE_${nome}`);
  if (git("ls-files", "--others", "--exclude-standard", "--", "src", "backend/src").stdout.trim()) parar(`ERR_ARQUIVO_SOLTO_${nome}`);
  log(`CODIGO_${nome}: ${sha.slice(0, 7)} conferido`);
}

/** Pasta com a versão do piloto (worktree de 8f71335, compilada). */
export function pastaAnterior() {
  const dir = process.env.ANTERIOR_DIR;
  if (!dir || !existsSync(path.join(dir, "backend/dist/main.js"))) parar("ERR_ANTERIOR_DIR_SEM_BUILD");
  conferirCodigo(dir, ANTERIOR, "ANTERIOR");
  return dir;
}

export function conferirFerramentas() {
  for (const nome of ["initdb", "pg_ctl", "pg_dump", "pg_restore"]) if (!existsSync(bin(nome))) parar("ERR_PG17_AUSENTE_EM_PG_BIN");
  const versao = execFileSync(bin("pg_dump"), ["--version"], { encoding: "utf8" }).trim().split(" ").at(-1);
  if (!versao.startsWith("17.")) parar("ERR_PG_BIN_NAO_E_17");
  if (!existsSync(OPENSSL)) parar("ERR_OPENSSL_AUSENTE");
  if (!pastaForaDoRepositorio(OPS)) parar("ERR_PASTA_DE_OPERACOES_DENTRO_DO_REPOSITORIO");
  conferirCodigo(RAIZ, CANDIDATA, "CANDIDATA");
  if (!existsSync(path.join(RAIZ, "backend/dist-migrations/database/migrations-data-source.js"))) parar("ERR_BUILD_DAS_MIGRATIONS_AUSENTE");
  return versao;
}

/** As migrations compiladas da candidata, na ordem. */
export function migrationsCompiladas() {
  const pasta = path.join(RAIZ, "backend/dist-migrations/migrations");
  const nomes = readdirSync(pasta)
    .filter((f) => /^\d+-\w+\.js$/.test(f))
    .sort()
    .map((f) => f.replace(/^(\d+)-(\w+)\.js$/, "$2$1"));
  if (JSON.stringify(nomes.slice(MIGRATIONS_ANTES)) !== JSON.stringify(PENDENTES)) parar("ERR_MIGRATIONS_COMPILADAS_INESPERADAS");
  return nomes;
}

// ------------------------------------------------------------------- alvos

/** Banco num PostgreSQL descartável desta máquina, descrito por um arquivo. */
export function destinoLocal(arquivoDoServidor, banco) {
  const s = lerJson(arquivoDoServidor);
  const pasta = path.dirname(arquivoDoServidor);
  return {
    host: "127.0.0.1",
    servidorTls: "localhost",
    port: s.porta,
    user: "postgres",
    password: readFileSync(path.join(pasta, "senha.txt"), "utf8").trim(),
    database: banco,
    ca: readFileSync(path.join(pasta, "servidor.crt"), "utf8"),
    raizes: path.join(pasta, "servidor.crt"),
  };
}

export const urlLocal = (d) => `postgresql://${d.user}:${d.password}@localhost:${d.port}/${d.database}?sslmode=verify-full`;

/** URL do piloto sem eco: digitada ou, com `PILOTO_URL_MODULO`, entregue em
 * memória por um módulo do operador fora do repositório (`urlDoPiloto()`). */
async function lerUrlDoPiloto() {
  const modulo = process.env.PILOTO_URL_MODULO;
  if (!modulo) return lerOculto("URL DIRETA do piloto (não aparece ao colar) e Enter: ");
  if (!existsSync(modulo) || !pastaForaDoRepositorio(path.dirname(modulo))) parar("ERR_PILOTO_URL_MODULO");
  return (await (await import(pathToFileURL(modulo).href)).urlDoPiloto()).bruta;
}

/** `piloto`: a URL direta, conferida contra os dois endpoints.
 * `simulado:<servidor.json>`: um banco fictício local no lugar do piloto. */
export async function origem(alvo) {
  if (alvo?.startsWith("simulado:")) return { ...destinoLocal(alvo.slice(9), "neondb"), simulado: true };
  if (alvo !== "piloto") parar("ERR_ALVO_DESCONHECIDO");
  for (const v of ["NODE_TLS_REJECT_UNAUTHORIZED", "NODE_OPTIONS", "NODE_EXTRA_CA_CERTS"]) if (process.env[v]) parar(`ERR_AMBIENTE_${v}`);
  const ids = { endpointPiloto: process.env.PILOT_ENDPOINT_ID ?? "", endpointProibido: process.env.PRODUCTION_ENDPOINT_ID ?? "" };
  if (!FORMATO_ENDPOINT_ID.test(ids.endpointPiloto) || !FORMATO_ENDPOINT_ID.test(ids.endpointProibido)) parar("ERR_ENDPOINTS_NAO_INFORMADOS");
  if (ids.endpointPiloto === ids.endpointProibido) parar("ERR_ENDPOINTS_IGUAIS");
  return conferirDestino(await lerUrlDoPiloto(), ids);
}

export async function comLeitura(destino, fn) {
  const c = await conectar(destino, { aplicacao: APP, log: () => {} });
  try {
    await c.query("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const r = await fn(c);
    await c.query("ROLLBACK");
    return r;
  } finally {
    await encerrar(c);
  }
}

// -------------------------------------------------------------- fotografia

/**
 * Tabelas, colunas, enums e um md5 por tabela. Com `base` (a fotografia de
 * antes), o md5 usa só as colunas que existiam nela, e as colunas novas são
 * conferidas contra o valor inicial de `COLUNAS_NOVAS`.
 */
export async function fotografarEstrutura(c, base = null) {
  for (const s of ["TimeZone = 'UTC'", "DateStyle = 'ISO, YMD'", "IntervalStyle = 'postgres'", "extra_float_digits = 1"]) await c.query(`SET LOCAL ${s}`);
  const colunas = (
    await c.query(
      `SELECT c.relname AS t, array_agg(a.attname::text ORDER BY a.attnum) AS cols
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
        WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') GROUP BY 1 ORDER BY 1`,
    )
  ).rows;
  const tabelas = {};
  for (const { t, cols } of colunas) {
    const usar = base?.tabelas[t] ? base.tabelas[t].colunas.filter((x) => cols.includes(x)) : cols;
    const [l] = (
      await c.query(
        `SELECT count(*)::int AS n, coalesce(md5(string_agg(x::text, E'\\n' ORDER BY x::text COLLATE "C")), '') AS h
           FROM (SELECT ${usar.map(ident).join(", ")} FROM public.${ident(t)}) x`,
      )
    ).rows;
    tabelas[t] = { linhas: l.n, md5: l.h, colunas: cols };
    const novas = base?.tabelas[t] ? Object.entries(COLUNAS_NOVAS[t] ?? {}).filter(([k]) => cols.includes(k)) : [];
    if (novas.length) {
      const fora = novas.map(([k], i) => `${ident(k)}::text IS DISTINCT FROM $${i + 1}::text`).join(" OR ");
      tabelas[t].foraDoPadrao = (await c.query(`SELECT count(*)::int AS n FROM public.${ident(t)} WHERE ${fora}`, novas.map(([, v]) => v))).rows[0].n;
    }
  }
  const enums = Object.fromEntries(
    (
      await c.query(
        `SELECT t.typname AS tipo, array_agg(e.enumlabel::text ORDER BY e.enumlabel) AS valores
           FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid JOIN pg_namespace n ON n.oid = t.typnamespace
          WHERE n.nspname = 'public' GROUP BY 1 ORDER BY 1`,
      )
    ).rows.map((r) => [r.tipo, r.valores]),
  );
  return { tabelas, enums };
}

export const nomesAplicados = async (c) => (await c.query("SELECT name FROM typeorm_migrations ORDER BY id")).rows.map((r) => r.name);

// -------------------------------------------------------------- migrations

/** Aplica as pendentes que faltam, uma por transação. Retoma de onde parou:
 * o histórico precisa ser um prefixo exato da lista da candidata. */
export async function aplicarPendentes(destino, { depoisDeCada = async () => {} } = {}) {
  const todas = migrationsCompiladas();
  for (;;) {
    const feitas = await comLeitura(destino, nomesAplicados);
    if (feitas.length < MIGRATIONS_ANTES || JSON.stringify(feitas) !== JSON.stringify(todas.slice(0, feitas.length))) {
      parar("ERR_HISTORICO_DE_MIGRATIONS_INESPERADO");
    }
    if (feitas.length === todas.length) return;
    const n = feitas.length + 1;
    const inicio = Date.now();
    await aplicarSomenteAPendente(destino, {
      esperadasAntes: feitas,
      pendente: todas[feitas.length],
      posteriores: todas.slice(n),
      aplicacao: APP,
      log: () => {},
    });
    log(`MIGRATION ${n}: ${todas[n - 1]} aplicada em ${Date.now() - inicio} ms`);
    await depoisDeCada(n);
  }
}

// ------------------------------------------------- PostgreSQL descartável

const portaLivre = () =>
  new Promise((ok, erro) => {
    const s = createServer();
    s.once("error", erro);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => ok(port));
    });
  });

export async function exigir(nome, args, env, codigo, opcoes) {
  const r = await rodar(nome === "openssl" ? OPENSSL : bin(nome), args, env, opcoes);
  if (r.codigo !== 0) {
    log(`DETALHE: ${nome} saiu com ${r.codigo}: ${r.stderr.slice(0, 400)}`);
    parar(codigo);
  }
}

/** Cria e liga um PostgreSQL 17 só em 127.0.0.1, com TLS e senha aleatória. */
export async function criarServidor(pasta) {
  if (existsSync(pasta)) parar("ERR_SERVIDOR_JA_EXISTE");
  mkdirSync(pasta, { recursive: true });
  const p = (n) => path.join(pasta, n).replaceAll("\\", "/");
  writeFileSync(p("senha.txt"), randomBytes(24).toString("hex"));
  await exigir("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "30", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost,IP:127.0.0.1", "-keyout", p("servidor.key"), "-out", p("servidor.crt")], {}, "ERR_CERTIFICADO_LOCAL");
  await exigir("initdb", ["-D", p("dados"), "-U", "postgres", "-A", "scram-sha-256", `--pwfile=${p("senha.txt")}`, "-E", "UTF8", "--no-locale", "--no-instructions"], {}, "ERR_INITDB");
  const porta = await portaLivre();
  appendFileSync(p("dados/postgresql.conf"), `\nlisten_addresses = '127.0.0.1'\nport = ${porta}\nssl = on\nssl_cert_file = '${p("servidor.crt")}'\nssl_key_file = '${p("servidor.key")}'\nmax_connections = 100\n`);
  writeFileSync(p("dados/pg_hba.conf"), "hostssl all postgres 127.0.0.1/32 scram-sha-256\n");
  gravarJson(p("servidor.json"), { porta });
  await ligarServidor(pasta);
  return p("servidor.json");
}

export async function ligarServidor(pasta) {
  const dados = path.join(pasta, "dados");
  if ((await rodar(bin("pg_ctl"), ["-D", dados, "status"], {}, { semSaida: true })).codigo === 0) return;
  await exigir("pg_ctl", ["-D", dados, "-l", path.join(pasta, "servidor.log"), "-w", "-t", "60", "start"], {}, "ERR_SERVIDOR_LOCAL", { semSaida: true });
}

/** Para o servidor e apaga a pasta inteira (a cópia tem dados reais). */
export function descartarServidor(pasta) {
  if (!existsSync(path.join(pasta, "servidor.json"))) parar("ERR_NAO_E_SERVIDOR_DO_KIT");
  spawnSync(bin("pg_ctl"), ["-D", path.join(pasta, "dados"), "-m", "immediate", "-w", "stop"], { stdio: "ignore", windowsHide: true });
  rmSync(pasta, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  log(`SERVIDOR_APAGADO: ${!existsSync(pasta)}`);
}

export async function criarBanco(servidor, nome, modelo = "template0") {
  const c = await conectar(destinoLocal(servidor, "postgres"), { aplicacao: APP, log: () => {} });
  try {
    await c.query(`DROP DATABASE IF EXISTS ${ident(nome)} WITH (FORCE)`);
    await c.query(`CREATE DATABASE ${ident(nome)} TEMPLATE ${ident(modelo)}`);
  } finally {
    await encerrar(c);
  }
  return destinoLocal(servidor, nome);
}

// ------------------------------------------------------------------ backup

/** pg_dump no mesmo snapshot da fotografia. */
export async function despejar(destino, arquivo, pastaTemp) {
  const raizes = destino.raizes ?? path.join(pastaTemp, "raizes-tls.pem");
  if (!destino.raizes) writeFileSync(raizes, rootCertificates.join("\n"));
  const c = await conectar(destino, { aplicacao: APP, log });
  try {
    await c.query("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const [{ em, versao, snapshot }] = (
      await c.query("SELECT to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS em, current_setting('server_version') AS versao, pg_export_snapshot() AS snapshot")
    ).rows;
    const migrations = await nomesAplicados(c);
    const foto = await fotografarEstrutura(c);
    await exigir("pg_dump", ["-Fc", "--no-owner", "--no-privileges", `--snapshot=${snapshot}`, "-f", arquivo], ambienteLibpq(destino, raizes, APP), "ERR_PG_DUMP");
    await c.query("ROLLBACK");
    return { em, versao, migrations, foto };
  } finally {
    await encerrar(c);
    if (!destino.raizes) rmSync(raizes, { force: true });
  }
}

export async function restaurar(servidor, dump, banco) {
  const d = await criarBanco(servidor, banco);
  await exigir("pg_restore", ["-d", banco, "--no-owner", "--no-privileges", "--exit-on-error", "--single-transaction", dump], ambienteLibpq(d, d.raizes, APP), "ERR_PG_RESTORE");
  return d;
}

/** `import.meta.url` é o programa chamado? */
export const ehPrincipal = (url) => process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(url);
