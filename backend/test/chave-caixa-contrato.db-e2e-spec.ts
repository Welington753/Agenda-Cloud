// Impressão estrutural da chave do caixa obrigatório (docs/runbooks/
// chave-caixa-obrigatorio/contrato.sql) contra um PostgreSQL DESCARTÁVEL já
// migrado (como no CI). O lançador recusa o banco do piloto quando a impressão
// difere de contrato.json; este teste faz o mesmo no CI do PR. Uma migration
// que mude a tabela, os gatilhos ou as funções da chave (ou as colunas que
// eles leem) reprova aqui até alguém revisar a mudança e ACRESCENTAR a entrada
// nova em contrato.json, sem apagar as antigas (o lançador escolhe a entrada
// pelo manifesto da versão publicada).
//
// Só lê, exceto o teste de sensibilidade, que desliga um gatilho dentro de uma
// transação desfeita no fim.
import { readFileSync } from 'node:fs';
import { Client } from 'pg';
import { REQUIRED_MIGRATIONS } from '../src/database/required-migrations.js';
import { contratosAplicaveis, lerContratos } from '../../docs/runbooks/chave-caixa-obrigatorio/chave.mjs';

const url = process.env.DB_E2E_DIRECT_URL;
if (url && !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname)) {
  throw new Error('Este teste exige PostgreSQL descartável local.');
}

const pasta = new URL('../../docs/runbooks/chave-caixa-obrigatorio/', import.meta.url);
const textoDoContrato = readFileSync(new URL('contrato.sql', pasta), 'utf8');
// A última linha do arquivo é do psql (\gset contrato_); o teste roda só a consulta.
const consulta = textoDoContrato.replace(/\\gset contrato_\s*$/, '');

describe.skipIf(!url)('chave do caixa: contrato estrutural no banco migrado', () => {
  let client: Client;

  beforeAll(async () => {
    client = new Client({ connectionString: url, ssl: { rejectUnauthorized: true } });
    await client.connect();
  });

  afterAll(async () => {
    await client?.end();
  });

  async function impressao(antes?: string): Promise<string> {
    await client.query('BEGIN');
    try {
      await client.query('SET LOCAL search_path = public');
      if (antes) await client.query(antes);
      const { rows } = await client.query<{ md5: string }>(consulta);
      return rows[0].md5;
    } finally {
      await client.query('ROLLBACK');
    }
  }

  it('contrato.sql termina com o \\gset que ambiente.sql usa', () => {
    expect(consulta).not.toBe(textoDoContrato);
    expect(consulta.trimEnd().endsWith(') AS partes')).toBe(true);
  });

  it('a impressão do banco é a de contrato.json para o manifesto atual e esta versão do PostgreSQL', async () => {
    const { rows } = await client.query<{ maior: number }>(
      `SELECT current_setting('server_version_num')::int / 10000 AS maior`,
    );
    const maior = Number(rows[0].maior);
    const aceitos = contratosAplicaveis(
      lerContratos(readFileSync(new URL('contrato.json', pasta), 'utf8')),
      REQUIRED_MIGRATIONS,
    )
      .filter((c) => c.pgMaior === maior)
      .map((c) => c.md5);
    const md5 = await impressao();
    expect(aceitos, `contrato.json sem impressão para o PostgreSQL ${maior}; a do banco é ${md5}`).not.toHaveLength(0);
    expect(aceitos, `a estrutura da chave mudou: a impressão do banco é ${md5}`).toContain(md5);
  });

  it('a impressão não depende do search_path de quem conecta', async () => {
    const padrao = await impressao();
    expect(await impressao('SET LOCAL search_path = pg_catalog, public')).toBe(padrao);
  });

  it('um gatilho desligado muda a impressão (transação desfeita)', async () => {
    const padrao = await impressao();
    const alterada = await impressao('ALTER TABLE pdv_cash_requirement DISABLE TRIGGER trg_pdv_cash_requirement_guard');
    expect(alterada).not.toBe(padrao);
    expect(await impressao()).toBe(padrao);
  });
});
