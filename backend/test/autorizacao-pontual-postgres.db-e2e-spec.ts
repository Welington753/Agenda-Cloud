// Três níveis e autorização pontual (docs/plans/permissoes-individuais.md,
// etapa 4) pelos serviços de verdade contra PostgreSQL descartável, com
// dados fictícios: o dono configura "somente com autorização" na tela
// individual, a funcionária executa com a senha de outra pessoa, e o banco
// guarda quem autorizou. Esperados escritos a partir do plano.
//
// O banco é dividido com os outros specs: no fim, os vínculos individuais
// criados aqui voltam a LEGADO sem ajustes e deixam de ser GERENTE
// (`pilot-team-manager-check` lista só os primeiros estabelecimentos com
// gerente ativo).
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { DataSource, QueryRunner } from 'typeorm';
import { tentativasDeAutorizacao } from '../src/approvals/approval-attempts.js';
import { ApprovalsService } from '../src/approvals/approvals.service.js';
import { sessionAreas } from '../src/auth/session-areas.js';
import { hashPassword } from '../src/auth/password-hasher.js';
import { EstablishmentRole } from '../src/entities/enums/establishment-role.enum.js';
import { PaymentsService } from '../src/payments/payments.service.js';
import { IndividualAccessService } from '../src/team/individual-access.service.js';
import { TeamService } from '../src/team/team.service.js';
import {
  abrirBanco,
  codigoDe,
  novaChave,
  novoId,
  statusDe,
  urlDoBancoDescartavel,
  type ErroHttp,
  type Estabelecimento,
  type Pessoa,
} from './support/estoque.js';
import { apoioDeVendas } from './support/vendas.js';

const url = urlDoBancoDescartavel();
const SENHA_DA_CARLA = 'senha-ficticia-carla-1';
const SENHA_DO_GIL = 'senha-ficticia-gil-1';
const SENHA_DA_BIA = 'senha-ficticia-bia-1';
const SENHA_DO_DONO = 'senha-ficticia-dono-1';
const SENHA_DA_VIZINHA = 'senha-ficticia-vizinha-1';
const SENHA_DA_DUDA = 'senha-ficticia-duda-1';

describe.skipIf(!url)('autorização pontual pelos serviços reais', () => {
  let db: DataSource;
  let v: ReturnType<typeof apoioDeVendas>;
  let individual: IndividualAccessService;
  let equipe: TeamService;
  let aprovacoes: ApprovalsService;
  let recebimentosDaAgenda: PaymentsService;
  let est: Estabelecimento;
  let vizinha: Estabelecimento;
  let produto: string;
  let marca: string;
  const nossos: string[] = [];
  let carla: Pessoa;
  let gil: Pessoa;
  let bia: Pessoa;

  const aprovacao = (quem: Pessoa | Estabelecimento['dono'], password: string) => ({ approverMembershipId: quem.membershipId, password });

  async function criar(nome: string, senha: string, granted: string[], approval: string[] = []): Promise<Pessoa> {
    const r = await individual.create(est.dono.userId, est.dono.sessionId, est.tenantId, {
      requestKey: novaChave(),
      name: `${nome} Fictícia`,
      username: `${marca}.${nome.toLowerCase()}`,
      password: senha,
      jobTitle: null,
      professionalId: null,
      granted: granted as never,
      approval: approval as never,
    });
    nossos.push(r.membershipId);
    return { userId: r.userId, sessionId: '', membershipId: r.membershipId };
  }
  async function credencial(userId: string, senha: string) {
    await v.q(`INSERT INTO credentials (id, user_id, password_hash, algorithm) VALUES ($1, $2, $3, 'argon2id')`, [novoId(), userId, await hashPassword(senha)]);
  }
  const vender = async (quem: Pessoa) => (await v.vender(est, quem, [await v.item(produto, 1_000)])).sale;
  const venda = async (saleId: string) =>
    (
      await v.q<{ status: string; cancelled_by_user_id: string | null; cancel_approved_by_user_id: string | null; price_approved_by_user_id: string | null }>(
        `SELECT status, cancelled_by_user_id, cancel_approved_by_user_id, price_approved_by_user_id FROM sales WHERE id = $1`,
        [saleId],
      )
    )[0];
  const sessoes = async (userId: string) => Number((await v.q<{ n: string }>(`SELECT count(*)::text AS n FROM sessions WHERE user_id = $1`, [userId]))[0].n);
  const auditoria = async (tenantId: string, action: string) =>
    v.q<{ new_data: Record<string, unknown> }>(`SELECT new_data FROM audit_logs WHERE tenant_id = $1 AND action = $2 ORDER BY occurred_at`, [tenantId, action]);

  /** Espera a operação parar na trava do autorizador (passo 2, `FOR SHARE OF m, u`). */
  async function esperarNaTrava() {
    for (let i = 0; i < 200; i++) {
      const [r] = await v.q<{ n: number }>(
        `SELECT count(*)::int AS n FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%FOR SHARE OF m%'`,
      );
      if (r.n > 0) return;
      await new Promise((ok) => setTimeout(ok, 25));
    }
    throw new Error('a operação não esperou pela trava do autorizador');
  }

  /** Roda a operação com uma mudança do autorizador em andamento noutra
   * transação (como a tela de equipe ou o bloqueio da conta fazem) e termina
   * essa mudança só depois que a operação parou na trava. */
  async function comMudancaEmAndamento(mudar: (qr: QueryRunner) => Promise<unknown>, fim: 'commit' | 'rollback', operacao: () => Promise<unknown>) {
    const qr = db.createQueryRunner();
    await qr.connect();
    try {
      await qr.startTransaction();
      await mudar(qr);
      const resultado = operacao().then(
        () => 'GRAVADO',
        (e: ErroHttp) => e.getResponse?.()?.code ?? String(e),
      );
      await esperarNaTrava();
      if (fim === 'commit') await qr.commitTransaction();
      else await qr.rollbackTransaction();
      return await resultado;
    } finally {
      if (qr.isTransactionActive) await qr.rollbackTransaction();
      await qr.release();
    }
  }

  beforeAll(async () => {
    db = await abrirBanco(url!);
    marca = `aut${novoId().slice(0, 6)}`;
    v = apoioDeVendas(db, marca);
    individual = new IndividualAccessService(db);
    equipe = new TeamService(db);
    aprovacoes = new ApprovalsService(db);
    recebimentosDaAgenda = new PaymentsService(db);
    est = await v.loja('loja');
    vizinha = await v.loja('vizinha');
    await credencial(est.dono.userId, SENHA_DO_DONO);
    await credencial(vizinha.dono.userId, SENHA_DA_VIZINHA);
    produto = await v.produto(est, 'Pomada', 500_000, { preco: 2_000 });
    // Carla: registra e consulta vendas; cancelar, estornar, preço e o
    // estorno da Agenda só com autorização.
    carla = await criar(
      'Carla',
      SENHA_DA_CARLA,
      ['VENDAS_REGISTRAR', 'VENDAS_VISUALIZAR', 'RECEBIMENTOS_VISUALIZAR', 'AGENDA_VISUALIZAR', 'PROFISSIONAIS_VISUALIZAR'],
      ['VENDAS_ALTERAR_PRECO', 'VENDAS_CANCELAR', 'VENDAS_ESTORNAR_RECEBIMENTO', 'RECEBIMENTOS_ESTORNAR'],
    );
    // Gil autoriza só cancelamentos; Bia cancela, mas não autoriza.
    gil = await criar('Gil', SENHA_DO_GIL, ['VENDAS_CANCELAR', 'VENDAS_VISUALIZAR', 'VENDAS_CANCELAR_AUTORIZAR']);
    bia = await criar('Bia', SENHA_DA_BIA, ['VENDAS_CANCELAR', 'VENDAS_VISUALIZAR']);
  }, 180_000);

  beforeEach(() => tentativasDeAutorizacao.limpar());

  afterAll(async () => {
    tentativasDeAutorizacao.limpar();
    if (v && nossos.length) {
      await v.q(`DELETE FROM membership_permission_overrides WHERE membership_id = ANY($1::varchar[])`, [nossos]);
      await v.q(`UPDATE memberships SET access_model = 'LEGADO', role = 'RECEPCIONISTA', job_title = NULL WHERE id = ANY($1::varchar[])`, [nossos]);
    }
    await v?.dados.limparGerentes();
    await db?.destroy();
  });

  it('o dono grava os três níveis: linhas APPROVAL, visão da equipe e áreas da sessão', async () => {
    const linhas = (
      await v.q<{ p: string }>(
        `SELECT permission::text || ':' || mode::text AS p FROM membership_permission_overrides WHERE membership_id = $1 ORDER BY 1`,
        [carla.membershipId],
      )
    ).map((l) => l.p);
    expect(linhas).toEqual([
      'AGENDA_VISUALIZAR:GRANTED',
      'PROFISSIONAIS_VISUALIZAR:GRANTED',
      'RECEBIMENTOS_ESTORNAR:APPROVAL',
      'RECEBIMENTOS_VISUALIZAR:GRANTED',
      'VENDAS_ALTERAR_PRECO:APPROVAL',
      'VENDAS_CANCELAR:APPROVAL',
      'VENDAS_ESTORNAR_RECEBIMENTO:APPROVAL',
      'VENDAS_REGISTRAR:GRANTED',
      'VENDAS_VISUALIZAR:GRANTED',
    ]);
    const visao = await equipe.overview(est.dono.userId, est.tenantId);
    const a = visao.accesses.find((x) => x.membershipId === carla.membershipId)!;
    expect(a.individualApproval).toEqual(['VENDAS_ALTERAR_PRECO', 'VENDAS_CANCELAR', 'VENDAS_ESTORNAR_RECEBIMENTO', 'RECEBIMENTOS_ESTORNAR']);
    expect(a.individualAccess).not.toContain('VENDAS_CANCELAR');
    expect(visao.notYetAvailable.map((n) => n.key)).not.toContain('AUTORIZACOES');
    const areas = await sessionAreas(db.manager, { id: carla.membershipId, tenantId: est.tenantId, role: EstablishmentRole.GERENTE });
    expect(areas).toEqual(
      expect.arrayContaining([
        'VENDAS_CANCELAR_COM_AUTORIZACAO',
        'VENDAS_ESTORNAR_RECEBIMENTO_COM_AUTORIZACAO',
        'VENDAS_ALTERAR_PRECO_COM_AUTORIZACAO',
        'RECEBIMENTOS_ESTORNAR_COM_AUTORIZACAO',
      ]),
    );
    expect(areas).not.toContain('VENDAS_CANCELAR');
    expect(areas).not.toContain('VENDAS_ESTORNAR_RECEBIMENTO');
    // Gil e Bia não pedem autorização para cancelar: cancelam direto.
    expect(await sessionAreas(db.manager, { id: gil.membershipId, tenantId: est.tenantId, role: EstablishmentRole.GERENTE })).not.toContain(
      'VENDAS_CANCELAR_COM_AUTORIZACAO',
    );
  });

  it('a lista de quem autoriza: outras pessoas ativas daqui que autorizam a ação, só nome e vínculo', async () => {
    const { approvers } = await aprovacoes.approvers(carla.userId, est.tenantId, 'VENDAS_CANCELAR');
    expect(approvers.map((x) => x.membershipId).sort()).toEqual([est.dono.membershipId, gil.membershipId].sort());
    expect(Object.keys(approvers[0]).sort()).toEqual(['membershipId', 'name']);
    const estorno = await aprovacoes.approvers(carla.userId, est.tenantId, 'VENDAS_ESTORNAR_RECEBIMENTO');
    expect(estorno.approvers.map((x) => x.membershipId)).toEqual([est.dono.membershipId]);
    // Quem cancela direto não abre a lista; outro estabelecimento é 404.
    expect(await statusDe(aprovacoes.approvers(gil.userId, est.tenantId, 'VENDAS_CANCELAR'))).toBe(403);
    expect(await statusDe(aprovacoes.approvers(carla.userId, vizinha.tenantId, 'VENDAS_CANCELAR'))).toBe(404);
  });

  it('cancelamento: sem autorização, recusado; com senha errada, sem permissão, autoaprovação ou de outro estabelecimento, AUTORIZACAO_INVALIDA sem gravar', async () => {
    const s = await vender(carla);
    const cancelar = (approval?: { approverMembershipId: string; password: string }) =>
      v.vendas.cancel(carla.userId, 'sem-sessao', est.tenantId, s.id, { reason: 'Cliente desistiu', ...(approval ? { approval } : {}) });
    expect(await statusDe(cancelar())).toBe(403);
    expect(await codigoDe(cancelar(aprovacao(est.dono, 'senha-errada-123')))).toBe('AUTORIZACAO_INVALIDA');
    expect(await codigoDe(cancelar(aprovacao(bia, SENHA_DA_BIA)))).toBe('AUTORIZACAO_INVALIDA');
    expect(await codigoDe(cancelar(aprovacao(carla, SENHA_DA_CARLA)))).toBe('AUTORIZACAO_INVALIDA');
    expect(await codigoDe(cancelar(aprovacao(vizinha.dono, SENHA_DA_VIZINHA)))).toBe('AUTORIZACAO_INVALIDA');
    expect(await venda(s.id)).toMatchObject({ status: 'ATIVA', cancel_approved_by_user_id: null });
    expect((await auditoria(est.tenantId, 'SALE_CANCELLED')).length).toBe(0);
  });

  it('cancelamento autorizado por Gil: grava executor e autorizador, sem senha, sem sessão para quem autorizou; a repetição não confere senha', async () => {
    const s = await vender(carla);
    const sessoesDoGil = await sessoes(gil.userId);
    const r = await v.vendas.cancel(carla.userId, 'sem-sessao', est.tenantId, s.id, { reason: 'Cliente desistiu', approval: aprovacao(gil, SENHA_DO_GIL) });
    expect(r.created).toBe(true);
    expect(r.sale.cancellation).toMatchObject({ cancelledBy: { id: carla.userId }, approvedBy: { id: gil.userId, name: 'Gil Fictícia' } });
    expect(await venda(s.id)).toMatchObject({ status: 'CANCELADA', cancelled_by_user_id: carla.userId, cancel_approved_by_user_id: gil.userId });
    const [registro] = (await auditoria(est.tenantId, 'SALE_CANCELLED')).slice(-1);
    expect(registro.new_data).toMatchObject({ saleId: s.id, approvedBy: { userId: gil.userId, membershipId: gil.membershipId } });
    expect(JSON.stringify(registro.new_data)).not.toContain(SENHA_DO_GIL);
    expect(await sessoes(gil.userId)).toBe(sessoesDoGil);
    // Repetir o mesmo pedido devolve o gravado sem conferir a senha.
    const again = await v.vendas.cancel(carla.userId, 'sem-sessao', est.tenantId, s.id, {
      reason: 'Cliente desistiu',
      approval: aprovacao(gil, 'qualquer-senha-123'),
    });
    expect(again.created).toBe(false);
    // A autorização não fica valendo: outra venda, sem autorização, é recusada.
    const outra = await vender(carla);
    expect(await statusDe(v.vendas.cancel(carla.userId, 'sem-sessao', est.tenantId, outra.id, { reason: 'Cliente desistiu' }))).toBe(403);
    expect(await venda(outra.id)).toMatchObject({ status: 'ATIVA' });
  });

  it('estorno e cancelamento pedem autorizações separadas; quem autoriza um não autoriza o outro', async () => {
    const s = await vender(carla);
    const pagamento = (
      await v.recebimentos.record(est.dono.userId, est.tenantId, s.id, { requestKey: novaChave(), method: 'PIX', receivedOn: v.hoje(), notes: null })
    ).payment;
    const estornar = (approval?: { approverMembershipId: string; password: string }) =>
      v.recebimentos.refund(carla.userId, 'sem-sessao', est.tenantId, pagamento.id, { reason: 'Pagamento duplicado', ...(approval ? { approval } : {}) });
    expect(await codigoDe(estornar(aprovacao(gil, SENHA_DO_GIL)))).toBe('AUTORIZACAO_INVALIDA');
    const r = await estornar(aprovacao(est.dono, SENHA_DO_DONO));
    expect(r.payment.refund).toMatchObject({ refundedBy: { id: carla.userId }, approvedBy: { id: est.dono.userId } });
    const [linha] = await v.q<{ refunded_by_user_id: string; refund_approved_by_user_id: string }>(
      `SELECT refunded_by_user_id, refund_approved_by_user_id FROM sale_payments WHERE id = $1`,
      [pagamento.id],
    );
    expect(linha).toEqual({ refunded_by_user_id: carla.userId, refund_approved_by_user_id: est.dono.userId });
    // O estorno autorizado não autoriza o cancelamento.
    expect(await statusDe(v.vendas.cancel(carla.userId, 'sem-sessao', est.tenantId, s.id, { reason: 'Cliente desistiu' }))).toBe(403);
    const c = await v.vendas.cancel(carla.userId, 'sem-sessao', est.tenantId, s.id, { reason: 'Cliente desistiu', approval: aprovacao(gil, SENHA_DO_GIL) });
    expect(c.sale.cancellation?.approvedBy?.id).toBe(gil.userId);
  });

  it('preço diferente do sugerido: recusado sem autorização, gravado com quem autorizou, e a autorização não serve para venda sem preço alterado', async () => {
    const itemCaro = await v.item(produto, 1_000, 2_500);
    expect(await codigoDe(v.vender(est, carla, [itemCaro]))).toBe('PRECO_NAO_AUTORIZADO');
    const requestKey = novaChave();
    const r = await v.vender(est, carla, [itemCaro], { requestKey, approval: aprovacao(est.dono, SENHA_DO_DONO) });
    expect(r.created).toBe(true);
    expect(r.sale.priceApprovedBy).toEqual({ id: est.dono.userId, name: expect.any(String) });
    expect(await venda(r.sale.id)).toMatchObject({ price_approved_by_user_id: est.dono.userId });
    // Reenvio da mesma venda: devolve a original sem conferir a senha.
    const de_novo = await v.vender(est, carla, [itemCaro], { requestKey, approval: aprovacao(est.dono, 'senha-errada-123') });
    expect(de_novo).toMatchObject({ created: false, sale: { id: r.sale.id } });
    expect(await codigoDe(v.vender(est, carla, [await v.item(produto, 1_000)], { approval: aprovacao(est.dono, SENHA_DO_DONO) }))).toBe(
      'AUTORIZACAO_NAO_SE_APLICA',
    );
    // Gil não autoriza preço.
    expect(await codigoDe(v.vender(est, carla, [itemCaro], { approval: aprovacao(gil, SENHA_DO_GIL) }))).toBe('AUTORIZACAO_INVALIDA');
  });

  it('estorno de recebimento de atendimento autorizado pelo dono', async () => {
    const [unidade] = await v.q<{ id: string }>(`SELECT id FROM units WHERE tenant_id = $1`, [est.tenantId]);
    const profissional = novoId();
    await v.q(`INSERT INTO professionals (id, tenant_id, name, avatar_initials, avatar_color) VALUES ($1, $2, 'Profissional X', 'PX', '#000000')`, [
      profissional,
      est.tenantId,
    ]);
    const cliente = await v.cliente(est, 'Cliente Fictício');
    const atendimento = novoId();
    const inicio = new Date(Date.now() - 2 * 86_400_000);
    await v.q(
      `INSERT INTO appointments (id, tenant_id, unit_id, consumer_id, consumer_name_snapshot, consumer_whatsapp_snapshot, professional_id, start_at, end_at, status)
       VALUES ($1, $2, $3, $4, 'Cliente Fictício', '11999990000', $5, $6, $7, 'COMPLETED')`,
      [atendimento, est.tenantId, unidade.id, cliente, profissional, inicio, new Date(inicio.getTime() + 1_800_000)],
    );
    const pg = (
      await recebimentosDaAgenda.record(est.dono.userId, est.tenantId, {
        requestKey: novaChave(),
        appointmentId: atendimento,
        amountCents: 5_000,
        method: 'PIX',
        receivedOn: new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(inicio),
      })
    ).payment;
    const estornar = (approval?: { approverMembershipId: string; password: string }) =>
      recebimentosDaAgenda.refund(carla.userId, 'sem-sessao', est.tenantId, pg.id, { reason: 'Cobrança em duplicidade', ...(approval ? { approval } : {}) });
    expect(await statusDe(estornar())).toBe(403);
    expect(await codigoDe(estornar(aprovacao(est.dono, 'senha-errada-123')))).toBe('AUTORIZACAO_INVALIDA');
    const r = await estornar(aprovacao(est.dono, SENHA_DO_DONO));
    expect(r.refund).toMatchObject({ refundedBy: { id: carla.userId }, approvedBy: { id: est.dono.userId } });
    // Já estornado: a repetição responde como sempre, sem conferir a senha.
    expect(await codigoDe(estornar(aprovacao(est.dono, 'senha-errada-123')))).toBe('JA_ESTORNADO');
  });

  it('quem autoriza perde a permissão ou é suspenso: a autorização seguinte é recusada', async () => {
    const s = await vender(carla);
    const cancelar = () =>
      v.vendas.cancel(carla.userId, 'sem-sessao', est.tenantId, s.id, { reason: 'Cliente desistiu', approval: aprovacao(gil, SENHA_DO_GIL) });
    await v.q(`UPDATE memberships SET status = 'SUSPENDED' WHERE id = $1`, [gil.membershipId]);
    expect(await codigoDe(cancelar())).toBe('AUTORIZACAO_INVALIDA');
    await v.q(`UPDATE memberships SET status = 'ACTIVE' WHERE id = $1`, [gil.membershipId]);
    const visao = await equipe.overview(est.dono.userId, est.tenantId);
    const a = visao.accesses.find((x) => x.membershipId === gil.membershipId)!;
    await individual.update(est.dono.userId, est.dono.sessionId, est.tenantId, gil.membershipId, {
      expectedVersion: a.accessVersion,
      jobTitle: null,
      professionalId: null,
      granted: ['VENDAS_CANCELAR', 'VENDAS_VISUALIZAR'],
    });
    expect(await codigoDe(cancelar())).toBe('AUTORIZACAO_INVALIDA');
    expect(await venda(s.id)).toMatchObject({ status: 'ATIVA' });
  });

  it('limite de tentativas: na quinta recusa, bloqueia mesmo com a senha certa', async () => {
    const s = await vender(carla);
    const cancelar = (password: string) =>
      v.vendas.cancel(carla.userId, 'sem-sessao', est.tenantId, s.id, { reason: 'Cliente desistiu', approval: aprovacao(est.dono, password) });
    for (let i = 0; i < 5; i++) expect(await codigoDe(cancelar(`senha-errada-${i}00`))).toBe('AUTORIZACAO_INVALIDA');
    expect(await statusDe(cancelar(SENHA_DO_DONO))).toBe(429);
    expect(await codigoDe(cancelar(SENHA_DO_DONO))).toBe('AUTORIZACAO_BLOQUEADA');
    expect(await venda(s.id)).toMatchObject({ status: 'ATIVA' });
  });

  it('caminhos diretos e o modelo anterior não mudam; outro estabelecimento é 404', async () => {
    // O dono cancela direto, com a própria senha recente; autorização não se aplica a ele.
    const s = await vender(carla);
    expect(
      await codigoDe(v.vendas.cancel(est.dono.userId, est.dono.sessionId, est.tenantId, s.id, { reason: 'Teste', approval: aprovacao(gil, SENHA_DO_GIL) })),
    ).toBe('AUTORIZACAO_NAO_SE_APLICA');
    const direto = await v.vendas.cancel(est.dono.userId, est.dono.sessionId, est.tenantId, s.id, { reason: 'Teste' });
    expect(direto.sale.cancellation).toMatchObject({ cancelledBy: { id: est.dono.userId } });
    expect(direto.sale.cancellation).not.toHaveProperty('approvedBy');
    // Gerente do modelo anterior com cancelar: direto, como antes.
    const legado = await v.dados.vinculo(est, 'legado', 'GERENTE', ['VENDAS_REGISTRAR', 'VENDAS_VISUALIZAR', 'VENDAS_CANCELAR']);
    const s2 = await vender(legado);
    const r2 = await v.vendas.cancel(legado.userId, legado.sessionId, est.tenantId, s2.id, { reason: 'Teste' });
    expect(r2.created).toBe(true);
    // Isolamento: a venda da vizinha não existe para a Carla.
    const produtoVizinho = await v.produto(vizinha, 'Gel', 100_000, { preco: 1_000 });
    const daVizinha = (await v.vender(vizinha, vizinha.dono, [await v.item(produtoVizinho, 1_000)])).sale;
    expect(
      await statusDe(v.vendas.cancel(carla.userId, 'sem-sessao', vizinha.tenantId, daVizinha.id, { reason: 'Teste', approval: aprovacao(est.dono, SENHA_DO_DONO) })),
    ).toBe(404);
    expect(
      await statusDe(v.vendas.cancel(carla.userId, 'sem-sessao', est.tenantId, daVizinha.id, { reason: 'Teste', approval: aprovacao(est.dono, SENHA_DO_DONO) })),
    ).toBe(404);
  });

  it('limite de tentativas com pedidos em paralelo: só cinco conferem a senha; trocar a chave do pedido ou a operação não reabre', async () => {
    const s = await vender(carla);
    const codigos = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        codigoDe(
          v.vendas.cancel(carla.userId, 'sem-sessao', est.tenantId, s.id, {
            reason: 'Cliente desistiu',
            approval: aprovacao(est.dono, `senha-errada-${i}00`),
          }),
        ),
      ),
    );
    expect(codigos.filter((c) => c === 'AUTORIZACAO_INVALIDA')).toHaveLength(5);
    expect(codigos.filter((c) => c === 'AUTORIZACAO_BLOQUEADA')).toHaveLength(3);
    // Outra operação, com chave de pedido nova e a senha certa: continua bloqueada para quem executa.
    const itemCaro = await v.item(produto, 1_000, 2_500);
    expect(await codigoDe(v.vender(est, carla, [itemCaro], { requestKey: novaChave(), approval: aprovacao(est.dono, SENHA_DO_DONO) }))).toBe(
      'AUTORIZACAO_BLOQUEADA',
    );
    expect(await venda(s.id)).toMatchObject({ status: 'ATIVA', cancel_approved_by_user_id: null });
  });

  it('retirada do autorizar ou bloqueio da conta em andamento: a operação espera a trava do autorizador e é recusada', async () => {
    const duda = await criar('Duda', SENHA_DA_DUDA, ['VENDAS_CANCELAR', 'VENDAS_VISUALIZAR', 'VENDAS_CANCELAR_AUTORIZAR']);
    const cancelar = (saleId: string) => () =>
      v.vendas.cancel(carla.userId, 'sem-sessao', est.tenantId, saleId, { reason: 'Cliente desistiu', approval: aprovacao(duda, SENHA_DA_DUDA) });
    const retirarAutorizar = async (qr: QueryRunner) => {
      await qr.query(`SELECT id FROM memberships WHERE id = $1 FOR UPDATE`, [duda.membershipId]);
      await qr.query(`DELETE FROM membership_permission_overrides WHERE membership_id = $1 AND permission = 'VENDAS_CANCELAR_AUTORIZAR'`, [
        duda.membershipId,
      ]);
    };

    // A conta de quem autoriza é bloqueada enquanto a operação está em curso.
    const s1 = await vender(carla);
    expect(await comMudancaEmAndamento((qr) => qr.query(`UPDATE users SET status = 'SUSPENDED' WHERE id = $1`, [duda.userId]), 'commit', cancelar(s1.id))).toBe(
      'AUTORIZACAO_INVALIDA',
    );
    expect(await venda(s1.id)).toMatchObject({ status: 'ATIVA', cancel_approved_by_user_id: null });
    await v.q(`UPDATE users SET status = 'ACTIVE' WHERE id = $1`, [duda.userId]);

    // A retirada desiste (rollback): a operação segue, com Duda como autorizadora.
    const s2 = await vender(carla);
    expect(await comMudancaEmAndamento(retirarAutorizar, 'rollback', cancelar(s2.id))).toBe('GRAVADO');
    expect(await venda(s2.id)).toMatchObject({ status: 'CANCELADA', cancel_approved_by_user_id: duda.userId });

    // A retirada do autorizar é gravada enquanto a operação espera: recusada.
    const s3 = await vender(carla);
    expect(await comMudancaEmAndamento(retirarAutorizar, 'commit', cancelar(s3.id))).toBe('AUTORIZACAO_INVALIDA');
    expect(await venda(s3.id)).toMatchObject({ status: 'ATIVA', cancel_approved_by_user_id: null });
  });

  it('o banco recusa autorizador igual a quem executou e autorizador gravado fora da transição', async () => {
    const s = await vender(carla);
    await expect(
      v.q(
        `UPDATE sales SET status = 'CANCELADA', cancelled_at = now(), cancelled_by_user_id = $2, cancel_reason = 'Teste de banco', cancel_approved_by_user_id = $2
          WHERE id = $1`,
        [s.id, carla.userId],
      ),
    ).rejects.toThrow(/ck_sales_cancel_approval/);
    const r = await v.vendas.cancel(carla.userId, 'sem-sessao', est.tenantId, s.id, { reason: 'Cliente desistiu', approval: aprovacao(est.dono, SENHA_DO_DONO) });
    expect(r.created).toBe(true);
    await expect(v.q(`UPDATE sales SET cancel_approved_by_user_id = $2 WHERE id = $1`, [s.id, gil.userId])).rejects.toThrow(/cancelamento/);
    await expect(v.q(`UPDATE sales SET price_approved_by_user_id = $2 WHERE id = $1`, [s.id, gil.userId])).rejects.toThrow(/preço/);
  });
});
