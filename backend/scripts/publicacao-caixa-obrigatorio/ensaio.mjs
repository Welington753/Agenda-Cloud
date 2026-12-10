// Ensaio da publicação do caixa obrigatório no PDV (migration 41, chave
// DESLIGADA) sobre a cópia restaurada, sem tocar no piloto.
// Roteiro: docs/runbooks/publicacao-caixa-obrigatorio.md.
//
//   node scripts/publicacao-caixa-obrigatorio/ensaio.mjs simular            cria um piloto fictício na 40
//   node scripts/publicacao-caixa-obrigatorio/ensaio.mjs ensaiar --pasta=P  roda tudo na cópia de P
//
// `ensaiar` prova, nesta ordem:
//   1. dados: a 41 só cria a chave (desligada), quatro funções e três
//      gatilhos; nenhuma linha, coluna ou enum existente muda;
//   2. ordem: a API candidata recusa subir num banco na 40;
//   3. uso: cada janela da publicação e o retorno, por HTTP e navegador, num
//      estabelecimento sem controle de caixa e noutro com o controle ativo;
//   4. linhas que já existiam continuam idênticas depois de todo o uso;
//   5. chave: desligada no fim, e a consulta de retorno passa a proibir
//      quando ela é ligada (dentro de uma transação desfeita).
// Grava ensaio.json na pasta do backup, aprovado só sem nenhuma falha.
//
// Ambiente: ANTERIOR_DIR (worktree de 268056b, API e web compilados) e o de
// operar.mjs. Os dois webs compilados com API_PROXY_TARGET=http://127.0.0.1:3601
// e sem NEXT_PUBLIC_DATA_CAIXA_OBRIGATORIO_NO_PDV.
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, openSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { Parada } from "../entrada-oculta.mjs";
import { conectar, encerrar, encerrarTodas, parar } from "../operacao-piloto.mjs";
import { API, WEB, conferirTelas, criarEstabelecimento, rotina, sessao } from "../lote-permissoes-pdv/cenario.mjs";
import {
  OPS,
  RAIZ,
  comLeitura,
  conferirCodigo,
  criarBanco,
  criarServidor,
  descartarServidor,
  destinoLocal,
  fotografarEstrutura,
  gravarJson,
  ligarServidor,
  log,
  nomesAplicados,
  urlLocal,
} from "../lote-permissoes-pdv/comum.mjs";
import { ANTERIOR_API, ANTERIOR_WEB, CAMINHOS_DA_API, CANDIDATA, MIGRATIONS_ANTES, MIGRATIONS_DEPOIS, avaliarRetorno, divergenciasDaMigracao } from "./lote.mjs";
import { PREFIXO, aplicarA41, backupConferido, conferirFerramentas, fotografarTudo, lerChave } from "./operar.mjs";

const APP = "ensaio-publicacao-caixa-obrigatorio";
const EMAIL = 3625;
const processos = new Set();
const espera = (ms) => new Promise((ok) => setTimeout(ok, ms));
const chave = () => randomBytes(16).toString("hex");
const hoje = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());

/** Worktree de 268056b compilada: o web dela e a API de 776aece (mesmo código). */
function pastaAnterior() {
  const dir = process.env.ANTERIOR_DIR;
  if (!dir || !existsSync(path.join(dir, "backend/dist/main.js")) || !existsSync(path.join(dir, ".next/BUILD_ID"))) parar("ERR_ANTERIOR_DIR_SEM_BUILD");
  conferirCodigo(dir, ANTERIOR_WEB, "ANTERIOR");
  if (spawnSync("git", ["-C", dir, "diff", "--quiet", ANTERIOR_API, ANTERIOR_WEB, "--", ...CAMINHOS_DA_API]).status !== 0) parar("ERR_API_DE_268056B_DIFERENTE_DE_776AECE");
  log(`API_ANTERIOR: ${ANTERIOR_API.slice(0, 7)} (mesmo código da API em ${ANTERIOR_WEB.slice(0, 7)})`);
  return dir;
}

function conferirWebsSemData() {
  for (const v of ["NEXT_PUBLIC_DATA_CAIXA_OBRIGATORIO_NO_PDV"]) if (process.env[v]) parar(`ERR_AMBIENTE_${v}`);
  if (!existsSync(path.join(RAIZ, ".next/BUILD_ID")) || !existsSync(path.join(RAIZ, "backend/dist/main.js"))) parar("ERR_CANDIDATA_SEM_BUILD");
}

// --------------------------------------------------------------- servidores

/** Ambiente mínimo: nada do computador (segredos, push, e-mail real) entra. */
const ambiente = (extra) => ({
  ...Object.fromEntries(["PATH", "Path", "SystemRoot", "TEMP", "TMP", "USERPROFILE", "LOCALAPPDATA", "APPDATA", "ComSpec", "PATHEXT"].flatMap((k) => (process.env[k] ? [[k, process.env[k]]] : []))),
  ...extra,
});

async function subir(nome, args, cwd, env, saude, pastaLog) {
  if (await fetch(saude, { redirect: "manual" }).then(() => true, () => false)) parar(`ERR_PORTA_OCUPADA_${nome}`);
  const arquivo = path.join(pastaLog, `${nome}.log`);
  const saida = openSync(arquivo, "a");
  const p = spawn(process.execPath, args, { cwd, env: ambiente(env), stdio: ["ignore", saida, saida], windowsHide: true });
  processos.add(p);
  for (let i = 0; i < 120; i++) {
    if (p.exitCode !== null) return parar(`ERR_${nome}_NAO_SUBIU (${arquivo})`);
    if (await fetch(saude, { redirect: "manual" }).then((r) => r.status < 500, () => false)) return p;
    await espera(500);
  }
  return parar(`ERR_${nome}_NAO_RESPONDEU (${arquivo})`);
}

async function descer(p) {
  if (!p) return;
  processos.delete(p);
  if (p.exitCode === null) spawnSync("taskkill", ["/PID", String(p.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
  await espera(700);
}

const envDaApi = (destino) => ({
  DATABASE_URL: urlLocal(destino),
  DIRECT_URL: urlLocal(destino),
  NODE_EXTRA_CA_CERTS: destino.raizes,
  IGNORE_DOTENV_FILE: "true",
  NODE_ENV: "development",
  FRONTEND_URL: WEB,
  PORT: new URL(API).port,
  EMAIL_PROVIDER: "brevo",
  EMAIL_API_KEY: "chave-local-de-teste",
  EMAIL_FROM: "nao-responda@agenda.test",
  EMAIL_API_BASE_URL: `http://127.0.0.1:${EMAIL}`,
});

const subirApi = (raiz, destino, pastaLog) => subir("API", ["dist/main.js"], path.join(raiz, "backend"), envDaApi(destino), `${API}/health`, pastaLog);
const subirWeb = (raiz, pastaLog) =>
  subir("WEB", ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", new URL(WEB).port], raiz, { NODE_ENV: "production", API_PROXY_TARGET: API, APP_PUBLIC_ORIGIN: WEB }, `${WEB}/login`, pastaLog);
const subirCaixaDeEmail = (pastaLog) =>
  subir("EMAIL", [path.join(RAIZ, "tests/browser/support/caixa-de-email.mjs")], RAIZ, { CAIXA_DE_EMAIL_PORTA: String(EMAIL) }, `http://127.0.0.1:${EMAIL}/saude`, pastaLog);

/** A API candidata num banco sem a 41: precisa sair sem responder. */
async function apiRecusaSubir(raiz, destino, pastaLog) {
  const arquivo = path.join(pastaLog, "API-na-40.log");
  const saida = openSync(arquivo, "a");
  const p = spawn(process.execPath, ["dist/main.js"], { cwd: path.join(raiz, "backend"), env: ambiente(envDaApi(destino)), stdio: ["ignore", saida, saida], windowsHide: true });
  processos.add(p);
  const falhas = [];
  for (let i = 0; i < 120 && p.exitCode === null; i++) {
    if (await fetch(`${API}/health`).then((r) => r.ok, () => false)) {
      falhas.push("a API candidata respondeu num banco na 40");
      break;
    }
    await espera(500);
  }
  if (p.exitCode === null) falhas.push("a API candidata não saiu num banco na 40");
  await descer(p);
  const texto = readFileSync(arquivo, "utf8");
  if (!texto.includes("PdvCashRequirement1795737600000")) falhas.push("o log não nomeia a migration que falta");
  return falhas;
}

const abrir = (destino) => conectar(destino, { aplicacao: APP, log: () => {} });

// -------------------------------------------------------------------- caixa

const t = (d, p) => `/tenants/${d.tenantId}${p}`;
const de = (d, quem) => sessao(d.contas[quem].token);

/** Senha confirmada um minuto atrás, dentro da janela de 10 minutos: o
 * relógio do banco pode estar à frente do processo. */
const senhaRecente = (c, d) =>
  c.query("UPDATE sessions SET reauthenticated_at = now() - interval '1 minute' WHERE user_id = ANY($1)", [Object.values(d.contas).map((u) => u.id)]);

/** Ativa o controle de caixa pela API no ar (776aece libera a quem tem Vendas):
 * o gerente com caixa, os demais sem. */
async function ativarControle(c, d) {
  await senhaRecente(c, d);
  const dono = de(d, "dono");
  const previa = await dono.ok("GET", t(d, "/cash-control/activation-preview"));
  const choices = previa.people.map(({ membershipId }) =>
    membershipId === d.contas.gerente.membershipId ? { membershipId, choice: "CAIXA", close: true, entry: true, withdrawal: "DIRETO" } : { membershipId, choice: "SEM_CAIXA" },
  );
  await dono.ok("POST", t(d, "/cash-control/activate"), { requestKey: chave(), expectedVersion: previa.version, choices });
}

async function vender(d, quem) {
  const item = { productId: d.produto, quantityMilli: 1000, expectedUnit: "UN", expectedSuggestedPriceCents: 2500, unitPriceCents: 2500 };
  return (await de(d, quem).ok("POST", t(d, "/sales"), { requestKey: chave(), consumerId: null, items: [item] })).sale.id;
}
const receber = (d, quem, venda) => de(d, quem)("POST", t(d, `/sales/${venda}/payments`), { requestKey: chave(), method: "DINHEIRO", receivedOn: hoje(), notes: null });

/**
 * Um ciclo de caixa no estabelecimento com o controle ativo, igual em todas
 * as versões: sem caixa aberto, receber é recusado; com caixa, o recebimento
 * fica nele; fechar confere o valor. (Estornos e a chave ligada são cobertos
 * pelos testes com banco do #192.)
 */
async function cicloDeCaixa(c, d) {
  const falhas = [];
  const confere = (ok, texto) => ok || falhas.push(texto);
  await senhaRecente(c, d);
  const venda = await vender(d, "gerente");
  const semCaixa = await receber(d, "gerente", venda);
  confere(semCaixa.status === 409 && semCaixa.corpo?.code === "CAIXA_NAO_ABERTO", `receber sem caixa aberto: ${semCaixa.status} ${semCaixa.corpo?.code}`);
  await de(d, "gerente").ok("POST", t(d, "/cash-sessions"), { requestKey: chave(), openingCents: 1000 });
  const comCaixa = await receber(d, "gerente", venda);
  confere(comCaixa.status < 300 && Boolean(comCaixa.corpo?.payment?.cashSession), `receber com caixa: ${comCaixa.status} ${comCaixa.corpo?.code ?? ""}`);
  const http = de(d, "gerente");
  const { version, summary } = await http.ok("GET", t(d, "/cash-sessions/current/closing"));
  await http.ok("POST", t(d, "/cash-sessions/current/close"), { requestKey: chave(), expectedVersion: version, countedCents: summary.expectedCashCents, withoutCount: false, note: null });
  return falhas;
}

/** O aviso não aparece em nenhuma tela do dono: a data não foi definida no build. */
async function semAviso(d) {
  const { chromium } = createRequire(path.join(RAIZ, "package.json"))("@playwright/test");
  const falhas = [];
  const navegador = await chromium.launch();
  try {
    const ctx = await navegador.newContext({ viewport: { width: 1280, height: 900 } });
    await ctx.addCookies([{ name: "session_token", value: d.contas.dono.token, url: WEB, httpOnly: true, sameSite: "Lax" }]);
    for (const caminho of ["/conta/balcao", "/conta/a-receber", "/conta/configuracoes/caixa"]) {
      const p = await ctx.newPage();
      try {
        await p.goto(`${WEB}${caminho}`);
        await p.getByRole("heading", { level: 1 }).first().waitFor({ state: "visible", timeout: 20_000 });
        await p.waitForLoadState("networkidle");
        if ((await p.getByTestId("aviso-caixa-obrigatorio").count()) !== 0) falhas.push(`aviso visível em ${caminho}`);
      } catch (e) {
        falhas.push(`${caminho}: ${String(e.message).split("\n")[0].slice(0, 160)}`);
      }
      await p.close();
    }
  } finally {
    await navegador.close();
  }
  return falhas;
}

// ------------------------------------------------------------------ simular

/** Um "piloto" fictício na 40: um estabelecimento sem controle de caixa, um
 * com o controle ativo e um caixa aberto, e um sem o adicional Vendas. */
async function simular() {
  conferirFerramentas();
  const anterior = pastaAnterior();
  const pasta = path.join(OPS, `${PREFIXO}-servidor-simulado-${randomBytes(3).toString("hex")}`);
  const servidor = await criarServidor(pasta);
  try {
    const destino = await criarBanco(servidor, "neondb");
    const r = spawnSync(process.execPath, ["node_modules/typeorm/cli.js", "migration:run", "-d", "dist-migrations/database/migrations-data-source.js"], {
      cwd: path.join(anterior, "backend"),
      env: ambiente({ DIRECT_URL: urlLocal(destino), DATABASE_URL: urlLocal(destino), NODE_EXTRA_CA_CERTS: destino.raizes, IGNORE_DOTENV_FILE: "true" }),
      encoding: "utf8",
    });
    if (r.status !== 0) parar(`ERR_MIGRATIONS_DO_SIMULADO ${(r.stderr || r.stdout).slice(-300)}`);
    const n = (await comLeitura(destino, nomesAplicados)).length;
    if (n !== MIGRATIONS_ANTES) parar(`ERR_SIMULADO_COM_${n}_MIGRATIONS`);
    const email = await subirCaixaDeEmail(pasta);
    const api = await subirApi(anterior, destino, pasta);
    const c = await abrir(destino);
    const semControle = await criarEstabelecimento(c, anterior);
    for (let i = 0; i < 2; i++) await rotina(c, semControle);
    const comControle = await criarEstabelecimento(c, anterior);
    await rotina(c, comControle);
    await ativarControle(c, comControle);
    await de(comControle, "gerente").ok("POST", t(comControle, "/cash-sessions"), { requestKey: chave(), openingCents: 5000 });
    const venda = await vender(comControle, "gerente");
    if ((await receber(comControle, "gerente", venda)).status >= 300) parar("ERR_SIMULADO_RECEBER_NO_CAIXA");
    await criarEstabelecimento(c, anterior, { vendas: false });
    await encerrar(c);
    await descer(api);
    await descer(email);
  } catch (erro) {
    for (const p of processos) await descer(p);
    await encerrarTodas();
    descartarServidor(pasta);
    throw erro;
  }
  log(`SIMULADO: simulado:${servidor}`);
}

// ------------------------------------------------------------ linhas antigas

/** Linhas da cópia original que não existem mais iguais no banco usado. */
async function linhasAlteradas(original, usado) {
  const a = await abrir(original);
  const b = await abrir(usado);
  const alteradas = [];
  try {
    for (const c of [a, b]) for (const s of ["TimeZone = 'UTC'", "DateStyle = 'ISO, YMD'", "IntervalStyle = 'postgres'", "extra_float_digits = 1"]) await c.query(`SET ${s}`);
    const { tabelas } = await comLeitura(original, (c) => fotografarEstrutura(c));
    for (const [tabela, { colunas }] of Object.entries(tabelas)) {
      if (tabela === "typeorm_migrations") continue;
      const sql = `SELECT md5(x::text) AS h FROM (SELECT ${colunas.map((k) => `"${k}"`).join(", ")} FROM public."${tabela}") x`;
      const agora = new Set((await b.query(sql)).rows.map((r) => r.h));
      const faltam = (await a.query(sql)).rows.filter((r) => !agora.has(r.h)).length;
      if (faltam) alteradas.push(`${tabela}: ${faltam} linha(s) que já existiam mudaram`);
    }
  } finally {
    await encerrar(a);
    await encerrar(b);
  }
  return alteradas;
}

// ------------------------------------------------------------------ ensaiar

async function ensaiar(pasta) {
  conferirFerramentas();
  conferirWebsSemData();
  const anterior = pastaAnterior();
  const m = backupConferido(pasta);
  const copia = path.join(pasta, "copia-local");
  const servidor = path.join(copia, "servidor.json");
  await ligarServidor(copia);
  const pastaLog = path.join(copia, "logs");
  mkdirSync(pastaLog, { recursive: true });
  const etapas = {};
  const anotar = (nome, falhas) => {
    etapas[nome] = falhas;
    log(`${falhas.length ? "FALHOU" : "ok"} ${nome}`);
    for (const f of falhas.slice(0, 30)) log(`  - ${f}`);
  };
  const inicio = new Date().toISOString();
  const original = destinoLocal(servidor, "copia40");
  const chaveDesligada = async (destino) => {
    const k = await comLeitura(destino, lerChave);
    return k?.linhas === 1 && k.ligada === false ? [] : [`chave: ${JSON.stringify(k)}`];
  };

  log("1. DADOS: a migration 41 numa cópia sem uso");
  const referencia = await criarBanco(servidor, "referencia41", "copia40");
  const antes = await comLeitura(referencia, fotografarTudo);
  await aplicarA41(referencia);
  anotar("só mudou o que a 41 declara, com a chave desligada", divergenciasDaMigracao(antes, await comLeitura(referencia, fotografarTudo)));

  log("2. ORDEM: a API candidata não sobe sem a 41");
  const na40 = await criarBanco(servidor, "ordem40", "copia40");
  anotar("API candidata recusa o banco na 40", await apiRecusaSubir(RAIZ, na40, pastaLog));

  log("3. USO: cada janela, em dois estabelecimentos fictícios criados na cópia");
  const ensaio = await criarBanco(servidor, "ensaio", "copia40");
  const email = await subirCaixaDeEmail(pastaLog);
  const c = await abrir(ensaio);
  let api = await subirApi(anterior, ensaio, pastaLog);
  const semControle = await criarEstabelecimento(c, anterior);
  const comControle = await criarEstabelecimento(c, anterior);
  await ativarControle(c, comControle);
  let web = await subirWeb(anterior, pastaLog);
  const janela = async (nome, { migrado = true, webCandidato = false } = {}) => {
    const falhas = [];
    let uso = null;
    try {
      uso = await rotina(c, semControle);
    } catch (e) {
      falhas.push(`sem controle de caixa: ${e.message}`);
    }
    try {
      falhas.push(...(await cicloDeCaixa(c, comControle)));
    } catch (e) {
      falhas.push(`com controle de caixa: ${e.message}`);
    }
    const login = await fetch(`${API}/auth/login`, { method: "POST", headers: { "content-type": "application/json", origin: WEB }, body: JSON.stringify({ login: semControle.contas.dono.email, password: semControle.senha }) });
    if (login.status !== 200) falhas.push(`login do dono: ${login.status}`);
    if (uso) falhas.push(...(await conferirTelas(semControle, uso, { webNovo: true })));
    if (webCandidato) falhas.push(...(await semAviso(semControle)), ...(await semAviso(comControle)));
    if (migrado) falhas.push(...(await chaveDesligada(ensaio)));
    anotar(nome, falhas);
  };
  await janela("janela A: 40 migrations, API e web no ar", { migrado: false });
  await aplicarA41(ensaio);
  const durante = [];
  try {
    await rotina(c, semControle);
    durante.push(...(await cicloDeCaixa(c, comControle)));
  } catch (e) {
    durante.push(e.message);
  }
  anotar("API anterior no ar e em uso logo depois da 41, sem reiniciar", durante);
  await descer(api);
  api = await subirApi(anterior, ensaio, pastaLog);
  await janela("janela B: 41 migrations, API anterior reiniciada e web anterior");
  await descer(api);
  api = await subirApi(RAIZ, ensaio, pastaLog);
  await janela("janela C: API candidata e web anterior");
  await descer(web);
  web = await subirWeb(RAIZ, pastaLog);
  await janela("janela D: API e web candidatas, sem aviso", { webCandidato: true });
  await descer(web);
  web = await subirWeb(anterior, pastaLog);
  await janela("retorno 1: web anterior, API candidata");
  await descer(api);
  api = await subirApi(anterior, ensaio, pastaLog);
  await janela("retorno 2: API e web anteriores sobre a 41, com dados gravados pela candidata");
  await descer(web);
  await descer(api);
  await descer(email);
  await encerrar(c);

  log("4. LINHAS que já existiam, depois de todo o uso");
  anotar("linhas anteriores idênticas", await linhasAlteradas(original, ensaio));

  log("5. CHAVE e retorno");
  const k = await comLeitura(ensaio, lerChave);
  const falhasDaChave = [...(await chaveDesligada(ensaio))];
  if (!avaliarRetorno(k, true).permitido) falhasDaChave.push("retorno proibido com a chave desligada");
  const cx = await abrir(ensaio);
  try {
    await cx.query("BEGIN");
    await cx.query("UPDATE pdv_cash_requirement SET enabled_at = now() WHERE id");
    if (avaliarRetorno(await lerChave(cx), true).permitido) falhasDaChave.push("retorno continuou permitido com a chave ligada");
    await cx.query("ROLLBACK");
  } finally {
    await encerrar(cx);
  }
  falhasDaChave.push(...(await chaveDesligada(ensaio)));
  anotar("chave desligada no fim e retorno bloqueado quando ligada", falhasDaChave);

  const falhas = Object.values(etapas).flat().length;
  const migrations = (await comLeitura(ensaio, nomesAplicados)).length;
  const aprovado = falhas === 0 && migrations === MIGRATIONS_DEPOIS;
  gravarJson(path.join(pasta, "ensaio.json"), {
    aprovado, candidata: CANDIDATA, anteriorApi: ANTERIOR_API, anteriorWeb: ANTERIOR_WEB, sha256: m.sha256, simulado: m.simulado, inicio, fim: new Date().toISOString(), migrations, etapas,
  });
  log(`ENSAIO: ${aprovado ? "APROVADO" : `REPROVADO (${falhas} falha(s))`} | ${path.basename(pasta)}`);
  if (!aprovado) process.exitCode = 1;
}

try {
  const [comando, opcao = ""] = process.argv.slice(2);
  if (comando === "simular") await simular();
  else if (comando === "ensaiar" && opcao.startsWith("--pasta=")) {
    const valor = opcao.slice(8);
    const pasta = path.isAbsolute(valor) ? valor : path.join(OPS, valor);
    rmSync(path.join(pasta, "ensaio.json"), { force: true });
    await ensaiar(pasta);
  } else parar("ERR_COMANDO (simular | ensaiar --pasta=P)");
} catch (erro) {
  log(`PAROU: ${erro instanceof Parada ? erro.message : `ERR_INESPERADO ${erro?.code ?? ""} ${String(erro?.stack ?? erro).slice(0, 600)}`}`);
  process.exitCode = 1;
} finally {
  for (const p of processos) await descer(p);
  await encerrarTodas();
}
