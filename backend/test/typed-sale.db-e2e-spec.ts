// Venda digitada (docs/plans/pdv-balcao.md, seção 3.3) pelos serviços de
// verdade contra PostgreSQL descartável, com dados fictícios: registro (uma
// linha sem produto, sem estoque), repetição pela chave, permissão própria sem
// concessão automática, histórico, detalhe, "A receber", recebimento, estorno,
// cancelamento sem devolução ao estoque, caixa, isolamento e os gatilhos do
// banco como garantia final (migration TypedSale1795305600000).
//
// O banco é dividido com os outros specs: no fim, os vínculos individuais
// criados aqui voltam a LEGADO sem ajustes e deixam de ser GERENTE
// (`pilot-team-manager-check` lista os estabelecimentos com gerente ativo).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DataSource } from 'typeorm';
import { sessionAreas } from '../src/auth/session-areas.js';
import { CashActivationService } from '../src/cash/cash-activation.service.js';
import { CASH_CONTROL_ACTIVATION_ENV } from '../src/cash/cash-control.js';
import { CashService } from '../src/cash/cash.service.js';
import { EstablishmentRole } from '../src/entities/enums/establishment-role.enum.js';
import { IndividualAccessService } from '../src/team/individual-access.service.js';
import type { CreateTypedSaleDto } from '../src/sales/sales.dto.js';
import { abrirBanco, codigoDe, novaChave, novoId, statusDe, urlDoBancoDescartavel, type Estabelecimento, type Pessoa } from './support/estoque.js';
import { apoioDeVendas } from './support/vendas.js';

const url = urlDoBancoDescartavel();

describe.skipIf(!url)('venda digitada pelos serviços reais', () => {
  let db: DataSource;
  let v: ReturnType<typeof apoioDeVendas>;
  let individual: IndividualAccessService;
  let caixa: CashService;
  let ativacao: CashActivationService;
  let est: Estabelecimento;
  let vizinha: Estabelecimento;
  let marca: string;
  const nossos: string[] = [];
  /** Registra, digita e recebe as próprias vendas. */
  let dina: Pessoa;
  /** Só registra vendas de produtos: nunca a venda digitada. */
  let vitor: Pessoa;
  /** Recebe vendas de outras pessoas, sem registrar. */
  let rita: Pessoa;
  /** Recepcionista do modelo anterior com a linha VENDAS_DIGITAR gravada. */
  let leo: Pessoa;
  const envAntes = process.env[CASH_CONTROL_ACTIVATION_ENV];

  async function criar(nome: string, granted: string[]): Promise<Pessoa> {
    const r = await individual.create(est.dono.userId, est.dono.sessionId, est.tenantId, {
      requestKey: novaChave(),
      name: `${nome} Fictícia`,
      username: `${marca}.${nome.toLowerCase()}`,
      password: `senha-ficticia-${nome.toLowerCase()}-digitada-1`,
      jobTitle: null,
      professionalId: null,
      granted: granted as never,
      approval: [] as never,
    });
    nossos.push(r.membershipId);
    const sessionId = novoId();
    await v.q(
      `INSERT INTO sessions (id, user_id, token_hash, expires_at, reauthenticated_at) VALUES ($1, $2, $3, now() + interval '1 day', now())`,
      [sessionId, r.userId, novoId() + novoId()],
    );
    return { userId: r.userId, sessionId, membershipId: r.membershipId };
  }

  const digitar = (e: Estabelecimento, quem: Pessoa, extra: Partial<CreateTypedSaleDto> = {}) =>
    v.vendas.createTyped(quem.userId, e.tenantId, { requestKey: novaChave(), consumerId: null, description: null, amountCents: 4_500, ...extra });
  const receber = (e: Estabelecimento, quem: Pessoa, saleId: string, extra: { method?: string; tenderedCents?: number; requestKey?: string } = {}) =>
    v.recebimentos.record(quem.userId, e.tenantId, saleId, {
      requestKey: extra.requestKey ?? novaChave(),
      method: (extra.method ?? 'PIX') as never,
      receivedOn: v.hoje(),
      notes: null,
      ...(extra.tenderedCents !== undefined ? { tenderedCents: extra.tenderedCents } : {}),
    });
  const contar = async (sql: string, params: unknown[]) => (await v.q<{ n: number }>(sql, params))[0].n;
  const movimentosDaVenda = (saleId: string) => contar(`SELECT count(*)::int AS n FROM stock_movements WHERE sale_id = $1`, [saleId]);
  const saldoTotal = async (tenantId: string) =>
    (await v.q<{ s: string }>(`SELECT COALESCE(sum(balance_milli), 0)::text AS s FROM stock_products WHERE tenant_id = $1`, [tenantId]))[0].s;

  beforeAll(async () => {
    db = await abrirBanco(url!);
    marca = `dg${novoId().slice(0, 6)}`;
    v = apoioDeVendas(db, marca);
    individual = new IndividualAccessService(db);
    caixa = new CashService(db);
    ativacao = new CashActivationService(db);
    est = await v.loja('digitada');
    vizinha = await v.loja('digitada-vizinha');
    await v.produto(est, 'Pomada', 100_000, { preco: 3_000 });
    dina = await criar('Dina', ['VENDAS_REGISTRAR', 'VENDAS_DIGITAR', 'VENDAS_RECEBER']);
    vitor = await criar('Vitor', ['VENDAS_REGISTRAR', 'VENDAS_RECEBER']);
    rita = await criar('Rita', ['VENDAS_RECEBER', 'VENDAS_RECEBER_OUTRAS']);
    leo = await v.dados.vinculo(est, 'leo', 'RECEPCIONISTA', ['VENDAS_REGISTRAR', 'VENDAS_RECEBER', 'VENDAS_DIGITAR']);
    nossos.push(leo.membershipId);
  }, 180_000);

  afterAll(async () => {
    if (envAntes === undefined) delete process.env[CASH_CONTROL_ACTIVATION_ENV];
    else process.env[CASH_CONTROL_ACTIVATION_ENV] = envAntes;
    if (v && nossos.length) {
      await v.q(`DELETE FROM membership_permission_overrides WHERE membership_id = ANY($1::varchar[])`, [nossos]);
      await v.q(`UPDATE memberships SET access_model = 'LEGADO', role = 'RECEPCIONISTA', job_title = NULL WHERE id = ANY($1::varchar[])`, [nossos]);
    }
    await v?.dados.limparGerentes();
    await db?.destroy();
  });

  it('registra uma linha sem produto e sem baixa; a venda de produtos continua como antes', async () => {
    const estoqueAntes = await saldoTotal(est.tenantId);
    const r = await digitar(est, est.dono);
    expect(r.created).toBe(true);
    expect(r.sale).toMatchObject({
      kind: 'DIGITADA',
      status: 'ATIVA',
      totalCents: 4_500,
      consumer: null,
      recordedBy: { id: est.dono.userId },
      payments: [],
      activePaymentId: null,
      restricted: false,
    });
    expect(r.sale.items).toEqual([
      {
        position: 1,
        kind: 'DIGITADA',
        productId: null,
        productName: 'Venda digitada',
        unit: 'UN',
        quantityMilli: 1_000,
        unitPriceCents: 4_500,
        suggestedPriceCents: null,
        lineTotalCents: 4_500,
      },
    ]);
    expect(r.sale).not.toHaveProperty('priceApprovedBy');
    expect(await movimentosDaVenda(r.sale.id)).toBe(0);
    expect(await saldoTotal(est.tenantId)).toBe(estoqueAntes);
    const [auditado] = await v.q<{ resumo: string; novo: Record<string, unknown> }>(
      `SELECT summary AS resumo, new_data AS novo FROM audit_logs WHERE tenant_id = $1 AND action = 'SALE_RECORDED' AND new_data->>'saleId' = $2`,
      [est.tenantId, r.sale.id],
    );
    expect(auditado.resumo).toBe('Venda digitada de 45.00 registrada.');
    expect(auditado.novo).toMatchObject({ kind: 'DIGITADA', totalCents: 4_500, description: 'Venda digitada', consumerId: null });

    // A venda de produtos segue com tipo, produto e baixa.
    const pomada = (await v.q<{ id: string }>(`SELECT id FROM stock_products WHERE tenant_id = $1 AND name = 'Pomada'`, [est.tenantId]))[0].id;
    const deProdutos = await v.vender(est, est.dono, [await v.item(pomada, 1_000)]);
    expect(deProdutos.sale.kind).toBe('PRODUTOS');
    expect(deProdutos.sale.items[0]).toMatchObject({ kind: 'PRODUTOS', productId: pomada, productName: 'Pomada' });
    expect(await movimentosDaVenda(deProdutos.sale.id)).toBe(1);
  });

  it('descrição e cliente opcionais; cliente de outro estabelecimento é 404 sem gravar', async () => {
    const consumerId = await v.cliente(est, 'Carla Digitada');
    const r = await digitar(est, dina, { consumerId, description: 'Corte avulso sem cadastro', amountCents: 7_000 });
    expect(r.sale).toMatchObject({ kind: 'DIGITADA', consumer: { id: consumerId, name: 'Carla Digitada' }, totalCents: 7_000 });
    expect(r.sale.items[0].productName).toBe('Corte avulso sem cadastro');

    const deFora = await v.cliente(vizinha, 'Cliente da vizinha');
    const antes = await contar(`SELECT count(*)::int AS n FROM sales WHERE tenant_id = $1`, [est.tenantId]);
    expect(await codigoDe(digitar(est, dina, { consumerId: deFora }))).toBe('CLIENTE_NAO_ENCONTRADO');
    expect(await contar(`SELECT count(*)::int AS n FROM sales WHERE tenant_id = $1`, [est.tenantId])).toBe(antes);
  });

  it('repetição: a mesma chave devolve a mesma venda (também em paralelo); outro pedido com a chave é 409', async () => {
    const chave = novaChave();
    const [a, b] = await Promise.all([digitar(est, dina, { requestKey: chave }), digitar(est, dina, { requestKey: chave })]);
    expect([a.created, b.created].sort()).toEqual([false, true]);
    expect(a.sale.id).toBe(b.sale.id);
    expect(await contar(`SELECT count(*)::int AS n FROM sales WHERE recorded_by_user_id = $1 AND request_key = $2`, [dina.userId, chave])).toBe(1);
    const de_novo = await digitar(est, dina, { requestKey: chave });
    expect(de_novo).toMatchObject({ created: false, sale: { id: a.sale.id } });
    // Descrição vazia e "Venda digitada" são o mesmo pedido (o que se grava).
    expect((await digitar(est, dina, { requestKey: chave, description: 'Venda digitada' })).sale.id).toBe(a.sale.id);
    expect(await codigoDe(digitar(est, dina, { requestKey: chave, amountCents: 4_501 }))).toBe('CHAVE_REUTILIZADA');
    // A chave de uma venda de produtos não vira venda digitada, e vice-versa.
    const pomada = (await v.q<{ id: string }>(`SELECT id FROM stock_products WHERE tenant_id = $1 AND name = 'Pomada'`, [est.tenantId]))[0].id;
    const deProdutos = await v.vender(est, dina, [await v.item(pomada, 1_000)]);
    const chaveDeProdutos = (await v.q<{ k: string }>(`SELECT request_key AS k FROM sales WHERE id = $1`, [deProdutos.sale.id]))[0].k;
    expect(await codigoDe(digitar(est, dina, { requestKey: chaveDeProdutos }))).toBe('CHAVE_REUTILIZADA');
    expect(await codigoDe(v.vender(est, dina, [await v.item(pomada, 1_000)], { requestKey: chave }))).toBe('CHAVE_REUTILIZADA');
  });

  it('permissão própria, sem concessão automática; os recursos da nova venda; a área da sessão só para quem pode', async () => {
    // Registrar vendas nunca dá a venda digitada (INDIVIDUAL e LEGADO).
    expect(await statusDe(digitar(est, vitor))).toBe(403);
    expect(await statusDe(digitar(est, leo))).toBe(403);
    expect(await statusDe(digitar(est, rita))).toBe(403);
    const areas = async (p: Pessoa, role: EstablishmentRole) => sessionAreas(db.manager, { id: p.membershipId, tenantId: est.tenantId, role });
    expect(await areas(est.dono, EstablishmentRole.DONO)).toContain('VENDAS_DIGITAR');
    expect(await areas(dina, EstablishmentRole.GERENTE)).toContain('VENDAS_DIGITAR');
    expect(await areas(vitor, EstablishmentRole.GERENTE)).not.toContain('VENDAS_DIGITAR');
    expect(await areas(leo, EstablishmentRole.RECEPCIONISTA)).not.toContain('VENDAS_DIGITAR');

    // Restrição do dono pelo portal: só a venda digitada sai.
    const negada = novoId();
    await v.q(
      `INSERT INTO membership_permission_overrides (id, tenant_id, membership_id, permission, mode) VALUES ($1, $2, $3, 'VENDAS_DIGITAR', 'DENIED')`,
      [negada, est.tenantId, est.dono.membershipId],
    );
    try {
      expect(await statusDe(digitar(est, est.dono))).toBe(403);
      expect(await areas(est.dono, EstablishmentRole.DONO)).not.toContain('VENDAS_DIGITAR');
      expect(await areas(est.dono, EstablishmentRole.DONO)).toContain('VENDAS_NOVA');
    } finally {
      await v.q(`DELETE FROM membership_permission_overrides WHERE id = $1`, [negada]);
    }

    // Sem o adicional Vendas: recusa e a área some, como a nova venda.
    const semVendas = await v.loja('digitada-sem-vendas');
    await v.desligarVendas(semVendas.tenantId);
    expect(await statusDe(digitar(semVendas, semVendas.dono))).toBe(403);
    expect(await sessionAreas(db.manager, { id: semVendas.dono.membershipId, tenantId: semVendas.tenantId, role: EstablishmentRole.DONO })).not.toContain(
      'VENDAS_DIGITAR',
    );
  });

  it('histórico, detalhe, "A receber" no alcance de cada pessoa e compras na ficha identificam o tipo', async () => {
    const consumerId = await v.cliente(est, 'Bia Ficha');
    const s = (await digitar(est, dina, { consumerId, description: 'Escova', amountCents: 3_300 })).sale;
    const minhas = await v.vendas.list(dina.userId, est.tenantId, { scope: 'mine' });
    expect(minhas.sales.find((x) => x.id === s.id)).toMatchObject({ kind: 'DIGITADA', items: [{ productName: 'Escova', quantityMilli: 1_000, unit: 'UN' }] });
    const todas = await v.vendas.list(est.dono.userId, est.tenantId, { scope: 'all' });
    expect(todas.sales.find((x) => x.id === s.id)?.kind).toBe('DIGITADA');
    expect((await v.vendas.get(dina.userId, est.tenantId, s.id)).kind).toBe('DIGITADA');

    // A receber: a própria (Dina), a de outra pessoa (Rita); Vitor não vê a de Dina.
    const aReceber = async (p: Pessoa) => (await v.vendas.receivable(p.userId, est.tenantId, {})).sales.map((x) => x.id);
    expect(await aReceber(dina)).toContain(s.id);
    expect(await aReceber(rita)).toContain(s.id);
    expect(await aReceber(vitor)).not.toContain(s.id);
    const daLista = (await v.vendas.receivable(rita.userId, est.tenantId, {})).sales.find((x) => x.id === s.id);
    expect(daLista).toMatchObject({ kind: 'DIGITADA', totalCents: 3_300, items: [{ productName: 'Escova', unitPriceCents: 3_300, lineTotalCents: 3_300 }] });
    // Detalhe limitado de quem só recebe.
    expect(await v.vendas.get(rita.userId, est.tenantId, s.id)).toMatchObject({ kind: 'DIGITADA', restricted: true });
    expect(await statusDe(v.vendas.get(vitor.userId, est.tenantId, s.id))).toBe(404);

    const compras = await v.vendas.purchases(est.dono.userId, est.tenantId, consumerId, {});
    expect(compras.purchases).toEqual([expect.objectContaining({ id: s.id, kind: 'DIGITADA' })]);
  });

  it('recebe, estorna e cancela como qualquer venda; cancelar não toca o estoque; repetições não duplicam', async () => {
    const estoqueAntes = await saldoTotal(est.tenantId);
    const s = (await digitar(est, dina, { amountCents: 12_345 })).sale;
    // Recebimento integral. Dois envios simultâneos com a mesma chave nunca
    // gravam dois recebimentos (o segundo devolve o mesmo ou 409 JA_RECEBIDA,
    // a regra de qualquer venda); o reenvio depois da resposta perdida devolve
    // o original.
    const chave = novaChave();
    const juntos = await Promise.allSettled([receber(est, dina, s.id, { requestKey: chave }), receber(est, dina, s.id, { requestKey: chave })]);
    const gravados = juntos.filter((r) => r.status === 'fulfilled').map((r) => r.value.payment.id);
    expect(gravados.length).toBeGreaterThanOrEqual(1);
    expect(new Set(gravados).size).toBe(1);
    for (const r of juntos) if (r.status === 'rejected') expect(r.reason.getResponse().code).toBe('JA_RECEBIDA');
    expect(await contar(`SELECT count(*)::int AS n FROM sale_payments WHERE sale_id = $1`, [s.id])).toBe(1);
    const r1 = await receber(est, dina, s.id, { requestKey: chave });
    expect(r1).toMatchObject({ created: false, payment: { id: gravados[0], amountCents: 12_345, method: 'PIX' } });
    expect(await codigoDe(receber(est, dina, s.id))).toBe('JA_RECEBIDA');

    // Cancelar com recebimento ativo: 409; estornar antes.
    await v.reconfirmarSenha(est.dono);
    expect(await codigoDe(v.vendas.cancel(est.dono.userId, est.dono.sessionId, est.tenantId, s.id, { reason: 'Cliente desistiu' }))).toBe('RECEBIMENTO_ATIVO');
    const estorno = await v.recebimentos.refund(est.dono.userId, est.dono.sessionId, est.tenantId, r1.payment.id, { reason: 'Pagamento em duplicidade' });
    expect(estorno.payment.refund).toMatchObject({ reason: 'Pagamento em duplicidade', refundedBy: { id: est.dono.userId } });

    const c = await v.vendas.cancel(est.dono.userId, est.dono.sessionId, est.tenantId, s.id, { reason: 'Cliente desistiu' });
    expect(c).toMatchObject({ created: true, sale: { kind: 'DIGITADA', status: 'CANCELADA', cancellation: { reason: 'Cliente desistiu' } } });
    expect(await movimentosDaVenda(s.id)).toBe(0);
    expect(await saldoTotal(est.tenantId)).toBe(estoqueAntes);
    const [auditado] = await v.q<{ resumo: string; novo: { returnedMovements: unknown[]; reason: string } }>(
      `SELECT summary AS resumo, new_data AS novo FROM audit_logs WHERE tenant_id = $1 AND action = 'SALE_CANCELLED' AND new_data->>'saleId' = $2`,
      [est.tenantId, s.id],
    );
    expect(auditado.resumo).toBe('Venda digitada de 123.45 cancelada; nada a devolver ao estoque.');
    expect(auditado.novo).toMatchObject({ reason: 'Cliente desistiu', returnedMovements: [] });
    // Repetição com o mesmo motivo devolve o registro; outro motivo, 409.
    expect((await v.vendas.cancel(est.dono.userId, est.dono.sessionId, est.tenantId, s.id, { reason: ' Cliente  desistiu ' })).created).toBe(false);
    expect(await codigoDe(v.vendas.cancel(est.dono.userId, est.dono.sessionId, est.tenantId, s.id, { reason: 'Outro motivo' }))).toBe('JA_CANCELADA');
    expect(await codigoDe(receber(est, dina, s.id))).toBe('VENDA_CANCELADA');
  });

  it('isolamento: a venda digitada de outro estabelecimento não existe aqui', async () => {
    const deFora = (await digitar(vizinha, vizinha.dono)).sale;
    expect(await statusDe(v.vendas.get(est.dono.userId, est.tenantId, deFora.id))).toBe(404);
    expect(await statusDe(receber(est, est.dono, deFora.id))).toBe(404);
    await v.reconfirmarSenha(est.dono);
    expect(await statusDe(v.vendas.cancel(est.dono.userId, est.dono.sessionId, est.tenantId, deFora.id, { reason: 'Não é daqui' }))).toBe(404);
    expect((await v.vendas.list(est.dono.userId, est.tenantId, { scope: 'all' })).sales.map((x) => x.id)).not.toContain(deFora.id);
    // Quem é só da vizinha não digita aqui (sem vínculo, 404).
    expect(await statusDe(digitar(est, vizinha.dono))).toBe(404);
  });

  it('caixa ativo: entra no caixa aberto de quem registra; dinheiro com entregue e troco; o resumo separa venda, dinheiro e atendimento', async () => {
    process.env[CASH_CONTROL_ACTIVATION_ENV] = 'true';
    const loja = await v.loja('digitada-caixa');
    await v.q(
      `UPDATE tenants SET cash_control_enabled_at = now(), cash_control_enabled_by_user_id = $2, cash_control_request_key = $3 WHERE id = $1`,
      [loja.tenantId, loja.dono.userId, novaChave()],
    );
    const aberto = await caixa.open(loja.dono.userId, loja.tenantId, { requestKey: novaChave(), openingCents: 2_000 });
    const s = (await digitar(loja, loja.dono, { amountCents: 4_500 })).sale;
    const [ligada] = await v.q<{ cash_session_id: string | null }>(`SELECT cash_session_id FROM sales WHERE id = $1`, [s.id]);
    expect(ligada.cash_session_id).toBe(aberto.session.id);
    // Entregue menor que o total é recusado; 50,00 por 45,00 devolve 5,00.
    expect(await statusDe(receber(loja, loja.dono, s.id, { method: 'DINHEIRO', tenderedCents: 4_000 }))).toBe(409);
    const r = await receber(loja, loja.dono, s.id, { method: 'DINHEIRO', tenderedCents: 5_000 });
    expect(r.payment).toMatchObject({ amountCents: 4_500, tenderedCents: 5_000, changeCents: 500, cashSession: { number: aberto.session.number } });
    const previa = await caixa.closingPreview(loja.dono.userId, loja.tenantId);
    expect(previa.summary).toMatchObject({
      openingCents: 2_000,
      cashReceivedCents: 4_500,
      expectedCashCents: 6_500,
      sales: { count: 1, totalCents: 4_500, receivableCount: 0 },
      appointments: { grossCents: 0, refundedCents: 0, count: 0 },
    });
    const fechado = await caixa.closeOwn(loja.dono.userId, loja.tenantId, {
      requestKey: novaChave(),
      expectedVersion: previa.version,
      countedCents: 6_500,
      withoutCount: false,
      note: null,
    });
    expect(fechado).toBeTruthy();
    await v.reconfirmarSenha(loja.dono);
    await ativacao.deactivate(loja.dono.userId, loja.dono.sessionId, loja.tenantId);
  });

  it('banco: os gatilhos recusam venda digitada com produto, com baixa, com duas linhas ou com o tipo trocado', async () => {
    const pomada = (await v.q<{ id: string }>(`SELECT id FROM stock_products WHERE tenant_id = $1 AND name = 'Pomada'`, [est.tenantId]))[0].id;
    const t = est.tenantId;
    const venda = async (qr: { query: (sql: string, p?: unknown[]) => Promise<unknown> }, id: string, total = 100) =>
      qr.query(
        `INSERT INTO sales (id, tenant_id, kind, consumer_id, total_cents, recorded_by_user_id, recorded_at, request_key, request_fingerprint)
         VALUES ($1, $2, 'DIGITADA', NULL, $3, $4, now(), $5, 'teste')`,
        [id, t, total, est.dono.userId, novaChave()],
      );
    const linha = (qr: { query: (sql: string, p?: unknown[]) => Promise<unknown> }, saleId: string, position: number, extra: { kind?: string; productId?: string | null } = {}) =>
      qr.query(
        `INSERT INTO sale_items (id, tenant_id, sale_id, kind, position, product_id, stock_movement_id, product_name, unit, quantity_milli,
            unit_price_cents, suggested_price_cents, line_total_cents)
         VALUES ($1, $2, $3, $4, $5, $6, NULL, 'Teste', 'UN', 1000, 100, NULL, 100)`,
        [novoId(), t, saleId, extra.kind ?? 'DIGITADA', position, extra.productId ?? null],
      );
    const falha = async (corpo: (qr: { query: (sql: string, p?: unknown[]) => Promise<unknown> }) => Promise<void>) => {
      const qr = db.createQueryRunner();
      await qr.connect();
      try {
        await qr.startTransaction();
        await corpo(qr);
        await qr.commitTransaction();
        return null;
      } catch (e) {
        return (e as { constraint?: string; driverError?: { constraint?: string } }).driverError?.constraint ?? (e as { constraint?: string }).constraint ?? String(e);
      } finally {
        if (qr.isTransactionActive) await qr.rollbackTransaction();
        await qr.release();
      }
    };
    // Linha de produtos numa venda digitada.
    expect(
      await falha(async (qr) => {
        const id = novoId();
        await venda(qr, id);
        await linha(qr, id, 1, { kind: 'PRODUTOS', productId: pomada });
      }),
    ).toMatch(/ck_sale_items_kind/);
    // Linha digitada com produto.
    expect(
      await falha(async (qr) => {
        const id = novoId();
        await venda(qr, id);
        await linha(qr, id, 1, { productId: pomada });
      }),
    ).toBe('ck_sale_items_kind_columns');
    // Duas linhas (a segunda na posição 2 também viola as colunas do tipo).
    expect(
      await falha(async (qr) => {
        const id = novoId();
        await venda(qr, id, 200);
        await linha(qr, id, 1);
        await linha(qr, id, 2);
      }),
    ).toBe('ck_sale_items_kind_columns');
    // Venda digitada sem linha: a consistência no commit recusa.
    expect(await falha(async (qr) => venda(qr, novoId()).then(() => undefined))).toBe('ck_sales_consistency');
    // Venda digitada com baixa de estoque ligada: recusada (a consistência no
    // commit, ou antes um gatilho do estoque); nada fica gravado.
    expect(
      await falha(async (qr) => {
        const id = novoId();
        await venda(qr, id);
        await linha(qr, id, 1);
        await qr.query(
          `INSERT INTO stock_movements (id, tenant_id, product_id, kind, quantity_milli, delta_milli, balance_before_milli, balance_after_milli, unit,
              recorded_by_user_id, recorded_at, sale_id)
           SELECT $1, $2, id, 'SAIDA_VENDA', 1000, -1000, balance_milli, balance_milli - 1000, 'UN', $4, now(), $5 FROM stock_products WHERE id = $3`,
          [novoId(), t, pomada, est.dono.userId, id],
        );
      }),
    ).toMatch(/ck_sales_consistency|ck_stock_movements|stock_movements/);
    // Uma venda registrada não troca de tipo.
    const s = (await digitar(est, est.dono)).sale;
    expect(await falha(async (qr) => qr.query(`UPDATE sales SET kind = 'PRODUTOS' WHERE id = $1`, [s.id]).then(() => undefined))).toBe('ck_sales_transition');
  });
});
