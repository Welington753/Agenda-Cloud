// Lógica da conferência mensal de restauração (lote B1). O script
// conferencia-mensal-backup.mjs só chama `executarConferencia`; cada passo
// que pode falhar entra por parâmetro para os testes provarem as falhas.
//
// Garantias:
// - o destino é SEMPRE um PostgreSQL descartável criado aqui, em 127.0.0.1.
//   RECUPERACAO_URL e RECUPERACAO_CA do ambiente são ignoradas; a recuperação
//   num banco existente é só pelo recuperar-backup-piloto.mjs, de propósito;
// - o servidor e a pasta de trabalho (onde ficam os decifrados) são apagados
//   em qualquer saída: sucesso, erro, erro inesperado ou interrupção;
// - com o monitor configurado e válido, toda saída manda exatamente um sinal
//   ao check `conferencia-mensal`: sucesso só com a restauração conferida e
//   tudo apagado; qualquer outra coisa manda /fail com o código do PRIMEIRO
//   erro (os de limpeza vêm depois dele, sem substituí-lo);
// - nenhum sinal, log ou registro leva dado, URL, senha ou nome de tabela.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Parada } from "./entrada-oculta.mjs";
import { ARQUIVOS, conferirMonitor, destinoDaRecuperacao, limparDetalhe, sinalizarMonitor } from "./backup-agendado-lib.mjs";
import { conectar, encerrar, parar, pastaForaDoRepositorio } from "./operacao-piloto.mjs";
import { criarPostgresDescartavel, descartarPostgresDescartavel, urlDoDescartavel } from "./postgres-descartavel.mjs";

export const FORMATO_DO_REGISTRO = "agenda-cloud-conferencia-mensal/1";
const AQUI = path.dirname(fileURLToPath(import.meta.url));
const SINAIS_DE_INTERRUPCAO = ["SIGINT", "SIGTERM", "SIGHUP"];

/**
 * Roda recuperar-backup-piloto.mjs com SÓ as variáveis dadas (mais
 * SystemRoot, que o Node exige no Windows): nada do ambiente do
 * responsável, como RECUPERACAO_URL, PG* ou NODE_EXTRA_CA_CERTS, chega ao
 * processo filho.
 */
export function rodarRecuperacao(variaveis, { systemRoot = process.env.SystemRoot } = {}) {
  return new Promise((resolve) => {
    const filho = spawn(process.execPath, [path.join(AQUI, "recuperar-backup-piloto.mjs")], {
      env: { ...(systemRoot ? { SystemRoot: systemRoot } : {}), ...variaveis },
      windowsHide: true,
    });
    let texto = "";
    filho.stdout.on("data", (d) => (texto += d));
    filho.stderr.on("data", (d) => (texto += d));
    filho.on("error", () => resolve({ codigo: -1, texto }));
    filho.on("close", (codigo) => resolve({ codigo, texto }));
  });
}

/** Cria o banco vazio `conferencia` no descartável. */
export async function criarBancoDeConferencia(servidor) {
  const admin = destinoDaRecuperacao(urlDoDescartavel(servidor, "postgres"), servidor.ca);
  const c = await conectar(admin, { aplicacao: "agenda-cloud-conferencia-mensal", log: () => {} });
  try {
    await c.query("CREATE DATABASE conferencia TEMPLATE template0 ENCODING 'UTF8'");
  } finally {
    await encerrar(c);
  }
}

function gravarRegistroPadrao(pasta, registro) {
  mkdirSync(pasta, { recursive: true });
  writeFileSync(path.join(pasta, "registro.json"), `${JSON.stringify(registro, null, 2)}\n`);
}

const codigoDoErro = (erro) => (erro instanceof Parada ? erro.message : "ERR_INESPERADO");

/**
 * Executa a conferência. Nunca lança: devolve `{ aprovada, codigo,
 * outrosCodigos, pastaRegistro }`. `processo` (o `process` do script) liga a
 * limpeza e o /fail também numa interrupção (Ctrl+C, SIGTERM).
 */
export async function executarConferencia(env, dependencias = {}) {
  const {
    log = (linha) => console.log(linha),
    criarServidor = criarPostgresDescartavel,
    descartarServidor = descartarPostgresDescartavel,
    criarBanco = criarBancoDeConferencia,
    recuperar = (variaveis) => rodarRecuperacao(variaveis, { systemRoot: env.SystemRoot }),
    sinalizar = sinalizarMonitor,
    gravarRegistro = gravarRegistroPadrao,
    apagarPasta = (pasta) => rmSync(pasta, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }),
    pastaTemporaria = tmpdir(),
    agora = () => new Date(),
    processo = null,
  } = dependencias;
  const inicio = Date.now();
  const estado = {
    monitor: null,
    sinalEnviado: false,
    segredos: [],
    resumo: null,
    ops: null,
    trabalho: null,
    pastaDoServidor: null,
    pgBin: "",
    servidorApagado: null,
    decifradosApagados: null,
    conferida: null,
    limpo: false,
    interrompida: null,
  };

  // Nunca lança: cada falha vira `false` no estado, e o erro que já estava
  // em curso continua sendo o primeiro.
  const limpar = () => {
    if (estado.limpo) return;
    estado.limpo = true;
    if (estado.pastaDoServidor && existsSync(estado.pastaDoServidor)) {
      try {
        estado.servidorApagado = descartarServidor({ pasta: estado.pastaDoServidor }, estado.pgBin) !== false && !existsSync(estado.pastaDoServidor);
      } catch {
        estado.servidorApagado = !existsSync(estado.pastaDoServidor);
      }
    }
    if (estado.trabalho) {
      try {
        apagarPasta(estado.trabalho);
      } catch {
        // conferido logo abaixo
      }
      estado.decifradosApagados = !existsSync(estado.trabalho);
    }
  };

  // Um sinal só por execução, venha de onde vier.
  const avisar = async (aprovada, codigos) => {
    if (!estado.monitor || estado.sinalEnviado) return;
    estado.sinalEnviado = true;
    let aceito = false;
    try {
      aceito = await sinalizar(estado.monitor, aprovada ? "ok" : "fail", { codigos: aprovada ? [] : codigos });
    } catch {
      aceito = false;
    }
    log(`MONITOR: ${aceito ? "sinal aceito" : "sinal NAO confirmado (conferir o check conferencia-mensal)"}`);
  };

  let interrupcao = null;
  if (processo) {
    const aoInterromper = (sinal) => {
      if (estado.interrompida) return;
      estado.interrompida = sinal;
      log(`ERRO: ERR_CONFERENCIA_INTERROMPIDA (${sinal})`);
      limpar();
      const extras = [estado.servidorApagado === false && "ERR_SERVIDOR_NAO_APAGADO", estado.decifradosApagados === false && "ERR_DECIFRADOS_NAO_APAGADOS"].filter(Boolean);
      log(`LIMPEZA: servidor apagado ${estado.servidorApagado ?? "n/a"}, decifrados apagados ${estado.decifradosApagados ?? "n/a"}`);
      log("RESULTADO: conferencia_reprovada");
      processo.exitCode = 1;
      avisar(false, ["ERR_CONFERENCIA_INTERROMPIDA", ...extras]).finally(() => processo.exit(1));
    };
    interrupcao = Object.fromEntries(SINAIS_DE_INTERRUPCAO.map((s) => [s, () => aoInterromper(s)]));
    for (const [s, f] of Object.entries(interrupcao)) processo.on(s, f);
  }

  let codigo = null;
  try {
    await conferir();
  } catch (erro) {
    codigo = estado.interrompida ? "ERR_CONFERENCIA_INTERROMPIDA" : codigoDoErro(erro);
    log(`ERRO: ${codigo}`);
    if (!(erro instanceof Parada)) log(`DETALHE: ${limparDetalhe(`${erro?.code ?? ""} ${erro?.message ?? erro}`, estado.segredos)}`);
  }
  limpar();
  if (estado.interrompida && !codigo) codigo = "ERR_CONFERENCIA_INTERROMPIDA";

  // Limpeza que falhou: vira o erro se não havia outro; se havia, vem depois.
  const daLimpeza = [estado.servidorApagado === false && "ERR_SERVIDOR_NAO_APAGADO", estado.decifradosApagados === false && "ERR_DECIFRADOS_NAO_APAGADOS"].filter(Boolean);
  if (!codigo && daLimpeza.length) codigo = daLimpeza.shift();
  const outrosCodigos = daLimpeza.filter((c) => c !== codigo);
  if (estado.trabalho) log(`LIMPEZA: servidor apagado ${estado.servidorApagado ?? "n/a"}, decifrados apagados ${estado.decifradosApagados}`);

  let aprovada = codigo === null && !!estado.conferida;
  if (!aprovada && !codigo) codigo = "ERR_CONFERENCIA_REPROVADA";

  let pastaRegistro = null;
  if (estado.ops) {
    const quando = agora().toISOString().replace(/\.\d+Z$/, "Z").replaceAll(":", "-");
    pastaRegistro = path.join(estado.ops, `conferencia-mensal-${quando}`);
    const r = estado.resumo;
    const registro = {
      formato: FORMATO_DO_REGISTRO,
      em: agora().toISOString(),
      resultado: aprovada ? "aprovada" : "reprovada",
      codigo,
      outrosCodigos,
      backup: r ? { tipo: r.tipo, pontoDeRecuperacao: r.pontoDeRecuperacao, execucao: r.execucao, commit: r.commit } : null,
      tabelas: estado.conferida?.tabelas ?? null,
      migrations: estado.conferida?.migrations ?? null,
      duracaoMs: Date.now() - inicio,
      destino: "descartavel_local",
      servidorApagado: estado.servidorApagado,
      decifradosApagados: estado.decifradosApagados,
      lembrete: "Anotar no mesmo dia o consumo do mês no painel do Neon (CU-h e transferência) e conferir os três checks do Healthchecks.",
    };
    try {
      gravarRegistro(pastaRegistro, registro);
      log(`REGISTRO: ${pastaRegistro}`);
    } catch {
      log("AVISO: ERR_REGISTRO_NAO_GRAVADO (a conferência não fica registrada na pasta de operações)");
      if (aprovada) {
        aprovada = false;
        codigo = "ERR_REGISTRO_NAO_GRAVADO";
      } else {
        outrosCodigos.push("ERR_REGISTRO_NAO_GRAVADO");
      }
      pastaRegistro = null;
    }
  }

  if (estado.monitor) await avisar(aprovada, [codigo, ...outrosCodigos].filter(Boolean));
  else if (!estado.interrompida) log("MONITOR: HC_PING_CONFERENCIA ausente ou inválido; o check conferencia-mensal não foi avisado");

  if (interrupcao) for (const [s, f] of Object.entries(interrupcao)) processo.off(s, f);
  if (!estado.interrompida) {
    log(aprovada ? `RESULTADO: conferencia_aprovada (${estado.conferida.tabelas} tabelas, ${estado.conferida.migrations} migrations)` : "RESULTADO: conferencia_reprovada");
  }
  return { aprovada, codigo: aprovada ? null : codigo, outrosCodigos, pastaRegistro };

  async function conferir() {
    const modo = env.CONFERENCIA_MODO?.trim() || "real";
    // O monitor vem primeiro, para que toda falha seguinte o avise. Com o
    // modo inválido, a URL só vale se passar na regra mais estrita (piloto).
    if (env.HC_PING_CONFERENCIA?.trim()) estado.monitor = conferirMonitor(env.HC_PING_CONFERENCIA, modo === "ensaio" ? "ensaio" : "piloto", "HC_PING_CONFERENCIA");
    if (!["real", "ensaio"].includes(modo)) parar("ERR_CONFERENCIA_MODO_INVALIDO");
    estado.segredos = [env.RECUPERACAO_IDENTIDADE ?? "", estado.monitor ?? "", env.RECUPERACAO_URL ?? ""].map((s) => s.trim()).filter((s) => s.length >= 4);
    const ops = env.AGENDA_OPS_DIR?.trim() || path.join(homedir(), "AgendaCloud-operacoes");
    if (!pastaForaDoRepositorio(ops)) parar("ERR_PASTA_DE_OPERACOES_DENTRO_DO_REPOSITORIO");
    estado.ops = ops;
    const exigir = (nome) => {
      if (!env[nome]?.trim()) parar(`ERR_VARIAVEL_AUSENTE_${nome}`);
      return env[nome].trim();
    };
    const pastaBaixada = exigir("CONFERENCIA_PASTA");
    const identidade = exigir("RECUPERACAO_IDENTIDADE");
    const age = exigir("AGE_BIN");
    const pgBin = exigir("PG_BIN");
    if (env.RECUPERACAO_URL?.trim() || env.RECUPERACAO_CA?.trim()) {
      log("AVISO: RECUPERACAO_URL/RECUPERACAO_CA do ambiente ignoradas; a conferência só restaura no PostgreSQL descartável que ela cria (recuperação num banco existente: recuperar-backup-piloto.mjs)");
    }
    const arquivos = Object.fromEntries(Object.entries(ARQUIVOS).map(([k, nome]) => [k, path.join(pastaBaixada, nome)]));
    for (const arquivo of [...Object.values(arquivos), identidade]) if (!existsSync(arquivo)) parar("ERR_ARQUIVO_AUSENTE");
    let resumo;
    try {
      resumo = JSON.parse(readFileSync(arquivos.resumo, "utf8"));
    } catch {
      parar("ERR_RESUMO_FORMATO_INESPERADO");
    }
    if (resumo?.formato !== "agenda-cloud-backup-resumo/1" || resumo.completo !== true) parar("ERR_RESUMO_FORMATO_INESPERADO");
    estado.resumo = resumo;
    log(`BACKUP: ${resumo.tipo}, ponto de recuperação ${resumo.pontoDeRecuperacao}, execução ${resumo.execucao}`);

    // Pasta de trabalho fora do repositório: o servidor e os decifrados vivem
    // só nela, e ela some no fim.
    estado.trabalho = mkdtempSync(path.join(pastaTemporaria, "agenda-cloud-conferencia-"));
    estado.pastaDoServidor = path.join(estado.trabalho, "pg");
    estado.pgBin = pgBin;
    try {
      const servidor = await criarServidor(estado.pastaDoServidor, pgBin);
      if (servidor?.senha) estado.segredos.push(servidor.senha);
      await criarBanco(servidor);
      log("DESTINO: PostgreSQL descartável local (127.0.0.1, TLS)");
      if (estado.interrompida) parar("ERR_CONFERENCIA_INTERROMPIDA");
      const saida = await recuperar({
        RECUPERACAO_DUMP: arquivos.dump,
        RECUPERACAO_MANIFESTO: arquivos.manifesto,
        RECUPERACAO_RESUMO: arquivos.resumo,
        RECUPERACAO_IDENTIDADE: identidade,
        RECUPERACAO_URL: urlDoDescartavel(servidor, "conferencia"),
        RECUPERACAO_CA: servidor.ca,
        RECUPERACAO_PASTA: estado.trabalho,
        AGE_BIN: age,
        PG_BIN: pgBin,
      });
      for (const linha of String(saida?.texto ?? "").split(/\r?\n/).filter(Boolean)) log(`  ${limparDetalhe(linha, estado.segredos, 300)}`);
      if (estado.interrompida) parar("ERR_CONFERENCIA_INTERROMPIDA");
      const conferida = /RESULTADO: recuperacao_conferida \((\d+) tabelas, (\d+) migrations/.exec(saida?.texto ?? "");
      if (saida?.codigo !== 0 || !conferida) parar(/ERRO: (ERR_[A-Z0-9_]+)/.exec(saida?.texto ?? "")?.[1] ?? "ERR_RECUPERACAO_FALHOU");
      estado.conferida = { tabelas: Number(conferida[1]), migrations: Number(conferida[2]) };
    } finally {
      limpar();
    }
  }
}
