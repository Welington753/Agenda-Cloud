// Etapa 3, bloco 2 das permissões individuais (docs/plans/permissoes-individuais.md):
// lista "A receber" e detalhe limitado (seção 2.5), cancelar a própria venda
// sem a consulta geral (escolha 6) e as áreas da sessão por operação do
// estoque (seção 5.3), pelos serviços de verdade contra PostgreSQL descartável
// com dados fictícios. Nenhuma rota converte vínculo: o teste marca
// `access_model = 'INDIVIDUAL'` por SQL, como a conversão futura fará.
//
// O banco é dividido com os outros specs: no fim, os vínculos deste spec
// voltam para LEGADO e perdem os ajustes, e os gerentes saem como nos outros
// specs (check do piloto de gerentes).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DataSource } from 'typeorm';
import { sessionAreas } from '../src/auth/session-areas.js';
import { EstablishmentRole } from '../src/entities/enums/establishment-role.enum.js';
import { abrirBanco, codigoDe, novaChave, novoId, statusDe, urlDoBancoDescartavel, type Estabelecimento, type Pessoa } from './support/estoque.js';
import { apoioDeVendas } from './support/vendas.js';

const url = urlDoBancoDescartavel();

describe.skipIf(!url)('permissões individuais, etapa 3, bloco 2: receber, cancelar e áreas do estoque', () => {
  let db: DataSource;
  let v: ReturnType<typeof apoioDeVendas>;
  let est: Estabelecimento;
  let vizinha: Estabelecimento;
  let produto: string;
  let cliente: string;
  const nossos: string[] = [];

  type Papel = 'GERENTE' | 'RECEPCIONISTA' | 'PROFISSIONAL';
  type Vinculo = Pessoa & { role: Papel };

  /** Vínculo INDIVIDUAL confirmado, com as concessões dadas. */
  async function individual(e: Estabelecimento, nome: string, role: Papel, concedidas: string[]): Promise<Vinculo> {
    const p = await v.dados.vinculo(e, nome, role, concedidas);
    nossos.push(p.membershipId);
    await v.q(`UPDATE memberships SET access_model = 'INDIVIDUAL', permissions_confirmed_at = now() WHERE id = $1`, [p.membershipId]);
    return { ...p, role };
  }

  /** Vínculo LEGADO (o de hoje), com as concessões dadas e confirmado. */
  async function legado(e: Estabelecimento, nome: string, role: Papel, concedidas: string[]): Promise<Vinculo> {
    const p = await v.dados.vinculo(e, nome, role, concedidas);
    nossos.push(p.membershipId);
    return { ...p, role };
  }

  const areasDe = async (e: Estabelecimento, p: Vinculo) => {
    const [{ professional_id: professionalId }] = await v.q<{ professional_id: string | null }>(
      `SELECT professional_id FROM memberships WHERE id = $1`,
      [p.membershipId],
    );
    return sessionAreas(db.manager, { id: p.membershipId, tenantId: e.tenantId, role: p.role as EstablishmentRole, professionalId });
  };
  const recebimento = () => ({ requestKey: novaChave(), method: 'PIX' as const, receivedOn: v.hoje(), notes: null });
  const receber = (p: Pessoa, saleId: string, e = est) => v.recebimentos.record(p.userId, e.tenantId, saleId, recebimento());
  const aReceber = async (p: Pessoa, q?: string, e = est) =>
    (await v.vendas.receivable(p.userId, e.tenantId, q === undefined ? {} : { q })).sales.map((s) => s.id);
  const situacao = async (saleId: string) =>
    (await v.q<{ status: string }>(`SELECT status FROM sales WHERE id = $1`, [saleId]))[0].status;
  const contar = async (sql: string, params: unknown[]) => Number((await v.q<{ n: string }>(sql, params))[0].n);
  const auditoria = (acao: string) => contar(`SELECT count(*)::text AS n FROM audit_logs WHERE tenant_id = $1 AND action = $2`, [est.tenantId, acao]);
  const venderDoDono = async (comCliente = false) =>
    (await v.vender(est, est.dono, [await v.item(produto, 1_000)], comCliente ? { consumerId: cliente } : {})).sale;

  beforeAll(async () => {
    db = await abrirBanco(url!);
    v = apoioDeVendas(db, `perm-bloco2-${Date.now()}`);
    est = await v.loja('loja');
    vizinha = await v.loja('vizinha');
    produto = await v.produto(est, 'Pomada', 1_000_000, { preco: 2_000 });
    cliente = await v.cliente(est, 'Ana Fictícia');
  }, 120_000);

  afterAll(async () => {
    if (v && nossos.length) {
      await v.q(`DELETE FROM membership_permission_overrides WHERE membership_id = ANY($1::varchar[])`, [nossos]);
      await v.q(`UPDATE memberships SET access_model = 'LEGADO' WHERE id = ANY($1::varchar[])`, [nossos]);
    }
    await v?.dados.limparGerentes();
    await db?.destroy();
  });

  describe('lista "A receber" (seção 2.5)', () => {
    it('quem recebe de todos vê só as vendas ativas sem recebimento ativo, de qualquer pessoa, sem telefone nem e-mail', async () => {
      const caixa = await individual(est, 'caixa-todas', 'RECEPCIONISTA', ['VENDAS_RECEBER', 'VENDAS_RECEBER_OUTRAS']);
      const aberta = await venderDoDono(true);
      const recebida = await venderDoDono();
      await receber(est.dono, recebida.id);
      const cancelada = await venderDoDono();
      await v.reconfirmarSenha(est.dono);
      await v.vendas.cancel(est.dono.userId, est.dono.sessionId, est.tenantId, cancelada.id, { reason: 'Cliente desistiu' });
      const daVizinha = (await v.vender(vizinha, vizinha.dono, [await v.item(await v.produto(vizinha, 'Cera', 10_000), 1_000)])).sale;

      const lista = await v.vendas.receivable(caixa.userId, est.tenantId, {});
      const ids = lista.sales.map((s) => s.id);
      expect(ids).toContain(aberta.id);
      expect(ids).not.toContain(recebida.id);
      expect(ids).not.toContain(cancelada.id);
      expect(ids).not.toContain(daVizinha.id);
      const linha = lista.sales.find((s) => s.id === aberta.id)!;
      // `kind` (PRODUTOS ou DIGITADA) desde a venda digitada; nada mais.
      expect(Object.keys(linha).sort()).toEqual(['consumer', 'id', 'items', 'kind', 'localDate', 'recordedAt', 'recordedBy', 'totalCents']);
      expect(linha.kind).toBe('PRODUTOS');
      expect(linha.consumer).toEqual({ id: cliente, name: 'Ana Fictícia' });
      expect(linha.items).toEqual([{ productName: 'Pomada', unit: 'UN', quantityMilli: 1_000, unitPriceCents: 2_000, lineTotalCents: 2_000 }]);
      expect(linha.totalCents).toBe(2_000);
      const [{ whatsapp }] = await v.q<{ whatsapp: string }>(`SELECT whatsapp FROM consumers WHERE id = $1`, [cliente]);
      expect(JSON.stringify(lista)).not.toContain(whatsapp);
      // Ordem: da mais recente para a mais antiga.
      expect(ids.indexOf(aberta.id)).toBeGreaterThan(-1);
      const tempos = lista.sales.map((s) => s.recordedAt);
      expect([...tempos].sort().reverse()).toEqual(tempos);
    });

    it('busca pelo nome do cliente ou pelo identificador da venda, só dentro do alcance', async () => {
      const caixa = await individual(est, 'caixa-busca', 'RECEPCIONISTA', ['VENDAS_RECEBER', 'VENDAS_RECEBER_OUTRAS']);
      const doCliente = await venderDoDono(true);
      const semCliente = await venderDoDono();
      expect(await aReceber(caixa, 'ana fict')).toContain(doCliente.id);
      expect(await aReceber(caixa, 'ana fict')).not.toContain(semCliente.id);
      expect(await aReceber(caixa, semCliente.id.slice(-8))).toEqual([semCliente.id]);
      expect(await aReceber(caixa, 'ninguém com esse nome')).toEqual([]);
      // Sem maiúsculas nem acentos, em qualquer locale; os curingas são literais.
      expect(await aReceber(caixa, 'ANA FICTICIA')).toContain(doCliente.id);
      expect(await aReceber(caixa, 'fictícia')).toContain(doCliente.id);
      expect(await aReceber(caixa, semCliente.id.slice(-6).toUpperCase())).toEqual([semCliente.id]);
      expect(await aReceber(caixa, '%')).toEqual([]);
      // Quem só recebe as próprias vendas não acha a do dono, nem buscando.
      const vende = await individual(est, 'vende-busca', 'PROFISSIONAL', ['VENDAS_REGISTRAR', 'VENDAS_RECEBER']);
      expect(await aReceber(vende, 'ana fict')).toEqual([]);
      expect(await aReceber(vende, doCliente.id)).toEqual([]);
    });

    it('VENDAS_RECEBER sozinho: só as próprias vendas; sem VENDAS_RECEBER, 403; outro estabelecimento, 404', async () => {
      const vende = await individual(est, 'vende-propria', 'PROFISSIONAL', ['VENDAS_REGISTRAR', 'VENDAS_RECEBER']);
      const minha = (await v.vender(est, vende, [await v.item(produto, 1_000)])).sale;
      const doDono = await venderDoDono();
      const ids = await aReceber(vende);
      expect(ids).toContain(minha.id);
      expect(ids).not.toContain(doDono.id);
      const consulta = await individual(est, 'so-consulta', 'GERENTE', ['VENDAS_VISUALIZAR']);
      expect(await statusDe(v.vendas.receivable(consulta.userId, est.tenantId, {}))).toBe(403);
      expect(await statusDe(v.vendas.receivable(vende.userId, vizinha.tenantId, {}))).toBe(404);
    });

    it('não concede Balcão nem a consulta geral: as áreas da sessão e as rotas recusam', async () => {
      const caixa = await individual(est, 'caixa-areas', 'RECEPCIONISTA', ['VENDAS_RECEBER', 'VENDAS_RECEBER_OUTRAS']);
      const areas = await areasDe(est, caixa);
      expect(areas).toEqual(expect.arrayContaining(['VENDAS_RECEBER', 'VENDAS_RECEBER_OUTRAS']));
      expect(areas).not.toContain('VENDAS_NOVA');
      expect(areas).not.toContain('VENDAS_VER_TODAS');
      expect(areas).not.toContain('VENDAS_HISTORICO');
      expect(await statusDe(v.vendas.catalog(caixa.userId, est.tenantId, {}))).toBe(403);
      expect(await statusDe(v.vendas.list(caixa.userId, est.tenantId, { scope: 'all' } as never))).toBe(403);
      expect(await statusDe(v.vendas.list(caixa.userId, est.tenantId, { scope: 'mine' } as never))).toBe(403);
      expect(await statusDe(v.recebimentos.list(caixa.userId, est.tenantId, { scope: 'all' } as never))).toBe(403);
    });

    it('depois de receber: a venda sai da lista, o detalhe fica limitado ao próprio recebimento e "Meus recebimentos" mostra só o dela', async () => {
      const caixa = await individual(est, 'caixa-depois', 'RECEPCIONISTA', ['VENDAS_RECEBER', 'VENDAS_RECEBER_OUTRAS']);
      const venda = await venderDoDono(true);
      const naLista = await v.vendas.get(caixa.userId, est.tenantId, venda.id);
      expect(naLista.restricted).toBe(true);
      expect(naLista.payments).toEqual([]);
      expect(naLista.receivable).toBe(true);
      // Nada além da lista: nem o preço sugerido, nem contato do cliente.
      expect(naLista.items.map((i) => i.suggestedPriceCents)).toEqual([null]);
      expect(naLista.consumer).toEqual({ id: cliente, name: 'Ana Fictícia' });
      expect(naLista).not.toHaveProperty('priceApprovedBy');

      const { payment } = await receber(caixa, venda.id);
      expect(await aReceber(caixa)).not.toContain(venda.id);
      const recebida = await v.vendas.get(caixa.userId, est.tenantId, venda.id);
      expect(recebida.restricted).toBe(true);
      expect(recebida.payments.map((p) => p.id)).toEqual([payment.id]);
      expect(recebida.activePaymentId).toBe(payment.id);
      expect(recebida.receivable).toBe(false);
      expect(recebida.cancellation).toBeNull();

      const meus = await v.recebimentos.list(caixa.userId, est.tenantId, { scope: 'mine' } as never);
      expect(meus.payments.map((p) => p.id)).toEqual([payment.id]);

      // O dono estorna o recebimento dela e recebe de novo: ela continua vendo
      // a venda pelo recebimento que gravou, sem o recebimento do dono.
      await v.reconfirmarSenha(est.dono);
      await v.recebimentos.refund(est.dono.userId, est.dono.sessionId, est.tenantId, payment.id, { reason: 'Forma errada' });
      const doDono = (await receber(est.dono, venda.id)).payment;
      const depois = await v.vendas.get(caixa.userId, est.tenantId, venda.id);
      expect(depois.payments.map((p) => p.id)).toEqual([payment.id]);
      expect(depois.payments.some((p) => p.id === doDono.id)).toBe(false);
      expect(depois.activePaymentId).toBeNull();
      // Sem recebimento ATIVO dela, mas recebida por outra pessoa: a tela não
      // pode oferecer "Receber".
      expect(depois.receivable).toBe(false);
      expect(await aReceber(caixa)).not.toContain(venda.id);
    });

    it('detalhe de uma venda alheia fora da lista e sem recebimento dela: 404, como antes', async () => {
      const caixa = await individual(est, 'caixa-404', 'RECEPCIONISTA', ['VENDAS_RECEBER', 'VENDAS_RECEBER_OUTRAS']);
      const recebidaPeloDono = await venderDoDono();
      await receber(est.dono, recebidaPeloDono.id);
      expect(await statusDe(v.vendas.get(caixa.userId, est.tenantId, recebidaPeloDono.id))).toBe(404);
      const cancelada = await venderDoDono();
      await v.reconfirmarSenha(est.dono);
      await v.vendas.cancel(est.dono.userId, est.dono.sessionId, est.tenantId, cancelada.id, { reason: 'Cliente desistiu' });
      expect(await statusDe(v.vendas.get(caixa.userId, est.tenantId, cancelada.id))).toBe(404);
      // Quem só recebe as próprias vendas não abre a do dono, mesmo elegível.
      const vende = await individual(est, 'vende-404', 'PROFISSIONAL', ['VENDAS_REGISTRAR', 'VENDAS_RECEBER']);
      expect(await statusDe(v.vendas.get(vende.userId, est.tenantId, (await venderDoDono()).id))).toBe(404);
    });

    it('a venda de outra pessoa fora do alcance não é recebida (VENDA_DE_OUTRA_PESSOA), sem efeito no banco', async () => {
      const vende = await individual(est, 'vende-recusa', 'PROFISSIONAL', ['VENDAS_REGISTRAR', 'VENDAS_RECEBER']);
      const doDono = await venderDoDono();
      const antes = await contar(`SELECT count(*)::text AS n FROM sale_payments WHERE sale_id = $1`, [doDono.id]);
      expect(await codigoDe(receber(vende, doDono.id))).toBe('VENDA_DE_OUTRA_PESSOA');
      expect(await contar(`SELECT count(*)::text AS n FROM sale_payments WHERE sale_id = $1`, [doDono.id])).toBe(antes);
    });

    it('LEGADO: a lista não mostra nada além do que a pessoa já recebia, e o detalhe continua inteiro', async () => {
      const recepcionista = await legado(est, 'rec-legado', 'RECEPCIONISTA', ['VENDAS_REGISTRAR', 'VENDAS_RECEBER']);
      const minha = (await v.vender(est, recepcionista, [await v.item(produto, 1_000)])).sale;
      const doDono = await venderDoDono();
      expect(await aReceber(recepcionista)).toContain(minha.id);
      expect(await aReceber(recepcionista)).not.toContain(doDono.id);
      expect((await v.vendas.get(recepcionista.userId, est.tenantId, minha.id)).restricted).toBe(false);
      expect(await statusDe(v.vendas.get(recepcionista.userId, est.tenantId, doDono.id))).toBe(404);
      const areas = await areasDe(est, recepcionista);
      expect(areas).toContain('VENDAS_RECEBER');
      expect(areas).not.toContain('VENDAS_RECEBER_OUTRAS');

      const gerente = await legado(est, 'ger-legado', 'GERENTE', ['VENDAS_REGISTRAR', 'VENDAS_RECEBER', 'VENDAS_VISUALIZAR']);
      expect(await aReceber(gerente)).toEqual(expect.arrayContaining([minha.id, doDono.id]));
      expect((await v.vendas.get(gerente.userId, est.tenantId, doDono.id)).restricted).toBe(false);
      expect(await areasDe(est, gerente)).toContain('VENDAS_RECEBER_OUTRAS');
    });
  });

  describe('cancelar a própria venda (escolha 6)', () => {
    it('com VENDAS_CANCELAR, sem a consulta geral: cancela a própria, devolve ao estoque e registra o histórico', async () => {
      const vende = await individual(est, 'cancela-propria', 'PROFISSIONAL', ['VENDAS_REGISTRAR', 'VENDAS_CANCELAR']);
      const minha = (await v.vender(est, vende, [await v.item(produto, 3_000)])).sale;
      const saldo = await v.saldo(produto);
      const auditadas = await auditoria('SALE_CANCELLED');

      // Sem a senha confirmada há pouco, nada muda.
      await v.reconfirmarSenha(vende, new Date(Date.now() - 60 * 60 * 1000));
      expect(await codigoDe(v.vendas.cancel(vende.userId, vende.sessionId, est.tenantId, minha.id, { reason: 'Cliente desistiu' }))).toBe(
        'REAUTENTICACAO_NECESSARIA',
      );
      expect(await situacao(minha.id)).toBe('ATIVA');

      await v.reconfirmarSenha(vende);
      const r = await v.vendas.cancel(vende.userId, vende.sessionId, est.tenantId, minha.id, { reason: 'Cliente desistiu' });
      expect(r.created).toBe(true);
      expect(r.sale.cancellation).toMatchObject({ reason: 'Cliente desistiu', cancelledBy: { id: vende.userId } });
      expect(await v.saldo(produto)).toBe(saldo + 3_000);
      expect(await auditoria('SALE_CANCELLED')).toBe(auditadas + 1);
      // Repetir com o mesmo motivo devolve a cancelada, sem novo lançamento.
      expect((await v.vendas.cancel(vende.userId, vende.sessionId, est.tenantId, minha.id, { reason: 'Cliente desistiu' })).created).toBe(false);
      expect(await v.saldo(produto)).toBe(saldo + 3_000);
      expect(await statusDe(v.vendas.list(vende.userId, est.tenantId, { scope: 'all' } as never))).toBe(403);
      expect(await areasDe(est, vende)).toContain('VENDAS_CANCELAR');
    });

    it('a venda de outra pessoa não é cancelada por esse caminho: 404, sem efeito no banco', async () => {
      const vende = await individual(est, 'cancela-alheia', 'PROFISSIONAL', ['VENDAS_REGISTRAR', 'VENDAS_CANCELAR']);
      const doDono = await venderDoDono();
      const saldo = await v.saldo(produto);
      const auditadas = await auditoria('SALE_CANCELLED');
      await v.reconfirmarSenha(vende);
      expect(await statusDe(v.vendas.cancel(vende.userId, vende.sessionId, est.tenantId, doDono.id, { reason: 'Tentativa' }))).toBe(404);
      expect(await situacao(doDono.id)).toBe('ATIVA');
      expect(await v.saldo(produto)).toBe(saldo);
      expect(await auditoria('SALE_CANCELLED')).toBe(auditadas);
      // Já cancelada pelo dono: continua 404 (a situação dela não aparece).
      await v.reconfirmarSenha(est.dono);
      await v.vendas.cancel(est.dono.userId, est.dono.sessionId, est.tenantId, doDono.id, { reason: 'Cliente desistiu' });
      expect(await statusDe(v.vendas.cancel(vende.userId, vende.sessionId, est.tenantId, doDono.id, { reason: 'Cliente desistiu' }))).toBe(404);
    });

    it('com a consulta geral, cancela a de outra pessoa; com recebimento ativo, exige o estorno antes', async () => {
      const gestor = await individual(est, 'cancela-todas', 'GERENTE', ['VENDAS_CANCELAR', 'VENDAS_VISUALIZAR']);
      const doDono = await venderDoDono();
      await v.reconfirmarSenha(gestor);
      expect((await v.vendas.cancel(gestor.userId, gestor.sessionId, est.tenantId, doDono.id, { reason: 'Cliente desistiu' })).created).toBe(true);

      const vende = await individual(est, 'cancela-recebida', 'PROFISSIONAL', ['VENDAS_REGISTRAR', 'VENDAS_RECEBER', 'VENDAS_CANCELAR']);
      const minha = (await v.vender(est, vende, [await v.item(produto, 1_000)])).sale;
      await receber(vende, minha.id);
      await v.reconfirmarSenha(vende);
      expect(await codigoDe(v.vendas.cancel(vende.userId, vende.sessionId, est.tenantId, minha.id, { reason: 'Cliente desistiu' }))).toBe(
        'RECEBIMENTO_ATIVO',
      );
      expect(await situacao(minha.id)).toBe('ATIVA');
    });

    it('sem VENDAS_CANCELAR, 403; outro estabelecimento, 404', async () => {
      const vende = await individual(est, 'sem-cancelar', 'PROFISSIONAL', ['VENDAS_REGISTRAR']);
      const minha = (await v.vender(est, vende, [await v.item(produto, 1_000)])).sale;
      await v.reconfirmarSenha(vende);
      expect(await statusDe(v.vendas.cancel(vende.userId, vende.sessionId, est.tenantId, minha.id, { reason: 'Cliente desistiu' }))).toBe(403);
      const cancela = await individual(est, 'cancela-vizinha', 'PROFISSIONAL', ['VENDAS_REGISTRAR', 'VENDAS_CANCELAR']);
      await v.reconfirmarSenha(cancela);
      expect(await statusDe(v.vendas.cancel(cancela.userId, cancela.sessionId, vizinha.tenantId, minha.id, { reason: 'Cliente desistiu' }))).toBe(404);
      expect(await situacao(minha.id)).toBe('ATIVA');
    });

    it('LEGADO: cancelar continua exigindo a consulta geral, mesmo a própria venda', async () => {
      const gerente = await legado(est, 'ger-cancela', 'GERENTE', ['VENDAS_REGISTRAR', 'VENDAS_CANCELAR']);
      const minha = (await v.vender(est, gerente, [await v.item(produto, 1_000)])).sale;
      await v.reconfirmarSenha(gerente);
      expect(await statusDe(v.vendas.cancel(gerente.userId, gerente.sessionId, est.tenantId, minha.id, { reason: 'Cliente desistiu' }))).toBe(403);
      expect(await areasDe(est, gerente)).not.toContain('VENDAS_CANCELAR');
      expect(await situacao(minha.id)).toBe('ATIVA');
    });
  });

  describe('áreas da sessão por operação do estoque (seção 5.3)', () => {
    const OPERACOES = ['ESTOQUE_PRODUTOS', 'ESTOQUE_MOVIMENTAR', 'ESTOQUE_ESTORNAR', 'ESTOQUE_CONFERIR'];

    it('INDIVIDUAL: cada operação só com a própria concessão; Operar o estoque com qualquer uma', async () => {
      const mov = await individual(est, 'areas-mov', 'RECEPCIONISTA', ['ESTOQUE_VISUALIZAR', 'ESTOQUE_MOVIMENTAR']);
      const areas = await areasDe(est, mov);
      expect(areas).toEqual(expect.arrayContaining(['ESTOQUE_VER', 'ESTOQUE_GERENCIAR', 'ESTOQUE_MOVIMENTAR']));
      for (const op of ['ESTOQUE_PRODUTOS', 'ESTOQUE_ESTORNAR', 'ESTOQUE_CONFERIR']) expect(areas).not.toContain(op);

      const conf = await individual(est, 'areas-conf', 'PROFISSIONAL', ['ESTOQUE_VISUALIZAR', 'ESTOQUE_CONFERIR', 'ESTOQUE_ESTORNAR']);
      const deConf = await areasDe(est, conf);
      expect(deConf).toEqual(expect.arrayContaining(['ESTOQUE_GERENCIAR', 'ESTOQUE_CONFERIR', 'ESTOQUE_ESTORNAR']));
      expect(deConf).not.toContain('ESTOQUE_PRODUTOS');
      expect(deConf).not.toContain('ESTOQUE_MOVIMENTAR');

      // Sem ESTOQUE_VISUALIZAR (dependência técnica), nenhuma operação.
      const semVer = await individual(est, 'areas-sem-ver', 'GERENTE', ['ESTOQUE_MOVIMENTAR']);
      for (const op of ['ESTOQUE_GERENCIAR', ...OPERACOES]) expect(await areasDe(est, semVer)).not.toContain(op);
      // ESTOQUE_GERENCIAR gravado não vale no INDIVIDUAL.
      const antigo = await individual(est, 'areas-antigo', 'GERENTE', ['ESTOQUE_VISUALIZAR', 'ESTOQUE_GERENCIAR']);
      for (const op of ['ESTOQUE_GERENCIAR', ...OPERACOES]) expect(await areasDe(est, antigo)).not.toContain(op);
    });

    it('LEGADO e dono: as quatro operações vêm juntas, exatamente com Operar o estoque', async () => {
      const gerente = await legado(est, 'areas-ger', 'GERENTE', ['ESTOQUE_VISUALIZAR', 'ESTOQUE_GERENCIAR']);
      expect(await areasDe(est, gerente)).toEqual(expect.arrayContaining(['ESTOQUE_GERENCIAR', ...OPERACOES]));
      const soVer = await legado(est, 'areas-ver', 'GERENTE', ['ESTOQUE_VISUALIZAR']);
      for (const op of ['ESTOQUE_GERENCIAR', ...OPERACOES]) expect(await areasDe(est, soVer)).not.toContain(op);
      const areasDoDono = () =>
        sessionAreas(db.manager, { id: est.dono.membershipId, tenantId: est.tenantId, role: EstablishmentRole.DONO, professionalId: null });
      const doDono = await areasDoDono();
      expect(doDono).toEqual(expect.arrayContaining(['ESTOQUE_GERENCIAR', ...OPERACOES, 'VENDAS_RECEBER_OUTRAS']));
      // DENIED em ESTOQUE_GERENCIAR no dono barra as quatro.
      const negada = novoId();
      await v.q(
        `INSERT INTO membership_permission_overrides (id, tenant_id, membership_id, permission, mode) VALUES ($1, $2, $3, 'ESTOQUE_GERENCIAR', 'DENIED')`,
        [negada, est.tenantId, est.dono.membershipId],
      );
      try {
        const restrito = await areasDoDono();
        for (const op of ['ESTOQUE_GERENCIAR', ...OPERACOES]) expect(restrito).not.toContain(op);
        expect(restrito).toContain('ESTOQUE_VER');
      } finally {
        await v.q(`DELETE FROM membership_permission_overrides WHERE id = $1`, [negada]);
      }
    });

    it('sem o adicional de estoque, nenhuma área de operação', async () => {
      const semEstoque = await v.loja('sem-estoque');
      const mov = await individual(semEstoque, 'sem-adicional', 'RECEPCIONISTA', ['ESTOQUE_VISUALIZAR', 'ESTOQUE_MOVIMENTAR']);
      await v.dados.desligarEstoque(semEstoque.tenantId);
      for (const op of ['ESTOQUE_VER', 'ESTOQUE_GERENCIAR', ...OPERACOES]) expect(await areasDe(semEstoque, mov)).not.toContain(op);
    });
  });
});
