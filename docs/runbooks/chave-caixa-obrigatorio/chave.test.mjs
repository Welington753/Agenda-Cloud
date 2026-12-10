// Testes do lançador (chave.mjs). Fora do CI: rode à mão antes de mudar o
// lançador, com `node --test docs/runbooks/chave-caixa-obrigatorio/chave.test.mjs`.

import assert from "node:assert/strict";
import { test } from "node:test";
import { ambienteDoPsql, comprovaTls, conferirUrl, mascarar, Recusa } from "./chave.mjs";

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
