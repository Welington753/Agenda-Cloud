// Ensaio completo do lote sobre a cópia restaurada, sem tocar no piloto.
// Roteiro: docs/runbooks/publicacao-permissoes-pdv.md.
//
//   node scripts/lote-permissoes-pdv/ensaio.mjs simular            cria um piloto fictício
//   node scripts/lote-permissoes-pdv/ensaio.mjs ensaiar --pasta=P  roda tudo na cópia de P
//
// `ensaiar` prova, nesta ordem:
//   1. dados: as 12 migrations só mudam o que lote.mjs declara;
//   2. acessos: versão anterior igual antes e depois das migrations; candidata
//      diferente só no que foi decidido;
//   3. uso: cada janela da publicação e o retorno, por HTTP e navegador;
//   4. linhas que já existiam continuam idênticas depois de todo o uso;
//   5. cada condição de retorno é mesmo detectada quando acontece.
// Grava ensaio.json na pasta do backup, aprovado só sem nenhuma falha.
//
// Ambiente: ANTERIOR_DIR (worktree de 8f71335 compilada) e o de operar.mjs. Os
// dois webs compilados com API_PROXY_TARGET=http://127.0.0.1:3601.
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, openSync, rmSync } from "node:fs";
import path from "node:path";
import { Parada } from "../entrada-oculta.mjs";
import { conectar, encerrar, encerrarTodas, parar } from "../operacao-piloto.mjs";
import { ANTERIOR, CANDIDATA, MIGRATIONS_ANTES, MIGRATIONS_DEPOIS, avaliarRetorno, compararAcessos, divergenciasDaMigracao } from "./lote.mjs";
import {
  OPS,
  RAIZ,
  SQL_RETORNO,
  aplicarPendentes,
  comLeitura,
  conferirFerramentas,
  criarBanco,
  criarServidor,
  descartarServidor,
  destinoLocal,
  fotografarEstrutura,
  gravarJson,
  lerJson,
  ligarServidor,
  log,
  nomesAplicados,
  pastaAnterior,
  urlLocal,
} from "./comum.mjs";
import { API, WEB, conferirBordas, conferirTelas, criarEstabelecimento, rotina, venderNoBalcao } from "./cenario.mjs";
import { backupConferido, levantarServicos } from "./operar.mjs";

const APP = "ensaio-lote-permissoes-pdv";
const EMAIL = 3625;
const processos = new Set();
const espera = (ms) => new Promise((ok) => setTimeout(ok, ms));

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
    if (p.exitCode !== null) parar(`ERR_${nome}_NAO_SUBIU (${arquivo})`);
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

const subirApi = (raiz, destino, pastaLog) =>
  subir(
    "API",
    ["dist/main.js"],
    path.join(raiz, "backend"),
    {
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
      // CASH_CONTROL_ACTIVATION_ENABLED ausente, como na publicação inicial.
    },
    `${API}/health`,
    pastaLog,
  );

const subirWeb = (raiz, pastaLog) =>
  subir("WEB", ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", new URL(WEB).port], raiz, { NODE_ENV: "production", API_PROXY_TARGET: API, APP_PUBLIC_ORIGIN: WEB }, `${WEB}/login`, pastaLog);

const subirCaixaDeEmail = (pastaLog) =>
  subir("EMAIL", [path.join(RAIZ, "tests/browser/support/caixa-de-email.mjs")], RAIZ, { CAIXA_DE_EMAIL_PORTA: String(EMAIL) }, `http://127.0.0.1:${EMAIL}/saude`, pastaLog);

const abrir = (destino) => conectar(destino, { aplicacao: APP, log: () => {} });

// ------------------------------------------------------------------ simular

/** Um "piloto" fictício: as 28 migrations e dois estabelecimentos em uso. */
async function simular() {
  conferirFerramentas();
  const anterior = pastaAnterior();
  const pasta = path.join(OPS, `lote-permissoes-pdv-servidor-simulado-${randomBytes(3).toString("hex")}`);
  const servidor = await criarServidor(pasta);
  try {
    await semearSimulado(anterior, pasta, await criarBanco(servidor, "neondb"));
  } catch (erro) {
    for (const p of processos) await descer(p);
    await encerrarTodas();
    descartarServidor(pasta);
    throw erro;
  }
  log(`SIMULADO: simulado:${servidor}`);
}

async function semearSimulado(anterior, pasta, destino) {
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
  const a = await criarEstabelecimento(c, anterior);
  for (let i = 0; i < 3; i++) await rotina(c, a);
  await criarEstabelecimento(c, anterior, { vendas: false });
  await encerrar(c);
  await descer(api);
  await descer(email);
}

// ------------------------------------------------------------------ acessos

/** O coletor do repositório, com o código de `raiz` sobre `destino`. */
function coletar(raiz, destino, saida, m, sal) {
  const pasta = path.join(raiz, "backend/test/alcance-real");
  const copiado = raiz !== RAIZ && !existsSync(pasta);
  if (copiado) {
    mkdirSync(pasta, { recursive: true });
    for (const f of ["coletar-alcance.ts", "coletar-copia.db-e2e-spec.ts"]) copyFileSync(path.join(RAIZ, "backend/test/alcance-real", f), path.join(pasta, f));
  }
  try {
    const em = new Date(m.em).getTime();
    const dia = (dias) => new Date(em + dias * 86_400_000).toISOString().slice(0, 10);
    const r = spawnSync(process.execPath, ["node_modules/vitest/vitest.mjs", "run", "--config", "./vitest.config.db-e2e.ts", "test/alcance-real/coletar-copia.db-e2e-spec.ts"], {
      cwd: path.join(raiz, "backend").replace(/^[a-z]:/, (x) => x.toUpperCase()),
      env: ambiente({
        DB_E2E_DIRECT_URL: urlLocal(destino),
        NODE_EXTRA_CA_CERTS: destino.raizes,
        ALCANCE_SAIDA: saida,
        ALCANCE_SAL: sal,
        ALCANCE_AGORA: new Date(em).toISOString(),
        ALCANCE_DE: dia(-300),
        ALCANCE_ATE: dia(60),
        ALCANCE_DIA: dia(1),
      }),
      encoding: "utf8",
    });
    if (r.status !== 0 || !existsSync(saida)) parar(`ERR_COLETA_DE_ACESSOS ${(r.stdout + r.stderr).slice(-600)}`);
  } finally {
    if (copiado) rmSync(pasta, { recursive: true, force: true });
  }
  return lerJson(saida);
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
    for (const [t, { colunas }] of Object.entries(tabelas)) {
      const sql = `SELECT md5(x::text) AS h FROM (SELECT ${colunas.map((k) => `"${k}"`).join(", ")} FROM public."${t}") x`;
      const agora = new Set((await b.query(sql)).rows.map((r) => r.h));
      const faltam = (await a.query(sql)).rows.filter((r) => !agora.has(r.h)).length;
      if (faltam) alteradas.push(`${t}: ${faltam} linha(s) que já existiam mudaram`);
    }
  } finally {
    await encerrar(a);
    await encerrar(b);
  }
  return alteradas;
}

// --------------------------------------------------- detecção das condições

const concessao = (permissao, modo = "GRANTED") => [
  `INSERT INTO membership_permission_overrides (id, tenant_id, membership_id, permission, mode) VALUES ('ensaio-deteccao', $1, $2, '${permissao}', '${modo}')
   ON CONFLICT (tenant_id, membership_id, permission) DO UPDATE SET mode = EXCLUDED.mode`,
  "t", "gerente",
];
/** Uma mudança mínima para cada condição; desfeita na hora (ROLLBACK). Os
 * gatilhos e constraints ficam desligados: aqui só se prova a contagem. */
const PROVAS = {
  acessos_individuais: ["UPDATE memberships SET access_model = 'INDIVIDUAL' WHERE id = $1", "gerente"],
  acessos_com_cargo: ["UPDATE memberships SET job_title = 'Cargo' WHERE id = $1", "gerente"],
  permissoes_com_autorizacao: concessao("VENDAS_CANCELAR", "APPROVAL"),
  permissoes_de_autorizar: concessao("VENDAS_CANCELAR_AUTORIZAR"),
  permissoes_receber_outras_e_propria_agenda: concessao("VENDAS_RECEBER_OUTRAS"),
  permissoes_de_estoque_por_operacao: concessao("ESTOQUE_PRODUTOS"),
  operacoes_com_autorizador: ["UPDATE sales SET cancel_approved_by_user_id = $2 WHERE tenant_id = $1", "t", "dono"],
  estabelecimentos_com_caixa_ativo: ["UPDATE tenants SET cash_control_enabled_at = now() WHERE id = $1", "t"],
  caixas_e_movimentos: ["INSERT INTO cash_sessions SELECT (jsonb_populate_record(NULL::cash_sessions, jsonb_build_object('id', 'ensaio-deteccao', 'tenant_id', $1::text))).*", "t"],
  registros_ligados_a_caixa: ["UPDATE sales SET cash_session_id = 'ensaio-deteccao' WHERE tenant_id = $1", "t"],
  recebimentos_com_valor_entregue: ["UPDATE sale_payments SET tendered_cents = amount_cents WHERE tenant_id = $1", "t"],
  permissoes_de_caixa: concessao("CAIXA_ABRIR"),
  clientes_sem_telefone: ["UPDATE consumers SET whatsapp = NULL, whatsapp_normalized = NULL WHERE tenant_id = $1", "t"],
  clientes_com_documento: ["UPDATE consumers SET tax_document = '52998224725' WHERE id = (SELECT min(id) FROM consumers WHERE tenant_id = $1)", "t"],
  vendas_digitadas: ["UPDATE sales SET kind = 'DIGITADA' WHERE tenant_id = $1", "t"],
  permissoes_de_venda_digitada: concessao("VENDAS_DIGITAR"),
  vendas_em_espera: ["INSERT INTO sale_drafts SELECT (jsonb_populate_record(NULL::sale_drafts, jsonb_build_object('id', 'ensaio-deteccao', 'tenant_id', $1::text))).*", "t"],
  permissoes_de_espera_de_outras: concessao("VENDAS_ESPERA_OUTRAS"),
  produtos_retirados_do_pdv: ["UPDATE stock_products SET pdv_available = false WHERE tenant_id = $1", "t"],
  comissoes_de_todos_delegadas: concessao("COMISSOES_VISUALIZAR"),
  visao_geral_delegada: concessao("DASHBOARD_VISUALIZAR"),
};

async function provarDeteccao(servidor, d) {
  // Cópia só para isto, sem as constraints que impediriam a linha mínima.
  const destino = await criarBanco(servidor, "deteccao", "ensaio");
  const c = await abrir(destino);
  const falhas = [];
  try {
    await c.query("SET session_replication_role = replica");
    for (const { t, n } of (await c.query(`SELECT conrelid::regclass::text AS t, conname AS n FROM pg_constraint WHERE connamespace = 'public'::regnamespace AND contype = 'c'`)).rows) await c.query(`ALTER TABLE ${t} DROP CONSTRAINT "${n}"`);
    for (const t of ["cash_sessions", "sale_drafts"]) {
      const cols = (await c.query(`SELECT attname AS k FROM pg_attribute WHERE attrelid = $1::regclass AND attnum > 0 AND attnotnull AND NOT attisdropped AND attname NOT IN ('id', 'tenant_id')`, [t])).rows;
      for (const { k } of cols) await c.query(`ALTER TABLE ${t} ALTER COLUMN "${k}" DROP NOT NULL`);
    }
    const valores = { t: d.tenantId, gerente: d.contas.gerente.membershipId, dono: d.contas.dono.id };
    const condicoes = (await c.query(SQL_RETORNO)).rows.map((r) => r.condicao);
    if (JSON.stringify([...condicoes].sort()) !== JSON.stringify(Object.keys(PROVAS).sort())) falhas.push("condições sem prova de detecção");
    for (const condicao of condicoes) {
      const [sql, ...nomes] = PROVAS[condicao] ?? ["SELECT 1"];
      await c.query("BEGIN");
      await c.query(sql, nomes.map((n) => valores[n]));
      const r = (await c.query(SQL_RETORNO)).rows.filter((x) => x.total !== 0).map((x) => x.condicao);
      await c.query("ROLLBACK");
      if (!r.includes(condicao)) falhas.push(`${condicao}: não foi detectada`);
      if (avaliarRetorno(r.map((x) => ({ condicao: x, total: 1 })), true).permitido) falhas.push(`${condicao}: retorno continuou permitido`);
    }
    log(`  ${condicoes.length} condições provocadas, ${falhas.length} falha(s)`);
  } finally {
    await encerrar(c);
  }
  return falhas;
}

// ------------------------------------------------------------------ ensaiar

async function ensaiar(pasta) {
  conferirFerramentas();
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
  const original = destinoLocal(servidor, "copia28");
  const contagens = (destino) => comLeitura(destino, async (c) => (await c.query(SQL_RETORNO)).rows);
  const positivas = async (destino) => avaliarRetorno(await contagens(destino), true).impedem;

  log("1. DADOS: as 12 migrations numa cópia sem uso");
  const referencia = await criarBanco(servidor, "referencia40", "copia28");
  const antes = await comLeitura(referencia, (c) => fotografarEstrutura(c));
  await aplicarPendentes(referencia);
  anotar("dados preservados", divergenciasDaMigracao(antes, await comLeitura(referencia, (c) => fotografarEstrutura(c, antes))));
  anotar("condições de retorno em zero logo após as migrations", await positivas(referencia));

  log("2. ACESSOS: todos os vínculos da cópia, nas duas versões");
  const servicos = await levantarServicos(original);
  const sal = randomBytes(24).toString("hex");
  const arq = (n) => path.join(copia, `acessos-${n}.json`);
  const piloto28 = coletar(anterior, original, arq("anterior-28"), m, sal);
  const piloto40 = coletar(anterior, referencia, arq("anterior-40"), m, sal);
  const nova40 = coletar(RAIZ, referencia, arq("candidata-40"), m, sal);
  anotar("versão anterior com os mesmos acessos em 28 e 40", JSON.stringify({ ...piloto28, migracoes: 0 }) === JSON.stringify({ ...piloto40, migracoes: 0 }) ? [] : ["a versão anterior responde diferente sobre as 40 migrations"]);
  const acessos = compararAcessos(piloto28, nova40, servicos.afetados.map((a) => a.membership_id));
  log(`  ${piloto28.vinculos.length} vínculos; mudanças intencionais:`);
  for (const [k, n] of Object.entries(acessos.intencionais)) log(`    ${n}x ${k}`);
  anotar("candidata só muda o que foi decidido", acessos.inexplicadas);

  log("3. USO: cada janela, num estabelecimento fictício criado na cópia");
  const ensaio = await criarBanco(servidor, "ensaio", "copia28");
  const email = await subirCaixaDeEmail(pastaLog);
  const c = await abrir(ensaio);
  let api = await subirApi(anterior, ensaio, pastaLog);
  const d = await criarEstabelecimento(c, anterior);
  const janela = async (nome, { candidata, web, migrado = true }) => {
    const falhas = [];
    let uso = null;
    try {
      uso = await rotina(c, d);
    } catch (e) {
      falhas.push(e.message);
    }
    falhas.push(...(await conferirBordas(d, { candidata })));
    if (uso) falhas.push(...(await conferirTelas(d, uso, { webNovo: web === RAIZ })));
    if (web === RAIZ) falhas.push(...(await venderNoBalcao(c, d)));
    if (migrado) falhas.push(...(await positivas(ensaio)).map((x) => `condição de retorno ${x}`));
    anotar(nome, falhas);
  };
  let web = await subirWeb(anterior, pastaLog);
  await janela("janela A: 28 migrations, API e web anteriores", { candidata: false, web: anterior, migrado: false });
  const durante = [];
  await aplicarPendentes(ensaio, {
    depoisDeCada: async (n) => {
      try {
        await rotina(c, d);
      } catch (e) {
        durante.push(`depois da ${n}: ${e.message}`);
      }
    },
  });
  anotar("API anterior no ar e em uso depois de cada migration", durante);
  await descer(api);
  api = await subirApi(anterior, ensaio, pastaLog);
  await janela("janela B: 40 migrations, API anterior reiniciada e web anterior", { candidata: false, web: anterior });
  await descer(api);
  api = await subirApi(RAIZ, ensaio, pastaLog);
  await janela("janela C: API candidata e web anterior", { candidata: true, web: anterior });
  await descer(web);
  web = await subirWeb(RAIZ, pastaLog);
  await janela("janela D: API e web candidatas", { candidata: true, web: RAIZ });
  await descer(web);
  web = await subirWeb(anterior, pastaLog);
  await janela("retorno 1: web anterior, API candidata", { candidata: true, web: anterior });
  await descer(api);
  api = await subirApi(anterior, ensaio, pastaLog);
  await janela("retorno 2: API e web anteriores sobre as 40 migrations, com dados gravados pela candidata", { candidata: false, web: anterior });
  await descer(web);
  await descer(api);
  await descer(email);
  await encerrar(c);

  log("4. LINHAS que já existiam, depois de todo o uso");
  anotar("linhas anteriores idênticas", await linhasAlteradas(original, ensaio));

  log("5. DETECÇÃO das condições de retorno");
  anotar("cada condição é detectada", await provarDeteccao(servidor, d));

  const falhas = Object.values(etapas).flat().length;
  const migrations = (await comLeitura(ensaio, nomesAplicados)).length;
  const aprovado = falhas === 0 && migrations === MIGRATIONS_DEPOIS;
  gravarJson(path.join(pasta, "ensaio.json"), {
    aprovado, candidata: CANDIDATA, anterior: ANTERIOR, sha256: m.sha256, simulado: m.simulado, inicio, fim: new Date().toISOString(), migrations,
    vinculos: piloto28.vinculos.length, intencionais: acessos.intencionais, servicos: servicos.totais, etapas,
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
