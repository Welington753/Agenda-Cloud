// Ensaio da publicação do WhatsApp, etapas 1 a 3 (migrations 42 e 43, envio
// automático oficial desligado) sobre a cópia restaurada, sem tocar no piloto.
// Roteiro: docs/runbooks/publicacao-whatsapp.md.
//
//   node scripts/publicacao-whatsapp/ensaio.mjs simular            cria um piloto fictício na 41
//   node scripts/publicacao-whatsapp/ensaio.mjs ensaiar --pasta=P  roda tudo na cópia de P
//
// `ensaiar` prova, nesta ordem:
//   1. dados: a 42 e a 43 só criam o que declaram; nenhuma linha, coluna,
//      restrição ou índice existente muda;
//   2. ordem: a API candidata recusa subir num banco na 41 e na 42;
//   3. uso: as sete janelas (A, logo depois das migrations, B, C, D, retorno 1
//      e retorno 2) e a volta à candidata, num estabelecimento fictício criado
//      na cópia: rotina do dia, caixa, telas de cada papel, autorização do
//      WhatsApp, agendamento público, central de mensagens (reservas,
//      tentativas, duplicidade, concorrência, abandono), consultas da central
//      com a tela parada e o comando da fila desligado;
//   4. linhas que já existiam continuam idênticas depois de todo o uso;
//   5. down da 43: recusado desde a primeira tentativa, mesmo sem envio;
//   6. backup automático: o papel de leitura cobre a tabela nova só com o
//      privilégio padrão do papel que migra;
//   7. backups anteriores na pasta de operações: intactos.
// Grava ensaio.json na pasta do backup, aprovado só sem nenhuma falha.
//
// NENHUMA mensagem real: o navegador só fala com 127.0.0.1, e o wa.me é
// respondido por uma página falsa; a API não tem variável do WhatsApp; e-mail
// vai para uma caixa local. A cópia restaurada tem telefones reais: o ensaio
// só usa o estabelecimento fictício que ele cria.
//
// Ambiente: ANTERIOR_DIR (worktree de ef4d23c, API e web compilados) e o de
// operar.mjs. Os dois webs compilados com API_PROXY_TARGET=http://127.0.0.1:3601.
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { avaliarPapelSomenteLeitura, lerEstadoDoPapel } from "../backup-agendado-lib.mjs";
import { Parada } from "../entrada-oculta.mjs";
import { conectar, encerrar, encerrarTodas, parar } from "../operacao-piloto.mjs";
import { API, WEB, conferirTelas, criarEstabelecimento, renovarSenhaRecente, sessao } from "../lote-permissoes-pdv/cenario.mjs";
import {
  OPS,
  RAIZ,
  comLeitura,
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
import { ANTERIOR_API, ANTERIOR_WEB, CAMINHOS_DO_WEB, CANDIDATA, MIGRATIONS_ANTES, MIGRATIONS_DEPOIS, PENDENTES, TABELA_NOVA, avaliarRetorno, divergenciasDaMigracao } from "./lote.mjs";
import {
  PREFIXO,
  aplicarPendentes,
  backupConferido,
  conferirCodigo,
  conferirFerramentas,
  fotografarTudo,
  lerManual,
  lerPapelDeBackup,
  migrationsCompiladas,
} from "./operar.mjs";

const APP = "ensaio-publicacao-whatsapp";
const EMAIL = 3625;
const DIA = 86_400_000;
const processos = new Set();
const espera = (ms) => new Promise((ok) => setTimeout(ok, ms));
const chave = () => randomBytes(16).toString("hex");
const id = () => `e${randomBytes(11).toString("hex")}`;
const diaLocal = (instante) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date(instante));
const hoje = () => diaLocal(Date.now());
/** Instante de um horário de São Paulo (UTC-3, sem horário de verão) daqui a `dias`. */
const local = (dias, hora) => new Date(`${diaLocal(Date.now() + dias * DIA)}T${hora}:00.000-03:00`).toISOString();

/** Worktree de ef4d23c compilada: a API dela e o web de 3746771 (mesmo código). */
function pastaAnterior() {
  const dir = process.env.ANTERIOR_DIR;
  if (!dir || !existsSync(path.join(dir, "backend/dist/main.js")) || !existsSync(path.join(dir, ".next/BUILD_ID"))) parar("ERR_ANTERIOR_DIR_SEM_BUILD");
  conferirCodigo(dir, ANTERIOR_API, "ANTERIOR");
  if (spawnSync("git", ["-C", dir, "diff", "--quiet", ANTERIOR_WEB, ANTERIOR_API, "--", ...CAMINHOS_DO_WEB]).status !== 0) parar("ERR_WEB_DE_EF4D23C_DIFERENTE_DE_3746771");
  log(`WEB_ANTERIOR: ${ANTERIOR_WEB.slice(0, 7)} (mesmo código do web em ${ANTERIOR_API.slice(0, 7)})`);
  return dir;
}

function conferirBuildsDaCandidata() {
  if (!existsSync(path.join(RAIZ, ".next/BUILD_ID")) || !existsSync(path.join(RAIZ, "backend/dist/main.js"))) parar("ERR_CANDIDATA_SEM_BUILD");
  for (const v of Object.keys(process.env)) if (v.startsWith("WHATSAPP_")) parar(`ERR_AMBIENTE_${v}`);
}

// --------------------------------------------------------------- servidores

/** Ambiente mínimo: nada do computador (segredos, push, e-mail real,
 * variáveis do WhatsApp) entra. */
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

/** A API candidata num banco sem a 43: precisa sair sem responder e nomear o que falta. */
async function apiRecusaSubir(destino, pastaLog, faltam) {
  const arquivo = path.join(pastaLog, `API-na-${MIGRATIONS_DEPOIS - faltam.length}.log`);
  const saida = openSync(arquivo, "a");
  const p = spawn(process.execPath, ["dist/main.js"], { cwd: path.join(RAIZ, "backend"), env: ambiente(envDaApi(destino)), stdio: ["ignore", saida, saida], windowsHide: true });
  processos.add(p);
  const falhas = [];
  for (let i = 0; i < 120 && p.exitCode === null; i++) {
    if (await fetch(`${API}/health`).then((r) => r.ok, () => false)) {
      falhas.push(`a API candidata respondeu num banco sem ${faltam.join(",")}`);
      break;
    }
    await espera(500);
  }
  if (p.exitCode === null) falhas.push("a API candidata não saiu");
  await descer(p);
  const texto = readFileSync(arquivo, "utf8");
  for (const f of faltam) if (!texto.includes(f)) falhas.push(`o log não nomeia ${f}`);
  return falhas;
}

const abrir = (destino) => conectar(destino, { aplicacao: APP, log: () => {} });

// -------------------------------------------------------------- estabelecimento

const t = (d, p) => `/tenants/${d.tenantId}${p}`;
const de = (d, quem) => sessao(d.contas[quem].token);

/** Ativa o controle de caixa pela API no ar: o gerente com caixa, os demais
 * sem. Com a chave do caixa obrigatório ligada (como no piloto), receber
 * venda só com caixa aberto. */
async function ativarControle(c, d) {
  await renovarSenhaRecente(c, d);
  const dono = de(d, "dono");
  const previa = await dono.ok("GET", t(d, "/cash-control/activation-preview"));
  const choices = previa.people.map(({ membershipId }) =>
    membershipId === d.contas.gerente.membershipId ? { membershipId, choice: "CAIXA", close: true, entry: true, withdrawal: "DIRETO" } : { membershipId, choice: "SEM_CAIXA" },
  );
  await dono.ok("POST", t(d, "/cash-control/activate"), { requestKey: chave(), expectedVersion: previa.version, choices });
}

/** Ciclo de caixa: sem caixa aberto, receber é recusado; com caixa, a venda
 * e o atendimento (se houver) são recebidos nele; fechar confere o valor.
 * Devolve a venda recebida. */
async function cicloDeCaixa(c, d, falhas, atendimento = null) {
  await renovarSenhaRecente(c, d);
  const http = de(d, "gerente");
  const item = { productId: d.produto, quantityMilli: 1000, expectedUnit: "UN", expectedSuggestedPriceCents: 2500, unitPriceCents: 2500 };
  const venda = (await http.ok("POST", t(d, "/sales"), { requestKey: chave(), consumerId: null, items: [item] })).sale.id;
  const receber = () => http("POST", t(d, `/sales/${venda}/payments`), { requestKey: chave(), method: "DINHEIRO", receivedOn: hoje(), notes: null });
  const semCaixa = await receber();
  if (!(semCaixa.status === 409 && semCaixa.corpo?.code === "CAIXA_NAO_ABERTO")) falhas.push(`receber sem caixa aberto: ${semCaixa.status} ${semCaixa.corpo?.code}`);
  await http.ok("POST", t(d, "/cash-sessions"), { requestKey: chave(), openingCents: 1000 });
  const comCaixa = await receber();
  if (!(comCaixa.status < 300 && comCaixa.corpo?.payment?.cashSession)) falhas.push(`receber com caixa: ${comCaixa.status} ${comCaixa.corpo?.code ?? ""}`);
  if (atendimento) await http.ok("POST", t(d, "/payments"), { requestKey: chave(), appointmentId: atendimento, amountCents: 5000, method: "PIX", receivedOn: hoje() });
  const { version, summary } = await http.ok("GET", t(d, "/cash-sessions/current/closing"));
  await http.ok("POST", t(d, "/cash-sessions/current/close"), { requestKey: chave(), expectedVersion: version, countedCents: summary.expectedCashCents, withoutCount: false, note: null });
  return venda;
}

let telefones = 0;
/** Telefone fictício único (o navegador nunca sai de 127.0.0.1). */
const telefone = () => `11 9${String(5_000_000 + ((Date.now() / 1000) % 1_000_000) * 7 + telefones++).slice(0, 8).padStart(8, "0")}`;

async function novoCliente(d, nome) {
  const r = await de(d, "gerente").ok("POST", t(d, "/consumers"), { name: nome, whatsapp: telefone(), requestKey: chave() });
  return r.consumer.id;
}

/** Reserva confirmada (cria as tarefas de mensagem pela API no ar). */
async function reservar(d, consumidor, inicio) {
  const r = (await de(d, "gerente").ok("POST", t(d, "/appointments"), { professionalId: d.ana, serviceIds: [d.corte], startAt: inicio, consumer: { mode: "existing", consumerId: consumidor } })).appointment;
  if (r.status === "PENDING") await de(d, "dono").ok("POST", t(d, `/appointments/${r.id}/confirm`), { expectedStartAt: inicio });
  return { id: r.id, inicio };
}

/** Um dia de uso pela API no ar, com os corpos da versão anterior: cliente,
 * agenda (criar, remarcar, cancelar), atendimento, caixa (venda e atendimento
 * recebidos no caixa do gerente) e leituras. Qualquer recusa inesperada para. */
async function rotina(c, d, falhas) {
  const n = d.n++;
  await renovarSenhaRecente(c, d);
  const dono = de(d, "dono");
  const gerente = de(d, "gerente");
  const cliente = await novoCliente(d, `Cliente ${n}`);
  const { updatedAt } = (await dono.ok("GET", t(d, `/consumers/${cliente}`))).consumer;
  await dono.ok("PATCH", t(d, `/consumers/${cliente}`), { name: `Cliente ${n} editado`, expectedUpdatedAt: updatedAt });

  const futuro = local(6 + n, "09:00");
  const reserva = await reservar(d, cliente, futuro);
  const remarcado = local(6 + n, "09:30");
  await dono.ok("POST", t(d, `/appointments/${reserva.id}/reschedule`), { startAt: remarcado, expectedStartAt: futuro });
  await dono.ok("POST", t(d, `/appointments/${reserva.id}/cancel`), { expectedStartAt: remarcado });

  const passado = new Date(new Date(`${diaLocal(Date.now() - (1 + Math.floor(n / 20)) * DIA)}T11:00:00.000Z`).getTime() + (n % 20) * 1_800_000);
  const atendimento = id();
  await c.query("BEGIN");
  await c.query(
    `INSERT INTO appointments (id, tenant_id, unit_id, consumer_id, consumer_name_snapshot, consumer_whatsapp_snapshot, professional_id, start_at, end_at, status)
     SELECT $1, $2, $3, id, name, whatsapp, $5, $6, $7, 'CONFIRMED' FROM consumers WHERE id = $4`,
    [atendimento, d.tenantId, d.unitId, cliente, d.ana, passado, new Date(passado.getTime() + 1_800_000)],
  );
  await c.query(`INSERT INTO appointment_items (id, tenant_id, appointment_id, service_id, duration_minutes_snapshot, price_cents_snapshot, position) VALUES ($1, $2, $3, $4, 30, 5000, 0)`, [
    id(),
    d.tenantId,
    atendimento,
    d.corte,
  ]);
  await c.query("COMMIT");
  const ana = de(d, "profissional");
  await ana.ok("POST", t(d, `/my-agenda/${atendimento}/start`), { expectedStartAt: passado.toISOString() });
  await ana.ok("POST", t(d, `/my-agenda/${atendimento}/complete`), { expectedStartAt: passado.toISOString() });

  const venda = await cicloDeCaixa(c, d, falhas, atendimento);
  for (const p of ["/team", "/dashboard", "/commissions", "/payments", "/sales?scope=all", "/stock/products", "/consumers/page", "/professionals", "/services"]) await dono.ok("GET", t(d, p));
  for (const p of ["/services", `/appointments/range?from=${hoje()}&to=${hoje()}`]) await gerente.ok("GET", t(d, p));
  return { cliente, recebida: venda };
}

// ------------------------------------------------------------- WhatsApp

const CLIENTES = ["Ana", "Bia", "Caio", "Duda", "Edu", "Gabi"];

/** Janela A (41, versão anterior): clientes e reservas SEM autorização, como
 * as que o piloto já tem. Ana também tem uma confirmação vencida (reserva
 * de 2 dias atrás, nunca enviada) e Bia uma reserva cancelada. */
async function prepararWhatsapp(c, d) {
  const w = { clientes: {}, reservas: {} };
  let i = 0;
  for (const nome of CLIENTES) {
    w.clientes[nome] = await novoCliente(d, `${nome} Ensaio WhatsApp`);
    w.reservas[nome] = await reservar(d, w.clientes[nome], local(3, `${String(14 + Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`));
    i++;
  }
  const cancelada = await reservar(d, w.clientes.Bia, local(4, "17:00"));
  await de(d, "dono").ok("POST", t(d, `/appointments/${cancelada.id}/cancel`), { expectedStartAt: cancelada.inicio });
  w.cancelada = cancelada.id;
  // Confirmação vencida: o estado que uma reserva antiga do piloto deixa.
  const passada = local(-2, "16:00");
  const reservaVencida = id();
  w.vencida = id();
  await c.query("BEGIN");
  await c.query(
    `INSERT INTO appointments (id, tenant_id, unit_id, consumer_id, consumer_name_snapshot, consumer_whatsapp_snapshot, professional_id, start_at, end_at, status)
     SELECT $1, $2, $3, id, name, whatsapp, $5, $6, $7, 'CONFIRMED' FROM consumers WHERE id = $4`,
    [reservaVencida, d.tenantId, d.unitId, w.clientes.Ana, d.ana, passada, new Date(new Date(passada).getTime() + 1_800_000)],
  );
  await c.query(`INSERT INTO appointment_items (id, tenant_id, appointment_id, service_id, duration_minutes_snapshot, price_cents_snapshot, position) VALUES ($1, $2, $3, $4, 30, 5000, 0)`, [
    id(),
    d.tenantId,
    reservaVencida,
    d.corte,
  ]);
  await c.query(
    `INSERT INTO notification_jobs (id, tenant_id, appointment_id, kind, appointment_start_at, scheduled_for, not_after, dedupe_key, created_at, updated_at)
     VALUES ($1, $2, $3, 'CONFIRMATION', $4, $5, $4, $6, $5, $5)`,
    [w.vencida, d.tenantId, reservaVencida, passada, new Date(new Date(passada).getTime() - DIA), `${reservaVencida}:CONFIRMATION`],
  );
  await c.query("COMMIT");
  return w;
}

/** As tarefas de uma reserva, por tipo. */
async function tarefas(c, reserva) {
  const linhas = (await c.query("SELECT id, kind, status FROM notification_jobs WHERE appointment_id = $1 ORDER BY kind, scheduled_for", [reserva])).rows;
  return Object.fromEntries(linhas.map((l) => [l.kind, l]));
}

async function autorizar(d, consumidor) {
  const dono = de(d, "dono");
  const { updatedAt } = (await dono.ok("GET", t(d, `/consumers/${consumidor}`))).consumer;
  await dono.ok("POST", t(d, `/consumers/${consumidor}/whatsapp-consent`), { tipo: "OPT_IN", canal: "PRESENCIAL", declaracao: true, expectedUpdatedAt: updatedAt });
}

const central = async (d, quem = "dono") => (await de(d, quem).ok("GET", t(d, "/whatsapp-manual")));
const doCliente = (lista, nome) => lista.filter((m) => m.cliente === `${nome} Ensaio WhatsApp`);
const abrirMensagem = (d, quem, job, corpo = {}) => de(d, quem)("POST", t(d, `/whatsapp-manual/${job}/abrir`), corpo);
const responder = (d, quem, job, rota, tentativaId) => de(d, quem)("POST", t(d, `/whatsapp-manual/${job}/${rota}`), { tentativaId });
/** Recua a tentativa como se tivesse sido aberta há 10 minutos (abandonada). */
const abandonar = (c, tentativa) =>
  c.query("UPDATE notification_manual_attempts SET opened_at = now() - interval '10 minutes', expires_at = now() - interval '5 minutes' WHERE id = $1", [tentativa]);

/** Janela C: sem autorização, nada das reservas anteriores aparece; com a
 * autorização da Bia e o agendamento público com o aceite, só o dela. */
async function whatsappNaJanelaC(c, d, w, falhas) {
  const confere = (ok, texto) => ok || falhas.push(texto);
  const antes = await central(d);
  const todas = [...antes.pendentes, ...antes.proximas, ...antes.enviadas, ...antes.vencidas];
  confere(todas.length === 0, `central sem nenhuma autorização mostrou ${todas.length} mensagem(ns)`);
  const ana = await tarefas(c, w.reservas.Ana.id);
  const semAutorizacao = await abrirMensagem(d, "gerente", ana.CONFIRMATION.id);
  confere(semAutorizacao.status === 409, `abrir sem autorização: ${semAutorizacao.status} ${semAutorizacao.corpo?.code}`);
  w.codigoSemAutorizacao = semAutorizacao.corpo?.code;

  await autorizar(d, w.clientes.Bia);
  const depois = await central(d);
  confere(doCliente(depois.pendentes, "Bia").length === 1, "a confirmação da Bia (reserva feita antes da autorização) não apareceu em Pendentes");
  confere(doCliente([...depois.pendentes, ...depois.proximas, ...depois.vencidas], "Ana").length === 0, "mensagens da Ana apareceram sem autorização");
  confere(!JSON.stringify(depois).includes(w.cancelada), "a reserva cancelada apareceu na central");

  // Agendamento público com o aceite (só a API candidata grava).
  const publico = await fetch(`${API}/public/${d.marca}/booking-requests`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: WEB },
    body: JSON.stringify({ serviceIds: [d.corte], professionalId: d.ana, startAt: local(5, "16:00"), name: "Fabi Ensaio WhatsApp", whatsapp: telefone(), idempotencyKey: chave(), aceitaWhatsapp: true }),
  });
  confere(publico.status < 300, `agendamento público com aceite: ${publico.status}`);
  const [{ n }] = (await c.query("SELECT count(*)::int AS n FROM whatsapp_consent_events WHERE tenant_id = $1 AND kind = 'OPT_IN'", [d.tenantId])).rows;
  confere(n === 2, `autorizações gravadas depois da Bia e do público: ${n}`);
}

/**
 * Janela D: autorização dos demais e a central inteira. Deixa, para o
 * retorno: uma mensagem declarada (Ana), uma abandonada (Duda) e as liberadas
 * (Caio).
 */
async function whatsappNaJanelaD(c, d, w, falhas, observacoes) {
  const confere = (ok, texto) => ok || falhas.push(texto);
  for (const nome of ["Ana", "Caio", "Duda", "Edu", "Gabi"]) await autorizar(d, w.clientes[nome]);
  const lida = await central(d);
  const ana = await tarefas(c, w.reservas.Ana.id);
  confere(doCliente(lida.pendentes, "Ana").some((m) => m.id === ana.CONFIRMATION.id), "a confirmação da Ana, criada antes da autorização, não apareceu em Pendentes");
  confere(doCliente(lida.proximas, "Ana").some((m) => m.tipo === "REMINDER_DAY_BEFORE") && doCliente(lida.proximas, "Ana").some((m) => m.tipo === "REMINDER_2H"), "os lembretes da Ana não apareceram em Próximas");
  const vencida = lida.vencidas.find((m) => m.id === w.vencida);
  observacoes.push(
    vencida
      ? "a confirmação vencida da Ana (reserva de 2 dias atrás, programada antes da autorização) aparece em Vencidas depois da autorização, só para leitura"
      : "a confirmação vencida da Ana não aparece na central",
  );
  confere(!lida.pendentes.some((m) => m.id === w.vencida) && !lida.proximas.some((m) => m.id === w.vencida), "a confirmação vencida apareceu como pendente ou próxima");
  const abrirVencida = await abrirMensagem(d, "gerente", w.vencida);
  confere(abrirVencida.status === 409, `abrir a vencida: ${abrirVencida.status}`);
  w.codigoVencida = abrirVencida.corpo?.code;
  const lembrete = await abrirMensagem(d, "gerente", ana.REMINDER_2H.id);
  confere(lembrete.status === 409 && lembrete.corpo?.code === "AINDA_NAO_E_HORA", `abrir lembrete antes da hora: ${lembrete.status} ${lembrete.corpo?.code}`);

  // Ana: uma pessoa por vez, e nada sai duas vezes.
  const a = await abrirMensagem(d, "gerente", ana.CONFIRMATION.id);
  confere(a.status === 200 || a.status === 201, `gerente abre a da Ana: ${a.status} ${a.corpo?.code}`);
  const tentativa = a.corpo?.tentativaId;
  confere(String(a.corpo?.telefone ?? "").replace(/^\+/, "").startsWith("55"), `telefone do link: ${a.corpo?.telefone}`);
  const outra = await abrirMensagem(d, "dono", ana.CONFIRMATION.id);
  confere(outra.status === 409 && outra.corpo?.code === "EM_ENVIO_POR_OUTRA_PESSOA", `dono abre a reservada: ${outra.status} ${outra.corpo?.code}`);
  const mesma = await abrirMensagem(d, "gerente", ana.CONFIRMATION.id);
  confere(mesma.status === 409 && mesma.corpo?.code === "EM_ENVIO_POR_VOCE", `gerente abre de novo: ${mesma.status} ${mesma.corpo?.code}`);
  const reaberta = await responder(d, "gerente", ana.CONFIRMATION.id, "reabrir", tentativa);
  confere(reaberta.status < 300 && reaberta.corpo?.tentativaId === tentativa, `reabrir: ${reaberta.status}`);
  const declarada = await responder(d, "gerente", ana.CONFIRMATION.id, "enviada", tentativa);
  confere(declarada.status < 300 && declarada.corpo?.situacao === "ENVIADA", `declarar: ${declarada.status} ${JSON.stringify(declarada.corpo).slice(0, 80)}`);
  const repetida = await responder(d, "gerente", ana.CONFIRMATION.id, "enviada", tentativa);
  confere(repetida.status < 300 && repetida.corpo?.situacao === "JA_RESPONDIDA", `declarar de novo: ${repetida.status} ${repetida.corpo?.situacao}`);
  const depoisDeEnviada = await abrirMensagem(d, "dono", ana.CONFIRMATION.id);
  confere(depoisDeEnviada.status === 409 && depoisDeEnviada.corpo?.code === "JA_ENVIADA", `abrir depois de declarada: ${depoisDeEnviada.status} ${depoisDeEnviada.corpo?.code}`);

  // Caio: duas pessoas ao mesmo tempo; só uma reserva vale.
  const caio = await tarefas(c, w.reservas.Caio.id);
  const juntas = await Promise.all([abrirMensagem(d, "dono", caio.CONFIRMATION.id), abrirMensagem(d, "gerente", caio.CONFIRMATION.id)]);
  const vencedoras = juntas.filter((r) => r.status < 300);
  confere(vencedoras.length === 1 && juntas.some((r) => r.status === 409), `abertura simultânea: ${juntas.map((r) => r.status).join(",")}`);
  const [{ n: abertasDoCaio }] = (await c.query("SELECT count(*)::int AS n FROM notification_manual_attempts WHERE job_id = $1", [caio.CONFIRMATION.id])).rows;
  confere(abertasDoCaio === 1, `tentativas gravadas na abertura simultânea: ${abertasDoCaio}`);
  const quemVenceu = juntas[0].status < 300 ? "dono" : "gerente";
  const quemPerdeu = quemVenceu === "dono" ? "gerente" : "dono";
  const liberada = await responder(d, quemVenceu, caio.CONFIRMATION.id, "liberar", vencedoras[0]?.corpo?.tentativaId);
  confere(liberada.status < 300 && liberada.corpo?.liberada === true, `liberar ("Ainda não"): ${liberada.status}`);
  const segunda = await abrirMensagem(d, quemPerdeu, caio.CONFIRMATION.id);
  confere(segunda.status < 300, `abrir depois de liberada: ${segunda.status} ${segunda.corpo?.code}`);
  await responder(d, quemPerdeu, caio.CONFIRMATION.id, "liberar", segunda.corpo?.tentativaId);

  // Duda: abandonada (5 minutos sem resposta); a resposta atrasada não vale.
  const duda = await tarefas(c, w.reservas.Duda.id);
  const primeira = await abrirMensagem(d, "gerente", duda.CONFIRMATION.id);
  await abandonar(c, primeira.corpo?.tentativaId);
  const semCiencia = await abrirMensagem(d, "dono", duda.CONFIRMATION.id);
  confere(semCiencia.status === 409 && semCiencia.corpo?.code === "ABERTA_ANTES_SEM_CONFIRMACAO", `abrir depois de abandonada: ${semCiencia.status} ${semCiencia.corpo?.code}`);
  const ciente = await abrirMensagem(d, "dono", duda.CONFIRMATION.id, { cienteDaAberturaAnterior: true });
  confere(ciente.status < 300, `abrir ciente da anterior: ${ciente.status} ${ciente.corpo?.code}`);
  const atrasada = await responder(d, "gerente", duda.CONFIRMATION.id, "enviada", primeira.corpo?.tentativaId);
  confere(atrasada.status < 300 && atrasada.corpo?.situacao === "FORA_DA_RESERVA", `resposta atrasada: ${atrasada.status} ${atrasada.corpo?.situacao}`);
  const [job] = (await c.query("SELECT status, manual_attempt_id FROM notification_jobs WHERE id = $1", [duda.CONFIRMATION.id])).rows;
  confere(job.status === "MANUAL_CLAIMED" && job.manual_attempt_id === ciente.corpo?.tentativaId, `a resposta atrasada mudou a reserva vigente: ${JSON.stringify(job)}`);
  await abandonar(c, ciente.corpo?.tentativaId);
  w.dudaConfirmacao = duda.CONFIRMATION.id;
  w.anaConfirmacao = ana.CONFIRMATION.id;
}

/** Abre a Agenda como o dono, sem rede fora de 127.0.0.1 e com o wa.me falso.
 * `acao(p, contexto, conta)` recebe a página e um contador de requisições. */
async function naAgenda(d, acao) {
  const { chromium } = createRequire(path.join(RAIZ, "package.json"))("@playwright/test");
  const navegador = await chromium.launch();
  const conta = { central: 0, api: 0, whatsapp: [] };
  try {
    const ctx = await navegador.newContext({ viewport: { width: 1280, height: 900 } });
    await ctx.route(/^https?:\/\/(?!127\.0\.0\.1[:/])/, (rota) => {
      const u = rota.request().url();
      if (/^https:\/\/(wa\.me|api\.whatsapp\.com)\//.test(u)) {
        conta.whatsapp.push(u);
        return rota.fulfill({ contentType: "text/html", body: "<p>WhatsApp (falso, ensaio)</p>" });
      }
      return rota.abort();
    });
    await ctx.addCookies([{ name: "session_token", value: d.contas.dono.token, url: WEB, httpOnly: true, sameSite: "Lax" }]);
    const p = await ctx.newPage();
    p.setDefaultTimeout(20_000);
    p.on("request", (r) => {
      const u = new URL(r.url());
      if (!u.pathname.startsWith("/agenda_api")) return;
      conta.api++;
      if (u.pathname.includes("/whatsapp-manual")) conta.central++;
    });
    await p.goto(`${WEB}/conta/agendamentos`);
    await p.getByRole("heading", { level: 1 }).first().waitFor({ state: "visible" });
    await p.waitForLoadState("networkidle");
    return await acao(p, ctx, conta);
  } finally {
    await navegador.close();
  }
}

/** Requisições à API com a Agenda aberta e parada por 65 segundos. */
const consultasParado = (d) =>
  naAgenda(d, async (_p, _ctx, conta) => {
    const inicio = { ...conta };
    await espera(65_000);
    return { api: conta.api - inicio.api, central: conta.central - inicio.central, centralAoAbrir: inicio.central };
  });

/** Pela tela: abrir a mensagem do Edu (wa.me falso) e declarar "Sim, enviei". */
async function enviarPelaTela(d, w, falhas) {
  try {
    await naAgenda(d, async (p, ctx, conta) => {
      await p.getByTestId("abrir-central-de-mensagens").click();
      const painel = p.getByTestId("central-de-mensagens");
      const item = painel.getByTestId("mensagem-da-central").filter({ hasText: "Edu Ensaio WhatsApp" }).first();
      const popup = ctx.waitForEvent("page");
      await item.getByTestId("abrir-no-whatsapp").click();
      const janela = await popup;
      await janela.waitForURL(/^https:\/\/(wa\.me|api\.whatsapp\.com)\//);
      await janela.close();
      await item.getByTestId("sim-enviei").click();
      await painel.getByTestId("resultado-da-resposta").waitFor({ state: "visible" });
      const texto = await painel.getByTestId("resultado-da-resposta").innerText();
      if (!texto.includes("Envio registrado")) falhas.push(`tela: ${texto.slice(0, 80)}`);
      if (conta.whatsapp.length !== 1) falhas.push(`links wa.me abertos: ${conta.whatsapp.length}`);
    });
  } catch (e) {
    falhas.push(`tela da central: ${String(e.message).split("\n")[0].slice(0, 160)}`);
  }
  const edu = await comLeituraDoEnsaio.atual((c) => tarefas(c, w.reservas.Edu.id));
  if (edu.CONFIRMATION?.status !== "MANUAL_SENT") falhas.push(`confirmação do Edu depois da tela: ${edu.CONFIRMATION?.status}`);
}

/** O comando da fila, sem a variável e com ela em "false": desligado, sem tocar no banco. */
function filaDesligada(destino) {
  const falhas = [];
  for (const extra of [{}, { WHATSAPP_SEND_ENABLED: "false" }]) {
    const r = spawnSync(process.execPath, ["dist/notifications/executar-fila.js", "--max-mensagens", "5"], {
      cwd: path.join(RAIZ, "backend"),
      env: ambiente({ ...envDaApi(destino), ...extra }),
      encoding: "utf8",
      timeout: 60_000,
      windowsHide: true,
    });
    const nome = Object.keys(extra).length ? "WHATSAPP_SEND_ENABLED=false" : "sem WHATSAPP_SEND_ENABLED";
    if (r.status !== 0 || r.stdout.trim() !== '{"envio":"desligado"}') falhas.push(`fila (${nome}): saída ${r.status} ${r.stdout.trim().slice(0, 80)} ${r.stderr.trim().slice(0, 80)}`);
  }
  return falhas;
}

/** Retorno 2 (API anterior): cancelar e remarcar reservas com mensagens
 * reservadas, abandonadas e declaradas. Nada pode dar erro; a reservada
 * continua reservada (a API anterior não a conhece) e nada sai. */
async function whatsappNoRetorno2(c, d, w, falhas, observacoes) {
  const confere = (ok, texto) => ok || falhas.push(texto);
  const dono = de(d, "dono");
  const gabi = await tarefas(c, w.reservas.Gabi.id);
  const cancelarGabi = await dono("POST", t(d, `/appointments/${w.reservas.Gabi.id}/cancel`), { expectedStartAt: w.reservas.Gabi.inicio });
  confere(cancelarGabi.status < 300, `API anterior cancela reserva com mensagem aberta: ${cancelarGabi.status}`);
  const [{ status: gabiDepois }] = (await c.query("SELECT status FROM notification_jobs WHERE id = $1", [gabi.CONFIRMATION.id])).rows;
  observacoes.push(`API anterior, reserva cancelada com mensagem aberta: a confirmação ficou ${gabiDepois} (esperado MANUAL_CLAIMED, a ressalva do plano)`);
  confere(gabiDepois === "MANUAL_CLAIMED", `confirmação da Gabi depois do cancelamento pela API anterior: ${gabiDepois}`);
  const novoDuda = local(4, "15:00");
  const remarcar = await dono("POST", t(d, `/appointments/${w.reservas.Duda.id}/reschedule`), { startAt: novoDuda, expectedStartAt: w.reservas.Duda.inicio });
  confere(remarcar.status < 300, `API anterior remarca reserva com mensagem abandonada: ${remarcar.status} ${remarcar.corpo?.code ?? ""}`);
  if (remarcar.status < 300) w.reservas.Duda.inicio = novoDuda;
  const cancelarAna = await dono("POST", t(d, `/appointments/${w.reservas.Ana.id}/cancel`), { expectedStartAt: w.reservas.Ana.inicio });
  confere(cancelarAna.status < 300, `API anterior cancela reserva com mensagem declarada: ${cancelarAna.status}`);
  const [{ status: anaDepois }] = (await c.query("SELECT status FROM notification_jobs WHERE id = $1", [w.anaConfirmacao])).rows;
  confere(anaDepois === "MANUAL_SENT", `confirmação declarada da Ana depois do cancelamento: ${anaDepois}`);
}

/** De volta à candidata depois do retorno 2: a central relê tudo e recusa o
 * que perdeu a finalidade. */
async function whatsappNaVolta(c, d, w, falhas) {
  const confere = (ok, texto) => ok || falhas.push(texto);
  const lida = await central(d);
  const gabi = await tarefas(c, w.reservas.Gabi.id);
  confere(![...lida.pendentes, ...lida.proximas].some((m) => m.id === gabi.CONFIRMATION.id), "a mensagem da reserva cancelada pela API anterior apareceu para enviar");
  const abrirGabi = await abrirMensagem(d, "dono", gabi.CONFIRMATION.id);
  confere(abrirGabi.status === 409, `abrir a da reserva cancelada: ${abrirGabi.status}`);
  confere(![...lida.pendentes, ...lida.proximas].some((m) => m.id === w.dudaConfirmacao), "a confirmação da Duda (horário mudou) apareceu para enviar");
  const abrirDuda = await abrirMensagem(d, "dono", w.dudaConfirmacao);
  confere(abrirDuda.status === 409, `abrir a da reserva remarcada pela API anterior: ${abrirDuda.status} ${abrirDuda.corpo?.code}`);
  const cancelar = await de(d, "dono")("POST", t(d, `/appointments/${w.reservas.Edu.id}/cancel`), { expectedStartAt: w.reservas.Edu.inicio });
  confere(cancelar.status < 300, `candidata cancela reserva: ${cancelar.status}`);
  const edu = await tarefas(c, w.reservas.Edu.id);
  confere(Object.values(edu).every((j) => ["CANCELED", "MANUAL_SENT"].includes(j.status)), `tarefas do Edu depois do cancelamento: ${JSON.stringify(edu)}`);
}

// ------------------------------------------------------------------ simular

/** Um "piloto" fictício na 41, parecido com o real: chave do caixa
 * obrigatório ligada, um estabelecimento com controle de caixa e uso, e o
 * papel `agenda_backup` com o privilégio padrão do papel que migra. */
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
    const c = await abrir(destino);
    await c.query("UPDATE pdv_cash_requirement SET enabled_at = clock_timestamp(), change_note = 'ensaio ficticio, como no piloto' WHERE id");
    await prepararPapelDeBackup(c, "agenda_backup", true);
    const email = await subirCaixaDeEmail(pasta);
    const api = await subirApi(anterior, destino, pasta);
    const d = await criarEstabelecimento(c, anterior);
    await ativarControle(c, d);
    const falhas = [];
    await rotina(c, d, falhas);
    await prepararWhatsapp(c, d);
    if (falhas.length) parar(`ERR_SIMULADO ${falhas.join("; ")}`);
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

/** O papel de leitura do backup automático, como no runbook do backup, mas
 * com o papel desta conexão no lugar de `neondb_owner`. */
async function prepararPapelDeBackup(c, papel, comPadrao) {
  await c.query(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${papel}') THEN
    CREATE ROLE ${papel} WITH NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS; END IF; END $$`);
  await c.query(`GRANT USAGE ON SCHEMA public TO ${papel}`);
  await c.query(`GRANT SELECT ON ALL TABLES IN SCHEMA public TO ${papel}`);
  await c.query(`GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO ${papel}`);
  if (comPadrao) {
    await c.query(`ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO ${papel}`);
    await c.query(`ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON SEQUENCES TO ${papel}`);
  }
}

// ------------------------------------------------------------ verificações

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

/** Desfaz a última migration com o runtime compilado da candidata. Devolve o
 * erro (texto) ou null. Só em banco descartável do ensaio. */
async function desfazerUltima(destino) {
  if (destino.host !== "127.0.0.1") parar("ERR_DOWN_FORA_DO_DESCARTAVEL");
  const { DataSource } = await import("typeorm");
  const { buildMigrationsDataSourceOptions } = await import("../../dist-migrations/database/migrations-data-source.js");
  const ds = new DataSource({
    ...buildMigrationsDataSourceOptions(""),
    url: undefined,
    host: destino.host,
    port: destino.port,
    username: destino.user,
    password: destino.password,
    database: destino.database,
    ssl: { rejectUnauthorized: true, servername: destino.servidorTls, ca: destino.ca },
    applicationName: APP,
    logging: false,
  });
  await ds.initialize();
  try {
    await ds.undoLastMigration({ transaction: "all" });
    return null;
  } catch (e) {
    return String(e?.message ?? e);
  } finally {
    await ds.destroy();
  }
}

/** O down da 43 recusa com tentativa aberta, sem nenhum envio declarado; o
 * controle positivo prova que é a guarda que recusa. Num clone do ensaio. */
async function downDa43(servidor) {
  const falhas = [];
  const clone = await criarBanco(servidor, "down43", "ensaio");
  const c = await abrir(clone);
  try {
    await c.query("BEGIN");
    await c.query("UPDATE notification_manual_attempts SET outcome = NULL, outcome_at = NULL");
    await c.query("UPDATE notification_jobs SET status = 'SCHEDULED', manual_attempt_id = NULL WHERE status IN ('MANUAL_CLAIMED', 'MANUAL_SENT') OR manual_attempt_id IS NOT NULL");
    await c.query("COMMIT");
    const [estado] = (await c.query("SELECT (SELECT count(*) FROM notification_manual_attempts)::int AS t, (SELECT count(*) FROM notification_jobs WHERE status LIKE 'MANUAL%')::int AS m")).rows;
    if (!(estado.t > 0 && estado.m === 0)) falhas.push(`clone sem o estado pedido: ${JSON.stringify(estado)}`);
    const recusa = await desfazerUltima(clone);
    if (!recusa?.includes("Há envios manuais registrados")) falhas.push(`down com só tentativas abertas: ${recusa ?? "DESFEZ"}`);
    if ((await nomesAplicados(c)).length !== MIGRATIONS_DEPOIS) falhas.push("o down recusado mudou o histórico");
    await c.query("DELETE FROM notification_manual_attempts");
    const semTentativa = await desfazerUltima(clone);
    if (semTentativa !== null || (await nomesAplicados(c)).length !== MIGRATIONS_DEPOIS - 1) falhas.push(`controle: sem tentativa o down deveria passar (${semTentativa})`);
  } finally {
    await encerrar(c);
  }
  return falhas;
}

/** O papel do backup automático lê tudo depois da 42 e da 43 só com o
 * privilégio padrão do papel que migra. Num clone da cópia na 41. */
async function backupAutomatico(servidor) {
  const falhas = [];
  const clone = await criarBanco(servidor, "papel41", "copia41");
  const c = await abrir(clone);
  try {
    await prepararPapelDeBackup(c, "ensaio_backup_com_padrao", true);
    await prepararPapelDeBackup(c, "ensaio_backup_sem_padrao", false);
    const antes = await lerPapelDeBackup(c, "ensaio_backup_com_padrao");
    if (!antes.padraoDoMigrador) falhas.push("privilégio padrão não lido");
    await aplicarPendentes(clone);
    for (const [papel, esperado] of [
      ["ensaio_backup_com_padrao", []],
      ["ensaio_backup_sem_padrao", ["ERR_PAPEL_NAO_LE_TUDO"]],
    ]) {
      await c.query("BEGIN");
      await c.query(`SET LOCAL ROLE ${papel}`);
      const problemas = avaliarPapelSomenteLeitura(await lerEstadoDoPapel(c));
      await c.query("ROLLBACK");
      if (JSON.stringify(problemas) !== JSON.stringify(esperado)) falhas.push(`${papel}: ${problemas.join(",") || "sem problema"} (esperado ${esperado.join(",") || "sem problema"})`);
    }
    const depois = await lerPapelDeBackup(c, "ensaio_backup_com_padrao");
    if (depois.leTabelaNova !== true) falhas.push(`o papel com o padrão não lê ${TABELA_NOVA}`);
  } finally {
    await encerrar(c);
  }
  return falhas;
}

/** Nome, tamanho e data de cada arquivo das outras pastas de operações (sem
 * ler o conteúdo). Ficam de fora o que muda sozinho: logs e os dados de um
 * PostgreSQL descartável ligado (`dados`, `copia-local`). */
function impressaoDasOutrasPastas(excluir) {
  const r = {};
  const andar = (dir, nivel) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (excluir.some((x) => p === x || p.startsWith(`${x}${path.sep}`))) continue;
      if (e.isDirectory()) {
        if (nivel < 2 && e.name !== "dados" && e.name !== "copia-local") andar(p, nivel + 1);
      } else if (e.name !== "operacoes.jsonl" && !e.name.endsWith(".log")) {
        const s = statSync(p);
        r[path.relative(OPS, p)] = `${s.size}:${s.mtimeMs}`;
      }
    }
  };
  andar(OPS, 0);
  return r;
}

// ------------------------------------------------------------------ ensaiar

const comLeituraDoEnsaio = { atual: null };

async function ensaiar(pasta) {
  conferirFerramentas();
  conferirBuildsDaCandidata();
  const anterior = pastaAnterior();
  const m = backupConferido(pasta);
  const outras = impressaoDasOutrasPastas([pasta]);
  const copia = path.join(pasta, "copia-local");
  const servidor = path.join(copia, "servidor.json");
  await ligarServidor(copia);
  const pastaLog = path.join(copia, "logs");
  mkdirSync(pastaLog, { recursive: true });
  const etapas = {};
  const observacoes = [];
  const anotar = (nome, falhas) => {
    etapas[nome] = falhas;
    log(`${falhas.length ? "FALHOU" : "ok"} ${nome}`);
    for (const f of falhas.slice(0, 30)) log(`  - ${f}`);
  };
  const tentar = async (falhas, fn) => {
    try {
      return await fn();
    } catch (e) {
      falhas.push(e instanceof Parada ? e.message : String(e?.message ?? e).split("\n")[0].slice(0, 200));
      return null;
    }
  };
  const inicio = new Date().toISOString();
  const original = destinoLocal(servidor, "copia41");
  const todas = migrationsCompiladas();

  log("1. DADOS: a 42 e a 43 numa cópia sem uso");
  const referencia = await criarBanco(servidor, "referencia43", "copia41");
  const antes = await comLeitura(referencia, (c) => fotografarTudo(c));
  await aplicarPendentes(referencia);
  anotar("só mudou o que a 42 e a 43 declaram", divergenciasDaMigracao(antes, await comLeitura(referencia, (c) => fotografarTudo(c, antes))));

  log("2. ORDEM: a API candidata não sobe sem a 43");
  const na41 = await criarBanco(servidor, "ordem41", "copia41");
  anotar("API candidata recusa o banco na 41", await apiRecusaSubir(na41, pastaLog, PENDENTES));
  const na42 = await criarBanco(servidor, "ordem42", "copia41");
  await (async () => {
    const { aplicarSomenteAPendente } = await import("../operacao-piloto.mjs");
    await aplicarSomenteAPendente(na42, { esperadasAntes: todas.slice(0, MIGRATIONS_ANTES), pendente: PENDENTES[0], posteriores: [PENDENTES[1]], aplicacao: APP, log: () => {} });
  })();
  anotar("API candidata recusa o banco na 42", await apiRecusaSubir(na42, pastaLog, [PENDENTES[1]]));

  log("3. USO: as sete janelas, num estabelecimento fictício criado na cópia");
  const ensaio = await criarBanco(servidor, "ensaio", "copia41");
  comLeituraDoEnsaio.atual = (fn) => comLeitura(ensaio, fn);
  const email = await subirCaixaDeEmail(pastaLog);
  const c = await abrir(ensaio);
  const [{ autorizacoesAntes }] = (await c.query("SELECT count(*)::int AS \"autorizacoesAntes\" FROM whatsapp_consent_events WHERE kind = 'OPT_IN'")).rows;
  observacoes.push(`autorizações do WhatsApp já gravadas na cópia: ${autorizacoesAntes}`);
  let api = await subirApi(anterior, ensaio, pastaLog);
  const d = await criarEstabelecimento(c, anterior);
  await ativarControle(c, d);
  let web = await subirWeb(anterior, pastaLog);
  let w = null;
  const janela = async (nome, { whatsapp } = {}) => {
    const falhas = [];
    const uso = await tentar(falhas, () => rotina(c, d, falhas));
    const login = await fetch(`${API}/auth/login`, { method: "POST", headers: { "content-type": "application/json", origin: WEB }, body: JSON.stringify({ login: d.contas.dono.email, password: d.senha }) });
    if (login.status !== 200) falhas.push(`login do dono: ${login.status}`);
    if (whatsapp) await tentar(falhas, () => whatsapp(falhas));
    if (uso) falhas.push(...(await conferirTelas(d, uso, { webNovo: true })));
    anotar(nome, falhas);
  };

  await janela("janela A: 41 migrations, API e web anteriores; reservas sem autorização", {
    whatsapp: async () => {
      w = await prepararWhatsapp(c, d);
    },
  });
  const paradoAnterior = await consultasParado(d).catch((e) => ({ erro: String(e.message).slice(0, 120) }));
  observacoes.push(`web anterior, Agenda parada por 65 s: ${JSON.stringify(paradoAnterior)}`);

  await aplicarPendentes(ensaio);
  const durante = [];
  await tentar(durante, () => rotina(c, d, durante));
  await tentar(durante, async () => {
    const extra = await reservar(d, w.clientes.Bia, local(5, "18:00"));
    await de(d, "dono").ok("POST", t(d, `/appointments/${extra.id}/cancel`), { expectedStartAt: extra.inicio });
  });
  anotar("logo depois da 42 e da 43: API anterior no ar e em uso, sem reiniciar", durante);
  await descer(api);
  api = await subirApi(anterior, ensaio, pastaLog);
  await janela("janela B: 43 migrations, API anterior reiniciada e web anterior");
  await descer(api);
  api = await subirApi(RAIZ, ensaio, pastaLog);
  await janela("janela C: API candidata e web anterior; autorização da Bia e agendamento público com aceite", {
    whatsapp: (f) => whatsappNaJanelaC(c, d, w, f),
  });
  await descer(web);
  web = await subirWeb(RAIZ, pastaLog);
  await janela("janela D: API e web candidatas; central, reservas, duplicidade e concorrência", {
    whatsapp: async (f) => {
      await whatsappNaJanelaD(c, d, w, f, observacoes);
      await enviarPelaTela(d, w, f);
    },
  });
  const paradoCandidato = await consultasParado(d).catch((e) => ({ erro: String(e.message).slice(0, 120) }));
  observacoes.push(`web candidato, Agenda parada por 65 s: ${JSON.stringify(paradoCandidato)}`);
  const consultas = [];
  if (paradoCandidato.erro || paradoAnterior.erro) consultas.push(`medição: ${paradoCandidato.erro ?? paradoAnterior.erro}`);
  else {
    if (paradoCandidato.central !== 0) consultas.push(`a central consultou ${paradoCandidato.central} vez(es) com a tela parada`);
    if (paradoCandidato.centralAoAbrir !== 1) consultas.push(`a central consultou ${paradoCandidato.centralAoAbrir} vez(es) ao abrir a Agenda`);
    if (paradoCandidato.api > paradoAnterior.api) consultas.push(`web candidato fez ${paradoCandidato.api} requisição(ões) parado; o anterior, ${paradoAnterior.api}`);
  }
  anotar("central sem consultas periódicas", consultas);
  anotar("envio oficial: comando da fila desligado e sem tocar no banco", await (async () => {
    const antesDaFila = await comLeitura(ensaio, async (x) => (await x.query("SELECT md5(string_agg(j::text, '' ORDER BY id)) AS h FROM notification_jobs j")).rows[0].h);
    const f = filaDesligada(ensaio);
    const depoisDaFila = await comLeitura(ensaio, async (x) => (await x.query("SELECT md5(string_agg(j::text, '' ORDER BY id)) AS h FROM notification_jobs j")).rows[0].h);
    if (antesDaFila !== depoisDaFila) f.push("o comando da fila mudou notification_jobs");
    return f;
  })());

  await descer(web);
  web = await subirWeb(anterior, pastaLog);
  await janela("retorno 1: web anterior, API candidata; mensagem aberta agora", {
    whatsapp: async (f) => {
      const gabi = await tarefas(c, w.reservas.Gabi.id);
      const aberta = await abrirMensagem(d, "gerente", gabi.CONFIRMATION.id);
      if (aberta.status >= 300) f.push(`abrir a da Gabi: ${aberta.status} ${aberta.corpo?.code}`);
      const manual = await comLeitura(ensaio, lerManual);
      const r = avaliarRetorno(manual, true);
      if (!r.permitido || manual.abertasAgora < 1 || manual.reservadas < 2) f.push(`estado para o retorno: ${JSON.stringify(manual)}`);
      observacoes.push(`retorno com reservas: ${JSON.stringify(manual)}; avisos: ${r.avisos.length}`);
    },
  });
  await descer(api);
  api = await subirApi(anterior, ensaio, pastaLog);
  await janela("retorno 2: API e web anteriores sobre a 43, com reservas abertas, abandonadas e declaradas", {
    whatsapp: (f) => whatsappNoRetorno2(c, d, w, f, observacoes),
  });
  await descer(web);
  await descer(api);
  api = await subirApi(RAIZ, ensaio, pastaLog);
  web = await subirWeb(RAIZ, pastaLog);
  await janela("volta à candidata depois do retorno 2", { whatsapp: (f) => whatsappNaVolta(c, d, w, f) });
  const [{ autorizacoesDepois }] = (await c.query("SELECT count(*)::int AS \"autorizacoesDepois\" FROM whatsapp_consent_events WHERE kind = 'OPT_IN' AND tenant_id <> $1", [d.tenantId])).rows;
  anotar("autorizações de outros estabelecimentos intactas", autorizacoesDepois === autorizacoesAntes ? [] : [`antes ${autorizacoesAntes}, depois ${autorizacoesDepois}`]);
  await descer(web);
  await descer(api);
  await descer(email);
  await encerrar(c);

  log("4. LINHAS que já existiam, depois de todo o uso");
  anotar("linhas anteriores idênticas", await linhasAlteradas(original, ensaio));

  log("5. DOWN da 43");
  anotar("down recusado desde a primeira tentativa, mesmo sem envio declarado", await downDa43(servidor));

  log("6. BACKUP AUTOMÁTICO");
  anotar("papel de leitura cobre a tabela nova com o privilégio padrão do papel que migra", await backupAutomatico(servidor));

  log("7. BACKUPS anteriores");
  const depoisDasOutras = impressaoDasOutrasPastas([pasta]);
  const mudaram = [...new Set([...Object.keys(outras), ...Object.keys(depoisDasOutras)])].filter((k) => outras[k] !== depoisDasOutras[k]);
  anotar(`backups e arquivos anteriores intactos (${Object.keys(outras).length} arquivo(s) conferido(s))`, mudaram.map((k) => `mudou: ${k}`));

  const falhas = Object.values(etapas).flat().length;
  const migrations = (await comLeitura(ensaio, nomesAplicados)).length;
  const aprovado = falhas === 0 && migrations === MIGRATIONS_DEPOIS;
  for (const o of observacoes) log(`OBSERVACAO: ${o}`);
  gravarJson(path.join(pasta, "ensaio.json"), {
    aprovado,
    candidata: CANDIDATA,
    anteriorApi: ANTERIOR_API,
    anteriorWeb: ANTERIOR_WEB,
    sha256: m.sha256,
    simulado: m.simulado,
    inicio,
    fim: new Date().toISOString(),
    migrations,
    codigos: { semAutorizacao: w?.codigoSemAutorizacao ?? null, vencida: w?.codigoVencida ?? null },
    observacoes,
    etapas,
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
