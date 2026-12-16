// Testes do lançador (chave.mjs). Rodam no CI principal (test-frontend-auth.yml)
// e à mão com `node --test docs/runbooks/chave-caixa-obrigatorio/chave.test.mjs`.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  ambienteDoPsql,
  comprovaTls,
  conferirSha,
  conferirUrl,
  conferirVersoes,
  gitEm,
  contratosAplicaveis,
  lerContratos,
  lerManifesto,
  mascarar,
  MANIFESTO,
  MIGRACAO_DA_CHAVE,
  modoDeExecucao,
  PASTA_DA_FERRAMENTA,
  principal,
  RAMO_REVISADO,
  Recusa,
} from "./chave.mjs";

const ENDPOINTS = { endpoint: "ep-piloto-123", proibido: "ep-proibido-456" };
const SENHA = "s3nh4-Secreta";
const base = (consulta) => `postgresql://dono:${SENHA}@ep-piloto-123.regiao.exemplo.tech/banco${consulta}`;

function recusa(url, trecho, endpoints = ENDPOINTS) {
  assert.throws(
    () => conferirUrl(url, endpoints),
    (erro) => {
      assert.ok(erro instanceof Recusa, "deveria ser uma Recusa");
      assert.match(erro.message, trecho);
      assert.ok(!erro.message.includes(SENHA), "a mensagem não pode ter a senha");
      assert.ok(!erro.message.includes("dono"), "a mensagem não pode ter o usuário");
      return true;
    },
  );
}

test("aceita a URL direta com sslmode=verify-full e devolve as partes", () => {
  const c = conferirUrl(base("?sslmode=verify-full&channel_binding=require&connect_timeout=10"), ENDPOINTS);
  assert.deepEqual(c, {
    host: "ep-piloto-123.regiao.exemplo.tech",
    porta: "5432",
    banco: "banco",
    usuario: "dono",
    senha: SENHA,
    channelBinding: "require",
    connectTimeout: "10",
  });
});

test("recusa URL sem sslmode ou com modo menos seguro", () => {
  recusa(base(""), /verify-full/);
  for (const modo of ["disable", "allow", "prefer", "require", "verify-ca", "VERIFY-FULL"]) {
    recusa(base(`?sslmode=${modo}`), /verify-full/);
  }
});

test("recusa sslmode repetido, mesmo com verify-full em um deles", () => {
  recusa(base("?sslmode=verify-full&sslmode=disable"), /repete/);
  recusa(base("?sslmode=disable&sslmode=verify-full"), /repete/);
  recusa(base("?sslmode=verify-full&ssl%6Dode=disable"), /repete/);
});

test("recusa parâmetros que poderiam trocar o destino ou o modo", () => {
  for (const p of ["host=outro", "hostaddr=10.0.0.1", "service=x", "sslrootcert=system", "requiressl=0", "options=-c%20x", "SSLMODE=disable", "sslnegotiation=direct"]) {
    recusa(base(`?sslmode=verify-full&${p}`), /não é aceito/);
  }
});

test("recusa channel_binding diferente de require e connect_timeout inválido", () => {
  recusa(base("?sslmode=verify-full&channel_binding=disable"), /channel_binding/);
  recusa(base("?sslmode=verify-full&connect_timeout=abc"), /connect_timeout/);
});

test("recusa endpoint proibido, endpoint errado e pooler", () => {
  recusa(`postgresql://dono:${SENHA}@ep-proibido-456.regiao.exemplo.tech/banco?sslmode=verify-full`, /proibido/);
  recusa(`postgresql://dono:${SENHA}@ep-outro-789.regiao.exemplo.tech/banco?sslmode=verify-full`, /não é o do endpoint/);
  recusa(`postgresql://dono:${SENHA}@ep-piloto-123-pooler.regiao.exemplo.tech/banco?sslmode=verify-full`, /pooler/);
  recusa(`postgresql://dono:${SENHA}@ep-piloto-123.a,ep-piloto-123.b/banco?sslmode=verify-full`, /um host/);
});

test("recusa endpoints mal informados", () => {
  recusa(base("?sslmode=verify-full"), /3 caracteres/, { endpoint: "ep", proibido: "ep-proibido-456" });
  recusa(base("?sslmode=verify-full"), /um ao outro/, { endpoint: "ep-piloto-123", proibido: "piloto" });
});

test("recusa o que não é URL postgresql sem mostrar o conteúdo", () => {
  recusa(`host=ep-piloto-123 password=${SENHA} sslmode=verify-full`, /não é uma URL válida/);
  recusa(`https://dono:${SENHA}@ep-piloto-123.regiao.exemplo.tech/banco?sslmode=verify-full`, /postgresql:\/\//);
  recusa(`postgresql://ep-piloto-123.regiao.exemplo.tech/banco?sslmode=verify-full`, /usuário/);
  recusa(`postgresql://dono:${SENHA}@ep-piloto-123.regiao.exemplo.tech/?sslmode=verify-full`, /nome do banco/);
  recusa(`postgresql://dono:${SENHA}%ZZ@ep-piloto-123.regiao.exemplo.tech/banco?sslmode=verify-full`, /codificado inválido/);
});

test("o ambiente do psql descarta toda variável PG* herdada e fixa verify-full", () => {
  const herdado = { PATH: "x", PGSSLMODE: "disable", pgsslmode: "allow", PGSERVICE: "s", PGHOST: "outro", PGPASSWORD: "velha", PG_BIN: "b", OUTRA: "1" };
  const c = conferirUrl(base("?sslmode=verify-full"), ENDPOINTS);
  const env = ambienteDoPsql(herdado, c, { ca: "C:/ca.pem" });
  assert.equal(env.PGSSLMODE, "verify-full");
  assert.equal(env.PGHOST, "ep-piloto-123.regiao.exemplo.tech");
  assert.equal(env.PGPASSWORD, SENHA);
  assert.equal(env.PGSSLROOTCERT, "C:/ca.pem");
  assert.equal(env.PATH, "x");
  assert.equal(env.OUTRA, "1");
  for (const nome of ["pgsslmode", "PGSERVICE", "PG_BIN"]) assert.ok(!(nome in env), `${nome} deveria sair`);
  assert.ok(!("PGCHANNELBINDING" in env));
});

test("mascarar esconde URL, senha e usuário", () => {
  const url = base("?sslmode=verify-full");
  const texto = `You are connected to database "banco" as user "dono" on host "h". ${url} senha ${SENHA}`;
  const saida = mascarar(texto, [url, SENHA, "dono"]);
  assert.ok(!saida.includes(SENHA));
  assert.ok(!saida.includes("dono"));
  assert.ok(!saida.includes("postgresql://"));
});

test("comprovaTls exige o protocolo TLS mostrado pelo \\conninfo", () => {
  assert.ok(comprovaTls("SSL connection (protocol: TLSv1.3, cipher: TLS_AES_256_GCM_SHA384, compression: off, ALPN: postgresql)"));
  assert.ok(comprovaTls(" SSL Protocol | TLSv1.2"));
  assert.ok(!comprovaTls("You are connected to database \"banco\" as user \"***\" on host \"h\" at port \"5432\"."));
  assert.ok(!comprovaTls("SSL connection (protocol: TLSv1.1)"));
});

// --- Versão da ferramenta e versão publicada (15/12/2026) ---

const SHA = "f0ddfc7".padEnd(40, "a");
const FERRAMENTA = "b".repeat(40);
const manifestoDe = (...nomes) => `const MIGRATION_CLASSES = [\n${nomes.map((n) => `  ${n},`).join("\n")}\n] as const;\n`;
const ATE_41 = ["InitialSchema1788782400000", "SaleDraftRequests1795651200000", MIGRACAO_DA_CHAVE];
const ATE_43 = [...ATE_41, "WhatsappConsentAuditAction1795824000000", "NotificationManualWhatsapp1795910400000"];

function recusaCom(fn, trecho) {
  assert.throws(fn, (erro) => {
    assert.ok(erro instanceof Recusa, "deveria ser uma Recusa");
    assert.match(erro.message, trecho);
    return true;
  });
}

test("lerManifesto devolve a lista do manifesto real, na ordem, com a migration da chave", () => {
  const real = readFileSync(new URL(`../../../${MANIFESTO}`, import.meta.url), "utf8");
  const nomes = lerManifesto(real);
  assert.ok(nomes.length >= 43);
  assert.equal(nomes[0], "InitialSchema1788782400000");
  assert.ok(nomes.includes(MIGRACAO_DA_CHAVE));
  assert.deepEqual(lerManifesto(manifestoDe(...ATE_43)), ATE_43);
});

test("lerManifesto ignora comentários e recusa manifesto ilegível, fora de ordem, repetido ou sem a 41", () => {
  assert.deepEqual(lerManifesto(`const MIGRATION_CLASSES = [\n  // a primeira\n  ${ATE_41.join(", /* x */ ")},\n] as const;`), ATE_41);
  recusaCom(() => lerManifesto("export const outra = [];"), /não tem o bloco MIGRATION_CLASSES/);
  recusaCom(() => lerManifesto("const MIGRATION_CLASSES = [\n] as const;"), /vazio/);
  recusaCom(() => lerManifesto(manifestoDe("InitialSchema1788782400000", "Sem_timestamp")), /fora do padrão/);
  recusaCom(() => lerManifesto(manifestoDe("InitialSchema1788782400000", "Outra1788782400000", MIGRACAO_DA_CHAVE)), /fora de ordem ou com repetição/);
  recusaCom(() => lerManifesto(manifestoDe(...ATE_41, "InitialSchema1788782400000")), /fora de ordem ou com repetição/);
  recusaCom(() => lerManifesto(manifestoDe("InitialSchema1788782400000", "SaleDraftRequests1795651200000")), /não tem a migration da chave/);
});

test("conferirSha exige o SHA completo", () => {
  assert.equal(conferirSha(` ${SHA} `), SHA);
  recusaCom(() => conferirSha("f0ddfc7"), /SHA completo/);
  recusaCom(() => conferirSha(SHA.toUpperCase()), /SHA completo/);
  recusaCom(() => conferirSha(`${SHA}0`), /SHA completo/);
  recusaCom(() => conferirSha(undefined), /SHA completo/);
});

test("modoDeExecucao: piloto nunca em host local, ensaio só em host local", () => {
  assert.equal(modoDeExecucao(undefined, "ep-piloto-123.regiao.exemplo.tech"), "piloto");
  assert.equal(modoDeExecucao("ensaio", "localhost"), "ensaio");
  assert.equal(modoDeExecucao("ensaio", "127.0.0.1"), "ensaio");
  recusaCom(() => modoDeExecucao(undefined, "localhost"), /host local no modo piloto/);
  recusaCom(() => modoDeExecucao("piloto", "127.0.0.1"), /host local no modo piloto/);
  recusaCom(() => modoDeExecucao("ensaio", "ep-piloto-123.regiao.exemplo.tech"), /só aceita banco local/);
  recusaCom(() => modoDeExecucao("producao", "localhost"), /CHAVE_MODO/);
});

/** git falso: respostas por comando; o padrão é sucesso vazio. */
function gitFalso(respostas = {}) {
  const chamadas = [];
  const git = (args) => {
    chamadas.push(args.join(" "));
    for (const [prefixo, resposta] of Object.entries(respostas)) {
      if (args.join(" ").startsWith(prefixo)) return { stdout: "", status: 0, ...resposta };
    }
    return { stdout: "", status: 0 };
  };
  return { git, chamadas };
}
const PADRAO = {
  "status --porcelain": { stdout: "" },
  "rev-parse HEAD": { stdout: `${FERRAMENTA}\n` },
  [`show ${SHA}:`]: { stdout: manifestoDe(...ATE_43) },
};

test("conferirVersoes no piloto: SHA e ferramenta na história revisada, manifesto do SHA publicado", () => {
  const { git, chamadas } = gitFalso(PADRAO);
  const r = conferirVersoes({ git, sha: SHA, modo: "piloto" });
  assert.deepEqual(r, { ferramenta: FERRAMENTA, aplicacao: SHA, manifesto: ATE_43 });
  assert.ok(chamadas.includes(`status --porcelain --untracked-files=all -- :(top)${PASTA_DA_FERRAMENTA}`));
  assert.ok(chamadas.includes(`merge-base --is-ancestor ${SHA} ${RAMO_REVISADO}`));
  assert.ok(chamadas.includes(`merge-base --is-ancestor ${FERRAMENTA} ${RAMO_REVISADO}`));
  assert.ok(chamadas.includes(`show ${SHA}:${MANIFESTO}`));
});

test("conferirVersoes recusa pasta suja, SHA inexistente, fora da integração, ferramenta não mesclada e manifesto ausente", () => {
  const caso = (extra, trecho, modo = "piloto") =>
    recusaCom(() => conferirVersoes({ git: gitFalso({ ...extra, ...PADRAO, ...extra }).git, sha: SHA, modo }), trecho);
  caso({ "status --porcelain": { stdout: "?? docs/runbooks/chave-caixa-obrigatorio/x.sql\n" } }, /mudança fora de commit/);
  caso({ "status --porcelain": { status: 128 } }, /estado do repositório/);
  caso({ "cat-file -e": { status: 1 } }, /não existe neste repositório/);
  caso({ "rev-parse --verify --quiet": { status: 1 } }, /git fetch origin/);
  caso({ [`merge-base --is-ancestor ${SHA} `]: { status: 1 } }, /SHA publicado não está na história revisada/);
  caso({ [`merge-base --is-ancestor ${FERRAMENTA} `]: { status: 1 } }, /ferramenta não está na história revisada/);
  caso({ [`show ${SHA}:`]: { status: 128 } }, /não tem o manifesto/);
  caso({ [`show ${SHA}:`]: { stdout: manifestoDe("InitialSchema1788782400000") } }, /não tem a migration da chave/);
  caso({ [`merge-base --is-ancestor ${SHA} ${FERRAMENTA}`]: { status: 1 } }, /no ensaio, o SHA publicado precisa estar na história da ferramenta/, "ensaio");
});

test("conferirVersoes no ensaio não exige a história revisada", () => {
  const { git, chamadas } = gitFalso({ ...PADRAO, "rev-parse --verify --quiet": { status: 1 } });
  assert.equal(conferirVersoes({ git, sha: SHA, modo: "ensaio" }).manifesto.length, ATE_43.length);
  assert.ok(chamadas.includes(`merge-base --is-ancestor ${SHA} ${FERRAMENTA}`));
  assert.ok(!chamadas.some((c) => c.includes(RAMO_REVISADO)));
});

const md5 = (c) => c.repeat(32);
const contratos = (...versoes) => JSON.stringify({ versoes });

test("contrato.json do repositório vale para o manifesto atual", () => {
  const real = readFileSync(new URL(`../../../${MANIFESTO}`, import.meta.url), "utf8");
  const json = readFileSync(new URL("./contrato.json", import.meta.url), "utf8");
  const aplicaveis = contratosAplicaveis(lerContratos(json), lerManifesto(real));
  assert.ok(aplicaveis.length >= 1);
  assert.ok(aplicaveis.every((c) => /^[0-9a-f]{32}$/.test(c.md5)));
});

test("contratosAplicaveis usa a entrada mais recente presente no manifesto publicado", () => {
  const v = lerContratos(
    contratos(
      { desde: MIGRACAO_DA_CHAVE, pgMaior: 17, md5: md5("a") },
      { desde: MIGRACAO_DA_CHAVE, pgMaior: 18, md5: md5("b") },
      { desde: "NotificationManualWhatsapp1795910400000", pgMaior: 17, md5: md5("c") },
      { desde: "Futura1799999999999", pgMaior: 17, md5: md5("d") },
    ),
  );
  assert.deepEqual(contratosAplicaveis(v, ATE_41), [{ pgMaior: 17, md5: md5("a") }, { pgMaior: 18, md5: md5("b") }]);
  assert.deepEqual(contratosAplicaveis(v, ATE_43), [{ pgMaior: 17, md5: md5("c") }]);
  recusaCom(() => contratosAplicaveis(lerContratos(contratos({ desde: "Futura1799999999999", pgMaior: 17, md5: md5("d") })), ATE_43), /nenhum contrato/);
});

test("lerContratos recusa JSON inválido, vazio, malformado ou repetido", () => {
  recusaCom(() => lerContratos("{"), /não é um JSON válido/);
  recusaCom(() => lerContratos("{}"), /sem versões/);
  recusaCom(() => lerContratos(contratos()), /sem versões/);
  recusaCom(() => lerContratos(contratos({ desde: MIGRACAO_DA_CHAVE, pgMaior: 17, md5: "curto" })), /malformada/);
  recusaCom(() => lerContratos(contratos({ desde: MIGRACAO_DA_CHAVE, pgMaior: 16, md5: md5("a") })), /malformada/);
  recusaCom(() => lerContratos(contratos({ desde: "sem-timestamp", pgMaior: 17, md5: md5("a") })), /malformada/);
  recusaCom(() => lerContratos(contratos({ desde: MIGRACAO_DA_CHAVE, pgMaior: 17, md5: md5("A") })), /malformada/);
  recusaCom(
    () => lerContratos(contratos({ desde: MIGRACAO_DA_CHAVE, pgMaior: 17, md5: md5("a") }, { desde: MIGRACAO_DA_CHAVE, pgMaior: 17, md5: md5("b") })),
    /repete uma versão/,
  );
});

test("principal recusa CHAVE_MIGRACOES e exige CHAVE_SHA_PUBLICADO antes de qualquer conexão", () => {
  const env = { CHAVE_URL: base("?sslmode=verify-full"), PG_BIN: "x", PGSSLROOTCERT: "x", PILOT_ENDPOINT_ID: "ep-piloto-123", PRODUCTION_ENDPOINT_ID: "ep-proibido-456" };
  recusaCom(() => principal(["conferir.sql"], { ...env, CHAVE_MIGRACOES: "43", CHAVE_SHA_PUBLICADO: SHA }), /CHAVE_MIGRACOES não existe mais/);
  recusaCom(() => principal(["conferir.sql"], { ...env, CHAVE_MIGRACOES: "" }), /CHAVE_MIGRACOES não existe mais/);
  recusaCom(() => principal(["conferir.sql"], env), /Falta a variável CHAVE_SHA_PUBLICADO/);
  recusaCom(() => principal(["conferir.sql"], { ...env, CHAVE_SHA_PUBLICADO: "f0ddfc7" }), /SHA completo/);
});

test("com git de verdade, rodando de dentro da pasta da ferramenta, a pasta suja é recusada", () => {
  // Regressão do ensaio de 15/12/2026: sem `:(top)`, o caminho era lido a partir
  // da própria pasta (git -C), não existia, e a pasta suja passava.
  const raiz = mkdtempSync(join(tmpdir(), "chave-git-"));
  try {
    const g = (...args) => execFileSync("git", ["-C", raiz, ...args], { encoding: "utf8" });
    g("init", "-q");
    g("config", "user.email", "ensaio@example.test");
    g("config", "user.name", "Ensaio");
    g("config", "commit.gpgsign", "false");
    const pasta = join(raiz, PASTA_DA_FERRAMENTA);
    mkdirSync(pasta, { recursive: true });
    mkdirSync(join(raiz, "backend/src/database"), { recursive: true });
    writeFileSync(join(pasta, "contrato.json"), "{}\n");
    writeFileSync(join(raiz, MANIFESTO), manifestoDe(...ATE_43));
    g("add", "-A");
    g("commit", "-q", "-m", "base");
    const sha = g("rev-parse", "HEAD").trim();
    const git = gitEm(pasta);

    assert.deepEqual(conferirVersoes({ git, sha, modo: "ensaio" }).manifesto, ATE_43);

    writeFileSync(join(pasta, "contrato.json"), "{ }\n");
    recusaCom(() => conferirVersoes({ git, sha, modo: "ensaio" }), /mudança fora de commit/);
    g("checkout", "--", PASTA_DA_FERRAMENTA);

    writeFileSync(join(pasta, "novo.sql"), "-- novo\n");
    recusaCom(() => conferirVersoes({ git, sha, modo: "ensaio" }), /mudança fora de commit/);
    rmSync(join(pasta, "novo.sql"));

    // Mudança fora da pasta da ferramenta não conta.
    writeFileSync(join(raiz, "outro.txt"), "x\n");
    assert.equal(conferirVersoes({ git, sha, modo: "ensaio" }).aplicacao, sha);
  } finally {
    rmSync(raiz, { recursive: true, force: true });
  }
});
