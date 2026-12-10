// Operações da publicação do caixa obrigatório no PDV, com a chave
// DESLIGADA. Roteiro, ordem e condições:
// docs/runbooks/publicacao-caixa-obrigatorio.md.
//
//   node scripts/publicacao-caixa-obrigatorio/operar.mjs <comando> [opções]
//
//   estado    --alvo=A                       só leitura: versão, migrations, chave
//   backup    --alvo=A                       só leitura: dump e fotografia novos (40 ou 41)
//   restaurar --pasta=P                      cópia local conferida com o backup
//   migrar    --alvo=A --pasta=P --ensaio=P  aplica a 41 no alvo (P: pasta do backup ensaiado)
//   retorno   --alvo=A --ensaio=P            só leitura: ainda dá para voltar?
//   descartar --pasta=P                      apaga a cópia local (não o backup)
//
// `migrar` no piloto pede a frase de confirmação, digitada ou em --confirmo=.
// A = piloto (URL digitada sem eco, ou de PILOTO_URL_MODULO) ou simulado:<servidor.json>.
// Ambiente: PG_BIN (PostgreSQL 17), AGENDA_OPS_DIR e, no piloto,
// PILOT_ENDPOINT_ID e PRODUCTION_ENDPOINT_ID.
//
// Não existe comando de `down`, de ligar a chave nem de restauração sobre o
// piloto. A chave tem roteiro próprio (docs/runbooks/chave-caixa-obrigatorio-no-pdv.md).
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { MOTIVOS, Parada, conferirConfirmacao, lerConfirmacao } from "../entrada-oculta.mjs";
import { aplicarSomenteAPendente, encerrarTodas, parar, pastaForaDoRepositorio, registrar, sha256DoArquivo } from "../operacao-piloto.mjs";
import {
  OPS,
  RAIZ,
  comLeitura,
  conferirCodigo,
  criarServidor,
  descartarServidor,
  despejar,
  ehPrincipal,
  fotografarEstrutura,
  gravarJson,
  lerJson,
  log,
  nomesAplicados,
  origem,
  restaurar,
} from "../lote-permissoes-pdv/comum.mjs";
import { ANTERIOR_API, ANTERIOR_WEB, CANDIDATA, MIGRATIONS_ANTES, MIGRATIONS_DEPOIS, PENDENTE, TABELA_NOVA, avaliarRetorno, divergenciasDaMigracao, esquemaDoBanco } from "./lote.mjs";

const APP = "agenda-cloud-publicacao-caixa-obrigatorio";
const PG_BIN = process.env.PG_BIN ?? path.join(homedir(), "AgendaCloud-ferramentas/pg17x/pgsql/bin");
const OPENSSL = process.env.OPENSSL ?? "C:/Program Files/Git/usr/bin/openssl.exe";
/** O backup usado na hora de migrar precisa ser desta janela. */
const IDADE_MAXIMA_DO_BACKUP_MIN = 120;
export const PREFIXO = "publicacao-caixa-obrigatorio";

const opcoes = Object.fromEntries(
  process.argv.slice(3).map((a) => {
    const [k, ...v] = a.replace(/^--/, "").split("=");
    return [k, v.join("=")];
  }),
);

/** PostgreSQL 17, openssl, pasta de operações fora do repositório, código da
 * candidata e o build das migrations. */
export function conferirFerramentas() {
  for (const nome of ["initdb", "pg_ctl", "pg_dump", "pg_restore"]) if (!existsSync(path.join(PG_BIN, `${nome}.exe`))) parar("ERR_PG17_AUSENTE_EM_PG_BIN");
  const versao = execFileSync(path.join(PG_BIN, "pg_dump.exe"), ["--version"], { encoding: "utf8" }).trim().split(" ").at(-1);
  if (!versao.startsWith("17.")) parar("ERR_PG_BIN_NAO_E_17");
  if (!existsSync(OPENSSL)) parar("ERR_OPENSSL_AUSENTE");
  if (!pastaForaDoRepositorio(OPS)) parar("ERR_PASTA_DE_OPERACOES_DENTRO_DO_REPOSITORIO");
  conferirCodigo(RAIZ, CANDIDATA, "CANDIDATA");
  if (!existsSync(path.join(RAIZ, "backend/dist-migrations/database/migrations-data-source.js"))) parar("ERR_BUILD_DAS_MIGRATIONS_AUSENTE");
  return versao;
}

/** As 41 migrations compiladas da candidata, na ordem; a última é a 41. */
export function migrationsCompiladas() {
  const nomes = readdirSync(path.join(RAIZ, "backend/dist-migrations/migrations"))
    .filter((f) => /^\d+-\w+\.js$/.test(f))
    .sort()
    .map((f) => f.replace(/^(\d+)-(\w+)\.js$/, "$2$1"));
  if (nomes.length !== MIGRATIONS_DEPOIS || nomes.at(-1) !== PENDENTE) parar("ERR_MIGRATIONS_COMPILADAS_INESPERADAS");
  return nomes;
}

/** A chave da transição: quantas linhas e se está ligada. `null` sem a tabela. */
export async function lerChave(c) {
  const [{ existe }] = (await c.query("SELECT to_regclass($1) IS NOT NULL AS existe", [`public.${TABELA_NOVA}`])).rows;
  if (!existe) return null;
  const [r] = (await c.query(`SELECT count(*)::int AS linhas, bool_or(enabled_at IS NOT NULL) AS ligada FROM ${TABELA_NOVA}`)).rows;
  return { linhas: r.linhas, ligada: r.ligada };
}

/** Tabelas (linhas, md5, colunas), enums, funções e gatilhos do esquema
 * public, e a chave. Para `divergenciasDaMigracao`. */
export async function fotografarTudo(c) {
  const { tabelas, enums } = await fotografarEstrutura(c);
  const funcoes = (await c.query(`SELECT DISTINCT p.proname AS n FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace ORDER BY 1`)).rows.map((r) => r.n);
  const gatilhos = (
    await c.query(`SELECT c.relname || '.' || t.tgname AS n FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
                    WHERE NOT t.tgisinternal AND c.relnamespace = 'public'::regnamespace ORDER BY 1`)
  ).rows.map((r) => r.n);
  return { tabelas, enums, funcoes, gatilhos, chave: await lerChave(c) };
}

function pastaDe(nome, valor = opcoes[nome]) {
  if (!valor) parar(`ERR_FALTA_${nome.toUpperCase()}`);
  const p = path.isAbsolute(valor) ? valor : path.join(OPS, valor);
  if (!existsSync(path.join(p, "manifesto.json"))) parar(`ERR_${nome.toUpperCase()}_SEM_MANIFESTO`);
  return p;
}

async function confirmar(frase) {
  if (opcoes.confirmo === frase) return;
  const motivo = conferirConfirmacao(await lerConfirmacao(`Digite exatamente "${frase}" e Enter: `), frase);
  if (motivo) parar(motivo);
}

/** Backup intacto, restaurado com sucesso, feito para esta candidata e no
 * esquema pedido (40 para migrar e ensaiar). */
export function backupConferido(pasta, esquema = MIGRATIONS_ANTES) {
  const m = lerJson(path.join(pasta, "manifesto.json"));
  if (m.lote !== PREFIXO || m.candidata !== CANDIDATA) parar("ERR_BACKUP_DE_OUTRA_CANDIDATA");
  if (esquemaDoBanco(m.migrations, migrationsCompiladas()) !== esquema) parar(`ERR_BACKUP_NAO_E_DA_${esquema}`);
  if (sha256DoArquivo(path.join(pasta, "piloto.dump")) !== m.sha256) parar("ERR_SHA256_DIFERENTE_DO_MANIFESTO");
  const arquivo = path.join(pasta, "restauracao-conferida.json");
  const r = existsSync(arquivo) ? lerJson(arquivo) : null;
  if (r?.ok !== true || r.sha256 !== m.sha256) parar("ERR_RESTAURACAO_NAO_CONFERIDA");
  return m;
}

/** Ensaio completo e aprovado sobre este backup, do mesmo tipo de alvo. */
export function ensaioAprovado(pasta, simulado) {
  const arquivo = path.join(pasta, "ensaio.json");
  if (!existsSync(arquivo)) return false;
  const e = lerJson(arquivo);
  const m = backupConferido(pasta);
  return e.aprovado === true && e.candidata === CANDIDATA && e.anteriorApi === ANTERIOR_API && e.anteriorWeb === ANTERIOR_WEB && e.sha256 === m.sha256 && m.simulado === simulado;
}

async function lerEstado(destino) {
  return comLeitura(destino, async (c) => ({
    servidor: (await c.query("SHOW server_version")).rows[0].server_version,
    nomes: await nomesAplicados(c),
    chave: await lerChave(c),
    dados: (
      await c.query(`SELECT (SELECT count(*) FROM tenants)::int AS estabelecimentos,
        (SELECT count(*) FROM tenants WHERE cash_control_enabled_at IS NOT NULL)::int AS com_controle_de_caixa,
        (SELECT count(*) FROM cash_sessions WHERE closed_at IS NULL)::int AS caixas_abertos,
        (SELECT count(*) FROM sale_payments)::int AS recebimentos_de_venda`)
    ).rows[0],
  }));
}

const textoDaChave = (chave) => (chave === null ? "ainda não existe (banco na 40)" : chave.linhas !== 1 ? `${chave.linhas} linha(s), FORA DO ESPERADO` : chave.ligada ? "LIGADA" : "DESLIGADA");

function mostrarEstado(e) {
  const todas = migrationsCompiladas();
  const prefixo = JSON.stringify(e.nomes) === JSON.stringify(todas.slice(0, e.nomes.length));
  log(`SERVIDOR: PostgreSQL ${e.servidor}`);
  log(`MIGRATIONS: ${e.nomes.length} (última ${e.nomes.at(-1)}); na ordem da candidata: ${prefixo ? "sim" : "NÃO"}`);
  log(`CHAVE: ${textoDaChave(e.chave)}`);
  log(`DADOS: ${Object.entries(e.dados).map(([k, v]) => `${k}=${v}`).join(" ")}`);
  if (!prefixo) parar("ERR_HISTORICO_DE_MIGRATIONS_INESPERADO");
  if (!e.servidor.startsWith("17.")) parar("ERR_SERVIDOR_NAO_E_17");
  if (e.chave !== null && (e.chave.linhas !== 1 || e.chave.ligada)) parar("ERR_CHAVE_FORA_DO_ESPERADO");
}

/** Aplica a 41 numa transação, com o runtime compilado da candidata. No
 * banco já na 41, não faz nada. */
export async function aplicarA41(destino) {
  const todas = migrationsCompiladas();
  const feitas = await comLeitura(destino, nomesAplicados);
  const esquema = esquemaDoBanco(feitas, todas);
  if (esquema === null) parar("ERR_HISTORICO_DE_MIGRATIONS_INESPERADO");
  if (esquema === MIGRATIONS_DEPOIS) return false;
  const inicio = Date.now();
  await aplicarSomenteAPendente(destino, { esperadasAntes: todas.slice(0, MIGRATIONS_ANTES), pendente: PENDENTE, posteriores: [], aplicacao: APP, log: () => {} });
  log(`MIGRATION 41: ${PENDENTE} aplicada em ${Date.now() - inicio} ms`);
  return true;
}

const comandos = {
  async estado() {
    const e = await lerEstado(await origem(opcoes.alvo));
    mostrarEstado(e);
    return { migrations: e.nomes.length, chave: textoDaChave(e.chave) };
  },

  async backup() {
    const versaoDump = conferirFerramentas();
    const simulado = opcoes.alvo !== "piloto";
    const destino = await origem(opcoes.alvo);
    const e = await lerEstado(destino);
    mostrarEstado(e);
    if (esquemaDoBanco(e.nomes, migrationsCompiladas()) === null) parar("ERR_BACKUP_ESPERAVA_40_OU_41_MIGRATIONS");
    const pasta = path.join(OPS, `${PREFIXO}-${simulado ? "simulado" : "piloto"}-${new Date().toISOString().replace(/\.\d+Z$/, "Z").replaceAll(":", "-")}`);
    mkdirSync(pasta, { recursive: true });
    const dump = path.join(pasta, "piloto.dump");
    const { em, versao, migrations, foto } = await despejar(destino, dump, pasta);
    if (JSON.stringify(migrations) !== JSON.stringify(e.nomes)) parar("ERR_MIGRATIONS_MUDARAM_DURANTE_O_BACKUP");
    const sha256 = sha256DoArquivo(dump);
    gravarJson(path.join(pasta, "manifesto.json"), {
      lote: PREFIXO,
      candidata: CANDIDATA,
      anteriorApi: ANTERIOR_API,
      anteriorWeb: ANTERIOR_WEB,
      simulado,
      em,
      servidor: versao,
      pgDump: versaoDump,
      sha256,
      bytes: statSync(dump).size,
      migrations,
      foto,
    });
    const linhas = Object.values(foto.tabelas).reduce((s, t) => s + t.linhas, 0);
    log(`BACKUP: ${path.basename(pasta)} | ${Object.keys(foto.tabelas).length} tabelas, ${linhas} linhas, ${statSync(dump).size} bytes | sha256 ${sha256.slice(0, 16)}...`);
    log("Ainda não vale: rode `restaurar` nesta pasta.");
    return { pasta: path.basename(pasta), sha256, migrations: migrations.length };
  },

  async restaurar() {
    conferirFerramentas();
    const pasta = pastaDe("pasta");
    const m = lerJson(path.join(pasta, "manifesto.json"));
    if (m.lote !== PREFIXO || m.candidata !== CANDIDATA) parar("ERR_BACKUP_DE_OUTRA_CANDIDATA");
    const esquema = esquemaDoBanco(m.migrations, migrationsCompiladas());
    if (esquema === null) parar("ERR_BACKUP_ESPERAVA_40_OU_41_MIGRATIONS");
    const dump = path.join(pasta, "piloto.dump");
    const sha256 = sha256DoArquivo(dump);
    if (sha256 !== m.sha256) parar("ERR_SHA256_DIFERENTE_DO_MANIFESTO");
    const copia = path.join(pasta, "copia-local");
    if (existsSync(copia)) descartarServidor(copia);
    const d = await restaurar(await criarServidor(copia), dump, `copia${esquema}`);
    const r = await comLeitura(d, async (c) => ({ migrations: await nomesAplicados(c), foto: await fotografarEstrutura(c) }));
    const diferentes = [...new Set([...Object.keys(m.foto.tabelas), ...Object.keys(r.foto.tabelas)])].filter(
      (t) => JSON.stringify(m.foto.tabelas[t]) !== JSON.stringify(r.foto.tabelas[t]),
    );
    const ok = diferentes.length === 0 && JSON.stringify(m.migrations) === JSON.stringify(r.migrations) && JSON.stringify(m.foto.enums) === JSON.stringify(r.foto.enums);
    gravarJson(path.join(pasta, "restauracao-conferida.json"), { ok, sha256, em: new Date().toISOString(), tabelas: Object.keys(r.foto.tabelas).length, diferentes });
    log(`RESTAURACAO: ${ok ? "igual ao backup" : "DIFERENTE"} | ${r.migrations.length} migrations, ${Object.keys(r.foto.tabelas).length} tabelas | diferentes: ${diferentes.join(",") || "nenhuma"}`);
    if (!ok) parar("ERR_RESTAURACAO_DIFERENTE_DO_BACKUP");
    return { pasta: path.basename(pasta), ok };
  },

  async migrar() {
    conferirFerramentas();
    const simulado = opcoes.alvo !== "piloto";
    const pasta = pastaDe("pasta");
    const m = backupConferido(pasta);
    if (m.simulado !== simulado) parar("ERR_BACKUP_DE_OUTRO_TIPO_DE_ALVO");
    if (!ensaioAprovado(pastaDe("ensaio"), simulado)) parar("ERR_ENSAIO_NAO_APROVADO");
    const destino = await origem(opcoes.alvo);
    const antesDeTudo = await lerEstado(destino);
    mostrarEstado(antesDeTudo);
    if (antesDeTudo.nomes.length === MIGRATIONS_DEPOIS) {
      log("MIGRATIONS: a 41 já está aplicada; nada a fazer.");
      return { migrations: MIGRATIONS_DEPOIS, aplicou: false };
    }
    if ((Date.now() - new Date(m.em).getTime()) / 60_000 > IDADE_MAXIMA_DO_BACKUP_MIN) parar("ERR_BACKUP_ANTIGO_FACA_OUTRO");
    if (!simulado) await confirmar("APLICAR 41 NO PILOTO");
    const antes = await comLeitura(destino, fotografarTudo);
    const inicio = new Date().toISOString();
    await aplicarA41(destino);
    const divergencias = divergenciasDaMigracao(antes, await comLeitura(destino, fotografarTudo));
    log(divergencias.length ? `DIVERGENCIAS (a API anterior continua no ar: confira se é uso normal durante a janela):\n  ${divergencias.join("\n  ")}` : "DADOS: só mudou o que a migration 41 declara");
    const e = await lerEstado(destino);
    log(`MIGRATIONS: ${e.nomes.length} de ${MIGRATIONS_DEPOIS}`);
    log(`CHAVE: ${textoDaChave(e.chave)}`);
    return { inicio, migrations: e.nomes.length, divergencias, chave: textoDaChave(e.chave) };
  },

  async retorno() {
    const simulado = opcoes.alvo !== "piloto";
    const aprovado = ensaioAprovado(pastaDe("ensaio"), simulado);
    const e = await lerEstado(await origem(opcoes.alvo));
    mostrarEstado(e);
    if (e.nomes.length < MIGRATIONS_DEPOIS) {
      log(`RETORNO: o par ${ANTERIOR_API.slice(0, 7)}/${ANTERIOR_WEB.slice(0, 7)} continua valendo com ${e.nomes.length} migrations; a API candidata não sobe antes da ${MIGRATIONS_DEPOIS}.`);
      return { migrations: e.nomes.length };
    }
    const r = avaliarRetorno(e.chave, aprovado);
    log(r.permitido ? `RETORNO: PERMITIDO agora, para API ${ANTERIOR_API.slice(0, 7)} e web ${ANTERIOR_WEB.slice(0, 7)}, com o banco na 41` : `RETORNO: PROIBIDO (${r.impedem.join(", ")})`);
    if (!r.permitido) process.exitCode = 3;
    return r;
  },

  async descartar() {
    descartarServidor(path.join(pastaDe("pasta"), "copia-local"));
  },
};

if (ehPrincipal(import.meta.url)) {
  const nome = process.argv[2];
  const inicio = new Date().toISOString();
  try {
    if (!Object.hasOwn(comandos, nome ?? "")) parar("ERR_COMANDO (estado, backup, restaurar, migrar, retorno, descartar)");
    const resultado = await comandos[nome]();
    mkdirSync(OPS, { recursive: true });
    registrar(path.join(OPS, "operacoes.jsonl"), { operacao: `publicacao_caixa_obrigatorio_${nome}`, alvo: (opcoes.alvo ?? "local").split(":")[0], candidata: CANDIDATA, inicio, fim: new Date().toISOString(), ...resultado });
  } catch (erro) {
    const codigo = erro instanceof Parada ? erro.message : `ERR_INESPERADO ${erro?.code ?? ""} ${String(erro?.message ?? erro).slice(0, 300)}`;
    log(`PAROU: ${codigo}${MOTIVOS[codigo] ? ` (${MOTIVOS[codigo]})` : ""}`);
    process.exitCode = 1;
  } finally {
    await encerrarTodas();
    process.stdin.pause();
  }
}
