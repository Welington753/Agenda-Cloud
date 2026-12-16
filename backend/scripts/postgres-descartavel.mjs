// PostgreSQL descartável local para a conferência mensal do backup (lote
// B1): só em 127.0.0.1, com TLS (certificado autoassinado gerado na hora),
// senha aleatória e sem socket Unix. Funciona no Windows (binários do zip
// oficial) e no Linux (pacote postgresql-17 do PGDG). Apagado inteiro no fim.
//
// Variáveis: PG_BIN (initdb, pg_ctl), OPENSSL (opcional; no Windows, o do Git
// for Windows é o padrão).
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import { parar } from "./operacao-piloto.mjs";

const EXE = process.platform === "win32" ? ".exe" : "";
const OPENSSL_GIT = "C:/Program Files/Git/usr/bin/openssl.exe";

export const binarioPg = (pgBin, nome) => path.join(pgBin, `${nome}${EXE}`);

function opensslPadrao() {
  if (process.env.OPENSSL) return process.env.OPENSSL;
  return process.platform === "win32" && existsSync(OPENSSL_GIT) ? OPENSSL_GIT : "openssl";
}

const portaLivre = () =>
  new Promise((ok, erro) => {
    const s = createServer();
    s.once("error", erro);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => ok(port));
    });
  });

function exigir(executavel, args, codigo) {
  // MSYS2_ARG_CONV_EXCL: o openssl do Git for Windows não converte /CN=... em caminho.
  const r = spawnSync(executavel, args, { encoding: "utf8", windowsHide: true, env: { ...process.env, MSYS2_ARG_CONV_EXCL: "*" } });
  if (r.status !== 0) parar(codigo);
  return r;
}

/**
 * Cria e liga o servidor em `pasta` (que não pode existir). Devolve porta,
 * usuário, senha e a CA (o próprio certificado). Sem banco além dos padrões.
 */
export async function criarPostgresDescartavel(pasta, pgBin) {
  for (const nome of ["initdb", "pg_ctl"]) if (!existsSync(binarioPg(pgBin, nome))) parar("ERR_PG_BIN_SEM_INITDB_OU_PG_CTL");
  if (existsSync(pasta)) parar("ERR_SERVIDOR_DESCARTAVEL_JA_EXISTE");
  mkdirSync(pasta, { recursive: true });
  const p = (n) => path.join(pasta, n).replaceAll("\\", "/");
  const senha = randomBytes(24).toString("hex");
  writeFileSync(p("senha.txt"), senha, { mode: 0o600 });
  exigir(
    opensslPadrao(),
    ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost,IP:127.0.0.1", "-keyout", p("servidor.key"), "-out", p("servidor.crt")],
    "ERR_CERTIFICADO_LOCAL",
  );
  exigir(binarioPg(pgBin, "initdb"), ["-D", p("dados"), "-U", "postgres", "-A", "scram-sha-256", `--pwfile=${p("senha.txt")}`, "-E", "UTF8", "--no-locale", "--no-instructions"], "ERR_INITDB");
  rmSync(p("senha.txt"), { force: true });
  const porta = await portaLivre();
  appendFileSync(
    p("dados/postgresql.conf"),
    `\nlisten_addresses = '127.0.0.1'\nport = ${porta}\nunix_socket_directories = ''\nssl = on\nssl_cert_file = '${p("servidor.crt")}'\nssl_key_file = '${p("servidor.key")}'\n`,
  );
  writeFileSync(p("dados/pg_hba.conf"), "hostssl all postgres 127.0.0.1/32 scram-sha-256\n");
  const ligado = spawnSync(binarioPg(pgBin, "pg_ctl"), ["-D", p("dados"), "-l", p("servidor.log"), "-w", "-t", "60", "start"], { stdio: "ignore", windowsHide: true });
  if (ligado.status !== 0) {
    // Um start que estourou o tempo pode deixar o postgres de pé: para antes
    // de desistir, para a pasta poder ser apagada.
    spawnSync(binarioPg(pgBin, "pg_ctl"), ["-D", p("dados"), "-m", "immediate", "-w", "stop"], { stdio: "ignore", windowsHide: true });
    parar("ERR_SERVIDOR_DESCARTAVEL_NAO_LIGOU");
  }
  return { pasta, porta, usuario: "postgres", senha, ca: p("servidor.crt") };
}

/**
 * Para o servidor (se estiver de pé) e apaga a pasta inteira. Também serve
 * para um servidor criado pela metade. Nunca lança: devolve se a pasta sumiu.
 */
export function descartarPostgresDescartavel(servidor, pgBin) {
  if (existsSync(path.join(servidor.pasta, "dados", "postmaster.pid"))) {
    spawnSync(binarioPg(pgBin, "pg_ctl"), ["-D", path.join(servidor.pasta, "dados"), "-m", "immediate", "-w", "stop"], { stdio: "ignore", windowsHide: true });
  }
  try {
    rmSync(servidor.pasta, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  } catch {
    // conferido abaixo
  }
  return !existsSync(servidor.pasta);
}

export const urlDoDescartavel = (s, banco) => `postgresql://${s.usuario}:${encodeURIComponent(s.senha)}@127.0.0.1:${s.porta}/${banco}?sslmode=verify-full`;
