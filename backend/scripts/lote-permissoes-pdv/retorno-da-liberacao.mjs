// Retorno da API com a liberação do caixa por estabelecimento
// (CASH_CONTROL_ACTIVATION_TENANTS), com as TRÊS versões reais no ar, uma de
// cada vez, sobre o mesmo banco fictício de 40 migrations:
//
//   ATUAL_DIR=<worktree de 96d2ef3, compilada> ANTERIOR_DIR=<worktree de 8f71335, compilada> \
//     node scripts/lote-permissoes-pdv/retorno-da-liberacao.mjs
//
// Dois retornos diferentes:
// - para 96d2ef3, com o caixa ATIVO e um caixa aberto: opera, fecha e desativa;
// - para 8f71335, só com as 21 condições em zero: vale antes da primeira
//   ativação e deixa de valer com ela.
//
// Só PostgreSQL descartável criado e apagado aqui; contas @example.test. Não
// lê o piloto nem backups.
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, openSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Parada } from "../entrada-oculta.mjs";
import { conectar, encerrar, encerrarTodas, parar } from "../operacao-piloto.mjs";
import { API, WEB, criarEstabelecimento, renovarSenhaRecente, rotina, sessao } from "./cenario.mjs";
import { RAIZ, SQL_RETORNO, comLeitura, conferirCodigo, criarBanco, criarServidor, descartarServidor, log, nomesAplicados, pastaAnterior, urlLocal } from "./comum.mjs";
import { CANDIDATA, MIGRATIONS_DEPOIS } from "./lote.mjs";

const LISTA = "CASH_CONTROL_ACTIVATION_TENANTS";
const GERAL = "CASH_CONTROL_ACTIVATION_ENABLED";
const espera = (ms) => new Promise((ok) => setTimeout(ok, ms));
const chave = () => randomBytes(16).toString("hex");
const hoje = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());

const pasta = mkdtempSync(path.join(tmpdir(), "retorno-da-liberacao-"));
const servidorDir = path.join(pasta, "servidor");
let api = null;
let falhas = 0;

/** Nada do computador entra no ambiente da API, só o necessário ao Windows. */
const ambiente = (extra) => ({
  ...Object.fromEntries(["PATH", "Path", "SystemRoot", "TEMP", "TMP", "USERPROFILE", "ComSpec", "PATHEXT"].flatMap((k) => (process.env[k] ? [[k, process.env[k]]] : []))),
  ...extra,
});
const doBanco = (destino) => ({ DATABASE_URL: urlLocal(destino), DIRECT_URL: urlLocal(destino), NODE_EXTRA_CA_CERTS: destino.raizes, IGNORE_DOTENV_FILE: "true" });

async function descerApi() {
  const p = api;
  api = null;
  if (p && p.exitCode === null) {
    const saiu = new Promise((ok) => p.once("exit", ok));
    p.kill();
    await saiu;
  }
}

/** Troca a versão no ar, como uma publicação: mesma porta, mesmo banco. */
async function publicar(nome, raiz, destino, variaveis = {}) {
  await descerApi();
  if (await fetch(`${API}/health`).then(() => true, () => false)) parar("ERR_PORTA_OCUPADA");
  const arquivo = path.join(pasta, "api.log");
  const saida = openSync(arquivo, "a");
  api = spawn(process.execPath, ["dist/main.js"], {
    cwd: path.join(raiz, "backend"),
    env: ambiente({ ...doBanco(destino), NODE_ENV: "development", FRONTEND_URL: WEB, PORT: new URL(API).port, ...variaveis }),
    stdio: ["ignore", saida, saida],
    windowsHide: true,
  });
  for (let i = 0; i < 120; i++) {
    if (api.exitCode !== null) parar(`ERR_API_NAO_SUBIU ${nome} (${arquivo})`);
    if (await fetch(`${API}/health`).then((r) => r.ok, () => false)) {
      log(`\nNO AR: ${nome} ${JSON.stringify(Object.keys(variaveis))}`);
      return;
    }
    await espera(500);
  }
  parar(`ERR_API_NAO_RESPONDEU ${nome} (${arquivo})`);
}

function confere(texto, obtido, esperado = true) {
  const ok = JSON.stringify(obtido) === JSON.stringify(esperado);
  if (!ok) falhas += 1;
  log(`  ${ok ? "OK" : "FALHOU"}  ${texto}${ok ? "" : `: ${JSON.stringify(obtido)?.slice(0, 300)} em vez de ${JSON.stringify(esperado)?.slice(0, 300)}`}`);
}

const t = (d, p) => `/tenants/${d.tenantId}${p}`;
const de = (d, quem) => sessao(d.contas[quem].token);
const areasDe = async (d, quem) => (await de(d, quem).ok("GET", "/auth/me")).contexts.find((x) => x.tenantId === d.tenantId).areas;
const liberado = async (d) => (await de(d, "dono").ok("GET", t(d, "/cash-control"))).activationReleased;

async function ativar(d) {
  const dono = de(d, "dono");
  const previa = await dono.ok("GET", t(d, "/cash-control/activation-preview"));
  const choices = previa.people.map(({ membershipId }) =>
    membershipId === d.contas.gerente.membershipId
      ? { membershipId, choice: "CAIXA", close: true, entry: true, withdrawal: "DIRETO" }
      : { membershipId, choice: "SEM_CAIXA" },
  );
  const r = await dono("POST", t(d, "/cash-control/activate"), { requestKey: chave(), expectedVersion: previa.version, choices });
  return r.status === 200 ? "ATIVOU" : r.corpo?.code;
}

/** Chamada direta, com a prévia em dia e todas as escolhas, e nada gravado. */
async function recusaSemGravar(c, d, nome) {
  const foto = async () =>
    (
      await c.query(
        `SELECT t.cash_control_enabled_at, (SELECT count(*)::int FROM audit_logs l WHERE l.tenant_id = t.id) AS auditoria,
                (SELECT json_agg(json_build_array(m.id, m.role, m.access_model) ORDER BY m.id) FROM memberships m WHERE m.tenant_id = t.id) AS vinculos,
                (SELECT json_agg(json_build_array(o.membership_id, o.permission, o.mode) ORDER BY o.id) FROM membership_permission_overrides o WHERE o.tenant_id = t.id) AS ajustes
           FROM tenants t WHERE t.id = $1`,
        [d.tenantId],
      )
    ).rows[0];
  const antes = await foto();
  confere(`${nome}: chamada direta recusada`, await ativar(d), "ATIVACAO_INDISPONIVEL");
  confere(`${nome}: nada gravado`, await foto(), antes);
}

async function venderEReceber(d, quem, tenderedCents) {
  const http = de(d, quem);
  const item = { productId: d.produto, quantityMilli: 1000, expectedUnit: "UN", expectedSuggestedPriceCents: 2500, unitPriceCents: 2500 };
  const venda = (await http.ok("POST", t(d, "/sales"), { requestKey: chave(), consumerId: null, items: [item] })).sale.id;
  return (await http.ok("POST", t(d, `/sales/${venda}/payments`), { requestKey: chave(), method: "DINHEIRO", receivedOn: hoje(), notes: null, ...(tenderedCents ? { tenderedCents } : {}) })).payment;
}

async function fechar(d, quem) {
  const http = de(d, quem);
  const { version, summary } = await http.ok("GET", t(d, "/cash-sessions/current/closing"));
  await http.ok("POST", t(d, "/cash-sessions/current/close"), { requestKey: chave(), expectedVersion: version, countedCents: summary.expectedCashCents, withoutCount: false, note: null });
  return summary.expectedCashCents;
}

const abrirCaixa = (d, quem, openingCents) => de(d, quem).ok("POST", t(d, "/cash-sessions"), { requestKey: chave(), openingCents });

/** O que o dono e o gerente leem do caixa, para comparar as versões. A
 * liberação é a única diferença esperada. */
async function leituras(d) {
  const dono = de(d, "dono");
  const lista = await dono.ok("GET", t(d, "/cash-sessions"));
  const r = {
    controle: await dono.ok("GET", t(d, "/cash-control")),
    lista,
    detalhes: [],
    meuCaixa: await de(d, "gerente").ok("GET", t(d, "/cash-sessions/current")),
    equipe: await dono.ok("GET", t(d, "/team")),
    areas: { dono: await areasDe(d, "dono"), gerente: await areasDe(d, "gerente"), recepcao: await areasDe(d, "recepcao") },
  };
  for (const s of lista.sessions) r.detalhes.push(await dono.ok("GET", t(d, `/cash-sessions/${s.id}`)));
  return JSON.parse(JSON.stringify(r, (k, v) => (k === "activationReleased" ? undefined : v)));
}

async function ensaiar() {
  const atual = process.env.ATUAL_DIR;
  if (!atual || !existsSync(path.join(atual, "backend/dist/main.js"))) parar("ERR_ATUAL_DIR_SEM_BUILD");
  conferirCodigo(atual, CANDIDATA, "ATUAL");
  const anterior = pastaAnterior();
  if (!existsSync(path.join(RAIZ, "backend/dist/main.js"))) parar("ERR_API_NOVA_SEM_BUILD");

  const destino = await criarBanco(await criarServidor(servidorDir), "ficticio");
  const m = spawnSync(process.execPath, ["node_modules/typeorm/cli.js", "migration:run", "-d", "dist-migrations/database/migrations-data-source.js"], {
    cwd: path.join(atual, "backend"),
    env: ambiente(doBanco(destino)),
    encoding: "utf8",
  });
  if (m.status !== 0) parar(`ERR_MIGRATIONS ${(m.stderr || m.stdout).slice(-300)}`);
  const migrations = () => comLeitura(destino, nomesAplicados);
  const antes = await migrations();
  confere("banco fictício com 40 migrations", antes.length, MIGRATIONS_DEPOIS);
  const condicoes = async () => (await comLeitura(destino, async (c) => (await c.query(SQL_RETORNO)).rows)).filter((x) => x.total !== 0).map((x) => x.condicao);
  const c = await conectar(destino, { aplicacao: "retorno-da-liberacao", log: () => {} });

  await publicar("96d2ef3", atual, destino);
  const a = await criarEstabelecimento(c, atual);
  const b = await criarEstabelecimento(c, atual);
  const usar = async (...lojas) => {
    for (const d of lojas) await rotina(c, d);
    return true;
  };
  confere("uso diário nos dois estabelecimentos", await usar(a, b));

  await publicar("API nova, só A na lista", RAIZ, destino, { [LISTA]: a.tenantId });
  confere("uso diário nos dois estabelecimentos", await usar(a, b));
  confere("A liberado, B não", [await liberado(a), await liberado(b)], [true, false]);
  confere("21 condições em zero com a lista criada e ninguém ativo", await condicoes(), []);

  await publicar("8f71335, antes da primeira ativação", anterior, destino, { [LISTA]: a.tenantId });
  confere("uso diário nos dois estabelecimentos", await usar(a, b));
  confere("21 condições continuam em zero", await condicoes(), []);

  // A variável geral junto com a lista.
  await publicar("API nova, A na lista e variável geral ligada", RAIZ, destino, { [LISTA]: a.tenantId, [GERAL]: "true" });
  confere("a geral não amplia: A liberado, B não", [await liberado(a), await liberado(b)], [true, false]);
  confere("B sem a área de ativação", (await areasDe(b, "dono")).includes("CAIXA_CONTROLE"), false);
  await recusaSemGravar(c, b, "B");
  await publicar("API nova, só a variável geral", RAIZ, destino, { [GERAL]: "true" });
  confere("a geral sozinha não libera ninguém", [await liberado(a), await liberado(b)], [false, false]);
  await recusaSemGravar(c, a, "A");
  await publicar("96d2ef3, A na lista e variável geral ligada", atual, destino, { [LISTA]: a.tenantId, [GERAL]: "true" });
  confere("RISCO CONFIRMADO: em 96d2ef3 a geral libera os dois, por isso ela nunca pode existir", [await liberado(a), await liberado(b)], [true, true]);

  await publicar("API nova, só A na lista", RAIZ, destino, { [LISTA]: a.tenantId });
  await renovarSenhaRecente(c, a);
  await renovarSenhaRecente(c, b);
  confere("A ativa", await ativar(a), "ATIVOU");
  const comCaixa = await condicoes();
  confere("retorno a 8f71335 fechado pela ativação", ["acessos_individuais", "estabelecimentos_com_caixa_ativo", "permissoes_de_caixa"].every((x) => comCaixa.includes(x)));
  log(`      condições acima de zero: ${comCaixa.join(", ")}`);
  await abrirCaixa(a, "gerente", 10_000);
  confere("gerente recebe no caixa", (await venderEReceber(a, "gerente", 3000)).cashSession?.number, 1);
  await abrirCaixa(a, "dono", 0);
  const naNova = await leituras(a);

  await publicar("RETORNO a 96d2ef3 com o caixa ativo e dois caixas abertos", atual, destino, { [LISTA]: a.tenantId });
  confere("mesmas migrations, sem desfazer nenhuma", await migrations(), antes);
  confere("mesmas leituras da API nova: controle, caixas, detalhes, equipe e áreas", await leituras(a), naNova);
  const recebido = await venderEReceber(a, "gerente", 5000);
  confere("recebe no caixa que já estava aberto", recebido.cashSession?.number, 1);
  await de(a, "gerente").ok("POST", t(a, "/cash-sessions/current/movements"), { requestKey: chave(), kind: "ENTRADA", amountCents: 1000, note: null });
  await de(a, "gerente").ok("POST", t(a, "/cash-sessions/current/movements"), { requestKey: chave(), kind: "SANGRIA", amountCents: 2000, note: null });
  confere("fecha com 100,00 + 25,00 + 25,00 + 10,00 - 20,00", await fechar(a, "gerente"), 14_000);
  await abrirCaixa(a, "gerente", 500);
  confere("abre outro caixa e recebe", (await venderEReceber(a, "gerente")).cashSession?.number, 3);
  confere("B segue sem caixa, no uso diário", await usar(b));
  confere("lista ignorada por 96d2ef3: ninguém liberado", [await liberado(a), await liberado(b)], [false, false]);
  await recusaSemGravar(c, b, "B");
  const na96 = await leituras(a);

  await publicar("de volta à API nova, SEM a lista", RAIZ, destino);
  confere("lê igual o que 96d2ef3 gravou", await leituras(a), na96);
  confere("opera sem a liberação", (await venderEReceber(a, "gerente", 2500)).cashSession?.number, 3);
  confere("fecha os dois caixas", [await fechar(a, "gerente"), await fechar(a, "dono")], [5500, 0]);
  await renovarSenhaRecente(c, a);
  confere("desativa sem a liberação", (await de(a, "dono").ok("POST", t(a, "/cash-control/deactivate"), {})).enabled, false);
  await recusaSemGravar(c, a, "A, para reativar");

  await publicar("API nova, A na lista", RAIZ, destino, { [LISTA]: a.tenantId });
  confere("A reativa", await ativar(a), "ATIVOU");
  await publicar("RETORNO a 96d2ef3, para desativar por ela", atual, destino);
  await renovarSenhaRecente(c, a);
  confere("desativa", (await de(a, "dono").ok("POST", t(a, "/cash-control/deactivate"), {})).enabled, false);
  confere("recebe sem caixa", (await venderEReceber(a, "gerente")).cashSession ?? null, null);
  const depois = await condicoes();
  confere("desativar não reabre o retorno a 8f71335", depois.includes("acessos_individuais") && depois.includes("caixas_e_movimentos"));
  log(`      condições acima de zero: ${depois.join(", ")}`);
  confere("nenhuma migration aplicada ou desfeita", await migrations(), antes);
  await encerrar(c);
}

try {
  await ensaiar();
  log(`\nRETORNO_DA_LIBERACAO: ${falhas ? `REPROVADO (${falhas} falha(s))` : "APROVADO"}`);
} catch (erro) {
  falhas += 1;
  log(`PAROU: ${erro instanceof Parada ? erro.message : String(erro?.stack ?? erro).slice(0, 800)}`);
} finally {
  await descerApi();
  await encerrarTodas();
  if (existsSync(path.join(servidorDir, "servidor.json"))) descartarServidor(servidorDir);
  if (falhas) {
    log(`LOG_DA_API: ${path.join(pasta, "api.log")}`);
    process.exitCode = 1;
  } else rmSync(pasta, { recursive: true, force: true });
}
