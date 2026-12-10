// Lançador dos passos da chave do caixa obrigatório no PDV (conferir.sql,
// ligar.sql e desligar.sql) no piloto: docs/runbooks/chave-caixa-obrigatorio-no-pdv.md,
// seção 3.
//
// Uso (PowerShell, na raiz do repositório, com as variáveis da seção 3):
//   node docs\runbooks\chave-caixa-obrigatorio\chave.mjs conferir.sql
//   node docs\runbooks\chave-caixa-obrigatorio\chave.mjs ligar.sql "<nota ASCII>"
//
// O que este lançador garante antes de chamar o psql:
// - a URL (CHAVE_URL) é a direta do endpoint do piloto, nunca a do endpoint
//   proibido nem a do pooler, e pede sslmode=verify-full uma única vez.
//   Qualquer outro parâmetro é recusado, para que nada na URL (host, service,
//   um segundo sslmode...) enfraqueça a conexão;
// - o psql recebe a conexão só por variáveis de ambiente montadas aqui, depois
//   de retiradas todas as variáveis PG* herdadas: nada de fora sobrescreve o
//   sslmode, e a URL e a senha não aparecem em linha de comando;
// - a URL, a senha e o usuário do banco nunca são mostrados: são mascarados em
//   tudo o que o psql escreve, e nenhuma mensagem daqui os inclui.
//
// Antes do passo, uma conexão prévia, com o mesmo ambiente, roda só o
// \conninfo e precisa mostrar o protocolo TLS; sem ele, o passo não roda. O
// passo também precisa mostrar o \conninfo com TLS (ambiente.sql); sem ele, o
// resultado é falha. O banco não serve de prova: no piloto (Neon), pg_stat_ssl
// mostra a sessão como sem TLS mesmo cifrada (10/12/2026). ambiente.sql recusa
// rodar sem a variável lancador_verify_full, que só este lançador passa.

import { spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const PASSOS = ["conferir.sql", "ligar.sql", "desligar.sql"];

// Parâmetros que a URL pode ter. Qualquer outro é recusado.
const PARAMETROS_PERMITIDOS = new Set(["sslmode", "channel_binding", "connect_timeout"]);

export class Recusa extends Error {}

/**
 * Confere a URL do piloto sem nunca pôr a URL, ou parte dela que possa ser
 * secreta, numa mensagem. Devolve as partes de que o psql precisa.
 */
export function conferirUrl(texto, { endpoint, proibido }) {
  const ep = String(endpoint ?? "").trim().toLowerCase();
  const pr = String(proibido ?? "").trim().toLowerCase();
  if (ep.length < 3 || pr.length < 3) {
    throw new Recusa("PILOT_ENDPOINT_ID e PRODUCTION_ENDPOINT_ID precisam ter pelo menos 3 caracteres.");
  }
  if (ep.includes(pr) || pr.includes(ep)) {
    throw new Recusa("PILOT_ENDPOINT_ID e PRODUCTION_ENDPOINT_ID não podem conter um ao outro.");
  }

  let url;
  try {
    url = new URL(String(texto ?? "").trim());
  } catch {
    throw new Recusa("CHAVE_URL não é uma URL válida (o conteúdo não é mostrado).");
  }
  if (url.protocol !== "postgresql:" && url.protocol !== "postgres:") {
    throw new Recusa("CHAVE_URL precisa começar com postgresql://.");
  }

  const host = url.hostname.toLowerCase();
  if (!host || host.includes(",")) throw new Recusa("CHAVE_URL precisa ter exatamente um host.");
  if (host.includes(pr)) throw new Recusa("PARE: a URL é do endpoint proibido.");
  if (!host.includes(ep)) throw new Recusa("PARE: o host da URL não é o do endpoint do piloto.");
  if (host.includes("-pooler")) throw new Recusa("PARE: use a URL direta, sem pooler.");

  const chaves = [...url.searchParams.keys()];
  for (const chave of new Set(chaves)) {
    if (!PARAMETROS_PERMITIDOS.has(chave)) {
      throw new Recusa(`CHAVE_URL tem o parâmetro "${chave.slice(0, 40)}", que não é aceito. Aceitos: sslmode, channel_binding, connect_timeout.`);
    }
    if (chaves.filter((c) => c === chave).length > 1) {
      throw new Recusa(`CHAVE_URL repete o parâmetro "${chave}".`);
    }
  }
  if (url.searchParams.get("sslmode") !== "verify-full") {
    throw new Recusa("PARE: a URL precisa terminar com ?sslmode=verify-full (e não pode pedir outro modo).");
  }
  const channelBinding = url.searchParams.get("channel_binding");
  if (channelBinding !== null && channelBinding !== "require") {
    throw new Recusa("channel_binding, se estiver na URL, precisa ser require.");
  }
  const connectTimeout = url.searchParams.get("connect_timeout");
  if (connectTimeout !== null && !/^[1-9][0-9]{0,2}$/.test(connectTimeout)) {
    throw new Recusa("connect_timeout precisa ser um número de segundos.");
  }

  let banco, usuario, senha;
  try {
    banco = decodeURIComponent(url.pathname.replace(/^\//, ""));
    usuario = decodeURIComponent(url.username);
    senha = decodeURIComponent(url.password);
  } catch {
    throw new Recusa("CHAVE_URL tem um caractere codificado inválido (o conteúdo não é mostrado).");
  }
  if (!banco || banco.includes("/")) throw new Recusa("CHAVE_URL precisa ter o nome do banco.");
  if (!usuario) throw new Recusa("CHAVE_URL precisa ter o usuário.");

  return {
    host,
    porta: url.port || "5432",
    banco,
    usuario,
    senha,
    channelBinding,
    connectTimeout,
  };
}

/**
 * Ambiente do psql: o atual sem nenhuma variável PG*, mais a conexão montada a
 * partir da URL conferida. O sslmode é sempre verify-full.
 */
export function ambienteDoPsql(base, conexao, { ca }) {
  const env = {};
  for (const [nome, valor] of Object.entries(base)) {
    if (!/^pg/i.test(nome)) env[nome] = valor;
  }
  env.PGHOST = conexao.host;
  env.PGPORT = conexao.porta;
  env.PGDATABASE = conexao.banco;
  env.PGUSER = conexao.usuario;
  if (conexao.senha) env.PGPASSWORD = conexao.senha;
  if (conexao.channelBinding) env.PGCHANNELBINDING = conexao.channelBinding;
  if (conexao.connectTimeout) env.PGCONNECT_TIMEOUT = conexao.connectTimeout;
  env.PGSSLMODE = "verify-full";
  env.PGSSLROOTCERT = ca;
  env.PGCLIENTENCODING = "UTF8";
  env.PGAPPNAME = "agenda-cloud-chave-caixa";
  // Mensagens do psql em inglês: no Windows, as traduzidas saem na página de
  // código do sistema e chegam corrompidas na saída capturada.
  delete env.LANGUAGE;
  env.LC_MESSAGES = "C";
  return env;
}

/** Esconde a URL, a senha e o usuário do banco na saída do psql. */
export function mascarar(texto, segredos) {
  let saida = String(texto ?? "");
  const lista = [...new Set(segredos.filter((s) => typeof s === "string" && s.length >= 3))]
    .sort((a, b) => b.length - a.length);
  for (const segredo of lista) saida = saida.split(segredo).join("***");
  return saida;
}

/** O \conninfo mostra o protocolo TLS (psql 17: "SSL connection (protocol: TLSv1.3"; psql 18: "SSL Protocol | TLSv1.3"). */
export function comprovaTls(saida) {
  return /TLSv1\.[23]\b/.test(saida);
}

function versaoDoPsql(psql) {
  const r = spawnSync(psql, ["--version"], { encoding: "utf8" });
  const m = /(\d+)(?:\.\d+)?/.exec(r.stdout ?? "");
  return m ? Number(m[1]) : 0;
}

function principal(argv, env) {
  const [passo, nota] = argv;
  if (!PASSOS.includes(passo ?? "")) {
    throw new Recusa(`Passo inválido. Use: ${PASSOS.join(", ")}.`);
  }
  if (passo !== "conferir.sql" && !nota) {
    throw new Recusa(`${passo} precisa da nota (motivo e data, sem acentos, nomes nem e-mails).`);
  }
  for (const nome of ["CHAVE_URL", "PG_BIN", "PGSSLROOTCERT", "PILOT_ENDPOINT_ID", "PRODUCTION_ENDPOINT_ID"]) {
    if (!env[nome]) throw new Recusa(`Falta a variável ${nome} (seção 3 do roteiro).`);
  }
  const migracoes = env.CHAVE_MIGRACOES ?? "41";
  if (!/^[0-9]{1,3}$/.test(migracoes)) throw new Recusa("CHAVE_MIGRACOES precisa ser um número.");
  if (!existsSync(env.PGSSLROOTCERT) || !statSync(env.PGSSLROOTCERT).isFile()) {
    throw new Recusa("PGSSLROOTCERT não aponta para um arquivo (a CA do piloto em PEM).");
  }
  const psql = join(env.PG_BIN, process.platform === "win32" ? "psql.exe" : "psql");
  if (!existsSync(psql)) throw new Recusa("PG_BIN não tem o psql.");
  if (versaoDoPsql(psql) < 17) throw new Recusa("O psql precisa ser da versão 17 ou mais nova.");

  const endpoint = env.PILOT_ENDPOINT_ID;
  const proibido = env.PRODUCTION_ENDPOINT_ID;
  const conexao = conferirUrl(env.CHAVE_URL, { endpoint, proibido });

  const envPsql = ambienteDoPsql(env, conexao, { ca: env.PGSSLROOTCERT });
  const segredos = [env.CHAVE_URL.trim(), conexao.senha, conexao.usuario];

  // Conexão prévia: comprova o TLS pelo cliente antes de qualquer passo.
  const previa = spawnSync(psql, ["-X", "-c", "\\conninfo"], { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8", env: envPsql });
  const saidaPrevia = mascarar(`${previa.stdout ?? ""}${previa.stderr ?? ""}`, segredos);
  process.stdout.write(saidaPrevia);
  if (previa.error || previa.status !== 0 || !comprovaTls(saidaPrevia)) {
    process.stderr.write("PARE: a conexão prévia (sslmode=verify-full) não abriu ou não mostrou TLS. O passo não rodou; nada foi lido nem mudado.\n");
    console.log("SAIDA: 11");
    return 11;
  }
  process.stdout.write("TLS: comprovado pelo cliente na conexão prévia (sslmode=verify-full).\n\n");

  const v = ["-v", "lancador_verify_full=1", "-v", `endpoint=${endpoint}`, "-v", `proibido=${proibido}`, "-v", `migracoes=${migracoes}`];
  if (nota) v.push("-v", `nota=${nota}`);
  const arquivo = join(dirname(fileURLToPath(import.meta.url)), passo);
  const r = spawnSync(psql, ["-X", "-P", "pager=off", "-v", "ON_ERROR_STOP=1", ...v, "-f", arquivo], {
    stdio: ["ignore", "pipe", "pipe"],
    encoding: "utf8",
    env: envPsql,
  });

  const saida = mascarar(r.stdout, segredos);
  const erros = mascarar(r.stderr, segredos);
  process.stdout.write(saida);
  process.stderr.write(erros);

  let status = r.status ?? 1;
  if (r.error) {
    process.stderr.write("Não foi possível executar o psql.\n");
    status = 1;
  } else if (status === 0 && !comprovaTls(saida)) {
    process.stderr.write("PARE: a saída do passo não mostrou o TLS no \\conninfo. Rode conferir.sql e leve ao responsável.\n");
    status = 20;
  } else if (status === 0) {
    process.stdout.write("TLS: comprovado pelo cliente também na conexão do passo (\\conninfo).\n");
  }
  console.log(`SAIDA: ${status}`);
  return status;
}

const executadoDireto = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (executadoDireto) {
  try {
    process.exitCode = principal(process.argv.slice(2), process.env);
  } catch (erro) {
    if (!(erro instanceof Recusa)) throw erro;
    console.error(erro.message);
    console.log("SAIDA: 10");
    process.exitCode = 10;
  }
}
