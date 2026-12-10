// Caixa obrigatório para receber pelo PDV (docs/plans/caixa-obrigatorio-no-pdv.md,
// seções 3 e 6) pelos serviços reais contra PostgreSQL descartável, com dados
// fictícios.
//
// A chave da transição (`pdv_cash_requirement`) é global: este arquivo a liga
// e a desliga, e a deixa DESLIGADA no fim, também quando um teste falha. O
// db-e2e roda um arquivo por vez, então nenhum outro spec a vê ligada.
//
// O banco é dividido com os outros specs: no fim, os vínculos individuais
// criados aqui voltam a LEGADO sem ajustes e deixam de ser GERENTE
// (`pilot-team-manager-check` lista os estabelecimentos com gerente ativo), e
// todo caixa aberto aqui é fechado pela regra real.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { DataSource, QueryRunner } from 'typeorm';
import { CashActivationService } from '../src/cash/cash-activation.service.js';
import { CashService } from '../src/cash/cash.service.js';
import { PaymentsService } from '../src/payments/payments.service.js';
import { IndividualAccessService } from '../src/team/individual-access.service.js';
import { TeamService } from '../src/team/team.service.js';
import { abrirBanco, codigoDe, novaChave, novoId, statusDe, urlDoBancoDescartavel, type ErroHttp, type Estabelecimento, type Pessoa } from './support/estoque.js';
import { apoioDeVendas } from './support/vendas.js';

const url = urlDoBancoDescartavel();

describe.skipIf(!url)('caixa obrigatório para receber pelo PDV', () => {
  let db: DataSource;
  let v: ReturnType<typeof apoioDeVendas>;
  let caixa: CashService;
  let ativacao: CashActivationService;
  let individual: IndividualAccessService;
  let equipe: TeamService;
  let agenda: PaymentsService;
  let marca: string;
  /** Com Vendas e o controle desligado. */
  let semControle: Estabelecimento;
  /** Com Vendas e o controle ativo. */
  let comControle: Estabelecimento;
  /** Sem Vendas (perdeu o adicional), com venda antiga a receber. */
  let semPdv: Estabelecimento;
  let produtoSem: string;
  let produtoCom: string;
  let produtoSemPdv: string;
  let vendedor: Pessoa;
  let operador: Pessoa;
  const nossos: string[] = [];

  const ligarChave = () => v.q(`UPDATE pdv_cash_requirement SET enabled_at = now(), change_note = 'teste' WHERE id`);
  const desligarChave = () => v.q(`UPDATE pdv_cash_requirement SET enabled_at = NULL, change_note = NULL WHERE id`);
  const hoje = () => v.hoje();
  const vender = async (e: Estabelecimento, p: Pessoa, produto: string) => (await v.vender(e, p, [await v.item(produto, 1_000)])).sale;
  const receber = (e: Estabelecimento, p: Pessoa, saleId: string, requestKey = novaChave()) =>
    v.recebimentos.record(p.userId, e.tenantId, saleId, { requestKey, method: 'DINHEIRO' as never, receivedOn: hoje(), notes: null });
  const estornar = (e: Estabelecimento, p: Pessoa, paymentId: string, reason = 'Cliente devolveu') =>
    v.recebimentos.refund(p.userId, p.sessionId, e.tenantId, paymentId, { reason });
  const abrir = (e: Estabelecimento, p: Pessoa) => caixa.open(p.userId, e.tenantId, { requestKey: novaChave(), openingCents: 0 });
  const pagamento = async (id: string) =>
    (
      await v.q<{ cash_session_id: string | null; refund_cash_session_id: string | null; refunded_at: Date | null }>(
        `SELECT cash_session_id, refund_cash_session_id, refunded_at FROM sale_payments WHERE id = $1`,
        [id],
      )
    )[0];
  const movimentosDe = async (sessionId: string) =>
    (
      await v.q<{ m: string }>(
        `SELECT kind || ':' || amount_cents::text AS m FROM cash_movements WHERE cash_session_id = $1 ORDER BY created_at, id`,
        [sessionId],
      )
    ).map((l) => l.m);
  const caixaAbertoDe = async (e: Estabelecimento, p: Pessoa) =>
    (await v.q<{ id: string }>(`SELECT id FROM cash_sessions WHERE tenant_id = $1 AND membership_id = $2 AND closed_at IS NULL`, [e.tenantId, p.membershipId]))[0]
      ?.id;
  /** Sessão com a senha confirmada um minuto antes (sem depender dos relógios do Node e do banco). */
  const senhaRecente = (p: Pessoa) => v.q(`UPDATE sessions SET reauthenticated_at = now() - interval '1 minute' WHERE id = $1`, [p.sessionId]);
  /** Fecha, pela regra real, o caixa aberto da pessoa, se houver. Conta o esperado na
   * gaveta; depois de um estorno maior que o troco inicial o esperado é negativo, e
   * a contagem fica em zero. */
  async function fecharCaixa(e: Estabelecimento, p: Pessoa) {
    if (!(await caixaAbertoDe(e, p))) return;
    const previa = await caixa.closingPreview(p.userId, e.tenantId);
    await caixa.closeOwn(p.userId, e.tenantId, {
      requestKey: novaChave(),
      expectedVersion: previa.version,
      countedCents: Math.max(0, previa.summary.expectedCashCents ?? 0),
      withoutCount: false,
      note: null,
    });
  }

  async function criar(e: Estabelecimento, nome: string, granted: string[]): Promise<Pessoa> {
    const r = await individual.create(e.dono.userId, e.dono.sessionId, e.tenantId, {
      requestKey: novaChave(),
      name: `${nome} Fictício`,
      username: `${marca}.${nome.toLowerCase()}`,
      password: `senha-ficticia-${nome.toLowerCase()}-pdv-1`,
      jobTitle: null,
      professionalId: null,
      granted: granted as never,
      approval: [] as never,
    });
    nossos.push(r.membershipId);
    const sessionId = novoId();
    await v.q(
      `INSERT INTO sessions (id, user_id, token_hash, expires_at, reauthenticated_at) VALUES ($1, $2, $3, now() + interval '1 day', now() - interval '1 minute')`,
      [sessionId, r.userId, novoId() + novoId()],
    );
    return { userId: r.userId, sessionId, membershipId: r.membershipId };
  }

  async function ativar(e: Estabelecimento) {
    const previa = await ativacao.preview(e.dono.userId, e.tenantId);
    const choices = previa.people.map((p) => ({ membershipId: p.membershipId, choice: 'SEM_CAIXA' as const }));
    return ativacao.activate(e.dono.userId, e.dono.sessionId, e.tenantId, { requestKey: novaChave(), expectedVersion: previa.version, choices });
  }

  beforeAll(async () => {
    db = await abrirBanco(url!);
    marca = `pdv${novoId().slice(0, 6)}`;
    v = apoioDeVendas(db, marca);
    caixa = new CashService(db);
    ativacao = new CashActivationService(db);
    individual = new IndividualAccessService(db);
    equipe = new TeamService(db);
    agenda = new PaymentsService(db);
    await desligarChave();
    semControle = await v.loja('sem-controle');
    comControle = await v.loja('com-controle');
    semPdv = await v.loja('sem-pdv');
    for (const e of [semControle, comControle, semPdv]) await senhaRecente(e.dono);
    produtoSem = await v.produto(semControle, 'Pomada', 500_000, { preco: 3_000 });
    produtoCom = await v.produto(comControle, 'Pomada', 500_000, { preco: 3_000 });
    produtoSemPdv = await v.produto(semPdv, 'Pomada', 500_000, { preco: 3_000 });
    await ativar(comControle);
    vendedor = await criar(comControle, 'Vendedor', ['VENDAS_REGISTRAR']);
    operador = await criar(comControle, 'Operador', [
      'VENDAS_REGISTRAR',
      'VENDAS_RECEBER',
      'VENDAS_RECEBER_OUTRAS',
      'VENDAS_VISUALIZAR',
      'VENDAS_ESTORNAR_RECEBIMENTO',
      'CAIXA_ABRIR',
      'CAIXA_FECHAR',
    ]);
  }, 180_000);

  beforeEach(async () => {
    await desligarChave();
  });

  afterAll(async () => {
    // A chave fica desligada para os outros specs, aconteça o que acontecer.
    if (v) await desligarChave();
    try {
      // Nenhum caixa deste arquivo fica aberto (antes de o operador perder o acesso individual).
      if (v && comControle) for (const p of [operador, comControle.dono]) if (p) await fecharCaixa(comControle, p);
    } finally {
      if (v && nossos.length) {
        await v.q(`DELETE FROM membership_permission_overrides WHERE membership_id = ANY($1::varchar[])`, [nossos]);
        await v.q(`UPDATE memberships SET access_model = 'LEGADO', role = 'RECEPCIONISTA', job_title = NULL WHERE id = ANY($1::varchar[])`, [nossos]);
      }
      await v?.dados.limparGerentes();
      await db?.destroy();
    }
  });

  it('a chave nasce desligada e, desligada, nada muda: recebe e estorna sem caixa', async () => {
    const [chave] = await v.q<{ enabled_at: Date | null; n: number }>(
      `SELECT enabled_at, (SELECT count(*)::int FROM pdv_cash_requirement) AS n FROM pdv_cash_requirement WHERE id`,
    );
    expect(chave).toEqual({ enabled_at: null, n: 1 });
    expect(await ativacao.status(semControle.dono.userId, semControle.tenantId)).toMatchObject({ enabled: false, pdvCashRequired: false });
    const s = await vender(semControle, semControle.dono, produtoSem);
    const r = await receber(semControle, semControle.dono, s.id);
    expect((await pagamento(r.payment.id)).cash_session_id).toBeNull();
    await estornar(semControle, semControle.dono, r.payment.id);
    expect(await pagamento(r.payment.id)).toMatchObject({ refund_cash_session_id: null });
    const visao = await equipe.overview(semControle.dono.userId, semControle.tenantId);
    expect(visao.pdvCashRequired).toBe(false);
    expect(visao.individualCatalog.find((c) => c.permission === 'VENDAS_RECEBER')).toMatchObject({ grantable: true, unavailableReason: null });
  });

  it('chave ligada e controle desligado: registra; receber e estornar recusados, também para o dono; reenvio devolve o gravado', async () => {
    // Antes da chave: um recebimento gravado sem caixa, e a chave dele.
    const antiga = await vender(semControle, semControle.dono, produtoSem);
    const chaveAntiga = novaChave();
    const gravado = await receber(semControle, semControle.dono, antiga.id, chaveAntiga);
    await ligarChave();

    expect(await ativacao.status(semControle.dono.userId, semControle.tenantId)).toMatchObject({ enabled: false, pdvCashRequired: true });
    const s = await vender(semControle, semControle.dono, produtoSem);
    expect(s.id).toBeTruthy();
    expect(await statusDe(receber(semControle, semControle.dono, s.id))).toBe(409);
    expect(await codigoDe(receber(semControle, semControle.dono, s.id))).toBe('CAIXA_OBRIGATORIO_NO_PDV');
    const [semRecebimento] = await v.q<{ n: number }>(`SELECT count(*)::int AS n FROM sale_payments WHERE sale_id = $1`, [s.id]);
    expect(semRecebimento.n).toBe(0);

    // Reenvio do recebimento gravado antes da chave: devolve o registro, sem escrever.
    const repetido = await receber(semControle, semControle.dono, antiga.id, chaveAntiga);
    expect(repetido).toMatchObject({ created: false, payment: { id: gravado.payment.id } });

    // Estornar o recebimento antigo também exige caixa; nada muda nele.
    expect(await codigoDe(estornar(semControle, semControle.dono, gravado.payment.id))).toBe('CAIXA_OBRIGATORIO_NO_PDV');
    expect(await pagamento(gravado.payment.id)).toMatchObject({ refunded_at: null, refund_cash_session_id: null, cash_session_id: null });

    // O banco recusa por conta própria (gatilho), mesmo sem a API.
    await expect(
      v.q(
        `INSERT INTO sale_payments (id, tenant_id, sale_id, amount_cents, method, received_on, recorded_by_user_id, request_key)
         VALUES ($1, $2, $3, 3000, 'DINHEIRO', $4::date, $5, $6)`,
        [novoId(), semControle.tenantId, s.id, hoje(), semControle.dono.userId, novaChave()],
      ),
    ).rejects.toMatchObject({ driverError: { code: 'AC022', constraint: 'ck_pdv_cash_required' } });
    await expect(
      v.q(
        `UPDATE sale_payments SET refunded_at = now(), refunded_on = $2::date, refund_reason = 'direto', refunded_by_user_id = $3 WHERE id = $1`,
        [gravado.payment.id, hoje(), semControle.dono.userId],
      ),
    ).rejects.toMatchObject({ driverError: { code: 'AC022' } });
    // A linha antiga sem caixa continua como foi gravada.
    expect(await pagamento(gravado.payment.id)).toMatchObject({ refunded_at: null, cash_session_id: null });

    // A matriz mostra receber e estornar bloqueados, com o motivo, sem sumir.
    const visao = await equipe.overview(semControle.dono.userId, semControle.tenantId);
    expect(visao.pdvCashRequired).toBe(true);
    for (const p of ['VENDAS_RECEBER', 'VENDAS_RECEBER_OUTRAS', 'VENDAS_ESTORNAR_RECEBIMENTO']) {
      expect(visao.individualCatalog.find((c) => c.permission === p)).toMatchObject({ grantable: false, unavailableReason: 'CAIXA_DESATIVADO' });
    }
    expect(visao.individualCatalog.find((c) => c.permission === 'VENDAS_REGISTRAR')).toMatchObject({ grantable: true });
    expect(
      await codigoDe(
        individual.create(semControle.dono.userId, semControle.dono.sessionId, semControle.tenantId, {
          requestKey: novaChave(),
          name: 'Recusada Fictícia',
          username: `${marca}.recusada`,
          password: 'senha-ficticia-recusada-pdv-1',
          jobTitle: null,
          professionalId: null,
          granted: ['VENDAS_REGISTRAR', 'VENDAS_RECEBER'] as never,
          approval: [] as never,
        }),
      ),
    ).toBe('CAIXA_EXIGE_CONTROLE');
  });

  it('chave ligada e controle ativo: o vendedor registra e o operador recebe no próprio caixa; o estorno sai do caixa de quem estorna', async () => {
    await ligarChave();
    const s = await vender(comControle, vendedor, produtoCom);
    expect(await codigoDe(receber(comControle, operador, s.id))).toBe('CAIXA_NAO_ABERTO');
    await abrir(comControle, operador);
    const doOperador = (await caixaAbertoDe(comControle, operador))!;
    const r = await receber(comControle, operador, s.id);
    expect((await pagamento(r.payment.id)).cash_session_id).toBe(doOperador);
    expect(await movimentosDe(doOperador)).toEqual(['RECEBIMENTO:3000']);

    // O dono estorna no caixa dele; o caixa do recebimento fica como estava.
    expect(await codigoDe(estornar(comControle, comControle.dono, r.payment.id))).toBe('CAIXA_NAO_ABERTO');
    await abrir(comControle, comControle.dono);
    const doDono = (await caixaAbertoDe(comControle, comControle.dono))!;
    const estorno = await estornar(comControle, comControle.dono, r.payment.id);
    expect(estorno.created).toBe(true);
    expect(await pagamento(r.payment.id)).toMatchObject({ cash_session_id: doOperador, refund_cash_session_id: doDono });
    expect(await movimentosDe(doOperador)).toEqual(['RECEBIMENTO:3000']);
    expect(await movimentosDe(doDono)).toEqual(['ESTORNO:3000']);

    // Reenvio do estorno com o mesmo motivo: devolve o registro, sem outro movimento.
    expect((await estornar(comControle, comControle.dono, r.payment.id)).created).toBe(false);
    expect(await movimentosDe(doDono)).toEqual(['ESTORNO:3000']);
  });

  it('chave ligada: com PDV o controle não desliga, nem pela API nem direto no banco', async () => {
    await ligarChave();
    expect(await ativacao.status(comControle.dono.userId, comControle.tenantId)).toMatchObject({ enabled: true, pdvCashRequired: true });
    expect(await codigoDe(ativacao.deactivate(comControle.dono.userId, comControle.dono.sessionId, comControle.tenantId))).toBe(
      'CONTROLE_DE_CAIXA_OBRIGATORIO',
    );
    await expect(
      v.q(
        `UPDATE tenants SET cash_control_enabled_at = NULL, cash_control_enabled_by_user_id = NULL, cash_control_request_key = NULL WHERE id = $1`,
        [comControle.tenantId],
      ),
    ).rejects.toMatchObject({ driverError: { code: 'AC022' } });
    const [t] = await v.q<{ ativo: boolean }>(`SELECT cash_control_enabled_at IS NOT NULL AS ativo FROM tenants WHERE id = $1`, [comControle.tenantId]);
    expect(t.ativo).toBe(true);
  });

  it('chave ligada, sem PDV: a venda antiga recebe sem caixa e o controle desliga (sem caixa imposto a quem não tem PDV)', async () => {
    const antiga = await vender(semPdv, semPdv.dono, produtoSemPdv);
    await ativar(semPdv);
    await v.desligarVendas(semPdv.tenantId);
    await ligarChave();
    expect(await ativacao.status(semPdv.dono.userId, semPdv.tenantId)).toMatchObject({ enabled: true, pdvCashRequired: false });
    expect(await ativacao.deactivate(semPdv.dono.userId, semPdv.dono.sessionId, semPdv.tenantId)).toEqual({ created: true, enabled: false });
    const r = await receber(semPdv, semPdv.dono, antiga.id);
    expect((await pagamento(r.payment.id)).cash_session_id).toBeNull();
  });

  it('isolamento: o estabelecimento de outra pessoa continua 404', async () => {
    await ligarChave();
    const s = await vender(comControle, vendedor, produtoCom);
    expect(await statusDe(receber(comControle, semControle.dono, s.id))).toBe(404);
  });

  it('Agenda sem mudança com a chave ligada: sem o controle, o atendimento recebe sem caixa', async () => {
    await ligarChave();
    const [unidade] = await v.q<{ id: string }>(`SELECT id FROM units WHERE tenant_id = $1`, [semControle.tenantId]);
    const profissional = novoId();
    await v.q(`INSERT INTO professionals (id, tenant_id, name, avatar_initials, avatar_color) VALUES ($1, $2, 'Profissional PDV', 'PP', '#000000')`, [
      profissional,
      semControle.tenantId,
    ]);
    const cliente = await v.cliente(semControle, 'Cliente do PDV');
    const atendimento = novoId();
    const inicio = new Date(Date.now() - 3_600_000);
    await v.q(
      `INSERT INTO appointments (id, tenant_id, unit_id, consumer_id, consumer_name_snapshot, consumer_whatsapp_snapshot, professional_id, start_at, end_at, status)
       VALUES ($1, $2, $3, $4, 'Cliente do PDV', '11999990002', $5, $6, $7, 'COMPLETED')`,
      [atendimento, semControle.tenantId, unidade.id, cliente, profissional, inicio, new Date(inicio.getTime() + 1_800_000)],
    );
    const pg = await agenda.record(semControle.dono.userId, semControle.tenantId, {
      requestKey: novaChave(),
      appointmentId: atendimento,
      amountCents: 7_000,
      method: 'DINHEIRO',
      receivedOn: new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(inicio),
    });
    const [linha] = await v.q<{ cash_session_id: string | null }>(`SELECT cash_session_id FROM appointment_payments WHERE id = $1`, [pg.payment.id]);
    expect(linha.cash_session_id).toBeNull();
  });

  // Concorrência (seção 3.6 do plano). Cada caso segura uma trava numa conexão
  // própria e só segue quando o PostgreSQL mostra a outra operação parada atrás
  // dela (`pg_blocking_pids`), sem depender de tempo. As conexões são liberadas
  // no `finally`, e os caixas abertos aqui são fechados no fim do caso.
  describe('concorrência', () => {
    const pidDe = async (qr: QueryRunner) => ((await qr.query('SELECT pg_backend_pid() AS pid')) as { pid: number }[])[0].pid;
    /** Conexões paradas numa trava segurada pela conexão `pid`. */
    const paradasAtras = async (pid: number) => v.q<{ pid: number }>(`SELECT pid FROM pg_stat_activity WHERE $1::int = ANY(pg_blocking_pids(pid))`, [pid]);
    const esperarParadas = (pid: number, n: number) => expect.poll(async () => (await paradasAtras(pid)).length, { timeout: 10_000 }).toBe(n);
    /** Resultado de uma operação de serviço: 'OK' ou o código do 409. */
    const resultado = (p: Promise<unknown>) =>
      p.then(
        () => 'OK',
        (e: ErroHttp) => e.getResponse?.()?.code ?? String(e),
      );
    const pagamentosDa = (saleId: string) => v.q<{ cash_session_id: string | null }>(`SELECT cash_session_id FROM sale_payments WHERE sale_id = $1`, [saleId]);
    const chaveLigada = async () => (await v.q<{ ligada: boolean }>(`SELECT enabled_at IS NOT NULL AS ligada FROM pdv_cash_requirement WHERE id`))[0].ligada;

    async function comConexoes(n: number, corpo: (...qrs: QueryRunner[]) => Promise<void>) {
      const qrs = Array.from({ length: n }, () => db.createQueryRunner());
      try {
        for (const qr of qrs) await qr.connect();
        await corpo(...qrs);
      } finally {
        for (const qr of qrs) {
          if (qr.isTransactionActive) await qr.rollbackTransaction();
          await qr.release();
        }
      }
    }

    it('a chave é ligada enquanto um recebimento espera por ela: o recebimento segue a regra nova e nada é gravado', async () => {
      const s = await vender(semControle, semControle.dono, produtoSem);
      await comConexoes(1, async (roteiro) => {
        await roteiro.startTransaction();
        await roteiro.query(`UPDATE pdv_cash_requirement SET enabled_at = now(), change_note = 'teste de concorrência' WHERE id`);
        const rec = resultado(receber(semControle, semControle.dono, s.id));
        // O recebimento está parado na leitura da chave (FOR SHARE).
        await esperarParadas(await pidDe(roteiro), 1);
        await roteiro.commitTransaction();
        expect(await rec).toBe('CAIXA_OBRIGATORIO_NO_PDV');
      });
      expect(await pagamentosDa(s.id)).toEqual([]);
    });

    it('um recebimento que começou antes termina pela regra antiga, e ligar a chave espera por ele', async () => {
      const s = await vender(semControle, semControle.dono, produtoSem);
      await comConexoes(2, async (trava, roteiro) => {
        await trava.startTransaction();
        await trava.query(`SELECT id FROM sales WHERE id = $1 FOR UPDATE`, [s.id]);
        const rec = resultado(receber(semControle, semControle.dono, s.id));
        // O recebimento já leu a chave desligada (FOR SHARE) e espera a venda.
        await esperarParadas(await pidDe(trava), 1);
        await roteiro.startTransaction();
        const pidRoteiro = await pidDe(roteiro);
        const ligar = roteiro.query(`UPDATE pdv_cash_requirement SET enabled_at = now(), change_note = 'teste de concorrência' WHERE id`);
        await expect
          .poll(async () => (await v.q<{ n: number }>(`SELECT cardinality(pg_blocking_pids($1::int))::int AS n`, [pidRoteiro]))[0].n, { timeout: 10_000 })
          .toBeGreaterThan(0);
        await trava.commitTransaction();
        expect(await rec).toBe('OK');
        await ligar;
        await roteiro.commitTransaction();
      });
      expect(await pagamentosDa(s.id)).toEqual([{ cash_session_id: null }]);
      expect(await chaveLigada()).toBe(true);
    });

    it('chave ligada: o caixa fecha enquanto o recebimento espera a venda; o recebimento é recusado e nada entra no caixa fechado', async () => {
      await ligarChave();
      if (!(await caixaAbertoDe(comControle, operador))) await abrir(comControle, operador);
      const sessao = (await caixaAbertoDe(comControle, operador))!;
      const s = await vender(comControle, vendedor, produtoCom);
      await comConexoes(1, async (trava) => {
        await trava.startTransaction();
        await trava.query(`SELECT id FROM sales WHERE id = $1 FOR UPDATE`, [s.id]);
        const rec = resultado(receber(comControle, operador, s.id));
        await esperarParadas(await pidDe(trava), 1);
        await fecharCaixa(comControle, operador);
        await trava.commitTransaction();
        expect(await rec).toBe('CAIXA_NAO_ABERTO');
      });
      expect(await pagamentosDa(s.id)).toEqual([]);
      const [depois] = await v.q<{ n: number }>(
        `SELECT count(*)::int AS n FROM cash_movements m JOIN cash_sessions c ON c.id = m.cash_session_id WHERE c.id = $1 AND m.created_at > c.closed_at`,
        [sessao],
      );
      expect(depois.n).toBe(0);
    });

    it('chave ligada: desativar enquanto um recebimento com caixa espera é recusado, e o recebimento entra no caixa', async () => {
      await ligarChave();
      if (!(await caixaAbertoDe(comControle, operador))) await abrir(comControle, operador);
      const sessao = (await caixaAbertoDe(comControle, operador))!;
      const s = await vender(comControle, vendedor, produtoCom);
      try {
        await comConexoes(1, async (trava) => {
          await trava.startTransaction();
          await trava.query(`SELECT id FROM sales WHERE id = $1 FOR UPDATE`, [s.id]);
          const rec = resultado(receber(comControle, operador, s.id));
          const pidTrava = await pidDe(trava);
          await esperarParadas(pidTrava, 1);
          // O recebimento segura o estabelecimento (FOR SHARE); a desativação para atrás dele.
          const [{ pid: pidRecebimento }] = await paradasAtras(pidTrava);
          const des = resultado(ativacao.deactivate(comControle.dono.userId, comControle.dono.sessionId, comControle.tenantId));
          await esperarParadas(pidRecebimento, 1);
          await trava.commitTransaction();
          expect(await rec).toBe('OK');
          expect(await des).toBe('CONTROLE_DE_CAIXA_OBRIGATORIO');
        });
        expect(await pagamentosDa(s.id)).toEqual([{ cash_session_id: sessao }]);
        const [t] = await v.q<{ ativo: boolean }>(`SELECT cash_control_enabled_at IS NOT NULL AS ativo FROM tenants WHERE id = $1`, [comControle.tenantId]);
        expect(t.ativo).toBe(true);
      } finally {
        await fecharCaixa(comControle, operador);
      }
    });
  });
});
