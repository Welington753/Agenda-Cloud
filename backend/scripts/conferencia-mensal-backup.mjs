// Conferência mensal de restauração do backup do piloto (lote B1), num
// PostgreSQL descartável LOCAL, isolado: nada aqui fala com o Neon, o
// GitHub ou o B2. Prova o que o job diário não consegue provar sem a chave
// privada: que a chave offline abre o arquivo cifrado e que ele restaura
// igual ao manifesto. Roteiro: docs/runbooks/backup-piloto-automatico.md,
// seção 6.
//
// 1. confere a pasta baixada do B2 (resumo.json e os dois .age);
// 2. cria um PostgreSQL 17 descartável em 127.0.0.1, com TLS e senha
//    aleatória (ou usa RECUPERACAO_URL, um banco vazio já existente);
// 3. roda recuperar-backup-piloto.mjs (sha256 dos .age contra o resumo,
//    decifra, sha256 do dump, pg_restore numa transação, fotografia igual);
// 4. apaga o servidor e os decifrados;
// 5. grava um registro SEM dados em <AGENDA_OPS_DIR>/conferencia-mensal-<quando>/;
// 6. avisa o check `conferencia-mensal` do Healthchecks (sucesso ou /fail).
//
// Ambiente: CONFERENCIA_PASTA (pasta com resumo.json,
// piloto-neondb.dump.age e manifesto.json.age), RECUPERACAO_IDENTIDADE
// (arquivo temporário da chave privada; nunca copiado nem impresso),
// AGE_BIN, PG_BIN. Opcionais: HC_PING_CONFERENCIA (URL de ping do check),
// CONFERENCIA_MODO (`real`, padrão, exige hc-ping.com; `ensaio`, só
// 127.0.0.1), AGENDA_OPS_DIR (padrão ~/AgendaCloud-operacoes),
// RECUPERACAO_URL e RECUPERACAO_CA (banco vazio já existente).
//
// Saída 0 só com a restauração conferida e o servidor apagado.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Parada } from "./entrada-oculta.mjs";
import { ARQUIVOS, conferirMonitor, destinoDaRecuperacao, limparDetalhe, sinalizarMonitor } from "./backup-agendado-lib.mjs";
import { conectar, encerrar, encerrarTodas, parar, pastaForaDoRepositorio } from "./operacao-piloto.mjs";
import { criarPostgresDescartavel, descartarPostgresDescartavel, urlDoDescartavel } from "./postgres-descartavel.mjs";

const log = (linha) => console.log(linha);
const env = process.env;
const AQUI = path.dirname(fileURLToPath(import.meta.url));
let segredos = [];
let monitor = null;

const exigir = (nome) => {
  if (!env[nome]?.trim()) parar(`ERR_VARIAVEL_AUSENTE_${nome}`);
  return env[nome].trim();
};

function rodarRecuperacao(variaveis) {
  return new Promise((resolve) => {
    const filho = spawn(process.execPath, [path.join(AQUI, "recuperar-backup-piloto.mjs")], { env: { SystemRoot: env.SystemRoot, ...variaveis }, windowsHide: true });
    let texto = "";
    filho.stdout.on("data", (d) => (texto += d));
    filho.stderr.on("data", (d) => (texto += d));
    filho.on("error", () => resolve({ codigo: -1, texto }));
    filho.on("close", (codigo) => resolve({ codigo, texto }));
  });
}

async function principal() {
  const inicio = Date.now();
  const modo = env.CONFERENCIA_MODO?.trim() || "real";
  if (!["real", "ensaio"].includes(modo)) parar("ERR_CONFERENCIA_MODO_INVALIDO");
  if (env.HC_PING_CONFERENCIA?.trim()) monitor = conferirMonitor(env.HC_PING_CONFERENCIA, modo === "real" ? "piloto" : "ensaio", "HC_PING_CONFERENCIA");
  const pastaBaixada = exigir("CONFERENCIA_PASTA");
  const identidade = exigir("RECUPERACAO_IDENTIDADE");
  const age = exigir("AGE_BIN");
  const pgBin = exigir("PG_BIN");
  segredos = [identidade, monitor ?? "", env.RECUPERACAO_URL ?? ""].filter((s) => s.length >= 4);
  const arquivos = Object.fromEntries(Object.entries(ARQUIVOS).map(([k, nome]) => [k, path.join(pastaBaixada, nome)]));
  for (const arquivo of [...Object.values(arquivos), identidade]) if (!existsSync(arquivo)) parar("ERR_ARQUIVO_AUSENTE");
  let resumo;
  try {
    resumo = JSON.parse(readFileSync(arquivos.resumo, "utf8"));
  } catch {
    parar("ERR_RESUMO_FORMATO_INESPERADO");
  }
  if (resumo?.formato !== "agenda-cloud-backup-resumo/1" || resumo.completo !== true) parar("ERR_RESUMO_FORMATO_INESPERADO");
  const ops = env.AGENDA_OPS_DIR?.trim() || path.join(homedir(), "AgendaCloud-operacoes");
  if (!pastaForaDoRepositorio(ops)) parar("ERR_PASTA_DE_OPERACOES_DENTRO_DO_REPOSITORIO");
  log(`BACKUP: ${resumo.tipo}, ponto de recuperação ${resumo.pontoDeRecuperacao}, execução ${resumo.execucao}`);

  // Pasta de trabalho fora do repositório; os decifrados vivem só nela.
  const trabalho = mkdtempSync(path.join(tmpdir(), "agenda-cloud-conferencia-"));
  let servidor = null;
  let servidorApagado = null;
  let saida = { codigo: -1, texto: "" };
  try {
    let url;
    let ca;
    if (env.RECUPERACAO_URL?.trim()) {
      url = env.RECUPERACAO_URL.trim();
      ca = env.RECUPERACAO_CA;
      log("DESTINO: banco vazio informado (RECUPERACAO_URL)");
    } else {
      servidor = await criarPostgresDescartavel(path.join(trabalho, "pg"), pgBin);
      segredos.push(servidor.senha);
      ca = servidor.ca;
      const admin = destinoDaRecuperacao(urlDoDescartavel(servidor, "postgres"), ca);
      const c = await conectar(admin, { aplicacao: "agenda-cloud-conferencia-mensal", log: () => {} });
      try {
        await c.query("CREATE DATABASE conferencia TEMPLATE template0 ENCODING 'UTF8'");
      } finally {
        await encerrar(c);
      }
      url = urlDoDescartavel(servidor, "conferencia");
      log("DESTINO: PostgreSQL descartável local (127.0.0.1, TLS)");
    }
    saida = await rodarRecuperacao({
      RECUPERACAO_DUMP: arquivos.dump,
      RECUPERACAO_MANIFESTO: arquivos.manifesto,
      RECUPERACAO_RESUMO: arquivos.resumo,
      RECUPERACAO_IDENTIDADE: identidade,
      RECUPERACAO_URL: url,
      ...(ca ? { RECUPERACAO_CA: ca } : {}),
      RECUPERACAO_PASTA: trabalho,
      AGE_BIN: age,
      PG_BIN: pgBin,
    });
    for (const linha of saida.texto.split(/\r?\n/).filter(Boolean)) log(`  ${limparDetalhe(linha, segredos, 300)}`);
  } finally {
    if (servidor) servidorApagado = descartarPostgresDescartavel(servidor, pgBin);
    rmSync(trabalho, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  }

  const conferida = /RESULTADO: recuperacao_conferida \((\d+) tabelas, (\d+) migrations/.exec(saida.texto);
  const decifradosApagados = saida.texto.includes("DECIFRADOS_APAGADOS: true") && !existsSync(trabalho);
  const aprovada = saida.codigo === 0 && !!conferida && decifradosApagados && servidorApagado !== false;
  const codigo = aprovada ? null : (/ERRO: (ERR_[A-Z0-9_]+)/.exec(saida.texto)?.[1] ?? (servidorApagado === false ? "ERR_SERVIDOR_NAO_APAGADO" : "ERR_CONFERENCIA_REPROVADA"));
  const quando = new Date().toISOString().replace(/\.\d+Z$/, "Z").replaceAll(":", "-");
  const pastaRegistro = path.join(ops, `conferencia-mensal-${quando}`);
  mkdirSync(pastaRegistro, { recursive: true });
  const registro = {
    formato: "agenda-cloud-conferencia-mensal/1",
    em: new Date().toISOString(),
    resultado: aprovada ? "aprovada" : "reprovada",
    codigo,
    backup: { tipo: resumo.tipo, pontoDeRecuperacao: resumo.pontoDeRecuperacao, execucao: resumo.execucao, commit: resumo.commit },
    tabelas: conferida ? Number(conferida[1]) : null,
    migrations: conferida ? Number(conferida[2]) : null,
    duracaoMs: Date.now() - inicio,
    destino: servidor ? "descartavel_local" : "banco_informado",
    servidorApagado,
    decifradosApagados,
    lembrete: "Anotar no mesmo dia o consumo do mês no painel do Neon (CU-h e transferência) e conferir os três checks do Healthchecks.",
  };
  writeFileSync(path.join(pastaRegistro, "registro.json"), `${JSON.stringify(registro, null, 2)}\n`);
  log(`REGISTRO: ${pastaRegistro}`);
  if (monitor) {
    const aceito = await sinalizarMonitor(monitor, aprovada ? "ok" : "fail", { codigos: codigo ? [codigo] : [] });
    log(`MONITOR: ${aceito ? "sinal aceito" : "sinal NAO confirmado (conferir o check conferencia-mensal)"}`);
  } else {
    log("MONITOR: HC_PING_CONFERENCIA ausente; o check conferencia-mensal não foi avisado");
  }
  if (!aprovada) parar(codigo);
  log(`RESULTADO: conferencia_aprovada (${registro.tabelas} tabelas, ${registro.migrations} migrations)`);
}

principal()
  .catch(async (erro) => {
    const codigo = erro instanceof Parada ? erro.message : "ERR_INESPERADO";
    log(`ERRO: ${codigo}`);
    if (!(erro instanceof Parada)) log(`DETALHE: ${limparDetalhe(`${erro?.code ?? ""} ${erro?.message ?? erro}`, segredos)}`);
    log("RESULTADO: conferencia_reprovada");
    process.exitCode = 1;
  })
  .finally(() => encerrarTodas());
