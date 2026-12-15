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
//
// Versão da ferramenta e versão publicada são separadas (15/12/2026). A
// ferramenta é o commit de onde este lançador roda; a aplicação é o SHA
// publicado na API, informado em CHAVE_SHA_PUBLICADO. As migrations esperadas
// saem do manifesto DESSE SHA (`git show <sha>:backend/src/database/
// required-migrations.ts`), não da pasta de trabalho, e o banco precisa ter
// exatamente essa lista, na mesma ordem. Assim, uma ferramenta corrigida
// confere o banco da versão no ar sem outro deploy, e nenhuma divergência é
// aceita sozinha. A estrutura da chave (tabela, gatilhos e funções) é
// conferida pela impressão de contrato.sql contra contrato.json.
// - Piloto (padrão): a ferramenta e o SHA publicado precisam estar na história
//   revisada (RAMO_REVISADO), e o host não pode ser local.
// - Ensaio (CHAVE_MODO=ensaio): só com host local (banco descartável); o SHA
//   precisa estar na história da ferramenta.
// Nos dois, a pasta da ferramenta não pode ter mudança fora de commit.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const PASSOS = ["conferir.sql", "ligar.sql", "desligar.sql"];

// Parâmetros que a URL pode ter. Qualquer outro é recusado.
const PARAMETROS_PERMITIDOS = new Set(["sslmode", "channel_binding", "connect_timeout"]);

export class Recusa extends Error {}

/** História revisada: a ferramenta e o SHA publicado precisam estar nela (piloto). */
export const RAMO_REVISADO = "origin/integration/nestjs-typeorm-frontend";
/** Manifesto das migrations que o código exige, lido no SHA publicado. */
export const MANIFESTO = "backend/src/database/required-migrations.ts";
/** A migration que criou a chave: o manifesto publicado precisa tê-la. */
export const MIGRACAO_DA_CHAVE = "PdvCashRequirement1795737600000";
/** Pasta desta ferramenta no repositório (sem mudança fora de commit). */
export const PASTA_DA_FERRAMENTA = "docs/runbooks/chave-caixa-obrigatorio";
const HOSTS_LOCAIS = new Set(["localhost", "127.0.0.1"]);
const AQUI = dirname(fileURLToPath(import.meta.url));

/**
 * Lista ordenada das migrations do manifesto (`MIGRATION_CLASSES = [...] as
 * const`). Cada nome é `<Classe><timestamp de 13 dígitos>`, sem repetição, em
 * ordem crescente de timestamp, e a lista precisa ter a migration da chave.
 */
export function lerManifesto(texto) {
  const bloco = /MIGRATION_CLASSES\s*=\s*\[([\s\S]*?)\]\s*as\s+const/.exec(String(texto ?? ""));
  if (!bloco) throw new Recusa("PARE: o manifesto de migrations não tem o bloco MIGRATION_CLASSES.");
  const nomes = bloco[1]
    .replace(/\/\/[^\n]*/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (nomes.length === 0) throw new Recusa("PARE: o manifesto de migrations está vazio.");
  let anterior = 0;
  for (const nome of nomes) {
    const m = /^[A-Z][A-Za-z0-9]*?(\d{13})$/.exec(nome);
    if (!m) throw new Recusa(`PARE: nome fora do padrão no manifesto de migrations: "${nome.slice(0, 60)}".`);
    const tempo = Number(m[1]);
    if (tempo <= anterior) throw new Recusa(`PARE: manifesto fora de ordem ou com repetição em ${nome}.`);
    anterior = tempo;
  }
  if (!nomes.includes(MIGRACAO_DA_CHAVE)) {
    throw new Recusa(`PARE: a versão publicada não tem a migration da chave (${MIGRACAO_DA_CHAVE}).`);
  }
  return nomes;
}

/** SHA completo (40 caracteres hexadecimais, minúsculos). */
export function conferirSha(texto) {
  const sha = String(texto ?? "").trim();
  if (!/^[0-9a-f]{40}$/.test(sha)) {
    throw new Recusa("CHAVE_SHA_PUBLICADO precisa ser o SHA completo (40 caracteres hexadecimais) do commit publicado na API.");
  }
  return sha;
}

/** Piloto ou ensaio, conferido contra o host da URL. */
export function modoDeExecucao(modo, host) {
  const m = modo ?? "piloto";
  if (m !== "piloto" && m !== "ensaio") throw new Recusa('CHAVE_MODO, se definido, precisa ser "ensaio".');
  const local = HOSTS_LOCAIS.has(String(host).toLowerCase());
  if (m === "piloto" && local) throw new Recusa("PARE: host local no modo piloto. Para banco descartável, use CHAVE_MODO=ensaio.");
  if (m === "ensaio" && !local) throw new Recusa("PARE: o modo ensaio só aceita banco local (localhost ou 127.0.0.1).");
  return m;
}

/**
 * Confere a ferramenta e a versão publicada pelo git e devolve o manifesto do
 * SHA publicado. `git(args)` devolve `{ status, stdout }`.
 */
export function conferirVersoes({ git, sha, modo }) {
  // `:(top)`: o caminho vale a partir da raiz do repositório, de qualquer pasta
  // de onde o git rode (o lançador roda com -C na própria pasta).
  const sujo = git(["status", "--porcelain", "--untracked-files=all", "--", `:(top)${PASTA_DA_FERRAMENTA}`]);
  if (sujo.status !== 0) throw new Recusa("PARE: não foi possível ler o estado do repositório (git).");
  if (sujo.stdout.trim()) throw new Recusa(`PARE: a pasta ${PASTA_DA_FERRAMENTA} tem mudança fora de commit. Rode de uma pasta limpa.`);
  const head = git(["rev-parse", "HEAD"]);
  if (head.status !== 0) throw new Recusa("PARE: não foi possível ler o commit da ferramenta (git).");
  const ferramenta = head.stdout.trim();
  if (git(["cat-file", "-e", `${sha}^{commit}`]).status !== 0) {
    throw new Recusa("PARE: o SHA publicado não existe neste repositório. Rode `git fetch` e confira o SHA no Render.");
  }
  const ancestral = (a, b) => git(["merge-base", "--is-ancestor", a, b]).status === 0;
  if (modo === "piloto") {
    if (git(["rev-parse", "--verify", "--quiet", `${RAMO_REVISADO}^{commit}`]).status !== 0) {
      throw new Recusa(`PARE: ${RAMO_REVISADO} não existe neste repositório. Rode \`git fetch origin\`.`);
    }
    if (!ancestral(sha, RAMO_REVISADO)) throw new Recusa(`PARE: o SHA publicado não está na história revisada (${RAMO_REVISADO}).`);
    if (!ancestral(ferramenta, RAMO_REVISADO)) {
      throw new Recusa(`PARE: a ferramenta não está na história revisada (${RAMO_REVISADO}). Rode de um commit já mesclado.`);
    }
  } else if (!ancestral(sha, ferramenta)) {
    throw new Recusa("PARE: no ensaio, o SHA publicado precisa estar na história da ferramenta.");
  }
  const texto = git(["show", `${sha}:${MANIFESTO}`]);
  if (texto.status !== 0) throw new Recusa("PARE: o SHA publicado não tem o manifesto de migrations.");
  return { ferramenta, aplicacao: sha, manifesto: lerManifesto(texto.stdout) };
}

/** contrato.json: `{ versoes: [{ desde, pgMaior, md5 }] }`. */
export function lerContratos(texto) {
  let j;
  try {
    j = JSON.parse(String(texto ?? ""));
  } catch {
    throw new Recusa("PARE: contrato.json não é um JSON válido.");
  }
  const versoes = j?.versoes;
  if (!Array.isArray(versoes) || versoes.length === 0) throw new Recusa("PARE: contrato.json sem versões.");
  const vistos = new Set();
  for (const v of versoes) {
    const ok =
      v && typeof v.desde === "string" && /^[A-Z][A-Za-z0-9]*?\d{13}$/.test(v.desde) &&
      Number.isInteger(v.pgMaior) && v.pgMaior >= 17 && typeof v.md5 === "string" && /^[0-9a-f]{32}$/.test(v.md5);
    if (!ok) throw new Recusa("PARE: contrato.json tem uma versão malformada.");
    const chave = `${v.desde}|${v.pgMaior}`;
    if (vistos.has(chave)) throw new Recusa("PARE: contrato.json repete uma versão.");
    vistos.add(chave);
  }
  return versoes;
}

/**
 * Contratos que valem para a versão publicada: os da entrada mais recente cuja
 * migration (`desde`) está no manifesto. Devolve `[{ pgMaior, md5 }]`.
 */
export function contratosAplicaveis(versoes, manifesto) {
  const posicao = (v) => manifesto.indexOf(v.desde);
  const presentes = versoes.filter((v) => posicao(v) >= 0);
  if (presentes.length === 0) throw new Recusa("PARE: nenhum contrato de contrato.json vale para a versão publicada.");
  const ultima = Math.max(...presentes.map(posicao));
  return presentes.filter((v) => posicao(v) === ultima).map(({ pgMaior, md5 }) => ({ pgMaior, md5 }));
}

export function gitEm(pasta) {
  return (args) => {
    const r = spawnSync("git", ["-C", pasta, ...args], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
    return { status: r.error ? 1 : r.status ?? 1, stdout: r.stdout ?? "" };
  };
}

const gitDaFerramenta = gitEm(AQUI);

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

export function principal(argv, env) {
  const [passo, nota] = argv;
  if (!PASSOS.includes(passo ?? "")) {
    throw new Recusa(`Passo inválido. Use: ${PASSOS.join(", ")}.`);
  }
  if (passo !== "conferir.sql" && !nota) {
    throw new Recusa(`${passo} precisa da nota (motivo e data, sem acentos, nomes nem e-mails).`);
  }
  if (env.CHAVE_MIGRACOES !== undefined) {
    throw new Recusa(
      "CHAVE_MIGRACOES não existe mais (15/12/2026): as migrations esperadas saem do manifesto da versão publicada. " +
        "Remova a variável ($env:CHAVE_MIGRACOES = $null) e informe CHAVE_SHA_PUBLICADO (seção 3 do roteiro).",
    );
  }
  for (const nome of ["CHAVE_URL", "CHAVE_SHA_PUBLICADO", "PG_BIN", "PGSSLROOTCERT", "PILOT_ENDPOINT_ID", "PRODUCTION_ENDPOINT_ID"]) {
    if (!env[nome]) throw new Recusa(`Falta a variável ${nome} (seção 3 do roteiro).`);
  }
  const sha = conferirSha(env.CHAVE_SHA_PUBLICADO);
  if (!existsSync(env.PGSSLROOTCERT) || !statSync(env.PGSSLROOTCERT).isFile()) {
    throw new Recusa("PGSSLROOTCERT não aponta para um arquivo (a CA do piloto em PEM).");
  }
  const psql = join(env.PG_BIN, process.platform === "win32" ? "psql.exe" : "psql");
  if (!existsSync(psql)) throw new Recusa("PG_BIN não tem o psql.");
  if (versaoDoPsql(psql) < 17) throw new Recusa("O psql precisa ser da versão 17 ou mais nova.");

  const endpoint = env.PILOT_ENDPOINT_ID;
  const proibido = env.PRODUCTION_ENDPOINT_ID;
  const conexao = conferirUrl(env.CHAVE_URL, { endpoint, proibido });
  const modo = modoDeExecucao(env.CHAVE_MODO, conexao.host);

  // Ferramenta e versão publicada: conferidas antes de qualquer conexão.
  const { ferramenta, aplicacao, manifesto } = conferirVersoes({ git: gitDaFerramenta, sha, modo });
  const contratos = contratosAplicaveis(lerContratos(readFileSync(join(AQUI, "contrato.json"), "utf8")), manifesto);
  process.stdout.write(`MODO: ${modo}\nFERRAMENTA: ${ferramenta}\nAPLICACAO: ${aplicacao}\n`);
  process.stdout.write(`MANIFESTO: ${manifesto.length} migrations, a última é ${manifesto.at(-1)}\n\n`);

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

  const v = [
    "-v", "lancador_verify_full=1",
    "-v", `endpoint=${endpoint}`,
    "-v", `proibido=${proibido}`,
    "-v", `migracoes_esperadas=${manifesto.join(",")}`,
    "-v", `contratos=${contratos.map((c) => `${c.pgMaior}:${c.md5}`).join(",")}`,
  ];
  if (nota) v.push("-v", `nota=${nota}`);
  const arquivo = join(AQUI, passo);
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
