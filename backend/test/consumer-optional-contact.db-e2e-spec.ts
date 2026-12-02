// Cadastro rápido de cliente no Balcão (docs/plans/pdv-balcao.md, seção 3.5)
// contra PostgreSQL descartável: telefone e CPF/CNPJ opcionais (migration
// ConsumerOptionalContact), duplicidade por telefone e por documento,
// permissão de cadastrar, isolamento, reenvio pela chave e a busca do Balcão
// sem diferenciar maiúsculas nem acentos, também com ctype C. Nomes,
// telefones e documentos fictícios (os documentos só têm os dígitos
// verificadores certos).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DataSource } from 'typeorm';
import { createConsumerSchema } from '../src/consumers/consumer.dto.js';
import { TAX_DOCUMENT_UNIQUE_INDEX } from '../src/migrations/1795132800000-ConsumerOptionalContact.js';
import { abrirBanco, novaChave, urlDoBancoDescartavel, type Estabelecimento, type Pessoa } from './support/estoque.js';
import { apoioDeVendas } from './support/vendas.js';

const url = urlDoBancoDescartavel();

/** Recusa HTTP: status, code e o corpo. */
async function recusa(p: Promise<unknown>): Promise<{ status: number; code?: string; corpo: Record<string, unknown> }> {
  try {
    await p;
  } catch (e) {
    const http = e as { getStatus?: () => number; getResponse?: () => unknown };
    if (typeof http.getStatus !== 'function') throw e;
    const corpo = (http.getResponse?.() ?? {}) as Record<string, unknown>;
    return { status: http.getStatus(), code: corpo.code as string | undefined, corpo };
  }
  throw new Error('era esperada uma recusa');
}

describe.skipIf(!url)('cliente com telefone e CPF/CNPJ opcionais contra PostgreSQL descartável', () => {
  let db: DataSource;
  let v: ReturnType<typeof apoioDeVendas>;
  let loja: Estabelecimento;
  let vizinha: Estabelecimento;
  let vendedora: Pessoa;
  let gerenteVende: Pessoa;
  let gerenteCadastra: Pessoa;
  let numero = 30_000_000 + Math.floor(Math.random() * 60_000_000);
  const celular = () => `(11) 98${String((numero += 1)).slice(-7)}`;
  /** Pelo DTO real: o mesmo que a rota recebe. */
  const corpo = (dados: Record<string, unknown>) => createConsumerSchema.parse({ requestKey: novaChave(), ...dados });
  const cadastrar = (quem: Pessoa, dados: Record<string, unknown>, e = loja) => v.clientes.register(quem.userId, e.tenantId, corpo(dados));

  beforeAll(async () => {
    db = await abrirBanco(url!);
    v = apoioDeVendas(db, `cliente-rapido-${Date.now()}`);
    loja = await v.loja('loja');
    vizinha = await v.loja('vizinha');
    vendedora = await v.dados.vinculo(loja, 'vende', 'RECEPCIONISTA', ['VENDAS_REGISTRAR']);
    gerenteVende = await v.dados.vinculo(loja, 'g-vende', 'GERENTE', ['VENDAS_REGISTRAR', 'CONSUMIDORES_VISUALIZAR']);
    gerenteCadastra = await v.dados.vinculo(loja, 'g-cadastra', 'GERENTE', ['VENDAS_REGISTRAR', 'CONSUMIDORES_VISUALIZAR', 'CONSUMIDORES_GERENCIAR']);
  }, 120_000);

  afterAll(async () => {
    await v?.dados.limparGerentes();
    await db?.destroy();
  });

  it('schema: telefone opcional sempre em par, documento no formato e um só ativo por estabelecimento', async () => {
    const [col] = await v.q<{ whatsapp: string; normalizado: string; documento: string }>(
      `SELECT max(is_nullable) FILTER (WHERE column_name = 'whatsapp') AS whatsapp,
              max(is_nullable) FILTER (WHERE column_name = 'whatsapp_normalized') AS normalizado,
              max(is_nullable) FILTER (WHERE column_name = 'tax_document') AS documento
         FROM information_schema.columns WHERE table_name = 'consumers'`,
    );
    expect(col).toEqual({ whatsapp: 'YES', normalizado: 'YES', documento: 'YES' });
    const [indice] = await v.q<{ def: string }>(`SELECT pg_get_indexdef(to_regclass($1)) AS def`, [TAX_DOCUMENT_UNIQUE_INDEX]);
    expect(indice.def).toMatch(/UNIQUE INDEX .* \(tenant_id, tax_document\) WHERE \(\(tax_document IS NOT NULL\) AND \(merged_into_consumer_id IS NULL\)\)/);
    const inserir = (extra: string, valores: unknown[]) =>
      v.q(`INSERT INTO consumers (id, tenant_id, name${extra ? `, ${extra}` : ''}) VALUES ($1, $2, 'Teste'${valores.map((_, i) => `, $${i + 3}`).join('')})`, [
        `c${Date.now()}${Math.floor(Math.random() * 1e6)}`.slice(0, 30),
        loja.tenantId,
        ...valores,
      ]);
    await expect(inserir('whatsapp', ['11999990000'])).rejects.toMatchObject({ driverError: { constraint: 'ck_consumers_phone_pair' } });
    await expect(inserir('tax_document', ['529.982.247-25'])).rejects.toMatchObject({ driverError: { constraint: 'ck_consumers_tax_document' } });
    await expect(inserir('tax_document', ['12abc34501de35'])).rejects.toMatchObject({ driverError: { constraint: 'ck_consumers_tax_document' } });
  });

  it('só com o nome; com telefone e CPF/CNPJ; vazios não viram inválidos', async () => {
    const so = await cadastrar(loja.dono, { name: 'Bento Sá', whatsapp: '', taxDocument: '' });
    expect(so.consumer).toEqual({ id: so.consumer.id, name: 'Bento Sá', whatsapp: null, email: null, taxDocument: null });
    const [linha] = await v.q<{ w: string | null; n: string | null; d: string | null; k: string | null }>(
      `SELECT whatsapp AS w, whatsapp_normalized AS n, tax_document AS d, phone_match_key AS k FROM consumers WHERE id = $1`,
      [so.consumer.id],
    );
    expect(linha).toEqual({ w: null, n: null, d: null, k: null });

    // Outro cadastro só com o mesmo nome: nome nunca une pessoas.
    const homonimo = await cadastrar(loja.dono, { name: 'Bento Sá' });
    expect(homonimo.consumer.id).not.toBe(so.consumer.id);

    const tel = celular();
    const completo = await cadastrar(gerenteCadastra, { name: 'Cora Lins', whatsapp: tel, taxDocument: '529.982.247-25' });
    expect(completo.consumer).toMatchObject({ name: 'Cora Lins', whatsapp: tel, taxDocument: '52998224725' });
    const cnpj = await cadastrar(loja.dono, { name: 'Oficina Alfa', taxDocument: '12.abc.345/01de-35' });
    expect(cnpj.consumer.taxDocument).toBe('12ABC34501DE35');
  });

  it('documento inválido não chega ao serviço: o DTO recusa com mensagem', () => {
    const r = createConsumerSchema.safeParse({ name: 'Dora', taxDocument: '529.982.247-24' });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0].message).toBe('Informe um CPF ou CNPJ válido.');
  });

  it('duplicidade: CPF/CNPJ de cadastro ativo (409 DOCUMENTO_EM_USO com o cadastro); telefone segue a regra de sempre', async () => {
    const tel = celular();
    const original = await cadastrar(loja.dono, { name: 'Edu Prado', whatsapp: tel, taxDocument: '11.222.333/0001-81' });
    const doc = await recusa(cadastrar(gerenteCadastra, { name: 'Eduardo P.', taxDocument: '11222333000181' }));
    expect(doc).toMatchObject({ status: 409, code: 'DOCUMENTO_EM_USO' });
    expect(doc.corpo.consumers).toEqual([original.consumer]);

    const telefone = await recusa(cadastrar(loja.dono, { name: 'Outra Pessoa', whatsapp: tel }));
    expect(telefone).toMatchObject({ status: 409, code: 'TELEFONE_EM_USO' });
    // Outra pessoa no mesmo telefone continua possível, sem o documento repetido.
    const outra = await cadastrar(loja.dono, { name: 'Filha do Edu', whatsapp: tel, outraPessoa: true });
    expect(outra.consumer.id).not.toBe(original.consumer.id);
    expect((await recusa(cadastrar(loja.dono, { name: 'Filha 2', whatsapp: tel, outraPessoa: true, taxDocument: '11222333000181' }))).code).toBe(
      'DOCUMENTO_EM_USO',
    );
    const [{ n }] = await v.q<{ n: number }>(`SELECT count(*)::int AS n FROM consumers WHERE tenant_id = $1 AND tax_document = '11222333000181'`, [
      loja.tenantId,
    ]);
    expect(n).toBe(1);

    // Edição: o documento de outro cadastro também é recusado; vazio apaga.
    const versao = async (id: string) => (await v.q<{ u: Date }>(`SELECT updated_at AS u FROM consumers WHERE id = $1`, [id]))[0].u.toISOString();
    const editar = async (id: string, taxDocument: string | null) =>
      v.clientes.update(loja.dono.userId, loja.tenantId, id, { taxDocument, expectedUpdatedAt: await versao(id) });
    expect((await recusa(editar(outra.consumer.id, '11222333000181'))).code).toBe('DOCUMENTO_EM_USO');
    expect((await editar(original.consumer.id, null)).taxDocument).toBeNull();
    expect((await editar(outra.consumer.id, '11222333000181')).taxDocument).toBe('11222333000181');
  });

  it('o mesmo documento em outro estabelecimento é outro cadastro; a busca nunca cruza estabelecimentos', async () => {
    const aqui = await cadastrar(loja.dono, { name: 'Ígor Úrsula', taxDocument: '453.178.287-91' });
    const la = await cadastrar(vizinha.dono, { name: 'Ígor Úrsula', taxDocument: '453.178.287-91' }, vizinha);
    expect(la.consumer.id).not.toBe(aqui.consumer.id);
    const daqui = await v.vendas.searchConsumers(vendedora.userId, loja.tenantId, 'igor ursula');
    expect(daqui.consumers.map((c) => c.id)).toEqual([aqui.consumer.id]);
    // Documento completo também acha, só aqui, e nunca devolve o documento.
    const porDoc = await v.vendas.searchConsumers(vendedora.userId, loja.tenantId, '453.178.287-91');
    expect(porDoc.consumers).toEqual([{ id: aqui.consumer.id, name: 'Ígor Úrsula', phoneLast4: null }]);
    // Id de outro estabelecimento: a venda recusa como inexistente.
    const produto = await v.produto(loja, 'Pomada rápida', 10_000, { preco: 2_000 });
    expect((await recusa(v.vender(loja, vendedora, [await v.item(produto, 1_000)], { consumerId: la.consumer.id }))).status).toBe(404);
  });

  it('permissão de cadastrar: quem só vende ou só vê clientes recebe 403; quem cadastra, cadastra; vender sem cadastro continua', async () => {
    for (const quem of [vendedora, gerenteVende]) {
      expect((await recusa(cadastrar(quem, { name: 'Sem Permissão' }))).status).toBe(403);
    }
    const [{ n }] = await v.q<{ n: number }>(`SELECT count(*)::int AS n FROM consumers WHERE tenant_id = $1 AND name = 'Sem Permissão'`, [loja.tenantId]);
    expect(n).toBe(0);
    // Quem só vende continua achando e vinculando clientes pela busca da venda.
    const criado = await cadastrar(gerenteCadastra, { name: 'Lia Gonçalves' });
    const achado = await v.vendas.searchConsumers(vendedora.userId, loja.tenantId, 'LIA GONCALVES');
    expect(achado.consumers.map((c) => c.id)).toEqual([criado.consumer.id]);
    const produto = await v.produto(loja, 'Cera rápida', 10_000, { preco: 1_500 });
    const venda = await v.vender(loja, vendedora, [await v.item(produto, 1_000)], { consumerId: criado.consumer.id });
    expect(venda.sale.consumer).toMatchObject({ id: criado.consumer.id, name: 'Lia Gonçalves' });
    expect((await v.vender(loja, vendedora, [await v.item(produto, 1_000)])).sale.consumer).toBeNull();
  });

  it('reenvio com a mesma chave devolve o mesmo cadastro (rede caiu); outra chave e os mesmos dados sem documento criam outro', async () => {
    const dados = corpo({ name: 'Mila Ávila' });
    const primeiro = await v.clientes.register(loja.dono.userId, loja.tenantId, dados);
    const reenvio = await v.clientes.register(loja.dono.userId, loja.tenantId, dados);
    expect(reenvio).toMatchObject({ repeated: true, consumer: { id: primeiro.consumer.id } });
    const comDoc = corpo({ name: 'Nina Ávila', taxDocument: '71428793860' });
    const a = await v.clientes.register(loja.dono.userId, loja.tenantId, comDoc);
    expect((await v.clientes.register(loja.dono.userId, loja.tenantId, comDoc)).consumer.id).toBe(a.consumer.id);
    expect((await recusa(v.clientes.register(loja.dono.userId, loja.tenantId, { ...comDoc, name: 'Outro nome' }))).code).toBe('CHAVE_REUTILIZADA');
  });

  it('busca do Balcão com ctype C: maiúsculas e acentos não impedem achar o recém-cadastrado', async () => {
    const [ctype] = await v.q<{ c: string }>(`SELECT datctype AS c FROM pg_database WHERE datname = current_database()`);
    // No CI o banco é criado com ctype C; localmente, o teste roda nos dois.
    expect(typeof ctype.c).toBe('string');
    const criado = await cadastrar(loja.dono, { name: 'Ângela Núñez Ótica' });
    for (const termo of ['ângela', 'ANGELA', 'Angela Nunez', 'NÚÑEZ', 'otica', 'ÓTICA']) {
      const r = await v.vendas.searchConsumers(vendedora.userId, loja.tenantId, termo);
      expect(r.consumers.map((c) => c.id), termo).toContain(criado.consumer.id);
    }
    // A tela de Clientes acha do mesmo jeito.
    expect((await v.clientes.search(loja.dono.userId, loja.tenantId, 'ANGELA NUNEZ')).map((c) => c.id)).toContain(criado.consumer.id);
    expect((await v.clientes.listPage(loja.dono.userId, loja.tenantId, { q: 'angela', limit: 20 })).consumers.map((c) => c.id)).toContain(criado.consumer.id);
  });
});
