// Operações da publicação do WhatsApp, etapas 1 a 3 (migrations 42 e 43),
// com o envio automático oficial desligado. Roteiro, ordem e condições:
// docs/runbooks/publicacao-whatsapp.md.
//
//   node scripts/publicacao-whatsapp/operar.mjs <comando> [opções]
//
//   estado    --alvo=A                       só leitura: migrations, central, backup automático
//   backup    --alvo=A                       só leitura: dump e fotografia novos (41, 42 ou 43)
//   restaurar --pasta=P                      cópia local conferida com o backup
//   migrar    --alvo=A --pasta=P --ensaio=P  aplica a 42 e a 43 no alvo (P: pasta do backup ensaiado)
//   retorno   --alvo=A --ensaio=P            só leitura: o retorno de código continua seguro?
//   descartar --pasta=P                      apaga a cópia local (não o backup)
//
// `migrar` no piloto pede a frase de confirmação, digitada ou em --confirmo=.
// A = piloto (URL digitada sem eco, ou de PILOTO_URL_MODULO) ou simulado:<servidor.json>.
// Ambiente: PG_BIN (PostgreSQL 17), AGENDA_OPS_DIR e, no piloto,
// PILOT_ENDPOINT_ID e PRODUCTION_ENDPOINT_ID.
//
// Não existe comando de `down`, de restauração sobre o piloto, de envio nem
// de configuração da Meta. Backups anteriores nunca são abertos para escrita:
// cada backup vai para uma pasta nova, e `descartar` só apaga a cópia local
// de dentro da pasta indicada.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { MOTIVOS, Parada, conferirConfirmacao, lerConfirmacao } from "../entrada-oculta.mjs";
import { aplicarSomenteAPendente, encerrarTodas, parar, pastaForaDoRepositorio, registrar, sha256DoArquivo } from "../operacao-piloto.mjs";
import {
  OPS,
  RAIZ,
  comLeitura,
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
import {
  ANTERIOR_API,
  ANTERIOR_WEB,
  CAMINHOS_PUBLICADOS,
  FORA_DO_CODIGO_PUBLICADO,
  CANDIDATA,
  COLUNA_NOVA,
  MIGRATIONS_ANTES,
  MIGRATIONS_DEPOIS,
  PENDENTES,
  TABELA_ALTERADA,
  TABELA_NOVA,
  avaliarRetorno,
  divergenciasDaMigracao,
  esquemaDoBanco,
  estadoDoBackupAutomatico,
  problemaDoBackupAutomatico,
} from "./lote.mjs";

const APP = "agenda-cloud-publicacao-whatsapp";
const PG_BIN = process.env.PG_BIN ?? path.join(homedir(), "AgendaCloud-ferramentas/pg17x/pgsql/bin");
const OPENSSL = process.env.OPENSSL ?? "C:/Program Files/Git/usr/bin/openssl.exe";
/** O backup usado na hora de migrar precisa ser desta janela. */
const IDADE_MAXIMA_DO_BACKUP_MIN = 120;
export const PREFIXO = "publicacao-whatsapp";
export const PAPEL_DE_BACKUP = "agenda_backup";

const opcoes = Object.fromEntries(
  process.argv.slice(3).map((a) => {
    const [k, ...v] = a.replace(/^--/, "").split("=");
    return [k, v.join("=")];
  }),
);

/** A pasta `dir` tem exatamente o código publicado de `sha`, sem mudança local.
 * Specs da API ficam de fora da comparação (não entram no build). */
export function conferirCodigo(dir, sha, nome, caminhos = CAMINHOS_PUBLICADOS) {
  const git = (...args) => spawnSync("git", ["-C", dir, ...args], { encoding: "utf8" });
  if (git("cat-file", "-e", `${sha}^{commit}`).status !== 0) parar(`ERR_COMMIT_AUSENTE_${nome}`);
  if (git("diff", "--quiet", sha, "--", ...caminhos, ...FORA_DO_CODIGO_PUBLICADO).status !== 0) parar(`ERR_CODIGO_DIFERENTE_${nome}`);
  if (git("ls-files", "--others", "--exclude-standard", "--", "src", "backend/src").stdout.trim()) parar(`ERR_ARQUIVO_SOLTO_${nome}`);
  log(`CODIGO_${nome}: ${sha.slice(0, 7)} conferido`);
}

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

/** As 43 migrations compiladas da candidata, na ordem; as duas últimas são as pendentes. */
export function migrationsCompiladas() {
  const nomes = readdirSync(path.join(RAIZ, "backend/dist-migrations/migrations"))
    .filter((f) => /^\d+-\w+\.js$/.test(f))
    .sort()
    .map((f) => f.replace(/^(\d+)-(\w+)\.js$/, "$2$1"));
  if (nomes.length !== MIGRATIONS_DEPOIS || JSON.stringify(nomes.slice(MIGRATIONS_ANTES)) !== JSON.stringify(PENDENTES)) parar("ERR_MIGRATIONS_COMPILADAS_INESPERADAS");
  return nomes;
}

const existe = async (c, tabela) => (await c.query("SELECT to_regclass($1) IS NOT NULL AS e", [`public.${tabela}`])).rows[0].e;

/** Uso da central: tentativas, aberturas vigentes, tarefas reservadas e
 * declaradas. Zeros sem a 43. */
export async function lerManual(c) {
  if (!(await existe(c, TABELA_NOVA))) return { tentativas: 0, abertasAgora: 0, reservadas: 0, tarefasManuais: 0, enviadas: 0 };
  const [r] = (
    await c.query(`SELECT (SELECT count(*) FROM notification_manual_attempts)::int AS tentativas,
      (SELECT count(*) FROM notification_manual_attempts WHERE outcome IS NULL AND expires_at > now())::int AS "abertasAgora",
      (SELECT count(*) FROM notification_jobs WHERE status = 'MANUAL_CLAIMED')::int AS reservadas,
      (SELECT count(*) FROM notification_jobs WHERE status = 'MANUAL_SENT')::int AS enviadas,
      (SELECT count(*) FROM notification_jobs WHERE status IN ('MANUAL_CLAIMED', 'MANUAL_SENT') OR manual_attempt_id IS NOT NULL)::int AS "tarefasManuais"`)
  ).rows;
  return r;
}

/** O papel do backup automático: existe? O papel desta conexão (o que aplica
 * as migrations) lhe dá SELECT por padrão nas tabelas novas do public? E,
 * com a 43, ele já lê a tabela nova? */
export async function lerPapelDeBackup(c, papel = PAPEL_DE_BACKUP) {
  const [r] = (
    await c.query(
      `SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = $1) AS existe,
              EXISTS (SELECT 1 FROM pg_default_acl d JOIN pg_namespace n ON n.oid = d.defaclnamespace
                       CROSS JOIN LATERAL aclexplode(d.defaclacl) a
                      WHERE n.nspname = 'public' AND d.defaclobjtype = 'r' AND d.defaclrole = current_user::regrole
                        AND a.privilege_type = 'SELECT' AND a.grantee = (SELECT oid FROM pg_roles WHERE rolname = $1)) AS "padraoDoMigrador"`,
      [papel],
    )
  ).rows;
  let leTabelaNova = null;
  if (r.existe && (await existe(c, TABELA_NOVA))) {
    leTabelaNova = (await c.query("SELECT has_table_privilege($1, $2, 'SELECT') AS le", [papel, `public.${TABELA_NOVA}`])).rows[0].le;
  }
  return { existe: r.existe, padraoDoMigrador: r.padraoDoMigrador, leTabelaNova };
}

/** Tabelas (linhas, md5, colunas), enums, funções, gatilhos, restrições e
 * índices do esquema public. Com `base`, o md5 usa só as colunas de antes. */
export async function fotografarTudo(c, base = null) {
  const { tabelas, enums } = await fotografarEstrutura(c, base);
  for (const t of Object.values(tabelas)) delete t.foraDoPadrao;
  const funcoes = (await c.query(`SELECT DISTINCT p.proname AS n FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace ORDER BY 1`)).rows.map((r) => r.n);
  const gatilhos = (
    await c.query(`SELECT c.relname || '.' || t.tgname AS n FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
                    WHERE NOT t.tgisinternal AND c.relnamespace = 'public'::regnamespace ORDER BY 1`)
  ).rows.map((r) => r.n);
  const restricoes = Object.fromEntries(
    (
      await c.query(`SELECT c.relname || '.' || k.conname AS n, md5(pg_get_constraintdef(k.oid)) AS h
                       FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid
                      WHERE c.relnamespace = 'public'::regnamespace ORDER BY 1`)
    ).rows.map((r) => [r.n, r.h]),
  );
  const indices = Object.fromEntries(
    (await c.query(`SELECT indexname AS n, md5(indexdef) AS h FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1`)).rows.map((r) => [r.n, r.h]),
  );
  const temColuna = tabelas[TABELA_ALTERADA]?.colunas.includes(COLUNA_NOVA);
  const colunaNovaPreenchida = temColuna ? (await c.query(`SELECT count(*)::int AS n FROM ${TABELA_ALTERADA} WHERE ${COLUNA_NOVA} IS NOT NULL`)).rows[0].n : null;
  return { tabelas, enums, funcoes, gatilhos, restricoes, indices, colunaNovaPreenchida };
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
 * esquema pedido (41 para migrar e ensaiar). */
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

export async function lerEstado(destino) {
  return comLeitura(destino, async (c) => ({
    servidor: (await c.query("SHOW server_version")).rows[0].server_version,
    usuario: (await c.query("SELECT current_user AS u")).rows[0].u,
    nomes: await nomesAplicados(c),
    manual: await lerManual(c),
    papel: await lerPapelDeBackup(c),
    dados: (
      await c.query(`SELECT (SELECT count(*) FROM tenants)::int AS estabelecimentos,
        (SELECT count(*) FROM notification_jobs)::int AS tarefas,
        (SELECT count(*) FROM notification_jobs WHERE status = 'SCHEDULED')::int AS tarefas_programadas,
        (SELECT count(*) FROM whatsapp_consent_events)::int AS registros_de_autorizacao,
        (SELECT count(*) FROM whatsapp_consent_events WHERE kind = 'OPT_IN')::int AS autorizacoes`)
    ).rows[0],
  }));
}

const textoDoPapel = (p) =>
  !p.existe
    ? `${PAPEL_DE_BACKUP} não existe (backup automático não configurado neste banco)`
    : `${PAPEL_DE_BACKUP} existe; privilégio padrão do papel que migra: ${p.padraoDoMigrador ? "sim" : "NÃO"}; lê ${TABELA_NOVA}: ${p.leTabelaNova === null ? "(sem a 43)" : p.leTabelaNova ? "sim" : "NÃO"}`;

export function mostrarEstado(e) {
  const todas = migrationsCompiladas();
  const esquema = esquemaDoBanco(e.nomes, todas);
  log(`SERVIDOR: PostgreSQL ${e.servidor}`);
  log(`MIGRATIONS: ${e.nomes.length} (última ${e.nomes.at(-1)}); na ordem da candidata: ${esquema === null ? "NÃO" : "sim"}`);
  log(`CENTRAL: ${Object.entries(e.manual).map(([k, v]) => `${k}=${v}`).join(" ")}`);
  log(`BACKUP_AUTOMATICO: ${textoDoPapel(e.papel)}`);
  log(`DADOS: ${Object.entries(e.dados).map(([k, v]) => `${k}=${v}`).join(" ")}`);
  if (esquema === null) parar("ERR_HISTORICO_DE_MIGRATIONS_INESPERADO");
  if (!e.servidor.startsWith("17.")) parar("ERR_SERVIDOR_NAO_E_17");
  return esquema;
}

/** Aplica a 42 e a 43, cada uma na sua transação, com o runtime compilado
 * da candidata. Retoma de onde parou; no banco já na 43, não faz nada. */
export async function aplicarPendentes(destino, { depoisDeCada = async () => {} } = {}) {
  const todas = migrationsCompiladas();
  for (;;) {
    const feitas = await comLeitura(destino, nomesAplicados);
    const esquema = esquemaDoBanco(feitas, todas);
    if (esquema === null) parar("ERR_HISTORICO_DE_MIGRATIONS_INESPERADO");
    if (esquema === MIGRATIONS_DEPOIS) return;
    const inicio = Date.now();
    await aplicarSomenteAPendente(destino, { esperadasAntes: feitas, pendente: todas[esquema], posteriores: todas.slice(esquema + 1), aplicacao: APP, log: () => {} });
    log(`MIGRATION ${esquema + 1}: ${todas[esquema]} aplicada em ${Date.now() - inicio} ms`);
    await depoisDeCada(esquema + 1);
  }
}

const comandos = {
  async estado() {
    const e = await lerEstado(await origem(opcoes.alvo));
    const esquema = mostrarEstado(e);
    const problema = problemaDoBackupAutomatico(e.papel, esquema === MIGRATIONS_DEPOIS);
    if (problema) log(`ATENCAO: ${problema}`);
    return { migrations: e.nomes.length, ...e.manual, backupAutomatico: estadoDoBackupAutomatico(e.papel, esquema === MIGRATIONS_DEPOIS) };
  },

  async backup() {
    const versaoDump = conferirFerramentas();
    const simulado = opcoes.alvo !== "piloto";
    const destino = await origem(opcoes.alvo);
    const e = await lerEstado(destino);
    mostrarEstado(e);
    const pasta = path.join(OPS, `${PREFIXO}-${simulado ? "simulado" : "piloto"}-${new Date().toISOString().replace(/\.\d+Z$/, "Z").replaceAll(":", "-")}`);
    // Pasta sempre nova: um backup anterior nunca é sobrescrito.
    if (existsSync(pasta)) parar("ERR_PASTA_DO_BACKUP_JA_EXISTE");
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
    if (esquema === null) parar("ERR_HISTORICO_DE_MIGRATIONS_INESPERADO");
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
    const esquema = mostrarEstado(antesDeTudo);
    if (esquema === MIGRATIONS_DEPOIS) {
      log("MIGRATIONS: a 42 e a 43 já estão aplicadas; nada a fazer.");
      return { migrations: MIGRATIONS_DEPOIS, aplicou: false };
    }
    if (esquema === MIGRATIONS_ANTES && (Date.now() - new Date(m.em).getTime()) / 60_000 > IDADE_MAXIMA_DO_BACKUP_MIN) parar("ERR_BACKUP_ANTIGO_FACA_OUTRO");
    const papel = problemaDoBackupAutomatico(antesDeTudo.papel, false);
    if (papel) parar(papel);
    if (!simulado) await confirmar("APLICAR 42 E 43 NO PILOTO");
    const antes = esquema === MIGRATIONS_ANTES ? await comLeitura(destino, (c) => fotografarTudo(c)) : null;
    const inicio = new Date().toISOString();
    await aplicarPendentes(destino);
    const depois = antes ? await comLeitura(destino, (c) => fotografarTudo(c, antes)) : null;
    const divergencias = antes ? divergenciasDaMigracao(antes, depois) : ["retomada da 42: sem fotografia da 41 nesta execução"];
    log(divergencias.length ? `DIVERGENCIAS (a API anterior continua no ar: confira se é uso normal durante a janela):\n  ${divergencias.join("\n  ")}` : "DADOS: só mudou o que a 42 e a 43 declaram");
    const e = await lerEstado(destino);
    log(`MIGRATIONS: ${e.nomes.length} de ${MIGRATIONS_DEPOIS}`);
    log(`BACKUP_AUTOMATICO: ${textoDoPapel(e.papel)}`);
    const problema = problemaDoBackupAutomatico(e.papel, true);
    if (problema) log(`ATENCAO: ${problema} (seção 3.4 de backup-piloto-automatico.md)`);
    return { inicio, migrations: e.nomes.length, divergencias, backupAutomatico: estadoDoBackupAutomatico(e.papel, true) };
  },

  async retorno() {
    const simulado = opcoes.alvo !== "piloto";
    const aprovado = ensaioAprovado(pastaDe("ensaio"), simulado);
    const e = await lerEstado(await origem(opcoes.alvo));
    const esquema = mostrarEstado(e);
    if (esquema === MIGRATIONS_ANTES) {
      log(`RETORNO: o par ${ANTERIOR_API.slice(0, 7)}/${ANTERIOR_WEB.slice(0, 7)} continua valendo com 41 migrations; a API candidata não sobe antes da 43.`);
      return { migrations: e.nomes.length };
    }
    const r = avaliarRetorno(e.manual, aprovado);
    log(
      r.permitido
        ? `RETORNO: PERMITIDO agora, primeiro o web para ${ANTERIOR_WEB.slice(0, 7)}, depois a API para ${ANTERIOR_API.slice(0, 7)}, com o banco na ${esquema} (sem down)`
        : `RETORNO: PROIBIDO (${r.impedem.join(", ")})`,
    );
    for (const a of r.avisos) log(`  aviso: ${a}`);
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
    registrar(path.join(OPS, "operacoes.jsonl"), { operacao: `publicacao_whatsapp_${nome}`, alvo: (opcoes.alvo ?? "local").split(":")[0], candidata: CANDIDATA, inicio, fim: new Date().toISOString(), ...resultado });
  } catch (erro) {
    const codigo = erro instanceof Parada ? erro.message : `ERR_INESPERADO ${erro?.code ?? ""} ${String(erro?.message ?? erro).slice(0, 300)}`;
    log(`PAROU: ${codigo}${MOTIVOS[codigo] ? ` (${MOTIVOS[codigo]})` : ""}`);
    process.exitCode = 1;
  } finally {
    await encerrarTodas();
    process.stdin.pause();
  }
}
