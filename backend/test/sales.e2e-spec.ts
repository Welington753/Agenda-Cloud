// E2E HTTP das vendas dentro do AppModule real (rota registrada, DI, guard,
// pipe e mapeamento de erro para status), com `DataSource`, os serviços de
// vendas e o `SessionGuard` substituídos. As regras, contra PostgreSQL real:
// test/sales-postgres.db-e2e-spec.ts e test/sales-access-postgres.db-e2e-spec.ts.
import { Test, TestingModule } from '@nestjs/testing';
import { ConflictException, ForbiddenException, INestApplication, NotFoundException } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import { DataSource } from 'typeorm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { SessionGuard } from '../src/auth/session.guard.js';
import { SalesService } from '../src/sales/sales.service.js';
import { SalePaymentsService } from '../src/sales/sale-payments.service.js';
import { SaleDraftsService } from '../src/sales/sale-drafts.service.js';

const FAKE_DATA_SOURCE = { isInitialized: false, destroy: async () => {} } as unknown as DataSource;
const CHAVE = 'chave_de_teste_0001';
const ITEM = { productId: 'p1', quantityMilli: 2000, expectedUnit: 'UN', expectedSuggestedPriceCents: 1500, unitPriceCents: 1500 };

describe('rotas de vendas (e2e)', () => {
  let app: INestApplication<App>;
  const vendas = { catalog: vi.fn(), catalogCategories: vi.fn(), searchConsumers: vi.fn(), create: vi.fn(), createTyped: vi.fn(), list: vi.fn(), get: vi.fn(), cancel: vi.fn(), purchases: vi.fn(), receivable: vi.fn() };
  const recebimentos = { record: vi.fn(), refund: vi.fn(), list: vi.fn() };
  const esperas = { list: vi.fn(), get: vi.fn(), create: vi.fn(), update: vi.fn(), discard: vi.fn() };

  beforeEach(async () => {
    for (const grupo of [vendas, recebimentos, esperas]) for (const fn of Object.values(grupo)) fn.mockReset().mockResolvedValue({ ok: true });
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DataSource)
      .useValue(FAKE_DATA_SOURCE)
      .overrideProvider(SalesService)
      .useValue(vendas)
      .overrideProvider(SalePaymentsService)
      .useValue(recebimentos)
      .overrideProvider(SaleDraftsService)
      .useValue(esperas)
      .overrideGuard(SessionGuard)
      .useValue({
        canActivate: (context: { switchToHttp: () => { getRequest: () => Record<string, unknown> } }) => {
          context.switchToHttp().getRequest().auth = { userId: 'user_1', sessionId: 'session_1' };
          return true;
        },
      })
      .compile();
    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  const servidor = () => request(app.getHttpServer());

  it('catálogo e busca de clientes: rotas fixas antes de :saleId, sem cache', async () => {
    const r = await servidor().get('/tenants/t1/sales/catalog?q=pomada').expect(200);
    expect(r.headers['cache-control']).toBe('private, no-store');
    expect(vendas.catalog).toHaveBeenCalledWith('user_1', 't1', { q: 'pomada' });
    await servidor().get('/tenants/t1/sales/consumers?q=Ana').expect(200);
    expect(vendas.searchConsumers).toHaveBeenCalledWith('user_1', 't1', 'Ana');
    await servidor().get('/tenants/t1/sales/payments?scope=all&from=2026-11-01&to=2026-11-30').expect(200);
    expect(recebimentos.list).toHaveBeenCalledWith('user_1', 't1', { scope: 'all', from: '2026-11-01', to: '2026-11-30' });
    expect(vendas.get).not.toHaveBeenCalled();
  });

  it('Balcão: categorias do catálogo e filtros por categoria e subcategoria, estritos', async () => {
    const r = await servidor().get('/tenants/t1/sales/catalog/categories').expect(200);
    expect(r.headers['cache-control']).toBe('private, no-store');
    expect(vendas.catalogCategories).toHaveBeenCalledWith('user_1', 't1');
    await servidor().get('/tenants/t1/sales/catalog?categoryId=cat_1&subcategoryId=sub_1').expect(200);
    expect(vendas.catalog).toHaveBeenLastCalledWith('user_1', 't1', { categoryId: 'cat_1', subcategoryId: 'sub_1' });
    await servidor().get('/tenants/t1/sales/catalog?categoryId=cat_1&withoutSubcategory=true&q=pente').expect(200);
    expect(vendas.catalog).toHaveBeenLastCalledWith('user_1', 't1', { categoryId: 'cat_1', withoutSubcategory: 'true', q: 'pente' });
    // Subcategoria sem categoria, as duas escolhas juntas ou valor inventado: 400.
    await servidor().get('/tenants/t1/sales/catalog?subcategoryId=sub_1').expect(400);
    await servidor().get('/tenants/t1/sales/catalog?categoryId=cat_1&subcategoryId=sub_1&withoutSubcategory=true').expect(400);
    await servidor().get('/tenants/t1/sales/catalog?categoryId=cat_1&withoutSubcategory=false').expect(400);
    await servidor().get('/tenants/t1/sales/catalog?category=cat_1').expect(400);
    expect(vendas.catalog).toHaveBeenCalledTimes(2);
    expect(vendas.get).not.toHaveBeenCalled();
  });

  it('lista "A receber": rota fixa antes de :saleId, sem cache, busca e cursor validados', async () => {
    const r = await servidor().get('/tenants/t1/sales/receivable?q=Ana').expect(200);
    expect(r.headers['cache-control']).toBe('private, no-store');
    expect(vendas.receivable).toHaveBeenCalledWith('user_1', 't1', { q: 'Ana' });
    await servidor().get('/tenants/t1/sales/receivable').expect(200);
    expect(vendas.receivable).toHaveBeenLastCalledWith('user_1', 't1', {});
    expect(vendas.get).not.toHaveBeenCalled();
    // Corpo estrito: escopo, situação ou qualquer outro campo é recusado.
    await servidor().get('/tenants/t1/sales/receivable?scope=all').expect(400);
    await servidor().get('/tenants/t1/sales/receivable?q=').expect(400);
    expect(vendas.receivable).toHaveBeenCalledTimes(2);
    vendas.receivable.mockRejectedValueOnce(new ForbiddenException('sem permissão'));
    await servidor().get('/tenants/t1/sales/receivable').expect(403);
  });

  it('busca de clientes com 1 caractere: 400 sem chamar o serviço', async () => {
    await servidor().get('/tenants/t1/sales/consumers?q=A').expect(400);
    expect(vendas.searchConsumers).not.toHaveBeenCalled();
  });

  it('POST venda: 200 com o corpo validado; consulta própria por padrão', async () => {
    const corpo = { requestKey: CHAVE, consumerId: null, items: [ITEM] };
    await servidor().post('/tenants/t1/sales').send(corpo).expect(200);
    expect(vendas.create).toHaveBeenCalledWith('user_1', 't1', corpo);
    await servidor().get('/tenants/t1/sales').expect(200);
    expect(vendas.list).toHaveBeenCalledWith('user_1', 't1', { scope: 'mine' });
  });

  it.each([
    ['total no corpo', { requestKey: CHAVE, consumerId: null, items: [ITEM], totalCents: 3000 }],
    ['linha no corpo', { requestKey: CHAVE, consumerId: null, items: [{ ...ITEM, lineTotalCents: 3000 }] }],
    ['produto repetido', { requestKey: CHAVE, consumerId: null, items: [ITEM, ITEM] }],
    ['quantidade com vírgula', { requestKey: CHAVE, consumerId: null, items: [{ ...ITEM, quantityMilli: 1.5 }] }],
    ['preço zero', { requestKey: CHAVE, consumerId: null, items: [{ ...ITEM, unitPriceCents: 0 }] }],
    ['cliente pelo texto', { requestKey: CHAVE, consumerName: 'Ana', items: [ITEM] }],
  ])('POST venda com %s: 400', async (_, corpo) => {
    await servidor().post('/tenants/t1/sales').send(corpo).expect(400);
    expect(vendas.create).not.toHaveBeenCalled();
  });

  it('POST venda digitada: rota própria, corpo estrito, sem cache; nunca cai em :saleId', async () => {
    const corpo = { requestKey: CHAVE, consumerId: null, description: '  Corte  avulso ', amountCents: 4500 };
    const r = await servidor().post('/tenants/t1/sales/typed').send(corpo).expect(200);
    expect(r.headers['cache-control']).toBe('private, no-store');
    expect(vendas.createTyped).toHaveBeenCalledWith('user_1', 't1', { ...corpo, description: 'Corte avulso' });
    await servidor().post('/tenants/t1/sales/typed').send({ requestKey: CHAVE, consumerId: 'c1', amountCents: 1 }).expect(200);
    expect(vendas.createTyped).toHaveBeenLastCalledWith('user_1', 't1', { requestKey: CHAVE, consumerId: 'c1', description: null, amountCents: 1 });
    for (const ruim of [
      { requestKey: CHAVE, consumerId: null, amountCents: 0 },
      { requestKey: CHAVE, consumerId: null, amountCents: -100 },
      { requestKey: CHAVE, consumerId: null, amountCents: 10.5 },
      { requestKey: CHAVE, consumerId: null, amountCents: '45,00' },
      { requestKey: CHAVE, consumerId: null, amountCents: 100, items: [ITEM] },
      { requestKey: CHAVE, consumerId: null, amountCents: 100, productId: 'p1' },
      { requestKey: CHAVE, consumerId: null, amountCents: 100, kind: 'PRODUTOS' },
      { requestKey: CHAVE, consumerId: null, amountCents: 100, approval: { approverMembershipId: 'm1', password: 'x' } },
      { consumerId: null, amountCents: 100 },
    ]) {
      await servidor().post('/tenants/t1/sales/typed').send(ruim).expect(400);
    }
    expect(vendas.createTyped).toHaveBeenCalledTimes(2);
    expect(vendas.create).not.toHaveBeenCalled();
    vendas.createTyped.mockRejectedValueOnce(new ForbiddenException({ code: 'X', message: 'sem permissão' }));
    await servidor().post('/tenants/t1/sales/typed').send(corpo).expect(403);
  });

  it('venda em espera: rotas fixas antes de :saleId, corpo estrito por tipo, sem cache', async () => {
    const produtos = { requestKey: CHAVE, kind: 'PRODUTOS', consumerId: null, items: [ITEM] };
    const r = await servidor().post('/tenants/t1/sales/drafts').send(produtos).expect(200);
    expect(r.headers['cache-control']).toBe('private, no-store');
    expect(esperas.create).toHaveBeenCalledWith('user_1', 't1', produtos);
    const digitada = { requestKey: CHAVE, kind: 'DIGITADA', consumerId: 'c1', description: '  Corte  avulso ', amountCents: 4500 };
    await servidor().post('/tenants/t1/sales/drafts').send(digitada).expect(200);
    expect(esperas.create).toHaveBeenLastCalledWith('user_1', 't1', { ...digitada, description: 'Corte avulso' });
    await servidor().get('/tenants/t1/sales/drafts').expect(200);
    expect(esperas.list).toHaveBeenCalledWith('user_1', 't1');
    expect(vendas.get).not.toHaveBeenCalled();
    await servidor().get('/tenants/t1/sales/drafts/d1').expect(200);
    expect(esperas.get).toHaveBeenCalledWith('user_1', 't1', 'd1');
    await servidor().put('/tenants/t1/sales/drafts/d1').send({ ...produtos, expectedVersion: 2 }).expect(200);
    expect(esperas.update).toHaveBeenCalledWith('user_1', 't1', 'd1', { ...produtos, expectedVersion: 2 });
    await servidor().post('/tenants/t1/sales/drafts/d1/discard').send({ expectedVersion: 2 }).expect(200);
    expect(esperas.discard).toHaveBeenCalledWith('user_1', 't1', 'd1', { expectedVersion: 2 });
    for (const ruim of [
      { ...produtos, kind: 'OUTRO' },
      { ...produtos, items: [] },
      { ...produtos, amountCents: 100 },
      { ...produtos, totalCents: 3000 },
      { requestKey: CHAVE, kind: 'DIGITADA', consumerId: null, description: null, amountCents: 0 },
      { requestKey: CHAVE, kind: 'DIGITADA', consumerId: null, description: null, amountCents: 100, items: [ITEM] },
      { requestKey: CHAVE, kind: 'PRODUTOS', consumerId: null, items: [ITEM], expectedVersion: 1 },
      { kind: 'PRODUTOS', consumerId: null, items: [ITEM] },
    ]) {
      await servidor().post('/tenants/t1/sales/drafts').send(ruim).expect(400);
    }
    expect(esperas.create).toHaveBeenCalledTimes(2);
    await servidor().put('/tenants/t1/sales/drafts/d1').send(produtos).expect(400);
    await servidor().post('/tenants/t1/sales/drafts/d1/discard').send({}).expect(400);
    await servidor().post('/tenants/t1/sales/drafts/d1/discard').send({ expectedVersion: 1, motivo: 'x' }).expect(400);
    esperas.get.mockRejectedValueOnce(new NotFoundException({ code: 'ESPERA_NAO_ENCONTRADA', message: 'não existe' }));
    const nao = await servidor().get('/tenants/t1/sales/drafts/d2').expect(404);
    expect(nao.body.code).toBe('ESPERA_NAO_ENCONTRADA');
    esperas.update.mockRejectedValueOnce(new ConflictException({ code: 'ESPERA_ALTERADA', message: 'alterada', version: 3 }));
    const alterada = await servidor().put('/tenants/t1/sales/drafts/d1').send({ ...produtos, expectedVersion: 2 }).expect(409);
    expect(alterada.body).toMatchObject({ code: 'ESPERA_ALTERADA', version: 3 });
  });

  it('confirmar a partir da espera: a referência vai no corpo da venda (id e versão), estrita', async () => {
    const draft = { id: 'd1', version: 2 };
    await servidor().post('/tenants/t1/sales').send({ requestKey: CHAVE, consumerId: null, items: [ITEM], draft }).expect(200);
    expect(vendas.create).toHaveBeenCalledWith('user_1', 't1', { requestKey: CHAVE, consumerId: null, items: [ITEM], draft });
    await servidor().post('/tenants/t1/sales/typed').send({ requestKey: CHAVE, consumerId: null, amountCents: 100, draft }).expect(200);
    expect(vendas.createTyped).toHaveBeenCalledWith('user_1', 't1', { requestKey: CHAVE, consumerId: null, description: null, amountCents: 100, draft });
    for (const ruim of [{ id: 'd1' }, { version: 1 }, { id: 'd1', version: 0 }, { ...draft, kind: 'PRODUTOS' }]) {
      await servidor().post('/tenants/t1/sales').send({ requestKey: CHAVE, consumerId: null, items: [ITEM], draft: ruim }).expect(400);
    }
    expect(vendas.create).toHaveBeenCalledTimes(1);
  });

  it('cancelamento e estorno levam a sessão (senha confirmada há pouco)', async () => {
    await servidor().post('/tenants/t1/sales/s1/cancel').send({ reason: 'Cliente desistiu' }).expect(200);
    expect(vendas.cancel).toHaveBeenCalledWith('user_1', 'session_1', 't1', 's1', { reason: 'Cliente desistiu' });
    await servidor().post('/tenants/t1/sales/payments/pg1/refund').send({ reason: 'Pagamento duplicado' }).expect(200);
    expect(recebimentos.refund).toHaveBeenCalledWith('user_1', 'session_1', 't1', 'pg1', { reason: 'Pagamento duplicado' });
    await servidor().post('/tenants/t1/sales/s1/cancel').send({ reason: 'x' }).expect(400);
  });

  it('autorização pontual: quem autoriza e a senha no corpo da própria operação, sem campo a mais', async () => {
    const approval = { approverMembershipId: 'm_dono', password: 'senha-de-teste-123' };
    await servidor().post('/tenants/t1/sales/s1/cancel').send({ reason: 'Cliente desistiu', approval }).expect(200);
    expect(vendas.cancel).toHaveBeenCalledWith('user_1', 'session_1', 't1', 's1', { reason: 'Cliente desistiu', approval });
    await servidor().post('/tenants/t1/sales/payments/pg1/refund').send({ reason: 'Pagamento duplicado', approval }).expect(200);
    expect(recebimentos.refund).toHaveBeenCalledWith('user_1', 'session_1', 't1', 'pg1', { reason: 'Pagamento duplicado', approval });
    await servidor().post('/tenants/t1/sales').send({ requestKey: CHAVE, consumerId: null, items: [ITEM], approval }).expect(200);
    for (const ruim of [
      { approverMembershipId: 'm_dono' },
      { password: 'senha' },
      { ...approval, tenantId: 't2' },
      { ...approval, approvedUntil: '2030-01-01' },
      { ...approval, password: '' },
      { ...approval, approverMembershipId: 'id com espaço' },
    ]) {
      const r = await servidor().post('/tenants/t1/sales/s1/cancel').send({ reason: 'Cliente desistiu', approval: ruim }).expect(400);
      // A recusa nunca ecoa a senha.
      expect(JSON.stringify(r.body)).not.toContain('senha-de-teste-123');
    }
    vendas.cancel.mockRejectedValueOnce(new ForbiddenException({ code: 'AUTORIZACAO_INVALIDA', message: 'x' }));
    const r = await servidor().post('/tenants/t1/sales/s1/cancel').send({ reason: 'Cliente desistiu', approval }).expect(403);
    expect(r.body.code).toBe('AUTORIZACAO_INVALIDA');
  });

  it('recebimento: sem valor no corpo; detalhe e compras na ficha', async () => {
    const corpo = { requestKey: CHAVE, method: 'PIX', receivedOn: '2026-11-25' };
    await servidor().post('/tenants/t1/sales/s1/payments').send(corpo).expect(200);
    expect(recebimentos.record).toHaveBeenCalledWith('user_1', 't1', 's1', { ...corpo, notes: null });
    await servidor().post('/tenants/t1/sales/s1/payments').send({ ...corpo, amountCents: 100 }).expect(400);
    await servidor().get('/tenants/t1/sales/s1').expect(200);
    expect(vendas.get).toHaveBeenCalledWith('user_1', 't1', 's1');
    await servidor().get('/tenants/t1/consumers/c1/purchases').expect(200);
    expect(vendas.purchases).toHaveBeenCalledWith('user_1', 't1', 'c1', {});
  });

  it('recusas do serviço viram 403, 404 e 409 com o código', async () => {
    vendas.create.mockRejectedValueOnce(new ForbiddenException({ code: 'PRECO_NAO_AUTORIZADO', message: 'x' }));
    const r1 = await servidor().post('/tenants/t1/sales').send({ requestKey: CHAVE, consumerId: null, items: [ITEM] }).expect(403);
    expect(r1.body.code).toBe('PRECO_NAO_AUTORIZADO');
    vendas.get.mockRejectedValueOnce(new NotFoundException('Venda não encontrada.'));
    await servidor().get('/tenants/t1/sales/s9').expect(404);
    vendas.cancel.mockRejectedValueOnce(new ConflictException({ code: 'RECEBIMENTO_ATIVO', message: 'x' }));
    const r2 = await servidor().post('/tenants/t1/sales/s1/cancel').send({ reason: 'Cliente desistiu' }).expect(409);
    expect(r2.body.code).toBe('RECEBIMENTO_ATIVO');
  });
});
