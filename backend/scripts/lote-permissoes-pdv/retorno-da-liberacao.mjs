// Retorno da API que libera o caixa pelo adicional Vendas, com as QUATRO
// versões reais no ar, uma de cada vez, sobre o mesmo banco fictício de 40
// migrations:
//
//   PUBLICADA_DIR=<worktree de 3de1cdf> ATUAL_DIR=<worktree de 96d2ef3> ANTERIOR_DIR=<worktree de 8f71335> \
//     node scripts/lote-permissoes-pdv/retorno-da-liberacao.mjs
//
// As três compiladas. Dois retornos diferentes:
// - para 3de1cdf e 96d2ef3, com o caixa ATIVO e caixas abertos: opera, fecha e
//   desativa;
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
const PUBLICADA = "3de1cdf490a572e1ee67a68d8869a629bb382fdb";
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
/** O dono vê a opção em Configurações (só para quem ainda não ativou). */
const oferece = async (...lojas) => Promise.all(lojas.map(async (d) => (await areasDe(d, "dono")).includes("CAIXA_CONTROLE")));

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
async function recusaSemGravar(c, d, nome, codigo) {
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
  confere(`${nome}: chamada direta recusada`, await ativar(d), codigo);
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

/** O que o dono e o gerente leem do caixa, para comparar as versões.
 * `activationReleased` é a única diferença esperada. */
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

const compilada = (nome) => {
  const dir = process.env[nome];
  if (!dir || !existsSync(path.join(dir, "backend/dist/main.js"))) parar(`ERR_${nome}_SEM_BUILD`);
  return dir;
};

/** Os adicionais do PDV, como a assinatura grava. */
async function adicionalVendas(c, d, ligado) {
  if (ligado) {
    await c.query(
      `INSERT INTO tenant_feature_overrides (id, tenant_id, feature_id, enabled) VALUES ($1, $2, 'feat_vendas', true)
       ON CONFLICT (tenant_id, feature_id) DO UPDATE SET enabled = true`,
      [chave().slice(0, 24), d.tenantId],
    );
  } else await c.query("DELETE FROM tenant_feature_overrides WHERE tenant_id = $1 AND feature_id = 'feat_vendas'", [d.tenantId]);
}

async function ensaiar() {
  const publicada = compilada("PUBLICADA_DIR");
  conferirCodigo(publicada, PUBLICADA, "PUBLICADA");
  const atual = compilada("ATUAL_DIR");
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
  const ativos = async () => (await comLeitura(destino, async (c) => (await c.query("SELECT count(*)::int AS n FROM tenants WHERE cash_control_enabled_at IS NOT NULL")).rows))[0].n;
  const c = await conectar(destino, { aplicacao: "retorno-da-liberacao", log: () => {} });

  // Como no piloto: 3de1cdf com um só estabelecimento (A) na lista.
  await publicar("96d2ef3", atual, destino);
  const a = await criarEstabelecimento(c, atual);
  const b = await criarEstabelecimento(c, atual);
  const semPdv = await criarEstabelecimento(c, atual);
  await adicionalVendas(c, semPdv, false);
  const lista = { [LISTA]: a.tenantId };
  const usar = async (...lojas) => {
    for (const d of lojas) await rotina(c, d);
    return true;
  };
  await publicar("3de1cdf, só A na lista", publicada, destino, lista);
  confere("uso diário em A e B", await usar(a, b));
  confere("oferece só a A", await oferece(a, b, semPdv), [true, false, false]);

  await publicar("API nova, com a lista ainda criada", RAIZ, destino, lista);
  confere("uso diário em A e B", await usar(a, b));
  confere("oferece a A e B, que têm Vendas, e não a quem não tem", await oferece(a, b, semPdv), [true, true, false]);
  confere("publicar não ativa ninguém", await ativos(), 0);
  confere("21 condições em zero com a opção disponível e ninguém ativo", await condicoes(), []);
  await recusaSemGravar(c, semPdv, "sem Vendas", "RECURSO_NAO_CONTRATADO");

  await publicar("RETORNO a 8f71335, antes da primeira ativação", anterior, destino, lista);
  confere("uso diário em A e B", await usar(a, b));
  confere("21 condições continuam em zero", await condicoes(), []);

  await publicar("API nova, sem nenhuma variável", RAIZ, destino);
  confere("a mesma oferta sem a lista", await oferece(a, b, semPdv), [true, true, false]);
  await adicionalVendas(c, semPdv, true);
  confere("adicional concedido depois: oferece na hora", await oferece(semPdv), [true]);
  confere("e continua desligado", await ativos(), 0);
  await adicionalVendas(c, semPdv, false);

  for (const d of [a, b, semPdv]) await renovarSenhaRecente(c, d);
  confere("B, fora da lista antiga, ativa", await ativar(b), "ATIVOU");
  confere("só B ficou ativo", await ativos(), 1);
  const comCaixa = await condicoes();
  confere("retorno a 8f71335 fechado pela ativação", ["acessos_individuais", "estabelecimentos_com_caixa_ativo", "permissoes_de_caixa"].every((x) => comCaixa.includes(x)));
  log(`      condições acima de zero: ${comCaixa.join(", ")}`);
  await abrirCaixa(b, "gerente", 10_000);
  confere("gerente recebe no caixa", (await venderEReceber(b, "gerente", 3000)).cashSession?.number, 1);
  await abrirCaixa(b, "dono", 0);
  const naNova = await leituras(b);

  await publicar("RETORNO a 3de1cdf, só A na lista, com B ativo e dois caixas abertos", publicada, destino, lista);
  confere("mesmas migrations, sem desfazer nenhuma", await migrations(), antes);
  confere("mesmas leituras da API nova: controle, caixas, detalhes, equipe e áreas", await leituras(b), naNova);
  confere("recebe no caixa que já estava aberto", (await venderEReceber(b, "gerente", 5000)).cashSession?.number, 1);
  await de(b, "gerente").ok("POST", t(b, "/cash-sessions/current/movements"), { requestKey: chave(), kind: "ENTRADA", amountCents: 1000, note: null });
  await de(b, "gerente").ok("POST", t(b, "/cash-sessions/current/movements"), { requestKey: chave(), kind: "SANGRIA", amountCents: 2000, note: null });
  confere("fecha com 100,00 + 25,00 + 25,00 + 10,00 - 20,00", await fechar(b, "gerente"), 14_000);
  const na3d = await leituras(b);

  await publicar("RETORNO a 96d2ef3, com B ativo e um caixa aberto", atual, destino, lista);
  confere("mesmas leituras de 3de1cdf", await leituras(b), na3d);
  await abrirCaixa(b, "gerente", 500);
  confere("abre outro caixa e recebe", (await venderEReceber(b, "gerente")).cashSession?.number, 3);
  confere("A segue sem caixa, no uso diário", await usar(a));
  confere("96d2ef3 não oferece a quem ainda não ativou", await oferece(a, semPdv), [false, false]);
  await recusaSemGravar(c, a, "A em 96d2ef3", "ATIVACAO_INDISPONIVEL");
  const na96 = await leituras(b);

  await publicar("de volta à API nova", RAIZ, destino);
  confere("lê igual o que 96d2ef3 gravou", await leituras(b), na96);
  await adicionalVendas(c, b, false);
  confere("B perde o adicional com o caixa ativo: fecha os dois caixas", [await fechar(b, "gerente"), await fechar(b, "dono")], [3000, 0]);
  await renovarSenhaRecente(c, b);
  confere("e desativa", (await de(b, "dono").ok("POST", t(b, "/cash-control/deactivate"), {})).enabled, false);
  await recusaSemGravar(c, b, "B sem o adicional, para reativar", "RECURSO_NAO_CONTRATADO");
  await adicionalVendas(c, b, true);
  confere("com o adicional de volta, reativa", await ativar(b), "ATIVOU");

  await publicar("RETORNO a 3de1cdf, só A na lista, para desativar por ela", publicada, destino, lista);
  await renovarSenhaRecente(c, b);
  confere("desativa", (await de(b, "dono").ok("POST", t(b, "/cash-control/deactivate"), {})).enabled, false);
  confere("recebe sem caixa", (await venderEReceber(b, "gerente")).cashSession ?? null, null);
  await recusaSemGravar(c, b, "B em 3de1cdf, fora da lista", "ATIVACAO_INDISPONIVEL");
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
