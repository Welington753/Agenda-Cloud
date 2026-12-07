// "Disponível no PDV" (docs/plans/pdv-balcao.md, seção 3.2) pelos serviços de
// verdade contra PostgreSQL descartável, com dados fictícios: retirar e
// recolocar sem arquivar; quem pode; o filtro no catálogo, na busca, nas
// categorias, nas subcategorias e nas contagens; o preço de venda exigido à
// parte; o produto retirado com a venda no carrinho ou em espera; as vendas
// antigas; a corrida com a confirmação; e a migration
// ProductPdvAvailability1795564800000.
//
// O banco é dividido com os outros specs: no fim, os vínculos individuais
// criados aqui voltam a LEGADO sem ajustes e deixam de ser GERENTE
// (`pilot-team-manager-check` lista os estabelecimentos com gerente ativo).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DataSource } from 'typeorm';
import { ProductPdvAvailability1795564800000 } from '../src/migrations/1795564800000-ProductPdvAvailability.js';
import { SaleDraftsService } from '../src/sales/sale-drafts.service.js';
import type { CreateSaleDraftDto } from '../src/sales/sales.dto.js';
import { IndividualAccessService } from '../src/team/individual-access.service.js';
import { abrirBanco, codigoDe, erroDe, novaChave, novoId, statusDe, urlDoBancoDescartavel, type Estabelecimento, type Pessoa } from './support/estoque.js';
import { apoioDeVendas } from './support/vendas.js';

const url = urlDoBancoDescartavel();

describe.skipIf(!url)('disponível no PDV pelos serviços reais', () => {
  let db: DataSource;
  let v: ReturnType<typeof apoioDeVendas>;
  let esperas: SaleDraftsService;
  let individual: IndividualAccessService;
  let est: Estabelecimento;
  let marca: string;
  const nossos: string[] = [];

  async function criar(nome: string, granted: string[]): Promise<Pessoa> {
    const r = await individual.create(est.dono.userId, est.dono.sessionId, est.tenantId, {
      requestKey: novaChave(),
      name: `${nome} Fictícia`,
      username: `${marca}.${nome.toLowerCase()}`,
      password: `senha-ficticia-${nome.toLowerCase()}-pdv-1`,
      jobTitle: null,
      professionalId: null,
      granted: granted as never,
      approval: [] as never,
    });
    nossos.push(r.membershipId);
    return { userId: r.userId, sessionId: '', membershipId: r.membershipId };
  }

  const retirar = (e: Estabelecimento, id: string, quem: Pessoa = e.dono) => v.produtos.setPdvAvailable(quem.userId, e.tenantId, id, false);
  const recolocar = (e: Estabelecimento, id: string, quem: Pessoa = e.dono) => v.produtos.setPdvAvailable(quem.userId, e.tenantId, id, true);
  const catalogo = async (e: Estabelecimento, query: Record<string, unknown> = {}) =>
    (await v.vendas.catalog(e.dono.userId, e.tenantId, query as never)).products.map((p) => p.name);
  const categorias = async (e: Estabelecimento) =>
    (await v.vendas.catalogCategories(e.dono.userId, e.tenantId)).categories.map((c) => ({
      nome: c.name,
      n: c.productCount,
      sem: c.withoutSubcategoryCount,
      subs: c.subcategories.map((s) => [s.name, s.productCount]),
    }));
  const guardar = async (e: Estabelecimento, quem: Pessoa, ids: string[]) =>
    esperas.create(quem.userId, e.tenantId, {
      requestKey: novaChave(),
      kind: 'PRODUTOS',
      consumerId: null,
      items: await Promise.all(ids.map((id) => v.item(id, 1_000))),
    } as CreateSaleDraftDto);
  const contar = async (sql: string, params: unknown[]) => (await v.q<{ n: number }>(sql, params))[0].n;
  const vendasDe = (e: Estabelecimento) => contar(`SELECT count(*)::int AS n FROM sales WHERE tenant_id = $1`, [e.tenantId]);

  beforeAll(async () => {
    db = await abrirBanco(url!);
    marca = `pd${novoId().slice(0, 6)}`;
    v = apoioDeVendas(db, marca);
    esperas = new SaleDraftsService(db);
    individual = new IndividualAccessService(db);
    est = await v.loja('pdv');
  }, 180_000);

  afterAll(async () => {
    if (v && nossos.length) {
      await v.q(`DELETE FROM membership_permission_overrides WHERE membership_id = ANY($1::varchar[])`, [nossos]);
      await v.q(`UPDATE memberships SET access_model = 'LEGADO', role = 'RECEPCIONISTA', job_title = NULL WHERE id = ANY($1::varchar[])`, [nossos]);
    }
    await v?.dados.limparGerentes();
    await db?.destroy();
  });

  it('retirado: some do catálogo, da busca, das categorias, subcategorias e contagens; continua no Estoque; recolocado, volta', async () => {
    const loja = await v.loja('pdv-filtro');
    const dono = loja.dono.userId;
    const revenda = v.categoriaDe.get(loja.tenantId)!;
    const comSubs = await v.categorias.createSubcategory(dono, loja.tenantId, revenda, { name: 'Finalizadores' });
    const sub = comSubs.subcategories[0].id;
    const barba = (await v.categorias.create(dono, loja.tenantId, { name: 'Barba' })).id;
    const gel = await v.produto(loja, 'Gel', 5_000, { subcategoryId: sub });
    await v.produto(loja, 'Pomada', 5_000, { subcategoryId: sub });
    const pente = await v.produto(loja, 'Pente', 5_000);
    const oleo = await v.produto(loja, 'Óleo', 5_000, { categoryId: barba });
    expect(await catalogo(loja)).toHaveLength(4);
    expect(await categorias(loja)).toEqual([
      { nome: 'Barba', n: 1, sem: 1, subs: [] },
      { nome: 'Revenda', n: 3, sem: 1, subs: [['Finalizadores', 2]] },
    ]);

    const r = await retirar(loja, gel);
    expect(r).toMatchObject({ id: gel, pdvAvailable: false, archived: false, balanceMilli: 5_000, salePriceCents: 1_000 });
    await retirar(loja, oleo);
    expect((await catalogo(loja)).sort()).toEqual(['Pente', 'Pomada']);
    expect(await catalogo(loja, { q: 'gel' })).toEqual([]);
    expect(await catalogo(loja, { categoryId: revenda, subcategoryId: sub })).toEqual(['Pomada']);
    // A categoria que só tinha o produto retirado some; as contagens acompanham.
    expect(await categorias(loja)).toEqual([{ nome: 'Revenda', n: 2, sem: 1, subs: [['Finalizadores', 1]] }]);
    await retirar(loja, pente);
    expect(await catalogo(loja, { categoryId: revenda, withoutSubcategory: true })).toEqual([]);
    expect(await categorias(loja)).toEqual([{ nome: 'Revenda', n: 1, sem: 0, subs: [['Finalizadores', 1]] }]);

    // No Estoque: na lista de ativos, editável (a edição não mexe na marcação)
    // e movimentável.
    const ativos = (await v.produtos.list(dono, loja.tenantId, { status: 'ACTIVE' })).products;
    expect(ativos.map((p) => [p.name, p.pdvAvailable]).sort()).toEqual([['Gel', false], ['Pente', false], ['Pomada', true], ['Óleo', false]].sort());
    const atual = await v.produtos.get(dono, loja.tenantId, gel);
    const editado = await v.produtos.update(dono, loja.tenantId, gel, {
      name: 'Gel forte',
      description: null,
      internalCode: null,
      categoryId: revenda,
      subcategoryId: sub,
      purpose: 'VENDA',
      unit: 'UN',
      minQuantityMilli: 0,
      expectedUpdatedAt: atual.updatedAt,
    });
    expect(editado).toMatchObject({ name: 'Gel forte', pdvAvailable: false, salePriceCents: 1_000 });
    await v.movimentos.create(dono, loja.tenantId, { requestKey: novaChave(), productId: gel, kind: 'ENTRADA_COMPRA', quantityMilli: 2_000, expectedUnit: 'UN', reason: null });
    expect(await v.saldo(gel)).toBe(7_000);

    expect(await recolocar(loja, gel)).toMatchObject({ pdvAvailable: true, balanceMilli: 7_000 });
    expect(await catalogo(loja, { q: 'gel' })).toEqual(['Gel forte']);
  });

  it('preço de venda maior que zero continua exigido: recolocar sem preço não põe no Balcão', async () => {
    const semPreco = await v.produto(est, 'Brinde sem preço', 5_000, { preco: null });
    await retirar(est, semPreco);
    expect(await recolocar(est, semPreco)).toMatchObject({ pdvAvailable: true, salePriceCents: null });
    expect(await catalogo(est, { q: 'Brinde sem' })).toEqual([]);
    expect(await codigoDe(v.vender(est, est.dono, [await v.item(semPreco, 1_000, 500)]))).toBe('PRODUTO_SEM_PRECO');
  });

  it('quem pode: a permissão de produtos do estoque; vender ou movimentar não basta; produto de outro estabelecimento, 404', async () => {
    const produto = await v.produto(est, 'Espuma', 5_000);
    const cadastra = await criar('Carla', ['ESTOQUE_VISUALIZAR', 'ESTOQUE_PRODUTOS']);
    const movimenta = await criar('Mara', ['ESTOQUE_VISUALIZAR', 'ESTOQUE_MOVIMENTAR']);
    const vende = await criar('Vera', ['VENDAS_REGISTRAR', 'VENDAS_ALTERAR_PRECO']);
    const gerenteQueVe = await v.dados.vinculo(est, 'gerente-ve', 'GERENTE', ['ESTOQUE_VISUALIZAR']);
    const gerenteQueOpera = await v.dados.vinculo(est, 'gerente-opera', 'GERENTE', ['ESTOQUE_VISUALIZAR', 'ESTOQUE_GERENCIAR']);
    for (const quem of [movimenta, vende, gerenteQueVe]) {
      expect(await statusDe(retirar(est, produto, quem))).toBe(403);
    }
    expect(await v.produtos.get(est.dono.userId, est.tenantId, produto)).toMatchObject({ pdvAvailable: true });
    expect(await retirar(est, produto, cadastra)).toMatchObject({ pdvAvailable: false });
    for (const quem of [movimenta, vende, gerenteQueVe]) {
      expect(await statusDe(recolocar(est, produto, quem))).toBe(403);
    }
    expect(await recolocar(est, produto, gerenteQueOpera)).toMatchObject({ pdvAvailable: true });

    const vizinha = await v.loja('pdv-vizinha');
    const deFora = await v.produto(vizinha, 'Da vizinha', 5_000);
    expect(await statusDe(retirar(est, deFora))).toBe(404);
    expect(await statusDe(v.produtos.setPdvAvailable(est.dono.userId, vizinha.tenantId, deFora, false))).toBe(404);
    expect(await v.produtos.get(vizinha.dono.userId, vizinha.tenantId, deFora)).toMatchObject({ pdvAvailable: true });
  });

  it('repetir não grava de novo; cada mudança fica na auditoria; arquivado recusa e guarda a marcação', async () => {
    const produto = await v.produto(est, 'Talco', 5_000);
    const auditorias = () =>
      v.q<{ summary: string; antes: boolean; depois: boolean }>(
        `SELECT summary, (previous_data->>'pdvAvailable')::boolean AS antes, (new_data->>'pdvAvailable')::boolean AS depois
           FROM audit_logs WHERE tenant_id = $1 AND new_data->>'productId' = $2 AND new_data ? 'pdvAvailable' ORDER BY occurred_at, id`,
        [est.tenantId, produto],
      );
    const primeira = await retirar(est, produto);
    const repetida = await retirar(est, produto);
    expect(repetida.updatedAt).toBe(primeira.updatedAt);
    expect(await auditorias()).toEqual([{ summary: 'Produto de estoque "Talco" retirado do PDV (continua no estoque).', antes: true, depois: false }]);
    await v.produtos.archive(est.dono.userId, est.tenantId, produto);
    expect(await codigoDe(recolocar(est, produto))).toBe('PRODUTO_ARQUIVADO');
    expect(await v.produtos.reactivate(est.dono.userId, est.tenantId, produto)).toMatchObject({ archived: false, pdvAvailable: false });
    expect(await catalogo(est, { q: 'Talco' })).toEqual([]);
    await recolocar(est, produto);
    expect(await auditorias()).toHaveLength(2);
  });

  it('retirado com o produto no carrinho: a confirmação recusa, cita só ele e nada é gravado; sem ele, os demais vendem', async () => {
    const fica = await v.produto(est, 'Navalha', 5_000);
    const sai = await v.produto(est, 'Loção', 5_000);
    const tambem = await v.produto(est, 'Sabonete', 5_000);
    const carrinho = [await v.item(fica, 1_000), await v.item(sai, 1_000), await v.item(tambem, 1_000)];
    await retirar(est, sai);
    const antes = await vendasDe(est);
    const recusa = await erroDe(v.vender(est, est.dono, carrinho));
    expect(recusa.getStatus?.()).toBe(409);
    expect(recusa.getResponse?.()).toMatchObject({
      code: 'PRODUTO_PAUSADO_NO_PDV',
      message: '"Loção" foi retirado do PDV no Estoque. Tire-o da venda ou recoloque-o no PDV.',
      products: [{ productId: sai, name: 'Loção' }],
    });
    await retirar(est, tambem);
    expect((await erroDe(v.vender(est, est.dono, carrinho))).getResponse?.()).toMatchObject({
      message: '2 produtos da venda foram retirados do PDV no Estoque. Tire-os da venda ou recoloque-os no PDV.',
      products: [{ productId: sai }, { productId: tambem }],
    });
    expect(await vendasDe(est)).toBe(antes);
    expect([await v.saldo(fica), await v.saldo(sai), await v.saldo(tambem)]).toEqual([5_000, 5_000, 5_000]);
    const venda = await v.vender(est, est.dono, [carrinho[0]]);
    expect(venda.created).toBe(true);
    expect(await v.saldo(fica)).toBe(4_000);
  });

  it('retirado com a venda em espera: a retomada avisa, a confirmação recusa e mantém a espera; sem o item, sai uma venda', async () => {
    const fica = await v.produto(est, 'Escova', 5_000);
    const sai = await v.produto(est, 'Tônico', 5_000);
    const { draft } = await guardar(est, est.dono, [fica, sai]);
    await retirar(est, sai);
    const retomada = (await esperas.get(est.dono.userId, est.tenantId, draft.id)).draft;
    expect(retomada.changes).toEqual([{ productId: sai, name: 'Tônico', code: 'PRODUTO_PAUSADO_NO_PDV' }]);
    expect(retomada.lines.map((l) => [l.productId, l.visible])).toEqual([[fica, true], [sai, false]]);

    const antes = await vendasDe(est);
    const ref = { draft: { id: draft.id, version: draft.version } };
    expect(await codigoDe(v.vender(est, est.dono, [await v.item(fica, 1_000), await v.item(sai, 1_000)], ref))).toBe('PRODUTO_PAUSADO_NO_PDV');
    expect(await vendasDe(est)).toBe(antes);
    const mantida = (await esperas.get(est.dono.userId, est.tenantId, draft.id)).draft;
    expect(mantida).toMatchObject({ version: draft.version, itemCount: 2 });

    // Arquivado vence: o aviso passa a ser o de indisponível.
    await v.produtos.archive(est.dono.userId, est.tenantId, sai);
    expect((await esperas.get(est.dono.userId, est.tenantId, draft.id)).draft.changes).toEqual([{ productId: sai, name: 'Tônico', code: 'PRODUTO_INDISPONIVEL' }]);

    expect((await v.vender(est, est.dono, [await v.item(fica, 1_000)], ref)).created).toBe(true);
    expect(await vendasDe(est)).toBe(antes + 1);
    expect(await codigoDe(esperas.get(est.dono.userId, est.tenantId, draft.id))).toBe('ESPERA_NAO_ENCONTRADA');
    expect([await v.saldo(fica), await v.saldo(sai)]).toEqual([4_000, 5_000]);
  });

  it('vendas antigas intactas: consulta igual, reenvio devolve a original, recebimento e cancelamento seguem', async () => {
    const produto = await v.produto(est, 'Cera', 5_000);
    const corpo = { requestKey: novaChave(), consumerId: null, items: [await v.item(produto, 2_000)] };
    const { sale } = await v.vendas.create(est.dono.userId, est.tenantId, corpo);
    await retirar(est, produto);
    expect(await v.vendas.get(est.dono.userId, est.tenantId, sale.id)).toEqual(sale);
    const reenvio = await v.vendas.create(est.dono.userId, est.tenantId, corpo);
    expect(reenvio).toMatchObject({ created: false, sale: { id: sale.id, totalCents: sale.totalCents } });
    expect(reenvio.sale.items).toEqual(sale.items);
    expect(await v.saldo(produto)).toBe(3_000);
    await v.reconfirmarSenha(est.dono);
    await v.vendas.cancel(est.dono.userId, est.dono.sessionId, est.tenantId, sale.id, { reason: 'Cliente desistiu' });
    expect(await v.saldo(produto)).toBe(5_000);
    expect(await v.produtos.get(est.dono.userId, est.tenantId, produto)).toMatchObject({ pdvAvailable: false, archived: false });
  });

  it('retirada em andamento no momento da confirmação: a venda espera a trava e é recusada', async () => {
    const produto = await v.produto(est, 'Gilete', 5_000);
    const item = await v.item(produto, 1_000);
    const outra = db.createQueryRunner();
    await outra.connect();
    try {
      await outra.startTransaction();
      await outra.query(`UPDATE stock_products SET pdv_available = false WHERE id = $1`, [produto]);
      const [{ pid }] = (await outra.query(`SELECT pg_backend_pid() AS pid`)) as { pid: number }[];
      const venda = codigoDe(v.vender(est, est.dono, [item]));
      // A venda está mesmo parada na trava do produto antes da confirmação.
      await expect
        .poll(() => contar(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE $1::int = ANY(pg_blocking_pids(pid))`, [pid]), { timeout: 10_000 })
        .toBeGreaterThan(0);
      await outra.commitTransaction();
      expect(await venda).toBe('PRODUTO_PAUSADO_NO_PDV');
    } finally {
      if (outra.isTransactionActive) await outra.rollbackTransaction();
      await outra.release();
    }
    expect(await v.saldo(produto)).toBe(5_000);
  });

  it('migration: todo produto existente fica disponível; o down recusa com produto retirado', async () => {
    const produto = await v.produto(est, 'Antigo', 5_000);
    const migration = new ProductPdvAvailability1795564800000();
    const tx = db.createQueryRunner();
    await tx.connect();
    try {
      await tx.startTransaction();
      await tx.query(`UPDATE stock_products SET pdv_available = (id <> $1)`, [produto]);
      await expect(migration.down(tx)).rejects.toThrow('só para frente');
      await tx.query(`UPDATE stock_products SET pdv_available = true`);
      const total = async () => ((await tx.query(`SELECT count(*)::int AS n, sum(balance_milli)::text AS saldo FROM stock_products`)) as unknown[])[0];
      const antes = await total();
      await migration.down(tx);
      await migration.up(tx);
      expect(await total()).toEqual(antes);
      expect(await tx.query(`SELECT count(*)::int AS n FROM stock_products WHERE NOT pdv_available`)).toEqual([{ n: 0 }]);
    } finally {
      await tx.rollbackTransaction();
      await tx.release();
    }
  });
});
