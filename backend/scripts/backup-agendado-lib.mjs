// Backup agendado do piloto (lotes O1 e B1, docs/plans/backup-e-monitoramento.md).
// Roda sem terminal, num runner do repositório PRIVADO de operação, nunca
// neste repositório público. Reaproveita as peças de operacao-piloto.mjs:
// destino conferido pela URL antes da rede, TLS conferido no socket,
// fotografia (contagem e md5 por tabela) no mesmo snapshot do `pg_dump -Fc`.
//
// Ordem de uma execução (executarBackup):
//   0. pausa explícita (BACKUP_PAUSA_ATE) ou teste de falha (BACKUP_TESTE):
//      sinal de falha no monitor, sem tocar o Neon, saída diferente de zero;
//   1. sinal `/start` no check `backup-diario` do Healthchecks;
//   2. papel do banco conferido como somente leitura;
//   3. snapshot REPEATABLE READ READ ONLY, fotografia e `pg_dump --snapshot`;
//   4. restauração num PostgreSQL descartável (loopback) e fotografia igual;
//   5. dump e manifesto criptografados com age, só com a chave PÚBLICA;
//   6. envio ao B2 com retenção (Object Lock) e conferência da MESMA versão
//      gravada: tamanho, sha256, modo e data de retenção, e o download do
//      dump e do manifesto;
//   7. avisos de consumo (orçamento de transferência do Neon) e de
//      armazenamento (todas as versões no B2), em backup-consumo.mjs;
//   8. `resumo.json` enviado por último: sem ele, a pasta é um backup
//      incompleto. Com ele conferido, o backup está concluído;
//   9. registro de consumo da execução e sinal de sucesso. Falha antes do
//      resumo manda `/fail` e sai com código diferente de zero. Falha só do
//      sinal de sucesso, com o resumo conferido, é falha de MONITORAMENTO: o
//      backup continua concluído, nada manda `/fail` e a saída também é
//      diferente de zero;
//  10. sinal no check `backup-avisos`: `/fail` com os códigos dos avisos, ou
//      sucesso. Vale também para execuções que falharam: o consumo conta.
//
// Nenhum aviso pula, espaça ou interrompe o backup.
//
// Resposta perdida de um envio (timeout, rede, 5xx) não é tratada como
// ausência: o objeto é conferido por HEAD. Nada é apagado no B2 (a chave não
// pode apagar, e os objetos ficam sob retenção).
//
// Nada aqui imprime URL, senha, chave, nome de tabela ou conteúdo de linha.
// O manifesto completo (contagens e md5 por tabela) só sai criptografado.
import { spawn } from "node:child_process";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { rootCertificates } from "node:tls";
import path from "node:path";
import { Parada } from "./entrada-oculta.mjs";
import {
  FORMATO_ENDPOINT_ID,
  compararFotografias,
  conectar,
  conferirDestino,
  encerrar,
  fotografar,
  parar,
  pastaForaDoRepositorio,
  sha256DoArquivo,
} from "./operacao-piloto.mjs";
import {
  ESTIMATIVA_PRESUMIDA_PADRAO_BYTES,
  avaliarArmazenamento,
  avaliarConsumo,
  chaveDeConsumo,
  estimarTransferencia,
  pausaAtiva,
  prefixoDeConsumo,
  somarConsumo,
} from "./backup-consumo.mjs";

export const REPOSITORIO_DE_OPERACAO = "Welington753/agenda-cloud-operacao";
export const REPOSITORIO_PUBLICO = "Welington753/Agenda-Cloud";
export const PAPEL_DE_BACKUP = "agenda_backup";
export const APLICACAO = "agenda-cloud-backup-agendado";
export const RETENCAO_DIARIA_DIAS = 35;
export const RETENCAO_MENSAL_MESES = 13;
export const ARQUIVOS = { dump: "piloto-neondb.dump.age", manifesto: "manifesto.json.age", resumo: "resumo.json" };
const CABECALHO_AGE = "age-encryption.org/v1\n";
// Destinatário age (bech32): `age1` + 58 caracteres do alfabeto bech32 (chave
// X25519 clássica). O age 1.4 gera por padrão uma chave pós-quântica
// (`age1pq1...`), que o age do Ubuntu usado no job (1.1) não sabe cifrar: o
// roteiro manda gerar com `age-keygen -pq=false`.
const DESTINATARIO_AGE = /^age1[02-9ac-hj-np-z]{58}$/;
const ENDPOINT_B2 = /^https:\/\/s3\.([a-z]{2}-[a-z]+-\d{3})\.backblazeb2\.com$/;
const BUCKET = /^[a-z0-9][a-z0-9-]{4,48}[a-z0-9]$/;
const SHA_DE_COMMIT = /^[0-9a-f]{40}$/;
// Nenhuma chamada HTTP fica pendurada até o timeout do job.
const LIMITE_HTTP_MS = 120_000;
const TENTATIVAS_DE_CONFERENCIA = 3;
const ESPERA_ENTRE_TENTATIVAS_MS = 5_000;
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);
// URL de ping do Healthchecks.io, só pelo UUID do check (nunca slug ou chave).
const PING_HEALTHCHECKS = /^https:\/\/hc-ping\.com\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// Corpo de um sinal: só códigos (maiúsculas, dígitos, _ e -), nunca texto livre.
const CODIGO_DE_SINAL = /^[A-Z][A-Z0-9_-]{1,79}$/;

const obrigatorio = (env, nome) => {
  const valor = (env[nome] ?? "").trim();
  if (!valor) parar(`ERR_VARIAVEL_AUSENTE_${nome}`);
  return valor;
};

/**
 * Banco PostgreSQL só em 127.0.0.1 (o descartável do runner, ou o do ensaio),
 * com `sslmode=verify-full` e a CA do arquivo indicado. O certificado do
 * descartável é emitido para `localhost`.
 */
export function conferirLoopback(bruta, caArquivo, codigo) {
  let url;
  try {
    url = new URL(bruta.trim());
  } catch {
    parar(`${codigo}_URL_INVALIDA`);
  }
  if (!["postgres:", "postgresql:"].includes(url.protocol)) parar(`${codigo}_URL_INVALIDA`);
  if (!LOOPBACK.has(url.hostname.toLowerCase())) parar(`${codigo}_FORA_DO_LOOPBACK`);
  if ((url.searchParams.get("sslmode") ?? "").toLowerCase() !== "verify-full") parar(`${codigo}_SEM_VERIFY_FULL`);
  if (!url.username || !url.password) parar(`${codigo}_SEM_CREDENCIAL`);
  if (!caArquivo || !existsSync(caArquivo)) parar(`${codigo}_SEM_CA`);
  return {
    host: "127.0.0.1",
    servidorTls: "localhost",
    port: Number(url.port || 5432),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: decodeURIComponent(url.pathname.replace(/^\//, "")) || "postgres",
    channelBinding: false,
    ca: readFileSync(caArquivo, "utf8"),
    caArquivo,
  };
}

/** Destino da recuperação: qualquer servidor com TLS verificado, sem pooler. */
export function destinoDaRecuperacao(bruta, caArquivo) {
  let url;
  try {
    url = new URL((bruta ?? "").trim());
  } catch {
    parar("ERR_RECUPERACAO_URL_INVALIDA");
  }
  if (["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) return conferirLoopback(bruta, caArquivo, "ERR_RECUPERACAO");
  if (!["postgres:", "postgresql:"].includes(url.protocol)) parar("ERR_RECUPERACAO_URL_INVALIDA");
  if (url.hostname.includes("-pooler")) parar("ERR_POOLER");
  if (!url.username || !url.password) parar("ERR_RECUPERACAO_SEM_CREDENCIAL");
  const database = decodeURIComponent(url.pathname.replace(/^\//, ""));
  if (!database) parar("ERR_RECUPERACAO_SEM_BANCO");
  return {
    host: url.hostname,
    servidorTls: url.hostname,
    port: Number(url.port || 5432),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database,
    channelBinding: url.searchParams.get("channel_binding") === "require",
    ...(caArquivo ? { ca: readFileSync(caArquivo, "utf8"), caArquivo } : {}),
  };
}

function conferirArmazenamento(env, modo) {
  const endpoint = obrigatorio(env, "B2_ENDPOINT").replace(/\/+$/, "");
  let regiao;
  if (modo === "piloto") {
    const achado = ENDPOINT_B2.exec(endpoint);
    if (!achado) parar("ERR_ENDPOINT_B2_INESPERADO");
    regiao = achado[1];
  } else {
    let url;
    try {
      url = new URL(endpoint);
    } catch {
      parar("ERR_ENDPOINT_B2_INESPERADO");
    }
    if (url.protocol !== "http:" || !LOOPBACK.has(url.hostname)) parar("ERR_ENSAIO_ARMAZENAMENTO_FORA_DO_LOOPBACK");
    regiao = "us-west-004";
  }
  const bucket = obrigatorio(env, "B2_BUCKET");
  if (!BUCKET.test(bucket)) parar("ERR_BUCKET_INVALIDO");
  return { endpoint, regiao, bucket, chaveId: obrigatorio(env, "B2_KEY_ID"), chaveSecreta: obrigatorio(env, "B2_APP_KEY") };
}

/**
 * URL de ping de um check do Healthchecks.io. No piloto, só
 * `https://hc-ping.com/<uuid>`; no ensaio, só um simulador em 127.0.0.1.
 * Exportada para a conferência mensal, que usa o terceiro check.
 */
export function conferirMonitor(bruta, modo, nome = "MONITOR") {
  let url;
  try {
    url = new URL(String(bruta ?? "").trim());
  } catch {
    parar(`ERR_${nome}_URL_INVALIDA`);
  }
  if (url.search || url.hash || url.username || url.password) parar(`ERR_${nome}_URL_INVALIDA`);
  const limpa = url.toString().replace(/\/+$/, "");
  if (modo === "piloto") {
    if (!PING_HEALTHCHECKS.test(limpa)) parar(`ERR_${nome}_URL_INESPERADA`);
  } else if (url.protocol !== "http:" || !LOOPBACK.has(url.hostname)) {
    parar(`ERR_ENSAIO_${nome}_FORA_DO_LOOPBACK`);
  }
  return limpa;
}

/**
 * Lê e confere toda a configuração antes de qualquer rede. Modo `piloto` só
 * no repositório privado de operação, dentro do GitHub Actions, com o papel
 * `agenda_backup` no endpoint do piloto. Modo `ensaio` (CI público e testes)
 * só com destinos em 127.0.0.1: nunca alcança Neon, B2 nem Healthchecks.
 */
export function lerConfiguracao(env) {
  for (const valor of Object.values(env)) {
    if (typeof valor === "string" && valor.toUpperCase().includes("AGE-SECRET-KEY-")) parar("ERR_CHAVE_PRIVADA_NO_AMBIENTE");
  }
  const modo = obrigatorio(env, "BACKUP_MODO");
  if (!["piloto", "ensaio"].includes(modo)) parar("ERR_MODO_INVALIDO");

  let origem;
  if (modo === "piloto") {
    if (env.GITHUB_ACTIONS !== "true") parar("ERR_PILOTO_FORA_DO_GITHUB_ACTIONS");
    if (env.GITHUB_REPOSITORY === REPOSITORIO_PUBLICO) parar("ERR_REPOSITORIO_PUBLICO");
    if (env.GITHUB_REPOSITORY !== REPOSITORIO_DE_OPERACAO) parar("ERR_REPOSITORIO_INESPERADO");
    obrigatorio(env, "GITHUB_TOKEN");
    const endpointPiloto = obrigatorio(env, "PILOT_ENDPOINT_ID");
    const endpointProibido = obrigatorio(env, "PRODUCTION_ENDPOINT_ID");
    if (!FORMATO_ENDPOINT_ID.test(endpointPiloto) || !FORMATO_ENDPOINT_ID.test(endpointProibido)) parar("ERR_ENDPOINT_ID_INVALIDO");
    if (endpointPiloto === endpointProibido) parar("ERR_ENDPOINT_ID_INVALIDO");
    origem = conferirDestino(obrigatorio(env, "PILOTO_BACKUP_URL"), { endpointPiloto, endpointProibido });
    if (origem.user !== PAPEL_DE_BACKUP) parar("ERR_PAPEL_DIFERENTE_DE_AGENDA_BACKUP");
  } else {
    origem = conferirLoopback(obrigatorio(env, "PILOTO_BACKUP_URL"), env.BACKUP_ORIGEM_CA, "ERR_ENSAIO_ORIGEM");
  }

  const restauracao = conferirLoopback(obrigatorio(env, "RESTAURACAO_URL"), env.RESTAURACAO_CA, "ERR_RESTAURACAO");
  const destinatario = obrigatorio(env, "AGE_RECIPIENT");
  if (destinatario.startsWith("age1pq1")) parar("ERR_DESTINATARIO_AGE_POS_QUANTICO");
  if (!DESTINATARIO_AGE.test(destinatario)) parar("ERR_DESTINATARIO_AGE_INVALIDO");
  const commit = obrigatorio(env, "BACKUP_CODIGO_SHA");
  if (!SHA_DE_COMMIT.test(commit)) parar("ERR_SHA_DO_CODIGO_INVALIDO");
  const pastaTemporaria = env.BACKUP_PASTA_TEMP || env.RUNNER_TEMP || "";
  if (!pastaTemporaria || !existsSync(pastaTemporaria)) parar("ERR_PASTA_TEMPORARIA_AUSENTE");
  if (!pastaForaDoRepositorio(pastaTemporaria)) parar("ERR_PASTA_TEMPORARIA_DENTRO_DO_REPOSITORIO");
  const pgBin = obrigatorio(env, "PG_BIN");
  const teste = (env.BACKUP_TESTE ?? "").trim();
  if (!["", "falha"].includes(teste)) parar("ERR_TESTE_INVALIDO");
  if (env.SENTRY_CRON_URL) parar("ERR_SENTRY_CRON_URL_SUBSTITUIDA_POR_HC_PING");
  const binario = (pasta, nome) => path.join(pasta, process.platform === "win32" ? `${nome}.exe` : nome);

  return {
    modo,
    repositorio: env.GITHUB_REPOSITORY ?? "",
    apiDoGitHub: env.GITHUB_API_URL || "https://api.github.com",
    tokenDoGitHub: env.GITHUB_TOKEN ?? "",
    // Reexecução do mesmo run (re-run no GitHub) ganha pasta própria.
    execucao: env.GITHUB_RUN_ID ? `${env.GITHUB_RUN_ID}-${env.GITHUB_RUN_ATTEMPT || "1"}` : randomBytes(4).toString("hex"),
    origem,
    restauracao,
    armazenamento: conferirArmazenamento(env, modo),
    monitores: {
      backup: conferirMonitor(obrigatorio(env, "HC_PING_BACKUP"), modo, "HC_PING_BACKUP"),
      avisos: conferirMonitor(obrigatorio(env, "HC_PING_AVISOS"), modo, "HC_PING_AVISOS"),
    },
    // Validada na execução, com o relógio (backup-consumo.mjs, pausaAtiva).
    pausaAte: (env.BACKUP_PAUSA_ATE ?? "").trim(),
    teste,
    destinatario,
    commit,
    pastaTemporaria,
    binarios: {
      pgDump: binario(pgBin, "pg_dump"),
      pgRestore: binario(pgBin, "pg_restore"),
      age: obrigatorio(env, "AGE_BIN"),
    },
  };
}

/** Segredos da configuração, para tirar de qualquer detalhe de erro. */
export function segredosDa(config) {
  return [
    config.origem.password,
    config.origem.url,
    config.origem.host,
    config.restauracao.password,
    config.armazenamento.chaveSecreta,
    config.armazenamento.chaveId,
    config.monitores.backup,
    config.monitores.avisos,
    ...Object.values(config.monitores).map((u) => u.split("/").at(-1)),
    config.tokenDoGitHub,
  ].filter((s) => typeof s === "string" && s.length >= 4);
}

/** Corta e tira do texto cada segredo (inteiro e codificado em URL). */
export function limparDetalhe(texto, segredos, limite = 400) {
  let limpo = String(texto ?? "");
  for (const s of segredos) {
    for (const forma of new Set([s, encodeURIComponent(s)])) limpo = limpo.split(forma).join("[omitido]");
  }
  limpo = limpo.replace(/postgres(?:ql)?:\/\/\S+/gi, "[url omitida]");
  return limpo.slice(0, limite);
}

/**
 * Segunda trava do modo piloto, além do `if` do workflow: a API do GitHub
 * precisa dizer que o repositório em execução é o de operação e é privado.
 */
export async function conferirRepositorioPrivado(config, buscar = fetch) {
  const resposta = await buscar(`${config.apiDoGitHub}/repos/${config.repositorio}`, {
    headers: { Authorization: `Bearer ${config.tokenDoGitHub}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
    signal: AbortSignal.timeout(LIMITE_HTTP_MS),
  }).catch(() => parar("ERR_VISIBILIDADE_NAO_CONFERIDA"));
  if (!resposta.ok) parar("ERR_VISIBILIDADE_NAO_CONFERIDA");
  const repo = await resposta.json().catch(() => ({}));
  if (repo.full_name !== REPOSITORIO_DE_OPERACAO) parar("ERR_REPOSITORIO_INESPERADO");
  if (repo.private !== true || repo.visibility !== "private") parar("ERR_REPOSITORIO_NAO_PRIVADO");
}

/**
 * Lê o que o papel conectado pode fazer no banco, pelos privilégios EFETIVOS
 * (herdados de outros papéis e de PUBLIC, inclusive por coluna), em todos os
 * schemas que não são do sistema. Não depende do nome do papel nem de
 * `default_transaction_read_only`.
 */
export async function lerEstadoDoPapel(client) {
  const [linha] = (
    await client.query(`
      WITH proprios AS (
        SELECT oid, nspowner FROM pg_namespace WHERE nspname <> 'information_schema' AND nspname NOT LIKE 'pg\\_%'
      )
      SELECT r.rolsuper AS superusuario, r.rolcreaterole AS "criaPapel", r.rolcreatedb AS "criaBanco",
             r.rolreplication AS replicacao, r.rolbypassrls AS "ignoraRls",
             has_database_privilege(current_database(), 'CREATE') AS "criaNoBanco",
             (SELECT count(*)::int FROM proprios WHERE has_schema_privilege(oid, 'CREATE')) AS "schemasComCriacao",
             (SELECT count(*)::int FROM proprios WHERE pg_has_role(current_user, nspowner, 'MEMBER'))
               + (SELECT count(*)::int FROM pg_class c JOIN proprios n ON n.oid = c.relnamespace
                   WHERE pg_has_role(current_user, c.relowner, 'MEMBER'))
               + (SELECT count(*)::int FROM pg_proc p JOIN proprios n ON n.oid = p.pronamespace
                   WHERE pg_has_role(current_user, p.proowner, 'MEMBER')) AS "donoDeObjetos",
             (SELECT count(*)::int FROM pg_roles g
               WHERE g.rolname <> current_user AND pg_has_role(current_user, g.oid, 'MEMBER')
                 AND g.rolname NOT IN ('pg_read_all_data', 'pg_read_all_settings', 'pg_read_all_stats', 'pg_stat_scan_tables', 'pg_monitor')) AS "membroDePapeis",
             (SELECT count(*)::int FROM pg_class c JOIN proprios n ON n.oid = c.relnamespace
               WHERE c.relkind IN ('r','p','v','f')
                 AND (has_table_privilege(c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER')
                   OR has_any_column_privilege(c.oid, 'INSERT,UPDATE'))) AS "tabelasComEscrita",
             (SELECT count(*)::int FROM pg_class c JOIN proprios n ON n.oid = c.relnamespace
               WHERE c.relkind = 'S' AND CASE WHEN c.relkind = 'S' THEN has_sequence_privilege(c.oid, 'USAGE,UPDATE') ELSE false END) AS "sequenciasComEscrita",
             (SELECT count(*)::int FROM pg_proc p JOIN proprios n ON n.oid = p.pronamespace
               WHERE p.prosecdef AND has_function_privilege(p.oid, 'EXECUTE')) AS "funcoesSecurityDefiner",
             (SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
               WHERE n.nspname = 'public' AND c.relkind IN ('r','p') AND NOT has_table_privilege(c.oid, 'SELECT')) AS "tabelasSemLeitura",
             (SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
               WHERE n.nspname = 'public' AND c.relkind = 'S' AND NOT has_table_privilege(c.oid, 'SELECT')) AS "sequenciasSemLeitura"
        FROM pg_roles r WHERE r.rolname = current_user`)
  ).rows;
  return linha;
}

/** Códigos do que impede o papel de ser tratado como somente leitura. */
export function avaliarPapelSomenteLeitura(estado) {
  const falhas = [];
  if (!estado) return ["ERR_PAPEL_NAO_ENCONTRADO"];
  if (estado.superusuario) falhas.push("ERR_PAPEL_SUPERUSUARIO");
  if (estado.criaPapel || estado.criaBanco || estado.replicacao || estado.ignoraRls) falhas.push("ERR_PAPEL_COM_ATRIBUTO_DE_ADMINISTRACAO");
  if (estado.criaNoBanco || estado.schemasComCriacao > 0) falhas.push("ERR_PAPEL_PODE_CRIAR_OBJETOS");
  if (estado.donoDeObjetos > 0) falhas.push("ERR_PAPEL_DONO_DE_OBJETOS");
  // Membro de outro papel pode fazer SET ROLE, mesmo sem herdar privilégios.
  if (estado.membroDePapeis > 0) falhas.push("ERR_PAPEL_MEMBRO_DE_OUTRO_PAPEL");
  if (estado.tabelasComEscrita > 0 || estado.sequenciasComEscrita > 0) falhas.push("ERR_PAPEL_PODE_ESCREVER");
  if (estado.funcoesSecurityDefiner > 0) falhas.push("ERR_PAPEL_EXECUTA_FUNCAO_SECURITY_DEFINER");
  if (estado.tabelasSemLeitura > 0 || estado.sequenciasSemLeitura > 0) falhas.push("ERR_PAPEL_NAO_LE_TUDO");
  return falhas;
}

/** Prefixo dos mensais de um mês (UTC), para saber se ele já tem um. */
export const prefixoMensal = (agora) => `piloto/mensal/${agora.toISOString().slice(0, 7).replace("-", "/")}/`;

/**
 * Onde o backup fica e até quando é imutável. O primeiro backup completo de
 * cada mês (UTC) é o mensal, guardado 13 meses e 1 dia: normalmente o do dia
 * 1, mas, se ele falhar, o do primeiro dia que der certo. Os outros, 35 dias.
 * `mensalDoMesExiste` vem da listagem do B2 (`resumo.json` em
 * `prefixoMensal`).
 */
export function planoDoObjeto(agora, execucao, { mensalDoMesExiste = false } = {}) {
  const iso = agora.toISOString();
  const [dia, hora] = [iso.slice(0, 10), iso.slice(11, 19).replaceAll(":", "")];
  const mensal = !mensalDoMesExiste;
  // Date.UTC normaliza o estouro (31 + 1 em fevereiro vira março): nunca
  // menos de 13 meses e 1 dia.
  const retencaoAte = mensal
    ? new Date(
        Date.UTC(
          agora.getUTCFullYear(),
          agora.getUTCMonth() + RETENCAO_MENSAL_MESES,
          agora.getUTCDate() + 1,
          agora.getUTCHours(),
          agora.getUTCMinutes(),
          agora.getUTCSeconds(),
          agora.getUTCMilliseconds(),
        ),
      )
    : new Date(agora.getTime() + RETENCAO_DIARIA_DIAS * 86_400_000);
  const tipo = mensal ? "mensal" : "diario";
  return { tipo, prefixo: `piloto/${tipo}/${dia.replaceAll("-", "/")}/${hora}Z-${execucao}/`, retencaoAte };
}

// ---------- S3 do B2 (assinatura AWS SigV4, sem SDK) ----------

const sha256Hex = (dado) => createHash("sha256").update(dado).digest("hex");
const hmac = (chave, texto) => createHmac("sha256", chave).update(texto, "utf8").digest();
const rfc3986 = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
export const HASH_VAZIO = sha256Hex("");

/**
 * Assina uma requisição com AWS Signature Version 4 (o B2 aceita no endpoint
 * S3). `url` já com o caminho codificado. Devolve os cabeçalhos a enviar.
 */
export function assinarS3({ metodo, url, cabecalhos = {}, hashDoCorpo, chaveId, chaveSecreta, regiao, servico = "s3", agora }) {
  const u = new URL(url);
  const amzData = agora.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const data = amzData.slice(0, 8);
  const todos = {};
  for (const [nome, valor] of Object.entries(cabecalhos)) todos[nome.toLowerCase()] = String(valor).trim().replace(/\s+/g, " ");
  todos.host = u.host;
  todos["x-amz-date"] = amzData;
  const nomes = Object.keys(todos).sort();
  const consulta = [...u.searchParams.entries()]
    .map(([k, v]) => [rfc3986(k), rfc3986(v)])
    .sort(([a, x], [b, y]) => (a === b ? (x < y ? -1 : 1) : a < b ? -1 : 1))
    .map(([k, v]) => `${k}=${v}`)
    .join("&");
  const assinados = nomes.join(";");
  const canonica = [metodo, u.pathname, consulta, nomes.map((n) => `${n}:${todos[n]}\n`).join(""), assinados, hashDoCorpo].join("\n");
  const escopo = `${data}/${regiao}/${servico}/aws4_request`;
  const aAssinar = ["AWS4-HMAC-SHA256", amzData, escopo, sha256Hex(canonica)].join("\n");
  const chave = hmac(hmac(hmac(hmac(`AWS4${chaveSecreta}`, data), regiao), servico), "aws4_request");
  const assinatura = createHmac("sha256", chave).update(aAssinar, "utf8").digest("hex");
  return { ...todos, authorization: `AWS4-HMAC-SHA256 Credential=${chaveId}/${escopo}, SignedHeaders=${assinados}, Signature=${assinatura}` };
}

export function clienteS3({ endpoint, regiao, bucket, chaveId, chaveSecreta }, { buscar = fetch, agora = () => new Date() } = {}) {
  const urlDe = (chave, consulta = {}) => {
    const base = chave === null ? `${endpoint}/${rfc3986(bucket)}` : `${endpoint}/${rfc3986(bucket)}/${chave.split("/").map(rfc3986).join("/")}`;
    const partes = Object.entries(consulta).map(([k, v]) => `${rfc3986(k)}=${rfc3986(v)}`);
    return partes.length ? `${base}?${partes.join("&")}` : base;
  };
  const pedir = async (metodo, chave, { corpo, cabecalhos = {}, consulta } = {}) => {
    const hashDoCorpo = corpo ? sha256Hex(corpo) : HASH_VAZIO;
    const url = urlDe(chave, consulta);
    const assinados = assinarS3({
      metodo,
      url,
      cabecalhos: { ...cabecalhos, "x-amz-content-sha256": hashDoCorpo },
      hashDoCorpo,
      chaveId,
      chaveSecreta,
      regiao,
      agora: agora(),
    });
    delete assinados.host;
    return buscar(url, { method: metodo, headers: assinados, body: corpo, signal: AbortSignal.timeout(LIMITE_HTTP_MS) });
  };
  return {
    /** Grava com retenção COMPLIANCE até `retencaoAte` e o sha256 em metadado. */
    async enviar(chave, corpo, { retencaoAte, tipo = "application/octet-stream" }) {
      const resposta = await pedir("PUT", chave, {
        corpo,
        cabecalhos: {
          "content-type": tipo,
          "content-md5": createHash("md5").update(corpo).digest("base64"),
          "x-amz-meta-sha256": sha256Hex(corpo),
          "x-amz-object-lock-mode": "COMPLIANCE",
          "x-amz-object-lock-retain-until-date": retencaoAte.toISOString(),
        },
      });
      // Com Object Lock, o bucket é versionado: a versão gravada identifica
      // este envio, e as conferências seguintes pedem exatamente ela.
      return { status: resposta.status, ok: resposta.ok, versao: resposta.headers.get("x-amz-version-id") };
    },
    /** HEAD de uma versão (ou da atual, sem `versao`). */
    async conferir(chave, versao) {
      const resposta = await pedir("HEAD", chave, { consulta: versao ? { versionId: versao } : undefined });
      return { status: resposta.status, cabecalhos: Object.fromEntries(resposta.headers.entries()) };
    },
    async baixar(chave, versao) {
      const resposta = await pedir("GET", chave, { consulta: versao ? { versionId: versao } : undefined });
      return { status: resposta.status, corpo: resposta.ok ? Buffer.from(await resposta.arrayBuffer()) : null };
    },
    /** Chaves com o prefixo (ListObjectsV2, até 1000: um mês tem poucas). */
    async listar(prefixo) {
      const resposta = await pedir("GET", null, { consulta: { "list-type": "2", prefix: prefixo } });
      if (!resposta.ok) return { status: resposta.status, chaves: null };
      const xml = await resposta.text();
      return { status: resposta.status, chaves: [...xml.matchAll(/<Key>([^<]*)<\/Key>/g)].map((m) => textoXml(m[1])) };
    },
    /**
     * TODAS as versões com o prefixo (ListObjectVersions, paginado): atuais,
     * antigas e escondidas. Marcadores de exclusão só são contados. Para o
     * controle do armazenamento, que o B2 cobra por versão guardada.
     */
    async listarVersoes(prefixo) {
      const versoes = [];
      let marcadores = 0;
      let marca = null;
      for (let pagina = 0; pagina < LIMITE_DE_PAGINAS; pagina++) {
        const consulta = { versions: "", prefix: prefixo, ...(marca ? { "key-marker": marca.chave, "version-id-marker": marca.versao } : {}) };
        const resposta = await pedir("GET", null, { consulta });
        if (!resposta.ok) return { status: resposta.status, versoes: null, marcadores };
        const xml = await resposta.text();
        for (const [, bloco] of xml.matchAll(/<Version>([\s\S]*?)<\/Version>/g)) {
          const campo = (nome) => textoXml(new RegExp(`<${nome}>([^<]*)</${nome}>`).exec(bloco)?.[1] ?? "");
          versoes.push({ chave: campo("Key"), versao: campo("VersionId"), tamanho: Number(campo("Size")), ultimaModificacao: campo("LastModified"), atual: campo("IsLatest") === "true" });
        }
        marcadores += [...xml.matchAll(/<DeleteMarker>/g)].length;
        if (!/<IsTruncated>true<\/IsTruncated>/.test(xml)) return { status: resposta.status, versoes, marcadores };
        const proxima = { chave: textoXml(/<NextKeyMarker>([^<]*)<\/NextKeyMarker>/.exec(xml)?.[1] ?? ""), versao: textoXml(/<NextVersionIdMarker>([^<]*)<\/NextVersionIdMarker>/.exec(xml)?.[1] ?? "") };
        if (!proxima.chave) return { status: "paginacao", versoes: null, marcadores };
        marca = proxima;
      }
      return { status: "paginacao", versoes: null, marcadores };
    },
  };
}

// Mil versões por página: 20 páginas cobrem anos de backups com folga.
const LIMITE_DE_PAGINAS = 20;
const textoXml = (s) => s.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&quot;", '"').replaceAll("&apos;", "'").replaceAll("&amp;", "&");

/**
 * Confere o HEAD do objeto enviado contra o arquivo local e a retenção
 * pedida. Com `versao`, exige que o HEAD seja dessa versão.
 */
export function conferirObjetoEnviado({ status, cabecalhos }, { bytes, sha256, retencaoAte, versao }) {
  if (status !== 200) return ["ERR_OBJETO_NAO_ENCONTRADO_APOS_ENVIO"];
  const falhas = [];
  if (versao && cabecalhos["x-amz-version-id"] !== versao) falhas.push("ERR_OBJETO_VERSAO_DIFERENTE");
  if (Number(cabecalhos["content-length"]) !== bytes) falhas.push("ERR_OBJETO_TAMANHO_DIFERENTE");
  if (cabecalhos["x-amz-meta-sha256"] !== sha256) falhas.push("ERR_OBJETO_SHA256_DIFERENTE");
  if ((cabecalhos["x-amz-object-lock-mode"] ?? "").toUpperCase() !== "COMPLIANCE") falhas.push("ERR_OBJETO_SEM_RETENCAO_COMPLIANCE");
  const ate = Date.parse(cabecalhos["x-amz-object-lock-retain-until-date"] ?? "");
  // O B2 pode arredondar a data; aceita até 1 min a menos.
  if (!Number.isFinite(ate) || ate < retencaoAte.getTime() - 60_000) falhas.push("ERR_OBJETO_RETENCAO_MENOR_QUE_A_PEDIDA");
  return falhas;
}

// ---------- processos, monitor e restauração ----------

/** Executa sem shell; devolve código, stdout e stderr (cortados). */
export function executar(executavel, args, env = {}) {
  return new Promise((resolve, reject) => {
    const filho = spawn(executavel, args, {
      env: { SystemRoot: process.env.SystemRoot, ...env },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    filho.stdout.on("data", (d) => (stdout = (stdout + d).slice(0, 65_536)));
    filho.stderr.on("data", (d) => (stderr = (stderr + d).slice(0, 65_536)));
    filho.on("error", reject);
    filho.on("close", (codigo) => resolve({ codigo, stdout, stderr }));
  });
}

/** Versão maior de `pg_dump --version` / `pg_restore --version`. */
export function versaoMaior(saida) {
  const achado = /\(PostgreSQL\)\s+(\d+)/.exec(saida ?? "");
  return achado ? Number(achado[1]) : null;
}

/**
 * Sinal a um check do Healthchecks.io: `start` (`/start`), `ok` (a própria
 * URL) ou `fail` (`/fail`). O corpo leva só códigos de uma lista fechada de
 * formato (`CODIGO_DE_SINAL`): nunca URL, dado, nome de tabela ou texto
 * livre; código fora do formato não vai. Nunca lança.
 */
export async function sinalizarMonitor(url, sinal, { buscar = fetch, codigos = [] } = {}) {
  if (!["start", "ok", "fail"].includes(sinal)) throw new Error(`sinal inválido: ${sinal}`);
  const alvo = sinal === "ok" ? url : `${url}/${sinal}`;
  const corpo = codigos.filter((c) => CODIGO_DE_SINAL.test(c)).join(" ");
  try {
    const resposta = await buscar(alvo, {
      method: "POST",
      ...(corpo ? { headers: { "content-type": "text/plain" }, body: Buffer.from(corpo) } : {}),
      signal: AbortSignal.timeout(30_000),
    });
    return resposta.ok;
  } catch {
    return false;
  }
}

const ident = (nome) => `"${nome.replaceAll('"', '""')}"`;

/**
 * Restaura `dump` no banco `nomeDoBanco` de `servidor` e compara a fotografia
 * com a esperada. Com `criarBanco`, cria o banco antes e o apaga depois (o
 * descartável do job); sem, exige o banco existente com `public` vazio (a
 * recuperação de emergência).
 */
export async function restaurarEConferir({ dump, servidor, nomeDoBanco, esperado, pgRestore, criarBanco, executarProcesso = executar, log, segredos = [], aposRestaurar }) {
  const admin = { ...servidor, database: criarBanco ? servidor.database : nomeDoBanco };
  const destino = { ...servidor, database: nomeDoBanco };
  if (criarBanco) {
    const c = await conectar(admin, { aplicacao: APLICACAO, log });
    try {
      await c.query(`CREATE DATABASE ${ident(nomeDoBanco)} TEMPLATE template0 ENCODING 'UTF8'`);
    } finally {
      await encerrar(c);
    }
  } else {
    const c = await conectar(destino, { aplicacao: APLICACAO, log });
    try {
      const [{ n }] = (await c.query("SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace s ON s.oid = c.relnamespace WHERE s.nspname = 'public'")).rows;
      if (n > 0) parar("ERR_BANCO_DE_DESTINO_NAO_ESTA_VAZIO");
    } finally {
      await encerrar(c);
    }
  }
  try {
    const caArquivo = servidor.caArquivo;
    const { codigo, stderr } = await executarProcesso(
      pgRestore,
      ["-d", nomeDoBanco, "--no-owner", "--no-privileges", "--exit-on-error", "--single-transaction", dump],
      {
        PGHOST: servidor.servidorTls,
        ...(servidor.host !== servidor.servidorTls ? { PGHOSTADDR: servidor.host } : {}),
        PGPORT: String(servidor.port),
        PGUSER: servidor.user,
        PGPASSWORD: servidor.password,
        PGSSLMODE: "verify-full",
        PGSSLROOTCERT: caArquivo,
        PGAPPNAME: APLICACAO,
      },
    );
    if (codigo !== 0) {
      log(`DETALHE: pg_restore saiu com ${codigo}: ${limparDetalhe(stderr, segredos)}`);
      parar("ERR_PG_RESTORE");
    }
    if (aposRestaurar) await aposRestaurar(destino);
    const leitor = await conectar(destino, { aplicacao: APLICACAO, log });
    let restaurado;
    try {
      await leitor.query("BEGIN TRANSACTION READ ONLY");
      restaurado = await fotografar(leitor);
      await leitor.query("ROLLBACK");
    } finally {
      await encerrar(leitor);
    }
    const igual = compararFotografias(esperado, restaurado);
    log(`RESTAURACAO_TABELAS: ${Object.keys(restaurado.contagens).length}`);
    log(`RESTAURACAO_IGUAL: ${igual.iguais}`);
    if (!igual.iguais) {
      // Só quantas divergem: nome de tabela não vai para o log.
      log(`DIVERGENCIAS: contagem=${igual.contagensDiferentes.length} md5=${igual.somasDiferentes.length} ausentes=${igual.ausentes.length} sobrando=${igual.sobrando.length}`);
      parar("ERR_RESTAURACAO_DIFERENTE_DO_SNAPSHOT");
    }
    return { tabelas: Object.keys(restaurado.contagens).length };
  } finally {
    if (criarBanco) {
      const c = await conectar(admin, { aplicacao: APLICACAO, log }).catch(() => null);
      if (c) {
        await c.query(`DROP DATABASE IF EXISTS ${ident(nomeDoBanco)} WITH (FORCE)`).catch(() => {});
        await encerrar(c);
      }
    }
  }
}

async function exigirProcesso(executarProcesso, executavel, args, env, codigo, segredos, log) {
  let resultado;
  try {
    resultado = await executarProcesso(executavel, args, env);
  } catch (erro) {
    log(`DETALHE: ${path.basename(executavel)} não iniciou: ${limparDetalhe(erro?.code ?? erro?.message, segredos)}`);
    parar(codigo);
  }
  if (resultado.codigo !== 0) {
    log(`DETALHE: ${path.basename(executavel)} saiu com ${resultado.codigo}: ${limparDetalhe(resultado.stderr, segredos)}`);
    parar(codigo);
  }
  return resultado;
}

async function criptografar(config, deps, entrada, saida, segredos) {
  await exigirProcesso(deps.executarProcesso, config.binarios.age, ["-r", config.destinatario, "-o", saida, entrada], {}, "ERR_CRIPTOGRAFIA", segredos, deps.log);
  if (!existsSync(saida)) parar("ERR_CRIPTOGRAFIA_SEM_ARQUIVO");
  const conteudo = readFileSync(saida);
  if (!conteudo.subarray(0, CABECALHO_AGE.length).equals(Buffer.from(CABECALHO_AGE))) parar("ERR_CRIPTOGRAFIA_FORMATO_INESPERADO");
  if (conteudo.length <= statSync(entrada).size) parar("ERR_CRIPTOGRAFIA_FORMATO_INESPERADO");
  // O texto claro não pode aparecer no arquivo cifrado (age que só copiou).
  const amostra = readFileSync(entrada).subarray(0, 64);
  if (amostra.length >= 16 && conteudo.includes(amostra)) parar("ERR_CRIPTOGRAFIA_FORMATO_INESPERADO");
  return { bytes: conteudo.length, sha256: sha256Hex(conteudo), conteudo };
}

/**
 * Uma execução completa. `deps` existe para os testes trocarem processos e
 * rede (falhas simuladas); em produção, só os padrões. Devolve o resumo
 * gravado, `monitoramento` ("ok" ou "falhou") e os `avisos`; lança se o
 * backup não foi concluído (ou, com ERR_RESUMO_INCERTO, se não dá para
 * saber), e também na pausa (BACKUP_PAUSADO) e no teste de falha
 * (TESTE_DE_FALHA), que existem para dar alerta.
 */
export async function executarBackup(config, deps = {}) {
  const d = {
    executarProcesso: executar,
    buscar: fetch,
    agora: () => new Date(),
    log: (linha) => console.log(linha),
    aoExportarSnapshot: async () => {},
    aposRestaurar: undefined,
    esperar: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    ...deps,
  };
  const log = d.log;
  const segredos = segredosDa(config);
  const inicio = d.agora();
  const s3 = clienteS3(config.armazenamento, { buscar: d.buscar, agora: d.agora });
  const sinal = (check, qual, codigos) => sinalizarMonitor(config.monitores[check], qual, { buscar: d.buscar, codigos });

  // 0a. Teste de falha (ativação): só o caminho do alerta. Não toca o Neon
  // nem o B2 e não conta consumo.
  if (config.teste === "falha") {
    await sinal("backup", "start");
    log(`MONITOR: /fail ${(await sinal("backup", "fail", ["TESTE_DE_FALHA"])) ? "aceito" : "NAO confirmado"}`);
    parar("TESTE_DE_FALHA");
  }

  // Consumo e armazenamento. Nunca lança: um problema aqui vira aviso, não
  // falha do backup. Roda ANTES do registro de consumo desta execução, que
  // entra somado (`bytesDestaExecucao`).
  const avaliarAvisos = async ({ estimativa, tocouNeon }) => {
    const avisos = [];
    let consumo = null;
    let armazenamento = null;
    let base = tocouNeon ? (estimativa !== null ? "estimada" : "presumida") : "sem-neon";
    let bytes = estimativa ?? (tocouNeon ? ESTIMATIVA_PRESUMIDA_PADRAO_BYTES : 0);
    try {
      const listagem = await s3.listar(prefixoDeConsumo(inicio)).catch(() => ({ chaves: null }));
      if (!listagem.chaves) {
        avisos.push("CONSUMO_NAO_AVALIADO");
      } else {
        const soma = somarConsumo(listagem.chaves);
        if (base === "presumida" && soma.ultimaEstimada !== null) bytes = soma.ultimaEstimada;
        consumo = {
          ...avaliarConsumo({
            agora: inicio,
            estimativaDestaExecucao: estimativa,
            porExecucao: estimativa ?? soma.ultimaEstimada ?? ESTIMATIVA_PRESUMIDA_PADRAO_BYTES,
            acumuladoMes: soma.total + bytes,
            baseDeCrescimento: estimativa !== null ? await baseDeCrescimento(s3, inicio) : null,
          }),
          execucoesNoMes: soma.execucoes + 1,
          base,
        };
        avisos.push(...consumo.avisos);
      }
    } catch {
      avisos.push("CONSUMO_NAO_AVALIADO");
    }
    try {
      const listagem = await s3.listarVersoes("piloto/").catch(() => ({ versoes: null }));
      if (!listagem.versoes) {
        avisos.push("ARMAZENAMENTO_NAO_AVALIADO");
      } else {
        armazenamento = avaliarArmazenamento(listagem, inicio);
        avisos.push(...armazenamento.avisos);
      }
    } catch {
      avisos.push("ARMAZENAMENTO_NAO_AVALIADO");
    }
    return { consumo, armazenamento, avisos, registro: { base, bytes } };
  };

  // Registro da execução em piloto/consumo/ (valor na chave), sob retenção
  // de 35 dias. Sem dado do banco.
  const registrarConsumo = async ({ base, bytes }, motivo) => {
    const chave = chaveDeConsumo(inicio, config.execucao, base, bytes);
    const corpo = Buffer.from(
      JSON.stringify({ formato: "agenda-cloud-backup-consumo/1", execucao: config.execucao, em: inicio.toISOString(), base, bytesEstimados: bytes, motivo, observacao: "estimativa da transferencia do Neon, nao medicao" }),
    );
    const envio = await s3
      .enviar(chave, corpo, { retencaoAte: new Date(inicio.getTime() + RETENCAO_DIARIA_DIAS * 86_400_000), tipo: "application/json" })
      .catch(() => ({ ok: false }));
    log(`CONSUMO_REGISTRADO: ${envio.ok ? `${base} ${bytes} bytes (estimativa)` : "nao"}`);
    return envio.ok;
  };

  // Fecha os avisos: sinal no check `backup-avisos` (falha com os códigos,
  // ou sucesso). Nunca lança.
  const sinalizarAvisos = async (avisos) => {
    const unicos = [...new Set(avisos)];
    log(`AVISOS: ${unicos.length ? unicos.join(",") : "nenhum"}`);
    const aceito = await sinal("avisos", unicos.length ? "fail" : "ok", unicos);
    if (!aceito) log("AVISO: sinal do check de avisos nao confirmado");
  };

  // 0b. Pausa explícita, decidida pelo responsável: falha no monitor (com
  // e-mail e lembretes enquanto durar), sem tocar o Neon.
  let pausa;
  try {
    pausa = pausaAtiva(config.pausaAte, inicio, parar);
  } catch (erro) {
    await sinal("backup", "start");
    await sinal("backup", "fail", [erro instanceof Parada ? erro.message : "ERR_PAUSA_INVALIDA"]);
    throw erro;
  }
  if (pausa) {
    await sinal("backup", "start");
    log(`MONITOR: /fail ${(await sinal("backup", "fail", [`BACKUP_PAUSADO_ATE_${pausa}`])) ? "aceito" : "NAO confirmado"}`);
    log(`PAUSA: backup pausado pelo responsavel ate ${pausa} (UTC, inclusive); o Neon nao foi acessado`);
    const aval = await avaliarAvisos({ estimativa: null, tocouNeon: false });
    if (!(await registrarConsumo(aval.registro, "pausa"))) aval.avisos.push("CONSUMO_NAO_REGISTRADO");
    await sinalizarAvisos(aval.avisos);
    parar("BACKUP_PAUSADO");
  }

  const duracoes = {};
  const etapa = async (nome, fn) => {
    const t0 = performance.now();
    try {
      return await fn();
    } finally {
      duracoes[nome] = Math.round(performance.now() - t0);
    }
  };
  let temp;
  // Verdadeiro só com o `resumo.json` gravado e conferido.
  let concluido = false;
  let tocouNeon = false;
  let estimativa = null;
  const clientes = new Set();

  if (!(await sinal("backup", "start"))) log("AVISO: sinal /start do monitor nao confirmado");
  try {
    if (config.modo === "piloto") await etapa("visibilidade", () => conferirRepositorioPrivado(config, d.buscar));
    log(`MODO: ${config.modo}`);
    temp = mkdtempSync(path.join(config.pastaTemporaria, "agenda-cloud-backup-"));
    const raizes = config.origem.caArquivo ?? path.join(temp, "raizes-tls-node.pem");
    if (!config.origem.caArquivo) writeFileSync(raizes, rootCertificates.join("\n"));

    const versoes = await etapa("versoes", async () => {
      const dump = await exigirProcesso(d.executarProcesso, config.binarios.pgDump, ["--version"], {}, "ERR_PG_DUMP_AUSENTE", segredos, log);
      const restore = await exigirProcesso(d.executarProcesso, config.binarios.pgRestore, ["--version"], {}, "ERR_PG_RESTORE_AUSENTE", segredos, log);
      const age = await exigirProcesso(d.executarProcesso, config.binarios.age, ["--version"], {}, "ERR_AGE_AUSENTE", segredos, log);
      return { pgDump: versaoMaior(dump.stdout), pgRestore: versaoMaior(restore.stdout), age: age.stdout.trim().slice(0, 40) };
    });

    // 1. Snapshot, fotografia e dump.
    const dump = path.join(temp, "piloto-neondb.dump");
    const capturado = await etapa("dump", async () => {
      tocouNeon = true;
      const leitor = await conectar(config.origem, { aplicacao: APLICACAO, log });
      clientes.add(leitor);
      try {
        const falhas = avaliarPapelSomenteLeitura(await lerEstadoDoPapel(leitor));
        if (falhas.length) {
          log(`PAPEL: ${falhas.join(",")}`);
          parar("ERR_PAPEL_NAO_E_SOMENTE_LEITURA");
        }
        log("PAPEL: somente leitura");
        await leitor.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
        const [{ snapshot }] = (await leitor.query("SELECT pg_export_snapshot() AS snapshot")).rows;
        await d.aoExportarSnapshot();
        const pontoDeRecuperacao = d.agora();
        const fotografia = await fotografar(leitor);
        const [{ versao, numero }] = (
          await leitor.query("SELECT current_setting('server_version') AS versao, current_setting('server_version_num')::int AS numero")
        ).rows;
        const servidorMaior = Math.floor(numero / 10_000);
        if (!versoes.pgDump || versoes.pgDump < servidorMaior) parar("ERR_PG_DUMP_MAIS_ANTIGO_QUE_O_SERVIDOR");
        if (!versoes.pgRestore || versoes.pgRestore < versoes.pgDump) parar("ERR_PG_RESTORE_MAIS_ANTIGO_QUE_O_PG_DUMP");
        const migrations = (await leitor.query("SELECT name FROM typeorm_migrations ORDER BY id")).rows.map((r) => r.name);
        log("DUMP: executando pg_dump -Fc ...");
        await exigirProcesso(
          d.executarProcesso,
          config.binarios.pgDump,
          ["-Fc", "--no-password", `--snapshot=${snapshot}`, "-f", dump],
          {
            PGHOST: config.origem.servidorTls,
            ...(config.origem.host !== config.origem.servidorTls ? { PGHOSTADDR: config.origem.host } : {}),
            PGPORT: String(config.origem.port),
            PGUSER: config.origem.user,
            PGPASSWORD: config.origem.password,
            PGDATABASE: config.origem.database,
            PGSSLMODE: "verify-full",
            PGSSLROOTCERT: raizes,
            PGCHANNELBINDING: config.origem.channelBinding ? "require" : "prefer",
            PGAPPNAME: APLICACAO,
          },
          "ERR_PG_DUMP",
          segredos,
          log,
        );
        await leitor.query("COMMIT");
        if (!existsSync(dump) || statSync(dump).size === 0) parar("ERR_DUMP_VAZIO");
        return { pontoDeRecuperacao, fotografia, servidor: versao, migrations };
      } finally {
        clientes.delete(leitor);
        await encerrar(leitor);
      }
    });
    const dumpBytes = statSync(dump).size;
    const dumpSha256 = sha256DoArquivo(dump);
    log(`DUMP_OK: ${dumpBytes} bytes`);

    // 2. Restauração no descartável.
    const restaurado = await etapa("restauracao", () =>
      restaurarEConferir({
        dump,
        servidor: config.restauracao,
        nomeDoBanco: `conferencia_${randomBytes(6).toString("hex")}`,
        esperado: capturado.fotografia,
        pgRestore: config.binarios.pgRestore,
        criarBanco: true,
        executarProcesso: d.executarProcesso,
        log,
        segredos,
        aposRestaurar: d.aposRestaurar,
      }),
    );

    // 2b. Estimativa da transferência: o SQL plano do próprio dump, gerado
    // localmente (sem nova leitura do Neon). Não é medição. Se falhar, o
    // backup segue e o consumo entra como presumido.
    await etapa("estimativa", async () => {
      const sqlPlano = path.join(temp, "estimativa.sql");
      try {
        const r = await d.executarProcesso(config.binarios.pgRestore, ["-f", sqlPlano, dump], {});
        if (r.codigo === 0 && existsSync(sqlPlano)) {
          const plano = statSync(sqlPlano).size;
          estimativa = estimarTransferencia(plano);
          log(`TRANSFERENCIA_ESTIMADA: ${estimativa} bytes (estimativa, nao medicao; SQL plano ${plano} bytes)`);
        } else {
          log("AVISO: ESTIMATIVA_INDISPONIVEL (consumo desta execucao entra como presumido)");
        }
      } catch {
        log("AVISO: ESTIMATIVA_INDISPONIVEL (consumo desta execucao entra como presumido)");
      } finally {
        rmSync(sqlPlano, { force: true });
      }
    });

    // 3. Plano: o primeiro backup completo do mês (UTC) é o mensal.
    const mensais = await s3.listar(prefixoMensal(capturado.pontoDeRecuperacao)).catch(() => ({ status: "rede", chaves: null }));
    // Sem a listagem, fica como mensal: errar para o lado da retenção maior.
    if (!mensais.chaves) log(`AVISO: listagem dos mensais respondeu ${mensais.status}; este backup fica como mensal`);
    const plano = planoDoObjeto(capturado.pontoDeRecuperacao, config.execucao, {
      mensalDoMesExiste: (mensais.chaves ?? []).some((k) => k.endsWith(`/${ARQUIVOS.resumo}`)),
    });
    log(`PASTA: ${plano.prefixo}`);

    // 4. Criptografia (dump e manifesto completo).
    const manifesto = {
      formato: "agenda-cloud-backup/1",
      pontoDeRecuperacao: capturado.pontoDeRecuperacao.toISOString(),
      servidor: capturado.servidor,
      migrations: capturado.migrations,
      pgDump: versoes.pgDump,
      commit: config.commit,
      dump: { arquivo: "piloto-neondb.dump", bytes: dumpBytes, sha256: dumpSha256 },
      ...capturado.fotografia,
    };
    const manifestoClaro = path.join(temp, "manifesto.json");
    writeFileSync(manifestoClaro, JSON.stringify(manifesto, null, 2));
    const cifrados = await etapa("criptografia", async () => ({
      dump: await criptografar(config, d, dump, path.join(temp, ARQUIVOS.dump), segredos),
      manifesto: await criptografar(config, d, manifestoClaro, path.join(temp, ARQUIVOS.manifesto), segredos),
    }));
    rmSync(dump, { force: true });
    rmSync(manifestoClaro, { force: true });
    log(`CRIPTOGRAFIA_OK: dump=${cifrados.dump.bytes} bytes manifesto=${cifrados.manifesto.bytes} bytes`);

    // 5. Envio e conferência da versão gravada.
    // HEAD com novas tentativas: rede instável não vira "ausente".
    const conferirGravado = async (chave, versao) => {
      let head = null;
      for (let tentativa = 1; tentativa <= TENTATIVAS_DE_CONFERENCIA; tentativa++) {
        head = await s3.conferir(chave, versao).catch(() => null);
        if (head && head.status < 500) return head;
        if (tentativa < TENTATIVAS_DE_CONFERENCIA) await d.esperar(ESPERA_ENTRE_TENTATIVAS_MS);
      }
      return { status: head ? head.status : "rede", cabecalhos: {} };
    };
    const enviarConferido = async (nome, { conteudo, bytes, sha256 }, { tipo, naoConfere = "ERR_OBJETO_ENVIADO_NAO_CONFERE", incerto = "ERR_ENVIO_INCERTO" } = {}) => {
      const chave = `${plano.prefixo}${nome}`;
      const envio = await s3.enviar(chave, conteudo, { retencaoAte: plano.retencaoAte, tipo }).catch(() => ({ ok: false, status: "rede", versao: null }));
      let versao = envio.versao;
      if (!envio.ok) {
        log(`DETALHE: envio de ${nome} respondeu ${envio.status}`);
        // 4xx é recusa. Sem resposta ou 5xx, o objeto pode ter sido gravado:
        // só o HEAD diz.
        if (typeof envio.status === "number" && envio.status < 500) parar("ERR_ENVIO");
        const atual = await conferirGravado(chave);
        if (atual.status === 404) parar("ERR_ENVIO");
        if (atual.status !== 200) {
          log(`OBJETO ${nome}: estado desconhecido depois do envio sem resposta`);
          parar(incerto);
        }
        versao = atual.cabecalhos["x-amz-version-id"] ?? null;
        log(`OBJETO ${nome}: gravado apesar do envio sem resposta`);
      }
      if (!versao) {
        log(`OBJETO ${nome}: sem x-amz-version-id`);
        parar(naoConfere);
      }
      const head = await conferirGravado(chave, versao);
      if (typeof head.status !== "number" || head.status >= 500) {
        log(`OBJETO ${nome}: conferência sem resposta`);
        parar(incerto);
      }
      const falhas = conferirObjetoEnviado(head, { bytes, sha256, retencaoAte: plano.retencaoAte, versao });
      if (falhas.length) {
        log(`OBJETO ${nome}: ${falhas.join(",")}`);
        parar(naoConfere);
      }
      return { chave, versao, bytes, sha256 };
    };
    const baixarConferido = async ({ chave, versao, sha256 }) => {
      const baixado = await s3.baixar(chave, versao).catch(() => ({ status: "rede", corpo: null }));
      if (!baixado.corpo || sha256Hex(baixado.corpo) !== sha256) parar("ERR_DOWNLOAD_DIFERENTE_DO_ENVIADO");
    };
    const enviados = await etapa("envio", async () => {
      const objetos = {
        dump: await enviarConferido(ARQUIVOS.dump, cifrados.dump),
        manifesto: await enviarConferido(ARQUIVOS.manifesto, cifrados.manifesto),
      };
      await baixarConferido(objetos.dump);
      await baixarConferido(objetos.manifesto);
      return objetos;
    });

    // 5b. Consumo e armazenamento, para o resumo. Não impedem nada.
    const aval = await etapa("avisos", () => avaliarAvisos({ estimativa, tocouNeon: true }));

    // Só o necessário para operar e localizar a versão certa: nada de nome
    // de tabela, contagem por tabela ou dado (isso fica no manifesto cifrado).
    const resumo = {
      formato: "agenda-cloud-backup-resumo/1",
      completo: true,
      tipo: plano.tipo,
      pontoDeRecuperacao: manifesto.pontoDeRecuperacao,
      retencaoAte: plano.retencaoAte.toISOString(),
      commit: config.commit,
      execucao: config.execucao,
      pgDump: versoes.pgDump,
      servidor: capturado.servidor,
      tabelas: restaurado.tabelas,
      dumpClaroBytes: dumpBytes,
      objetos: enviados,
      consumo: aval.consumo,
      armazenamento: aval.armazenamento,
      avisos: [...new Set(aval.avisos)],
      duracoesMs: duracoes,
    };
    const corpoResumo = Buffer.from(JSON.stringify(resumo, null, 2));
    // Resumo por último: ele marca a pasta como backup completo. Depois do
    // PUT, qualquer dúvida sobre ele é "incerto", nunca "falhou": ele pode
    // estar gravado e não pode ser apagado.
    const objetoResumo = await enviarConferido(
      ARQUIVOS.resumo,
      { conteudo: corpoResumo, bytes: corpoResumo.length, sha256: sha256Hex(corpoResumo) },
      { tipo: "application/json", naoConfere: "ERR_RESUMO_INCERTO", incerto: "ERR_RESUMO_INCERTO" },
    );
    concluido = true;
    log(`BACKUP_CONCLUIDO: ${plano.tipo} retencaoAte=${resumo.retencaoAte} resumoVersao=${objetoResumo.versao}`);

    // 6. Consumo desta execução e monitoramento. Daqui em diante, nada
    // desfaz a conclusão.
    const avisos = [...resumo.avisos];
    if (!(await registrarConsumo(aval.registro, "backup_concluido"))) avisos.push("CONSUMO_NAO_REGISTRADO");
    const totalMs = d.agora().getTime() - inicio.getTime();
    resumo.duracoesMs.total = totalMs;
    let monitoramento = "ok";
    if (!(await sinal("backup", "ok"))) {
      await d.esperar(ESPERA_ENTRE_TENTATIVAS_MS);
      if (!(await sinal("backup", "ok"))) monitoramento = "falhou";
    }
    await sinalizarAvisos(avisos);
    log(`DURACOES_MS: ${JSON.stringify(duracoes)}`);
    if (monitoramento === "ok") {
      log("RESULTADO: backup_ok");
    } else {
      // Sem `/fail`: o backup está certo. O Healthchecks acusa a falta do
      // sucesso depois do `/start` (tolerância), e a saída diferente de zero
      // faz o GitHub avisar.
      log("MONITORAMENTO: ERR_SINAL_OK_NAO_CONFIRMADO");
      log("RESULTADO: backup_concluido_monitoramento_falhou");
    }
    return { ...resumo, avisos: [...new Set(avisos)], monitoramento };
  } catch (erro) {
    // Só o código de uma parada conhecida; erro inesperado vai como
    // ERR_INESPERADO, nunca com a mensagem livre.
    if (!concluido) await sinal("backup", "fail", [erro instanceof Parada ? erro.message : "ERR_INESPERADO"]);
    // O consumo de uma execução que falhou também conta, e os avisos também
    // são enviados. Nada disso substitui o erro original.
    try {
      const aval = await avaliarAvisos({ estimativa, tocouNeon });
      if (!(await registrarConsumo(aval.registro, "backup_nao_concluido"))) aval.avisos.push("CONSUMO_NAO_REGISTRADO");
      await sinalizarAvisos(aval.avisos);
    } catch {
      log("AVISO: avisos da execucao com falha nao enviados");
    }
    throw erro;
  } finally {
    for (const c of clientes) await encerrar(c);
    // Só os temporários locais. Objetos já gravados no B2 ficam (sob
    // retenção) mesmo numa falha; sem `resumo.json`, a pasta é incompleta.
    if (temp) {
      try {
        rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      } catch {
        log("AVISO: LIMPEZA_LOCAL_INCOMPLETA (o passo de limpeza do workflow apaga de novo)");
      }
    }
  }
}

/**
 * Estimativa do mensal do mês anterior, base do aviso de crescimento. Null
 * quando não há (primeiro mês, resumo sem consumo ou B2 sem resposta).
 */
async function baseDeCrescimento(s3, agora) {
  const anterior = new Date(Date.UTC(agora.getUTCFullYear(), agora.getUTCMonth() - 1, 1));
  const listagem = await s3.listar(prefixoMensal(anterior)).catch(() => ({ chaves: null }));
  const chave = (listagem.chaves ?? []).filter((k) => k.endsWith(`/${ARQUIVOS.resumo}`)).sort()[0];
  if (!chave) return null;
  const baixado = await s3.baixar(chave).catch(() => ({ corpo: null }));
  if (!baixado.corpo) return null;
  try {
    const valor = JSON.parse(baixado.corpo.toString("utf8"))?.consumo?.estimativaDestaExecucao;
    return typeof valor === "number" && valor > 0 ? valor : null;
  } catch {
    return null;
  }
}
