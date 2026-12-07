// Venda em espera (docs/plans/pdv-balcao.md, seção 3.4) pelos serviços de
// verdade contra PostgreSQL descartável, com dados fictícios: guardar,
// listar, retomar, atualizar, descartar e confirmar a partir da espera; o
// alcance (próprias, dono, VENDAS_ESPERA_OUTRAS, tipo); a repetição pela
// chave; a versão contra sobrescrita; a confirmação simultânea; nenhum efeito
// em venda, estoque, recebimento ou caixa enquanto em espera; o isolamento; a
// unificação de clientes; e os gatilhos (migration SaleDrafts1795478400000).
//
// O banco é dividido com os outros specs: no fim, os vínculos individuais
// criados aqui voltam a LEGADO sem ajustes e deixam de ser GERENTE
// (`pilot-team-manager-check` lista os estabelecimentos com gerente ativo).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DataSource } from 'typeorm';
import { CashActivationService } from '../src/cash/cash-activation.service.js';
import { CASH_CONTROL_ACTIVATION_ENV } from '../src/cash/cash-control.js';
import { CashService } from '../src/cash/cash.service.js';
import { LIMITE_DA_LISTA_DE_ESPERAS, SaleDraftsService } from '../src/sales/sale-drafts.service.js';
import type { CreateSaleDraftDto } from '../src/sales/sales.dto.js';
import { IndividualAccessService } from '../src/team/individual-access.service.js';
import { abrirBanco, codigoDe, erroDe, novaChave, novoId, statusDe, urlDoBancoDescartavel, type Estabelecimento, type Pessoa } from './support/estoque.js';
import { apoioDeVendas } from './support/vendas.js';

const url = urlDoBancoDescartavel();

describe.skipIf(!url)('venda em espera pelos serviços reais', () => {
  let db: DataSource;
  let v: ReturnType<typeof apoioDeVendas>;
  let esperas: SaleDraftsService;
  let individual: IndividualAccessService;
  let caixa: CashService;
  let ativacao: CashActivationService;
  let est: Estabelecimento;
  let vizinha: Estabelecimento;
  let marca: string;
  const nossos: string[] = [];
  /** Registra, digita e altera preço. */
  let dina: Pessoa;
  /** Só registra vendas de produtos (preço sugerido). */
  let vitor: Pessoa;
  /** Registra e retoma esperas de outras pessoas (sem venda digitada). */
  let olga: Pessoa;
  /** Registra; alterar preço só com autorização. */
  let paula: Pessoa;
  /** Recepcionista do modelo anterior com a linha VENDAS_ESPERA_OUTRAS gravada. */
  let leo: Pessoa;
  let pomada: string;
  let shampoo: string;
  let cera: string;
  const envAntes = process.env[CASH_CONTROL_ACTIVATION_ENV];

  async function criar(nome: string, granted: string[], approval: string[] = []): Promise<Pessoa> {
    const r = await individual.create(est.dono.userId, est.dono.sessionId, est.tenantId, {
      requestKey: novaChave(),
      name: `${nome} Fictícia`,
      username: `${marca}.${nome.toLowerCase()}`,
      password: `senha-ficticia-${nome.toLowerCase()}-espera-1`,
      jobTitle: null,
      professionalId: null,
      granted: granted as never,
      approval: approval as never,
    });
    nossos.push(r.membershipId);
    const sessionId = novoId();
    await v.q(
      `INSERT INTO sessions (id, user_id, token_hash, expires_at, reauthenticated_at) VALUES ($1, $2, $3, now() + interval '1 day', now())`,
      [sessionId, r.userId, novoId() + novoId()],
    );
    return { userId: r.userId, sessionId, membershipId: r.membershipId };
  }

  const guardarProdutos = async (e: Estabelecimento, quem: Pessoa, itens: { productId: string; q: number; preco?: number }[], extra: Partial<CreateSaleDraftDto> = {}) =>
    esperas.create(quem.userId, e.tenantId, {
      requestKey: novaChave(),
      kind: 'PRODUTOS',
      consumerId: null,
      items: await Promise.all(itens.map((i) => v.item(i.productId, i.q, i.preco))),
      ...extra,
    } as CreateSaleDraftDto);
  const guardarDigitada = (e: Estabelecimento, quem: Pessoa, extra: Record<string, unknown> = {}) =>
    esperas.create(quem.userId, e.tenantId, {
      requestKey: novaChave(),
      kind: 'DIGITADA',
      consumerId: null,
      description: 'Atendimento avulso',
      amountCents: 4_500,
      ...extra,
    } as CreateSaleDraftDto);
  const contar = async (sql: string, params: unknown[]) => (await v.q<{ n: number }>(sql, params))[0].n;
  /** O que uma espera nunca pode mexer: vendas, itens, movimentos de
   * estoque, saldos, recebimentos e movimentos de caixa. */
  const efeitos = async (tenantId: string) =>
    (
      await v.q<Record<string, string>>(
        `SELECT (SELECT count(*) FROM sales WHERE tenant_id = $1)::text AS vendas,
                (SELECT count(*) FROM sale_items WHERE tenant_id = $1)::text AS itens,
                (SELECT count(*) FROM stock_movements WHERE tenant_id = $1)::text AS movimentos,
                (SELECT COALESCE(sum(balance_milli), 0) FROM stock_products WHERE tenant_id = $1)::text AS saldo,
                (SELECT count(*) FROM sale_payments WHERE tenant_id = $1)::text AS recebimentos,
                (SELECT count(*) FROM cash_movements WHERE tenant_id = $1)::text AS caixa`,
        [tenantId],
      )
    )[0];
  const ids = (r: { drafts: { id: string }[] }) => r.drafts.map((d) => d.id);

  beforeAll(async () => {
    db = await abrirBanco(url!);
    marca = `es${novoId().slice(0, 6)}`;
    v = apoioDeVendas(db, marca);
    esperas = new SaleDraftsService(db);
    individual = new IndividualAccessService(db);
    caixa = new CashService(db);
    ativacao = new CashActivationService(db);
    est = await v.loja('espera');
    vizinha = await v.loja('espera-vizinha');
    pomada = await v.produto(est, 'Pomada', 100_000, { preco: 3_000 });
    shampoo = await v.produto(est, 'Shampoo', 50_000, { preco: 2_500 });
    cera = await v.produto(est, 'Cera', 2_000, { preco: 1_800 });
    dina = await criar('Dina', ['VENDAS_REGISTRAR', 'VENDAS_DIGITAR', 'VENDAS_ALTERAR_PRECO']);
    vitor = await criar('Vitor', ['VENDAS_REGISTRAR']);
    olga = await criar('Olga', ['VENDAS_REGISTRAR', 'VENDAS_ESPERA_OUTRAS']);
    paula = await criar('Paula', ['VENDAS_REGISTRAR'], ['VENDAS_ALTERAR_PRECO']);
    leo = await v.dados.vinculo(est, 'leo', 'RECEPCIONISTA', ['VENDAS_REGISTRAR', 'VENDAS_ESPERA_OUTRAS']);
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

  it('guarda o carrinho no servidor sem vender, baixar, receber nem mexer no caixa; a lista o devolve depois', async () => {
    const antes = await efeitos(est.tenantId);
    const cliente = await v.cliente(est, 'Clara Fictícia');
    const r = await guardarProdutos(est, dina, [{ productId: pomada, q: 2_000 }, { productId: shampoo, q: 1_000, preco: 2_000 }], { consumerId: cliente });
    expect(r.created).toBe(true);
    expect(r.draft).toMatchObject({
      kind: 'PRODUTOS',
      version: 1,
      own: true,
      createdBy: { name: 'Dina Fictícia' },
      consumer: { id: cliente, name: 'Clara Fictícia' },
      itemCount: 2,
      // 2 × 30,00 + 1 × 20,00 (o preço digitado).
      totalCents: 8_000,
      changes: [],
    });
    expect(r.draft.lines.map((l) => [l.productId, l.quantityMilli, l.savedSuggestedPriceCents, l.manualPriceCents])).toEqual([
      [pomada, 2_000, 3_000, null],
      [shampoo, 1_000, 2_500, 2_000],
    ]);
    expect(await efeitos(est.tenantId)).toEqual(antes);
    // "Recarregar" ou entrar de novo: a lista vem do servidor.
    const lista = await esperas.list(dina.userId, est.tenantId);
    expect(ids(lista)).toContain(r.draft.id);
    const outra = await guardarProdutos(est, dina, [{ productId: pomada, q: 1_000 }]);
    expect(outra.draft.number).toBe(r.draft.number + 1);
  });

  it('repetição: a mesma chave devolve a mesma espera, em paralelo também; outro conteúdo com a chave, 409', async () => {
    const corpo = { requestKey: novaChave(), kind: 'PRODUTOS', consumerId: null, items: [await v.item(pomada, 1_000)] } as CreateSaleDraftDto;
    const [a, b] = await Promise.all([esperas.create(dina.userId, est.tenantId, corpo), esperas.create(dina.userId, est.tenantId, corpo)]);
    expect(a.draft.id).toBe(b.draft.id);
    expect([a.created, b.created].sort()).toEqual([false, true]);
    expect(await contar(`SELECT count(*)::int AS n FROM sale_drafts WHERE request_key = $1`, [corpo.requestKey])).toBe(1);
    const repetida = await esperas.create(dina.userId, est.tenantId, corpo);
    expect(repetida).toMatchObject({ created: false, draft: { id: a.draft.id } });
    expect(await codigoDe(esperas.create(dina.userId, est.tenantId, { ...corpo, items: [await v.item(pomada, 2_000)] } as CreateSaleDraftDto))).toBe(
      'CHAVE_REUTILIZADA',
    );
  });

  it('espera digitada: só com a venda digitada; quem não a tem não guarda nem vê', async () => {
    const r = await guardarDigitada(est, dina);
    expect(r.draft).toMatchObject({ kind: 'DIGITADA', amountCents: 4_500, description: 'Atendimento avulso', itemCount: 1, totalCents: 4_500, lines: [] });
    expect(await statusDe(guardarDigitada(est, vitor))).toBe(403);
    expect(ids(await esperas.list(olga.userId, est.tenantId))).not.toContain(r.draft.id);
    expect(await codigoDe(esperas.get(olga.userId, est.tenantId, r.draft.id))).toBe('ESPERA_NAO_ENCONTRADA');
    // O dono vê a espera digitada de outra pessoa.
    expect(ids(await esperas.list(est.dono.userId, est.tenantId))).toContain(r.draft.id);
  });

  it('alcance: cada pessoa vê as próprias; o dono vê todas; VENDAS_ESPERA_OUTRAS só no INDIVIDUAL e por concessão', async () => {
    const daDina = await guardarProdutos(est, dina, [{ productId: pomada, q: 1_000 }]);
    const doVitor = await guardarProdutos(est, vitor, [{ productId: shampoo, q: 1_000 }]);
    const id = daDina.draft.id;
    const vitorVe = ids(await esperas.list(vitor.userId, est.tenantId));
    expect(vitorVe).toContain(doVitor.draft.id);
    expect(vitorVe).not.toContain(id);
    expect(await codigoDe(esperas.get(vitor.userId, est.tenantId, id))).toBe('ESPERA_NAO_ENCONTRADA');
    expect(await statusDe(esperas.get(vitor.userId, est.tenantId, id))).toBe(404);
    expect(await codigoDe(esperas.discard(vitor.userId, est.tenantId, id, { expectedVersion: 1 }))).toBe('ESPERA_NAO_ENCONTRADA');
    expect(
      await codigoDe(
        esperas.update(vitor.userId, est.tenantId, id, { requestKey: novaChave(), expectedVersion: 1, kind: 'PRODUTOS', consumerId: null, items: [await v.item(pomada, 3_000)] }),
      ),
    ).toBe('ESPERA_NAO_ENCONTRADA');
    expect(await codigoDe(v.vender(est, vitor, [await v.item(pomada, 1_000)], { draft: { id, version: 1 } }))).toBe('ESPERA_NAO_ENCONTRADA');
    // Olga (VENDAS_ESPERA_OUTRAS concedida) vê e retoma; vê como de outra pessoa.
    const olgaVe = await esperas.list(olga.userId, est.tenantId);
    expect(olgaVe.drafts.find((d) => d.id === id)).toMatchObject({ own: false, createdBy: { name: 'Dina Fictícia' } });
    expect((await esperas.get(olga.userId, est.tenantId, id)).draft.id).toBe(id);
    // O dono vê todas.
    expect(ids(await esperas.list(est.dono.userId, est.tenantId))).toEqual(expect.arrayContaining([id, doVitor.draft.id]));
    // Recepcionista do modelo anterior, mesmo com a linha gravada: só as próprias.
    const doLeo = await guardarProdutos(est, leo, [{ productId: pomada, q: 1_000 }]);
    const leoVe = ids(await esperas.list(leo.userId, est.tenantId));
    expect(leoVe).toEqual([doLeo.draft.id]);
    // Retirar a concessão tira o acesso na hora (relido a cada requisição).
    await v.q(`DELETE FROM membership_permission_overrides WHERE membership_id = $1 AND permission = 'VENDAS_ESPERA_OUTRAS'`, [olga.membershipId]);
    expect(await codigoDe(esperas.get(olga.userId, est.tenantId, id))).toBe('ESPERA_NAO_ENCONTRADA');
    await v.q(
      `INSERT INTO membership_permission_overrides (id, tenant_id, membership_id, permission, mode) VALUES ($1, $2, $3, 'VENDAS_ESPERA_OUTRAS', 'GRANTED')`,
      [novoId(), est.tenantId, olga.membershipId],
    );
  });

  it('lista com mais esperas que o limite: as de outras pessoas nunca escondem as próprias; a mais nova sempre aparece', async () => {
    const loja = await v.loja('espera-cheia');
    const recepcao = await v.dados.vinculo(loja, 'rita', 'RECEPCIONISTA', ['VENDAS_REGISTRAR']);
    const produto = await v.produto(loja, 'Pomada', 10_000, { preco: 3_000 });
    // Guardadas antes pelo dono, mais que o limite inteiro.
    await v.q(
      `INSERT INTO sale_drafts (id, tenant_id, number, kind, created_by_membership_id, updated_by_membership_id, amount_cents, version,
                                request_key, request_fingerprint, created_at, updated_at)
       SELECT $2 || n, $1, 100000 + n, 'DIGITADA', $3, $3, 100, 1, $2 || n, repeat('0', 64),
              now() - interval '2 days' + n * interval '1 second', now()
         FROM generate_series(1, $4::int) AS n`,
      [loja.tenantId, novoId().slice(0, 20), loja.dono.membershipId, LIMITE_DA_LISTA_DE_ESPERAS + 5],
    );
    const daRita = await guardarProdutos(loja, recepcao, [{ productId: produto, q: 1_000 }]);
    expect(ids(await esperas.list(recepcao.userId, loja.tenantId))).toEqual([daRita.draft.id]);
    const doDono = await esperas.list(loja.dono.userId, loja.tenantId);
    expect(doDono.drafts).toHaveLength(LIMITE_DA_LISTA_DE_ESPERAS);
    expect(doDono.drafts.at(-1)?.id).toBe(daRita.draft.id);
    // Das mais antigas para as mais novas.
    const datas = doDono.drafts.map((d) => d.createdAt);
    expect(datas).toEqual([...datas].sort());
    await v.q(`DELETE FROM sale_drafts WHERE tenant_id = $1`, [loja.tenantId]);
  });

  it('retomar: preço sugerido atual com o aviso, produto indisponível, saldo e o preço digitado pela permissão de agora', async () => {
    const r = await guardarProdutos(est, dina, [
      { productId: pomada, q: 1_000, preco: 2_700 },
      { productId: shampoo, q: 1_000 },
      { productId: cera, q: 1_000 },
    ]);
    await v.q(`UPDATE stock_products SET sale_price_cents = 2_800 WHERE id = $1`, [shampoo]);
    await v.q(`UPDATE stock_products SET archived_at = now() WHERE id = $1`, [cera]);
    try {
      const daDina = (await esperas.get(dina.userId, est.tenantId, r.draft.id)).draft;
      expect(daDina.lines.find((l) => l.productId === pomada)).toMatchObject({ manualPriceCents: 2_700, salePriceCents: 3_000 });
      expect(daDina.lines.find((l) => l.productId === shampoo)).toMatchObject({ savedSuggestedPriceCents: 2_500, salePriceCents: 2_800, manualPriceCents: null });
      expect(daDina.lines.find((l) => l.productId === cera)).toMatchObject({ visible: false });
      expect(daDina.changes).toEqual(
        expect.arrayContaining([
          { productId: shampoo, name: 'Shampoo', code: 'PRECO_ALTERADO', fromCents: 2_500, toCents: 2_800 },
          { productId: cera, name: 'Cera', code: 'PRODUTO_INDISPONIVEL' },
        ]),
      );
      expect(daDina.changes.some((m) => m.code === 'PRECO_DIGITADO_DESCARTADO')).toBe(false);
      // O dono retoma a espera da Dina com o preço digitado (ele altera preço).
      const doDono = (await esperas.get(est.dono.userId, est.tenantId, r.draft.id)).draft;
      expect(doDono.lines.find((l) => l.productId === pomada)?.manualPriceCents).toBe(2_700);
      // Olga retoma, mas não altera preço: o digitado não volta e o aviso diz.
      const daOlga = (await esperas.get(olga.userId, est.tenantId, r.draft.id)).draft;
      expect(daOlga.lines.find((l) => l.productId === pomada)?.manualPriceCents).toBeNull();
      expect(daOlga.changes).toContainEqual({ productId: pomada, name: 'Pomada', code: 'PRECO_DIGITADO_DESCARTADO', fromCents: 2_700, toCents: 3_000 });
      // A espera continua guardada, na mesma versão: retomar não grava.
      expect(await contar(`SELECT version AS n FROM sale_drafts WHERE id = $1`, [r.draft.id])).toBe(1);
    } finally {
      await v.q(`UPDATE stock_products SET sale_price_cents = 2_500 WHERE id = $1`, [shampoo]);
      await v.q(`UPDATE stock_products SET archived_at = NULL WHERE id = $1`, [cera]);
    }
    // Saldo menor que a quantidade guardada: aviso na retomada, sem reserva.
    const grande = await guardarProdutos(est, dina, [{ productId: cera, q: 5_000 }]);
    expect((await esperas.get(dina.userId, est.tenantId, grande.draft.id)).draft.changes).toContainEqual({ productId: cera, name: 'Cera', code: 'SALDO_INSUFICIENTE' });
  });

  it('preço "somente com autorização": guarda o digitado, avisa na retomada e a confirmação pede nova autorização', async () => {
    const r = await guardarProdutos(est, paula, [{ productId: pomada, q: 1_000, preco: 2_500 }]);
    const retomada = (await esperas.get(paula.userId, est.tenantId, r.draft.id)).draft;
    expect(retomada.lines[0].manualPriceCents).toBe(2_500);
    expect(retomada.changes).toContainEqual({ productId: pomada, name: 'Pomada', code: 'PRECO_DIGITADO_COM_AUTORIZACAO', toCents: 2_500 });
    const antes = await efeitos(est.tenantId);
    const erro = await erroDe(v.vender(est, paula, [await v.item(pomada, 1_000, 2_500)], { draft: { id: r.draft.id, version: 1 } }));
    expect(erro.getResponse?.()?.code).toBe('PRECO_NAO_AUTORIZADO');
    expect(await efeitos(est.tenantId)).toEqual(antes);
    expect(await contar(`SELECT count(*)::int AS n FROM sale_drafts WHERE id = $1`, [r.draft.id])).toBe(1);
    // Quem não altera preço nem com autorização não guarda preço digitado.
    expect(await codigoDe(guardarProdutos(est, vitor, [{ productId: pomada, q: 1_000, preco: 2_000 }]))).toBe('PRECO_NAO_AUTORIZADO');
  });

  it('atualizar: só sobre a versão lida; o reenvio da mesma atualização devolve a espera; outra edição com versão antiga, 409', async () => {
    const r = await guardarProdutos(est, dina, [{ productId: pomada, q: 1_000 }]);
    const corpo = { requestKey: novaChave(), expectedVersion: 1, kind: 'PRODUTOS' as const, consumerId: null, items: [await v.item(pomada, 3_000)] };
    const antes = await efeitos(est.tenantId);
    const a = await esperas.update(dina.userId, est.tenantId, r.draft.id, corpo);
    expect(a).toMatchObject({ updated: true, draft: { version: 2, itemCount: 1 } });
    expect(a.draft.lines[0].quantityMilli).toBe(3_000);
    // Resposta perdida: o mesmo pedido de novo devolve a espera atualizada.
    expect(await esperas.update(dina.userId, est.tenantId, r.draft.id, corpo)).toMatchObject({ updated: false, draft: { version: 2 } });
    expect(await codigoDe(esperas.update(dina.userId, est.tenantId, r.draft.id, { ...corpo, items: [await v.item(pomada, 4_000)] }))).toBe('CHAVE_REUTILIZADA');
    // Outra pessoa (Olga) editando a partir da versão 1: recusada, sem sobrescrever.
    const erro = await erroDe(
      esperas.update(olga.userId, est.tenantId, r.draft.id, { ...corpo, requestKey: novaChave(), items: [await v.item(shampoo, 1_000)] }),
    );
    expect(erro.getResponse?.()).toMatchObject({ code: 'ESPERA_ALTERADA', version: 2 });
    expect((await esperas.get(dina.userId, est.tenantId, r.draft.id)).draft.lines.map((l) => [l.productId, l.quantityMilli])).toEqual([[pomada, 3_000]]);
    // Olga sobre a versão atual: grava, e a espera continua da Dina.
    const daOlga = await esperas.update(olga.userId, est.tenantId, r.draft.id, { ...corpo, requestKey: novaChave(), expectedVersion: 2, items: [await v.item(shampoo, 1_000)] });
    expect(daOlga.draft).toMatchObject({ version: 3, createdBy: { name: 'Dina Fictícia' }, updatedBy: { name: 'Olga Fictícia' }, own: false });
    expect(await efeitos(est.tenantId)).toEqual(antes);
    // Duas atualizações ao mesmo tempo da mesma versão: uma grava, a outra 409.
    const corrida = await Promise.allSettled([
      esperas.update(dina.userId, est.tenantId, r.draft.id, { ...corpo, requestKey: novaChave(), expectedVersion: 3, items: [await v.item(pomada, 1_000)] }),
      esperas.update(olga.userId, est.tenantId, r.draft.id, { ...corpo, requestKey: novaChave(), expectedVersion: 3, items: [await v.item(pomada, 2_000)] }),
    ]);
    expect(corrida.filter((c) => c.status === 'fulfilled')).toHaveLength(1);
    const recusa = corrida.find((c) => c.status === 'rejected') as PromiseRejectedResult;
    expect(recusa.reason.getResponse().code).toBe('ESPERA_ALTERADA');
    expect(await contar(`SELECT version AS n FROM sale_drafts WHERE id = $1`, [r.draft.id])).toBe(4);
  });

  it('confirmar a partir da espera: a venda sai pelo caminho de sempre e a espera some; reenvio devolve a venda; outra chave, 404', async () => {
    const cliente = await v.cliente(est, 'Bia Fictícia');
    const r = await guardarProdutos(est, dina, [{ productId: pomada, q: 2_000 }], { consumerId: cliente });
    const saldoAntes = await v.saldo(pomada);
    // Versão antiga: recusada, a espera fica.
    expect(await codigoDe(v.vender(est, dina, [await v.item(pomada, 2_000)], { consumerId: cliente, draft: { id: r.draft.id, version: 9 } }))).toBe(
      'ESPERA_ALTERADA',
    );
    // Recusa da venda (saldo): nada gravado, a espera continua guardada.
    expect(await codigoDe(v.vender(est, dina, [await v.item(pomada, 999_000)], { draft: { id: r.draft.id, version: 1 } }))).toBe('SALDO_INSUFICIENTE');
    expect(await contar(`SELECT count(*)::int AS n FROM sale_drafts WHERE id = $1`, [r.draft.id])).toBe(1);
    const chave = novaChave();
    const itens = [await v.item(pomada, 2_000)];
    const venda = await v.vender(est, dina, itens, { requestKey: chave, consumerId: cliente, draft: { id: r.draft.id, version: 1 } });
    expect(venda.created).toBe(true);
    expect(venda.sale).toMatchObject({ kind: 'PRODUTOS', totalCents: 6_000, consumer: { id: cliente } });
    expect(await v.saldo(pomada)).toBe(saldoAntes - 2_000);
    expect(await contar(`SELECT count(*)::int AS n FROM sale_drafts WHERE id = $1`, [r.draft.id])).toBe(0);
    expect(await contar(`SELECT count(*)::int AS n FROM sale_draft_lines WHERE draft_id = $1`, [r.draft.id])).toBe(0);
    const [auditado] = await v.q<{ novo: { fromDraft?: { draftId: string; number: number } } }>(
      `SELECT new_data AS novo FROM audit_logs WHERE tenant_id = $1 AND action = 'SALE_RECORDED' AND new_data->>'saleId' = $2`,
      [est.tenantId, venda.sale.id],
    );
    expect(auditado.novo.fromDraft).toMatchObject({ draftId: r.draft.id, number: r.draft.number });
    // Resposta perdida: o mesmo pedido devolve a mesma venda.
    expect(await v.vender(est, dina, itens, { requestKey: chave, consumerId: cliente, draft: { id: r.draft.id, version: 1 } })).toMatchObject({
      created: false,
      sale: { id: venda.sale.id },
    });
    // Outra chave: a espera já virou venda.
    expect(await codigoDe(v.vender(est, dina, itens, { consumerId: cliente, draft: { id: r.draft.id, version: 1 } }))).toBe('ESPERA_NAO_ENCONTRADA');
    expect(await v.saldo(pomada)).toBe(saldoAntes - 2_000);
  });

  it('confirmar a espera digitada: rota da venda digitada, e só ela', async () => {
    const r = await guardarDigitada(est, dina, { amountCents: 1_250, description: null });
    expect(
      await codigoDe(v.vender(est, dina, [await v.item(pomada, 1_000)], { draft: { id: r.draft.id, version: 1 } })),
    ).toBe('ESPERA_NAO_ENCONTRADA');
    const venda = await v.vendas.createTyped(dina.userId, est.tenantId, {
      requestKey: novaChave(),
      consumerId: null,
      description: null,
      amountCents: 1_250,
      draft: { id: r.draft.id, version: 1 },
    });
    expect(venda.sale).toMatchObject({ kind: 'DIGITADA', totalCents: 1_250 });
    expect(await contar(`SELECT count(*)::int AS n FROM sale_drafts WHERE id = $1`, [r.draft.id])).toBe(0);
  });

  it('duas pessoas confirmando a mesma espera ao mesmo tempo: uma venda só; o clique duplo devolve a mesma venda', async () => {
    const r = await guardarProdutos(est, dina, [{ productId: shampoo, q: 1_000 }]);
    const itens = [await v.item(shampoo, 1_000)];
    const vendasAntes = await contar(`SELECT count(*)::int AS n FROM sales WHERE tenant_id = $1`, [est.tenantId]);
    const corrida = await Promise.allSettled([
      v.vender(est, dina, itens, { draft: { id: r.draft.id, version: 1 } }),
      v.vender(est, olga, itens, { draft: { id: r.draft.id, version: 1 } }),
      v.vender(est, est.dono, itens, { draft: { id: r.draft.id, version: 1 } }),
    ]);
    expect(corrida.filter((c) => c.status === 'fulfilled')).toHaveLength(1);
    for (const c of corrida.filter((x) => x.status === 'rejected') as PromiseRejectedResult[]) {
      expect(c.reason.getResponse().code).toBe('ESPERA_NAO_ENCONTRADA');
    }
    expect(await contar(`SELECT count(*)::int AS n FROM sales WHERE tenant_id = $1`, [est.tenantId])).toBe(vendasAntes + 1);
    // Clique duplo: o mesmo pedido duas vezes ao mesmo tempo.
    const outra = await guardarProdutos(est, dina, [{ productId: shampoo, q: 1_000 }]);
    const chave = novaChave();
    const [a, b] = await Promise.all([
      v.vender(est, dina, itens, { requestKey: chave, draft: { id: outra.draft.id, version: 1 } }),
      v.vender(est, dina, itens, { requestKey: chave, draft: { id: outra.draft.id, version: 1 } }),
    ]);
    expect(a.sale.id).toBe(b.sale.id);
    expect([a.created, b.created].sort()).toEqual([false, true]);
    expect(await contar(`SELECT count(*)::int AS n FROM sales WHERE tenant_id = $1`, [est.tenantId])).toBe(vendasAntes + 2);
  });

  it('descartar: versão lida, auditoria de quem descartou a espera de quem; descartar de novo, 404', async () => {
    const r = await guardarProdutos(est, dina, [{ productId: pomada, q: 1_000 }]);
    const antes = await efeitos(est.tenantId);
    expect(await codigoDe(esperas.discard(est.dono.userId, est.tenantId, r.draft.id, { expectedVersion: 2 }))).toBe('ESPERA_ALTERADA');
    expect(await esperas.discard(est.dono.userId, est.tenantId, r.draft.id, { expectedVersion: 1 })).toEqual({ discarded: true, id: r.draft.id });
    expect(await efeitos(est.tenantId)).toEqual(antes);
    const [auditado] = await v.q<{ resumo: string; ator: string; novo: Record<string, unknown> }>(
      `SELECT summary AS resumo, actor_user_id AS ator, new_data AS novo FROM audit_logs
        WHERE tenant_id = $1 AND action = 'SALE_DRAFT_DISCARDED' AND new_data->>'draftId' = $2`,
      [est.tenantId, r.draft.id],
    );
    expect(auditado.ator).toBe(est.dono.userId);
    expect(auditado.resumo).toBe(`Espera ${r.draft.number} de Dina Fictícia descartada.`);
    expect(auditado.novo).toMatchObject({ createdByMembershipId: dina.membershipId, discardedByMembershipId: est.dono.membershipId });
    expect(await codigoDe(esperas.discard(est.dono.userId, est.tenantId, r.draft.id, { expectedVersion: 1 }))).toBe('ESPERA_NAO_ENCONTRADA');
  });

  it('com o controle de caixa ativo, guardar e descartar não tocam o caixa', async () => {
    process.env[CASH_CONTROL_ACTIVATION_ENV] = 'true';
    const loja = await v.loja('espera-caixa');
    const gel = await v.produto(loja, 'Gel', 10_000, { preco: 1_500 });
    await v.q(
      `UPDATE tenants SET cash_control_enabled_at = now(), cash_control_enabled_by_user_id = $2, cash_control_request_key = $3 WHERE id = $1`,
      [loja.tenantId, loja.dono.userId, novaChave()],
    );
    await caixa.open(loja.dono.userId, loja.tenantId, { requestKey: novaChave(), openingCents: 5_000 });
    const antes = await efeitos(loja.tenantId);
    const r = await guardarProdutos(loja, loja.dono, [{ productId: gel, q: 1_000 }]);
    await guardarDigitada(loja, loja.dono);
    await esperas.discard(loja.dono.userId, loja.tenantId, r.draft.id, { expectedVersion: 1 });
    expect(await efeitos(loja.tenantId)).toEqual(antes);
    expect(await contar(`SELECT count(*)::int AS n FROM sale_drafts WHERE tenant_id = $1`, [loja.tenantId])).toBe(1);
    const previa = await caixa.closingPreview(loja.dono.userId, loja.tenantId);
    expect(previa.summary).toMatchObject({ openingCents: 5_000, cashReceivedCents: 0, sales: { count: 0, totalCents: 0 } });
    await caixa.closeOwn(loja.dono.userId, loja.tenantId, {
      requestKey: novaChave(),
      expectedVersion: previa.version,
      countedCents: 5_000,
      withoutCount: false,
      note: null,
    });
    await v.reconfirmarSenha(loja.dono);
    await ativacao.deactivate(loja.dono.userId, loja.dono.sessionId, loja.tenantId);
  });

  it('isolamento: espera, produto e cliente de outro estabelecimento nunca entram', async () => {
    const r = await guardarProdutos(est, dina, [{ productId: pomada, q: 1_000 }]);
    expect(await codigoDe(esperas.get(vizinha.dono.userId, vizinha.tenantId, r.draft.id))).toBe('ESPERA_NAO_ENCONTRADA');
    expect(ids(await esperas.list(vizinha.dono.userId, vizinha.tenantId))).not.toContain(r.draft.id);
    expect(await codigoDe(esperas.discard(vizinha.dono.userId, vizinha.tenantId, r.draft.id, { expectedVersion: 1 }))).toBe('ESPERA_NAO_ENCONTRADA');
    // A espera da Dina pelo endereço do estabelecimento vizinho, por quem não é de lá: 404.
    expect(await statusDe(esperas.list(dina.userId, vizinha.tenantId))).toBe(404);
    const produtoVizinho = await v.produto(vizinha, 'Pomada vizinha', 10_000, { preco: 1_000 });
    expect(await statusDe(guardarProdutos(est, dina, [{ productId: produtoVizinho, q: 1_000 }]))).toBe(404);
    const clienteVizinho = await v.cliente(vizinha, 'Vera Fictícia');
    expect(await codigoDe(guardarProdutos(est, dina, [{ productId: pomada, q: 1_000 }], { consumerId: clienteVizinho }))).toBe('CLIENTE_NAO_ENCONTRADO');
    expect(await contar(`SELECT count(*)::int AS n FROM sale_drafts WHERE tenant_id = $1`, [vizinha.tenantId])).toBe(0);
  });

  it('sem o recurso de vendas, nenhuma rota da espera responde', async () => {
    await v.desligarVendas(est.tenantId);
    try {
      expect(await codigoDe(esperas.list(dina.userId, est.tenantId))).toBe('RECURSO_NAO_CONTRATADO');
      expect(await codigoDe(guardarDigitada(est, dina))).toBe('RECURSO_NAO_CONTRATADO');
    } finally {
      await v.ligarVendas(est.tenantId);
    }
  });

  it('unificação de clientes leva as esperas do secundário para o principal, sem mudar a versão', async () => {
    const principal = await v.cliente(est, 'Pedro Fictício');
    const secundario = await v.cliente(est, 'Pedro Fictício');
    const r = await guardarProdutos(est, dina, [{ productId: pomada, q: 1_000 }], { consumerId: secundario });
    const previa = await v.unificacao.preview(est.dono.userId, est.tenantId, secundario, principal);
    await v.unificacao.merge(est.dono.userId, est.tenantId, secundario, { principalId: principal, versaoDaPrevia: previa.versaoDaPrevia });
    const depois = (await esperas.get(dina.userId, est.tenantId, r.draft.id)).draft;
    expect(depois.consumer?.id).toBe(principal);
    expect(depois.version).toBe(1);
    // O cadastro unificado não entra numa espera nova.
    expect(await codigoDe(guardarProdutos(est, dina, [{ productId: pomada, q: 1_000 }], { consumerId: secundario }))).toBe('CLIENTE_UNIFICADO');
  });

  it('gatilhos: linha só na espera de produtos, espera de produtos sem linha recusada, identidade imutável', async () => {
    const digitada = await guardarDigitada(est, dina);
    const produtos = await guardarProdutos(est, dina, [{ productId: pomada, q: 1_000 }]);
    const restricao = async (sql: string, params: unknown[]) => {
      const erro = (await erroDe(
        db.transaction(async (tx) => {
          await tx.query(sql, params);
          await tx.query('SET CONSTRAINTS ALL IMMEDIATE');
        }),
      )) as Error & { constraint?: string; driverError?: { constraint?: string } };
      return erro.driverError?.constraint ?? erro.constraint;
    };
    expect(
      await restricao(
        `INSERT INTO sale_draft_lines (id, tenant_id, draft_id, position, product_id, unit, quantity_milli) VALUES ($1, $2, $3, 1, $4, 'UN', 1000)`,
        [novoId(), est.tenantId, digitada.draft.id, pomada],
      ),
    ).toBe('ck_sale_draft_lines_kind');
    expect(await restricao(`DELETE FROM sale_draft_lines WHERE draft_id = $1`, [produtos.draft.id])).toBe('ck_sale_drafts_consistency');
    expect(await restricao(`UPDATE sale_drafts SET kind = 'DIGITADA', amount_cents = 100 WHERE id = $1`, [produtos.draft.id])).toBe('ck_sale_drafts_immutable');
    expect(await restricao(`UPDATE sale_drafts SET created_by_membership_id = $2 WHERE id = $1`, [produtos.draft.id, vitor.membershipId])).toBe(
      'ck_sale_drafts_immutable',
    );
    expect(await restricao(`UPDATE sale_drafts SET amount_cents = 100 WHERE id = $1`, [produtos.draft.id])).toBe('ck_sale_drafts_kind_columns');
  });
});
