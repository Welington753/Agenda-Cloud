// Operações do lote "permissões individuais + PDV". Roteiro, ordem e
// condições: docs/runbooks/publicacao-permissoes-pdv.md.
//
//   node scripts/lote-permissoes-pdv/operar.mjs <comando> [opções]
//
//   estado    --alvo=A                    só leitura: versão, migrations, caixa
//   backup    --alvo=A                    só leitura: dump e fotografia novos (28 ou 40)
//   restaurar --pasta=P                   cópia local conferida com o backup
//   servicos  --pasta=P                   gerentes afetados, só na cópia
//   migrar    --alvo=A --pasta=P --ensaio=E   aplica 29 a 40 no alvo
//   retorno   --alvo=A --ensaio=E         só leitura: ainda dá para voltar?
//   descartar --pasta=P                   apaga a cópia local (não o backup)
//
// `migrar` no piloto pede a frase de confirmação, digitada ou em --confirmo=.
// A = piloto (URL digitada sem eco, ou de PILOTO_URL_MODULO) ou simulado:<servidor.json>.
// Ambiente: PG_BIN (PostgreSQL 17), AGENDA_OPS_DIR e, no piloto,
// PILOT_ENDPOINT_ID e PRODUCTION_ENDPOINT_ID.
//
// Não existe comando de `down` nem de restauração sobre o piloto.
import { existsSync, mkdirSync, statSync } from "node:fs";
import path from "node:path";
import { MOTIVOS, Parada, conferirConfirmacao, lerConfirmacao } from "../entrada-oculta.mjs";
import { encerrarTodas, parar, registrar, sha256DoArquivo } from "../operacao-piloto.mjs";
import { CANDIDATA, ANTERIOR, MIGRATIONS_ANTES, MIGRATIONS_DEPOIS, avaliarRetorno, divergenciasDaMigracao, esquemaDoBackup } from "./lote.mjs";
import {
  OPS,
  SQL_RETORNO,
  SQL_SERVICOS,
  aplicarPendentes,
  comLeitura,
  conferirFerramentas,
  criarServidor,
  descartarServidor,
  despejar,
  destinoLocal,
  ehPrincipal,
  fotografarEstrutura,
  gravarJson,
  lerJson,
  ligarServidor,
  log,
  migrationsCompiladas,
  nomesAplicados,
  origem,
  restaurar,
} from "./comum.mjs";

/** O backup usado na hora de migrar precisa ser desta janela. */
const IDADE_MAXIMA_DO_BACKUP_MIN = 120;

const opcoes = Object.fromEntries(
  process.argv.slice(3).map((a) => {
    const [k, ...v] = a.replace(/^--/, "").split("=");
    return [k, v.join("=")];
  }),
);

function pastaDe(nome, valor = opcoes[nome]) {
  if (!valor) parar(`ERR_FALTA_${nome.toUpperCase()}`);
  const p = path.isAbsolute(valor) ? valor : path.join(OPS, valor);
  if (!existsSync(path.join(p, "manifesto.json"))) parar(`ERR_${nome.toUpperCase()}_SEM_MANIFESTO`);
  return p;
}

/** A frase exata, digitada ou em `--confirmo=`. */
async function confirmar(frase) {
  if (opcoes.confirmo === frase) return;
  const motivo = conferirConfirmacao(await lerConfirmacao(`Digite exatamente "${frase}" e Enter: `), frase);
  if (motivo) parar(motivo);
}

/** Backup intacto, restaurado com sucesso e feito por esta candidata. Migrar,
 * ensaiar e levantar Serviços usam só o de antes do lote: um backup da 40
 * nunca serve para eles. */
export function backupConferido(pasta, esquema = MIGRATIONS_ANTES) {
  const m = lerJson(path.join(pasta, "manifesto.json"));
  if (m.candidata !== CANDIDATA) parar("ERR_BACKUP_DE_OUTRA_CANDIDATA");
  if (esquemaDoBackup(m.migrations, migrationsCompiladas()) !== esquema) parar(`ERR_BACKUP_NAO_E_DA_${esquema}`);
  if (sha256DoArquivo(path.join(pasta, "piloto.dump")) !== m.sha256) parar("ERR_SHA256_DIFERENTE_DO_MANIFESTO");
  const arquivo = path.join(pasta, "restauracao-conferida.json");
  const r = existsSync(arquivo) ? lerJson(arquivo) : null;
  if (r?.ok !== true || r.sha256 !== m.sha256) parar("ERR_RESTAURACAO_NAO_CONFERIDA");
  return m;
}

/** Ensaio completo e aprovado, do mesmo tipo de alvo (real ou simulado). */
export function ensaioAprovado(pasta, simulado) {
  const arquivo = path.join(pasta, "ensaio.json");
  if (!existsSync(arquivo)) return false;
  const e = lerJson(arquivo);
  const m = backupConferido(pasta);
  return e.aprovado === true && e.candidata === CANDIDATA && e.anterior === ANTERIOR && e.sha256 === m.sha256 && m.simulado === simulado;
}

// ------------------------------------------------------------------ estado
async function lerEstado(destino) {
  return comLeitura(destino, async (c) => {
    const nomes = await nomesAplicados(c);
    const servidor = (await c.query("SHOW server_version")).rows[0].server_version;
    const contagens = nomes.length === MIGRATIONS_DEPOIS ? (await c.query(SQL_RETORNO)).rows : null;
    const vendas = (await c.query(`SELECT (SELECT count(*) FROM tenants)::int AS estabelecimentos,
      (SELECT count(*) FROM tenant_feature_overrides WHERE feature_id = 'feat_vendas' AND enabled)::int AS com_vendas,
      (SELECT count(*) FROM memberships WHERE role = 'GERENTE')::int AS gerentes,
      (SELECT count(*) FROM sales)::int AS vendas`)).rows[0];
    return { servidor, nomes, contagens, vendas };
  });
}

function mostrarEstado(e) {
  const todas = migrationsCompiladas();
  const prefixo = JSON.stringify(e.nomes) === JSON.stringify(todas.slice(0, e.nomes.length));
  log(`SERVIDOR: PostgreSQL ${e.servidor}`);
  log(`MIGRATIONS: ${e.nomes.length} (última ${e.nomes.at(-1)}); na ordem da candidata: ${prefixo ? "sim" : "NÃO"}`);
  log(`DADOS: ${Object.entries(e.vendas).map(([k, v]) => `${k}=${v}`).join(" ")}`);
  if (!prefixo) parar("ERR_HISTORICO_DE_MIGRATIONS_INESPERADO");
  if (!e.servidor.startsWith("17.")) parar("ERR_SERVIDOR_NAO_E_17");
}

// ---------------------------------------------------------------- comandos
const comandos = {
  async estado() {
    const e = await lerEstado(await origem(opcoes.alvo));
    mostrarEstado(e);
    if (e.contagens) for (const c of e.contagens) log(`CONDICAO ${c.condicao}: ${c.total}`);
    return { migrations: e.nomes.length };
  },

  async backup() {
    const versaoDump = conferirFerramentas();
    const simulado = opcoes.alvo !== "piloto";
    const destino = await origem(opcoes.alvo);
    const e = await lerEstado(destino);
    mostrarEstado(e);
    if (esquemaDoBackup(e.nomes, migrationsCompiladas()) === null) parar("ERR_BACKUP_ESPERAVA_28_OU_40_MIGRATIONS");
    const pasta = path.join(OPS, `lote-permissoes-pdv-${simulado ? "simulado" : "piloto"}-${new Date().toISOString().replace(/\.\d+Z$/, "Z").replaceAll(":", "-")}`);
    mkdirSync(pasta, { recursive: true });
    const dump = path.join(pasta, "piloto.dump");
    const { em, versao, migrations, foto } = await despejar(destino, dump, pasta);
    if (JSON.stringify(migrations) !== JSON.stringify(e.nomes)) parar("ERR_MIGRATIONS_MUDARAM_DURANTE_O_BACKUP");
    const sha256 = sha256DoArquivo(dump);
    gravarJson(path.join(pasta, "manifesto.json"), {
      lote: "permissoes-pdv",
      candidata: CANDIDATA,
      anterior: ANTERIOR,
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
    const dump = path.join(pasta, "piloto.dump");
    if (m.candidata !== CANDIDATA) parar("ERR_BACKUP_DE_OUTRA_CANDIDATA");
    const esquema = esquemaDoBackup(m.migrations, migrationsCompiladas());
    if (esquema === null) parar("ERR_BACKUP_ESPERAVA_28_OU_40_MIGRATIONS");
    const sha256 = sha256DoArquivo(dump);
    if (sha256 !== m.sha256) parar("ERR_SHA256_DIFERENTE_DO_MANIFESTO");
    const copia = path.join(pasta, "copia-local");
    if (existsSync(copia)) descartarServidor(copia);
    const servidor = await criarServidor(copia);
    const d = await restaurar(servidor, dump, `copia${esquema}`);
    const r = await comLeitura(d, async (c) => ({ migrations: await nomesAplicados(c), foto: await fotografarEstrutura(c) }));
    const diferentes = [...new Set([...Object.keys(m.foto.tabelas), ...Object.keys(r.foto.tabelas)])].filter(
      (t) => JSON.stringify(m.foto.tabelas[t]) !== JSON.stringify(r.foto.tabelas[t]),
    );
    const ok =
      diferentes.length === 0 && JSON.stringify(m.migrations) === JSON.stringify(r.migrations) && JSON.stringify(m.foto.enums) === JSON.stringify(r.foto.enums);
    gravarJson(path.join(pasta, "restauracao-conferida.json"), { ok, sha256, em: new Date().toISOString(), tabelas: Object.keys(r.foto.tabelas).length, diferentes });
    log(`RESTAURACAO: ${ok ? "igual ao backup" : "DIFERENTE"} | ${r.migrations.length} migrations, ${Object.keys(r.foto.tabelas).length} tabelas | diferentes: ${diferentes.join(",") || "nenhuma"}`);
    if (!ok) parar("ERR_RESTAURACAO_DIFERENTE_DO_BACKUP");
    return { pasta: path.basename(pasta), ok };
  },

  async servicos() {
    const pasta = pastaDe("pasta");
    backupConferido(pasta);
    await ligarServidor(path.join(pasta, "copia-local"));
    const { afetados, totais } = await levantarServicos(destinoLocal(path.join(pasta, "copia-local/servidor.json"), "copia28"));
    for (const a of afetados) {
      log(`AFETADO: estabelecimento ${a.slug} | vínculo ${a.membership_id} (${a.situacao_do_vinculo}) | deixa de consultar${a.perde_gerenciar ? " e de gerenciar" : ""}`);
    }
    log(`TOTAIS: ${Object.entries(totais).map(([k, v]) => `${k}=${v}`).join(" ")}`);
    gravarJson(path.join(pasta, "levantamento-servicos.json"), { em: new Date().toISOString(), afetados, totais });
    return { pasta: path.basename(pasta), ...totais };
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
    // Na retomada, o backup certo é o de antes da primeira migration, com
    // qualquer idade; `backup` nem aceita um banco no meio do caminho.
    const idade = (Date.now() - new Date(m.em).getTime()) / 60_000;
    if (antesDeTudo.nomes.length === MIGRATIONS_ANTES && idade > IDADE_MAXIMA_DO_BACKUP_MIN) parar("ERR_BACKUP_ANTIGO_FACA_OUTRO");
    if (!simulado) await confirmar("APLICAR 29 A 40 NO PILOTO");
    // Numa retomada o banco já tem parte das mudanças: a base é o backup.
    const antes = antesDeTudo.nomes.length === MIGRATIONS_ANTES ? await comLeitura(destino, (c) => fotografarEstrutura(c)) : m.foto;
    const inicio = new Date().toISOString();
    await aplicarPendentes(destino);
    const divergencias = divergenciasDaMigracao(antes, await comLeitura(destino, (c) => fotografarEstrutura(c, antes)));
    log(divergencias.length ? `DIVERGENCIAS (a API anterior continua no ar: confira se é uso normal durante a janela):\n  ${divergencias.join("\n  ")}` : "DADOS: só mudou o que o lote declara");
    const e = await lerEstado(destino);
    const r = avaliarRetorno(e.contagens ?? [], true);
    log(`MIGRATIONS: ${e.nomes.length} de ${MIGRATIONS_DEPOIS}`);
    log(`CONDICOES_DE_RETORNO: ${r.permitido ? `${e.contagens.length} em zero` : r.impedem.join(", ")}`);
    return { inicio, migrations: e.nomes.length, divergencias, condicoes: r };
  },

  async retorno() {
    const simulado = opcoes.alvo !== "piloto";
    const aprovado = ensaioAprovado(pastaDe("ensaio"), simulado);
    const e = await lerEstado(await origem(opcoes.alvo));
    mostrarEstado(e);
    if (e.nomes.length < MIGRATIONS_DEPOIS) {
      log(`RETORNO: a API ${ANTERIOR.slice(0, 7)} continua valendo com ${e.nomes.length} migrations; a candidata não sobe antes da ${MIGRATIONS_DEPOIS}.`);
      return { migrations: e.nomes.length };
    }
    for (const c of e.contagens) log(`CONDICAO ${c.condicao}: ${c.total}`);
    const r = avaliarRetorno(e.contagens, aprovado);
    log(r.permitido ? `RETORNO: PERMITIDO agora, para o par ${ANTERIOR.slice(0, 7)}` : `RETORNO: PROIBIDO, só correção para frente (${r.impedem.join(", ")})`);
    if (!r.permitido) process.exitCode = 3;
    return r;
  },

  async descartar() {
    descartarServidor(path.join(pastaDe("pasta"), "copia-local"));
  },
};

/** Consulta versionada do impacto em Serviços: só lê, numa cópia. */
export async function levantarServicos(destino) {
  if (destino.host !== "127.0.0.1") parar("ERR_LEVANTAMENTO_SO_NA_COPIA");
  const { conectar, encerrar } = await import("../operacao-piloto.mjs");
  const c = await conectar(destino, { aplicacao: "levantamento-servicos", log: () => {} });
  try {
    const r = (await c.query(SQL_SERVICOS)).filter((x) => x.command === "SELECT");
    return { afetados: r[0].rows, totais: r[1].rows[0] };
  } finally {
    await encerrar(c);
  }
}

if (ehPrincipal(import.meta.url)) {
  const nome = process.argv[2];
  const inicio = new Date().toISOString();
  try {
    if (!Object.hasOwn(comandos, nome ?? "")) parar("ERR_COMANDO (estado, backup, restaurar, servicos, migrar, retorno, descartar)");
    const resultado = await comandos[nome]();
    mkdirSync(OPS, { recursive: true });
    registrar(path.join(OPS, "operacoes.jsonl"), { operacao: `lote_permissoes_pdv_${nome}`, alvo: (opcoes.alvo ?? "local").split(":")[0], candidata: CANDIDATA, inicio, fim: new Date().toISOString(), ...resultado });
  } catch (erro) {
    const codigo = erro instanceof Parada ? erro.message : `ERR_INESPERADO ${erro?.code ?? ""} ${String(erro?.message ?? erro).slice(0, 300)}`;
    log(`PAROU: ${codigo}${MOTIVOS[codigo] ? ` (${MOTIVOS[codigo]})` : ""}`);
    process.exitCode = 1;
  } finally {
    await encerrarTodas();
    process.stdin.pause();
  }
}
