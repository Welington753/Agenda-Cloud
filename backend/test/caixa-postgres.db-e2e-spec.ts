// Caixas independentes (docs/plans/permissoes-individuais.md, seção 4; etapas 5
// e 6) pelos serviços de verdade contra PostgreSQL descartável, com dados
// fictícios e valores que se conferem à mão. Esperados escritos a partir do
// plano.
//
// O banco é dividido com os outros specs: no fim, os vínculos individuais
// criados ou convertidos aqui voltam a LEGADO sem ajustes e deixam de ser
// GERENTE (`pilot-team-manager-check` lista os estabelecimentos com gerente
// ativo).
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { DataSource } from 'typeorm';
import { tentativasDeAutorizacao } from '../src/approvals/approval-attempts.js';
import { sessionAreas } from '../src/auth/session-areas.js';
import { hashPassword } from '../src/auth/password-hasher.js';
import { CashActivationService } from '../src/cash/cash-activation.service.js';
import { CASH_CONTROL_ACTIVATION_TENANTS_ENV } from '../src/cash/cash-control.js';
import { CashService } from '../src/cash/cash.service.js';
import { EstablishmentRole } from '../src/entities/enums/establishment-role.enum.js';
import { PaymentsService } from '../src/payments/payments.service.js';
import { IndividualAccessService } from '../src/team/individual-access.service.js';
import { TeamService } from '../src/team/team.service.js';
import { abrirBanco, codigoDe, novaChave, novoId, statusDe, urlDoBancoDescartavel, type ErroHttp, type Estabelecimento, type Pessoa } from './support/estoque.js';
import { apoioDeVendas } from './support/vendas.js';

const url = urlDoBancoDescartavel();
const SENHA_DO_DONO = 'senha-ficticia-dono-caixa-1';
const SENHA_DA_ANA = 'senha-ficticia-ana-caixa-1';
const SENHA_DO_BRUNO = 'senha-ficticia-bruno-caixa-1';
const SENHA_DO_CAIO = 'senha-ficticia-caio-caixa-1';

describe.skipIf(!url)('caixa pelos serviços reais', () => {
  let db: DataSource;
  let v: ReturnType<typeof apoioDeVendas>;
  let caixa: CashService;
  let ativacao: CashActivationService;
  let individual: IndividualAccessService;
  let equipe: TeamService;
  let agenda: PaymentsService;
  let est: Estabelecimento;
  let vizinha: Estabelecimento;
  let produto: string;
  let marca: string;
  const nossos: string[] = [];
  let ana: Pessoa;
  let bruno: Pessoa;
  let caio: Pessoa;
  let leo: Pessoa;
  const envAntes = process.env[CASH_CONTROL_ACTIVATION_TENANTS_ENV];
  /** A variável geral das versões até 96d2ef3: ligada aqui de propósito. */
  const GERAL = 'CASH_CONTROL_ACTIVATION_ENABLED';
  const geralAntes = process.env[GERAL];

  async function criar(nome: string, senha: string, granted: string[], approval: string[] = []): Promise<Pessoa> {
    const r = await individual.create(est.dono.userId, est.dono.sessionId, est.tenantId, {
      requestKey: novaChave(),
      name: `${nome} Fictício`,
      username: `${marca}.${nome.toLowerCase()}`,
      password: senha,
      jobTitle: null,
      professionalId: null,
      granted: granted as never,
      approval: approval as never,
    });
    nossos.push(r.membershipId);
    // Sessão com a senha recente, para os caminhos diretos que a exigem.
    const sessionId = novoId();
    await v.q(
      `INSERT INTO sessions (id, user_id, token_hash, expires_at, reauthenticated_at) VALUES ($1, $2, $3, now() + interval '1 day', now())`,
      [sessionId, r.userId, novoId() + novoId()],
    );
    return { userId: r.userId, sessionId, membershipId: r.membershipId };
  }
  const aprovacao = (quem: Pessoa | Estabelecimento['dono'], password: string) => ({ approverMembershipId: quem.membershipId, password });
  const hoje = () => v.hoje();
  const abrir = (p: Pessoa | Estabelecimento['dono'], openingCents = 0, requestKey = novaChave()) =>
    caixa.open(p.userId, est.tenantId, { requestKey, openingCents });
  const mov = (p: Pessoa, kind: 'ENTRADA' | 'SANGRIA', amountCents: number, extra: { note?: string | null; requestKey?: string; approval?: { approverMembershipId: string; password: string } } = {}) =>
    caixa.movement(p.userId, est.tenantId, { requestKey: extra.requestKey ?? novaChave(), kind, amountCents, note: extra.note ?? null, ...(extra.approval ? { approval: extra.approval } : {}) });
  const receber = (p: Pessoa | Estabelecimento['dono'], saleId: string, method = 'DINHEIRO', extra: { tenderedCents?: number; requestKey?: string } = {}) =>
    v.recebimentos.record(p.userId, est.tenantId, saleId, {
      requestKey: extra.requestKey ?? novaChave(),
      method: method as never,
      receivedOn: hoje(),
      notes: null,
      ...(extra.tenderedCents !== undefined ? { tenderedCents: extra.tenderedCents } : {}),
    });
  const vender = async (p: Pessoa | Estabelecimento['dono']) => (await v.vender(est, p, [await v.item(produto, 1_000)])).sale;
  const linhasDe = async (membershipId: string) =>
    (
      await v.q<{ p: string }>(
        `SELECT permission::text || ':' || mode::text AS p FROM membership_permission_overrides WHERE membership_id = $1 ORDER BY 1`,
        [membershipId],
      )
    ).map((l) => l.p);
  const movimentosDe = (sessionId: string) =>
    v.q<{ kind: string; origin: string | null; amount_cents: string; method: string; approved_by_user_id: string | null }>(
      `SELECT kind, origin, amount_cents::text AS amount_cents, method, approved_by_user_id FROM cash_movements WHERE cash_session_id = $1 ORDER BY created_at, id`,
      [sessionId],
    );

  beforeAll(async () => {
    db = await abrirBanco(url!);
    marca = `cx${novoId().slice(0, 6)}`;
    v = apoioDeVendas(db, marca);
    caixa = new CashService(db);
    ativacao = new CashActivationService(db);
    individual = new IndividualAccessService(db);
    equipe = new TeamService(db);
    agenda = new PaymentsService(db);
    est = await v.loja('caixa');
    vizinha = await v.loja('vizinha');
    // Só `est` está liberado; a variável geral antiga fica ligada na suíte toda.
    process.env[CASH_CONTROL_ACTIVATION_TENANTS_ENV] = est.tenantId;
    process.env[GERAL] = 'true';
    await v.q(`INSERT INTO credentials (id, user_id, password_hash, algorithm) VALUES ($1, $2, $3, 'argon2id')`, [
      novoId(),
      est.dono.userId,
      await hashPassword(SENHA_DO_DONO),
    ]);
    // Pomada a 30,00.
    produto = await v.produto(est, 'Pomada', 500_000, { preco: 3_000 });
    // Ana registra e recebe as próprias vendas.
    ana = await criar('Ana', SENHA_DA_ANA, ['VENDAS_REGISTRAR', 'VENDAS_RECEBER']);
    // Bruno registra, recebe de todos, consulta e estorna recebimentos.
    bruno = await criar('Bruno', SENHA_DO_BRUNO, [
      'VENDAS_REGISTRAR',
      'VENDAS_RECEBER',
      'VENDAS_RECEBER_OUTRAS',
      'VENDAS_VISUALIZAR',
      'VENDAS_ESTORNAR_RECEBIMENTO',
    ]);
    // Caio só registra: não é afetado pela ativação.
    caio = await criar('Caio', SENHA_DO_CAIO, ['VENDAS_REGISTRAR']);
    // Léo: recepcionista do modelo anterior, que recebe.
    leo = await v.dados.vinculo(est, 'leo', 'RECEPCIONISTA', ['VENDAS_REGISTRAR', 'VENDAS_RECEBER']);
    nossos.push(leo.membershipId);
  }, 180_000);

  beforeEach(() => tentativasDeAutorizacao.limpar());

  afterAll(async () => {
    if (envAntes === undefined) delete process.env[CASH_CONTROL_ACTIVATION_TENANTS_ENV];
    else process.env[CASH_CONTROL_ACTIVATION_TENANTS_ENV] = envAntes;
    if (geralAntes === undefined) delete process.env[GERAL];
    else process.env[GERAL] = geralAntes;
    tentativasDeAutorizacao.limpar();
    if (v && nossos.length) {
      await v.q(`DELETE FROM membership_permission_overrides WHERE membership_id = ANY($1::varchar[])`, [nossos]);
      await v.q(`UPDATE memberships SET access_model = 'LEGADO', role = 'RECEPCIONISTA', job_title = NULL WHERE id = ANY($1::varchar[])`, [nossos]);
    }
    await v?.dados.limparGerentes();
    await db?.destroy();
  });

  it('sem o controle ativo nada muda: recebe sem caixa, não abre caixa e o caixa não aparece na equipe', async () => {
    const s = await vender(ana);
    // O valor entregue só existe com o controle ativo: sem ele, nada novo é
    // gravado (contagem de retorno da seção 6.2 em zero).
    expect(await codigoDe(receber(ana, s.id, 'DINHEIRO', { tenderedCents: 5_000 }))).toBe('ENTREGUE_SO_COM_CAIXA');
    const [entregues] = await v.q<{ n: number }>(`SELECT count(*)::int AS n FROM sale_payments WHERE tenant_id = $1 AND tendered_cents IS NOT NULL`, [est.tenantId]);
    expect(entregues.n).toBe(0);
    const r = await receber(ana, s.id, 'DINHEIRO');
    expect(r.payment).not.toHaveProperty('cashSession');
    const [linha] = await v.q<{ cash_session_id: string | null }>(`SELECT cash_session_id FROM sale_payments WHERE id = $1`, [r.payment.id]);
    expect(linha.cash_session_id).toBeNull();
    expect(await codigoDe(abrir(est.dono))).toBe('CONTROLE_DE_CAIXA_INATIVO');
    // O banco também recusa (gatilho), mesmo sem a API.
    await expect(
      v.q(
        `INSERT INTO cash_sessions (id, tenant_id, number, membership_id, opened_by_user_id, opened_at, opening_cents, open_request_key)
         VALUES ($1, $2, 1, $3, $4, now(), 0, $5)`,
        [novoId(), est.tenantId, est.dono.membershipId, est.dono.userId, novaChave()],
      ),
    ).rejects.toMatchObject({ driverError: { code: 'AC017' } });
    const visao = await equipe.overview(est.dono.userId, est.tenantId);
    expect(visao.individualCatalog.map((c) => c.permission)).not.toContain('CAIXA_ABRIR');
    expect(visao.notYetAvailable.map((n) => n.key)).toContain('CAIXA');
    const areas = await sessionAreas(db.manager, { id: est.dono.membershipId, tenantId: est.tenantId, role: EstablishmentRole.DONO });
    expect(areas).not.toContain('CAIXA_MEU');
    expect(areas).toContain('CAIXA_CONTROLE');
  });

  /** Tudo o que a ativação gravaria no estabelecimento. */
  const gravado = async (tenantId: string) =>
    (
      await v.q(
        `SELECT t.cash_control_enabled_at, t.cash_control_enabled_by_user_id, t.cash_control_request_key,
                (SELECT json_agg(json_build_array(m.id, m.role, m.access_model, m.permissions_confirmed_at) ORDER BY m.id) FROM memberships m WHERE m.tenant_id = t.id) AS vinculos,
                (SELECT json_agg(json_build_array(o.membership_id, o.permission, o.mode) ORDER BY o.membership_id, o.permission) FROM membership_permission_overrides o WHERE o.tenant_id = t.id) AS ajustes,
                (SELECT count(*)::int FROM audit_logs l WHERE l.tenant_id = t.id) AS auditoria
           FROM tenants t WHERE t.id = $1`,
        [tenantId],
      )
    )[0];
  async function exigirIndisponivel(loja: Estabelecimento) {
    const antes = await gravado(loja.tenantId);
    const previa = await ativacao.preview(loja.dono.userId, loja.tenantId);
    expect(previa.activationReleased).toBe(false);
    // Escolhas completas e versão certa: a recusa é só pela liberação.
    const choices = previa.people.map((p) => ({ membershipId: p.membershipId, choice: 'SEM_CAIXA' as const }));
    expect(
      await codigoDe(ativacao.activate(loja.dono.userId, loja.dono.sessionId, loja.tenantId, { requestKey: novaChave(), expectedVersion: previa.version, choices })),
    ).toBe('ATIVACAO_INDISPONIVEL');
    expect(await ativacao.status(loja.dono.userId, loja.tenantId)).toMatchObject({ enabled: false, activationReleased: false });
    const areas = await sessionAreas(db.manager, { id: loja.dono.membershipId, tenantId: loja.tenantId, role: EstablishmentRole.DONO });
    expect(areas).not.toContain('CAIXA_CONTROLE');
    expect(await gravado(loja.tenantId)).toEqual(antes);
  }

  it('lista ausente, vazia ou inválida não libera ninguém, mesmo com a variável geral antiga ligada', async () => {
    try {
      for (const valor of [undefined, '', '*', 'true', `${est.tenantId},*`]) {
        if (valor === undefined) delete process.env[CASH_CONTROL_ACTIVATION_TENANTS_ENV];
        else process.env[CASH_CONTROL_ACTIVATION_TENANTS_ENV] = valor;
        await exigirIndisponivel(est);
      }
    } finally {
      process.env[CASH_CONTROL_ACTIVATION_TENANTS_ENV] = est.tenantId;
    }
  });

  it('a lista libera só o estabelecimento escolhido: o vizinho, com Vendas e a variável geral ligada, é recusado e nada é gravado', async () => {
    expect(await ativacao.status(est.dono.userId, est.tenantId)).toMatchObject({ activationReleased: true, addonContracted: true });
    expect(await ativacao.status(vizinha.dono.userId, vizinha.tenantId)).toMatchObject({ addonContracted: true });
    await exigirIndisponivel(vizinha);
    // O dono do vizinho também não ativa o escolhido.
    expect(
      await statusDe(ativacao.activate(vizinha.dono.userId, vizinha.dono.sessionId, est.tenantId, { requestKey: novaChave(), expectedVersion: 'x', choices: [] })),
    ).toBe(404);
  });

  it('retirada da lista depois de ativar: o caixa aberto continua, outro abre, recebe, fecha e o dono desativa; só reativar é recusado', async () => {
    const loja = await v.loja('retirada');
    const gel = await v.produto(loja, 'Gel', 100_000, { preco: 1_500 });
    const dono = loja.dono;
    const doisLiberados = `${est.tenantId}, ${loja.tenantId}`;
    const receberVenda = async () => {
      const s = (await v.vender(loja, dono, [await v.item(gel, 1_000)])).sale;
      return v.recebimentos.record(dono.userId, loja.tenantId, s.id, { requestKey: novaChave(), method: 'DINHEIRO' as never, receivedOn: hoje(), notes: null, tenderedCents: 2_000 });
    };
    const fechar = async () => {
      const p = await caixa.closingPreview(dono.userId, loja.tenantId);
      await caixa.closeOwn(dono.userId, loja.tenantId, { requestKey: novaChave(), expectedVersion: p.version, countedCents: p.summary.expectedCashCents, withoutCount: false, note: null });
      return p.summary.expectedCashCents;
    };
    const ativar = async () => {
      const previa = await ativacao.preview(dono.userId, loja.tenantId);
      return ativacao.activate(dono.userId, dono.sessionId, loja.tenantId, { requestKey: novaChave(), expectedVersion: previa.version, choices: [] });
    };
    try {
      process.env[CASH_CONTROL_ACTIVATION_TENANTS_ENV] = doisLiberados;
      expect(await ativar()).toEqual({ created: true, enabled: true });
      await caixa.open(dono.userId, loja.tenantId, { requestKey: novaChave(), openingCents: 1_000 });

      delete process.env[CASH_CONTROL_ACTIVATION_TENANTS_ENV];
      // O caixa que já estava aberto.
      expect((await receberVenda()).payment).toHaveProperty('cashSession');
      await caixa.movement(dono.userId, loja.tenantId, { requestKey: novaChave(), kind: 'SANGRIA', amountCents: 500, note: null });
      expect(await fechar()).toBe(2_000);
      // Um caixa novo.
      await caixa.open(dono.userId, loja.tenantId, { requestKey: novaChave(), openingCents: 0 });
      await receberVenda();
      expect(await fechar()).toBe(1_500);
      const areas = await sessionAreas(db.manager, { id: dono.membershipId, tenantId: loja.tenantId, role: EstablishmentRole.DONO });
      expect(areas).toEqual(expect.arrayContaining(['CAIXA_ATIVO', 'CAIXA_MEU', 'CAIXAS_VER', 'CAIXA_CONTROLE']));
      expect(await ativacao.status(dono.userId, loja.tenantId)).toMatchObject({ enabled: true, activationReleased: false });
      expect(await ativacao.deactivate(dono.userId, dono.sessionId, loja.tenantId)).toEqual({ created: true, enabled: false });
      await exigirIndisponivel(loja);
    } finally {
      process.env[CASH_CONTROL_ACTIVATION_TENANTS_ENV] = est.tenantId;
      await v.q(`UPDATE tenants SET cash_control_enabled_at = NULL, cash_control_enabled_by_user_id = NULL, cash_control_request_key = NULL WHERE id = $1`, [loja.tenantId]);
    }
  });

  it('ativação: lista quem recebe, recusa incompleta ou desatualizada e converte o modelo anterior', async () => {
    const previa = await ativacao.preview(est.dono.userId, est.tenantId);
    expect(previa.people.map((p) => p.membershipId).sort()).toEqual([ana.membershipId, bruno.membershipId, leo.membershipId].sort());
    const deLeo = previa.people.find((p) => p.membershipId === leo.membershipId)!;
    expect(deLeo).toMatchObject({ accessModel: 'LEGADO', receives: { salesReceive: true, salesRefund: null } });
    expect(deLeo.current.granted).toEqual(['VENDAS_REGISTRAR', 'VENDAS_RECEBER']);

    const escolhas = [
      { membershipId: ana.membershipId, choice: 'CAIXA' as const, close: true, entry: true, withdrawal: 'COM_AUTORIZACAO' as const },
      { membershipId: bruno.membershipId, choice: 'CAIXA' as const, close: true, entry: true, withdrawal: 'DIRETO' as const },
      { membershipId: leo.membershipId, choice: 'SEM_CAIXA' as const },
    ];
    const ativar = (choices: typeof escolhas, expectedVersion = previa.version, requestKey = novaChave()) =>
      ativacao.activate(est.dono.userId, est.dono.sessionId, est.tenantId, { requestKey, expectedVersion, choices });

    // Ninguém fica sem escolha: nada é retirado por omissão.
    const incompleta = (await (async () => {
      try {
        await ativar(escolhas.slice(0, 2));
      } catch (e) {
        return (e as ErroHttp).getResponse!() as { code: string; pending: { membershipId: string }[] };
      }
      return null;
    })())!;
    expect(incompleta.code).toBe('ATIVACAO_INCOMPLETA');
    expect(incompleta.pending.map((p) => p.membershipId)).toEqual([leo.membershipId]);
    expect(await codigoDe(ativar([...escolhas, { membershipId: caio.membershipId, choice: 'SEM_CAIXA' }]))).toBe('ESCOLHA_INVALIDA');

    // A equipe muda depois da prévia: recusa.
    await v.q(
      `INSERT INTO membership_permission_overrides (id, tenant_id, membership_id, permission, mode) VALUES ($1, $2, $3, 'VENDAS_VISUALIZAR', 'GRANTED')`,
      [novoId(), est.tenantId, ana.membershipId],
    );
    expect(await codigoDe(ativar(escolhas))).toBe('EQUIPE_ALTERADA');
    await v.q(`DELETE FROM membership_permission_overrides WHERE membership_id = $1 AND permission = 'VENDAS_VISUALIZAR'`, [ana.membershipId]);

    const chave = novaChave();
    expect(await ativar(escolhas, previa.version, chave)).toEqual({ created: true, enabled: true });
    // Repetição com a mesma chave devolve o estado; com outra, já está ativo.
    expect(await ativar(escolhas, previa.version, chave)).toEqual({ created: false, enabled: true });
    expect(await codigoDe(ativar(escolhas))).toBe('JA_ATIVO');

    expect(await linhasDe(ana.membershipId)).toEqual([
      'CAIXA_ABRIR:GRANTED',
      'CAIXA_ENTRADA:GRANTED',
      'CAIXA_FECHAR:GRANTED',
      'CAIXA_SANGRIA:APPROVAL',
      'VENDAS_RECEBER:GRANTED',
      'VENDAS_REGISTRAR:GRANTED',
    ]);
    expect(await linhasDe(bruno.membershipId)).toContain('CAIXA_SANGRIA:GRANTED');
    // Léo passa a INDIVIDUAL com o acesso de hoje, menos receber.
    const [vinculoDoLeo] = await v.q<{ access_model: string; role: string }>(`SELECT access_model, role::text AS role FROM memberships WHERE id = $1`, [leo.membershipId]);
    expect(vinculoDoLeo).toEqual({ access_model: 'INDIVIDUAL', role: 'GERENTE' });
    expect(await linhasDe(leo.membershipId)).toEqual(['VENDAS_REGISTRAR:GRANTED']);
    // Caio, fora da lista, não muda.
    expect(await linhasDe(caio.membershipId)).toEqual(['VENDAS_REGISTRAR:GRANTED']);
    const auditoria = await v.q<{ n: number }>(
      `SELECT count(*)::int AS n FROM audit_logs WHERE tenant_id = $1 AND action IN ('USER_PERMISSION_CHANGED', 'CASH_CONTROL_ENABLED') AND summary LIKE '%caixa%'`,
      [est.tenantId],
    );
    expect(auditoria[0].n).toBe(4);
    // Agora o caixa aparece na equipe, e quem recebe sem caixa é recusado.
    const visao = await equipe.overview(est.dono.userId, est.tenantId);
    expect(visao.individualCatalog.map((c) => c.permission)).toContain('CAIXA_ABRIR');
    const areasDaAna = await sessionAreas(db.manager, { id: ana.membershipId, tenantId: est.tenantId, role: EstablishmentRole.GERENTE });
    expect(areasDaAna).toEqual(expect.arrayContaining(['CAIXA_ATIVO', 'CAIXA_MEU', 'CAIXA_FECHAR', 'CAIXA_ENTRADA', 'CAIXA_SANGRIA_COM_AUTORIZACAO']));
    expect(areasDaAna).not.toContain('CAIXAS_VER');
  });

  it('sem caixa aberto, receber e estornar são recusados', async () => {
    const s = await vender(ana);
    expect(await codigoDe(receber(ana, s.id))).toBe('CAIXA_NAO_ABERTO');
    const [n] = await v.q<{ n: number }>(`SELECT count(*)::int AS n FROM sale_payments WHERE sale_id = $1`, [s.id]);
    expect(n.n).toBe(0);
    // Caio não opera caixa.
    expect(await statusDe(abrir(caio))).toBe(403);
  });

  it('dois operadores ao mesmo tempo: caixas independentes, um aberto por pessoa', async () => {
    const [deAna, deBruno] = await Promise.all([abrir(ana, 10_000), abrir(bruno, 5_000)]);
    expect(deAna.created && deBruno.created).toBe(true);
    expect(deAna.session.number).not.toBe(deBruno.session.number);
    expect(deAna.session.operator.membershipId).toBe(ana.membershipId);
    expect(deAna.session.openingCents).toBe(10_000);
    // A mesma chave devolve o caixa aberto; outra chave, já aberto.
    expect(await codigoDe(abrir(ana))).toBe('CAIXA_JA_ABERTO');
    const chave = novaChave();
    const duas = await Promise.allSettled([abrir(caio), abrir(ana, 0, chave), abrir(ana, 0, chave)]);
    expect(duas.map((d) => (d.status === 'fulfilled' ? 'ok' : (d.reason as ErroHttp).getResponse?.()?.code ?? (d.reason as ErroHttp).getStatus?.()))).toEqual([
      403,
      'CAIXA_JA_ABERTO',
      'CAIXA_JA_ABERTO',
    ]);
    const [abertos] = await v.q<{ n: number }>(`SELECT count(*)::int AS n FROM cash_sessions WHERE tenant_id = $1 AND closed_at IS NULL`, [est.tenantId]);
    expect(abertos.n).toBe(2);
  });

  it('recebimento entra no caixa de quem recebe; o troco não infla o valor; a repetição não duplica', async () => {
    const atual = (await caixa.current(ana.userId, est.tenantId)).session!;
    const s = await vender(ana);
    const [venda] = await v.q<{ cash_session_id: string }>(`SELECT cash_session_id FROM sales WHERE id = $1`, [s.id]);
    expect(venda.cash_session_id).toBe(atual.id);
    expect(await codigoDe(receber(ana, s.id, 'PIX', { tenderedCents: 5_000 }))).toBe('ENTREGUE_SO_EM_DINHEIRO');
    expect(await codigoDe(receber(ana, s.id, 'DINHEIRO', { tenderedCents: 2_000 }))).toBe('ENTREGUE_MENOR_QUE_O_TOTAL');
    const chave = novaChave();
    // Venda de 30,00 paga com 50,00: troco 20,00.
    const r = await receber(ana, s.id, 'DINHEIRO', { tenderedCents: 5_000, requestKey: chave });
    expect(r.payment).toMatchObject({ amountCents: 3_000, tenderedCents: 5_000, changeCents: 2_000, cashSession: { number: atual.number } });
    const repetido = await receber(ana, s.id, 'DINHEIRO', { tenderedCents: 5_000, requestKey: chave });
    expect(repetido.created).toBe(false);
    expect(await codigoDe(receber(ana, s.id, 'DINHEIRO', { tenderedCents: 6_000, requestKey: chave }))).toBe('CHAVE_REUTILIZADA');
    expect((await movimentosDe(atual.id)).map((m) => `${m.kind}:${m.method}:${m.amount_cents}`)).toEqual(['RECEBIMENTO:DINHEIRO:3000']);
    // Bruno recebe uma venda da Ana no Pix: entra no caixa do Bruno.
    const outra = await vender(ana);
    const pix = await receber(bruno, outra.id, 'PIX');
    const doBruno = (await caixa.current(bruno.userId, est.tenantId)).session!;
    expect(pix.payment.cashSession).toEqual({ number: doBruno.number });
  });

  it('estorno sai do caixa aberto de quem estorna, preso ao recebimento original', async () => {
    const deAna = (await caixa.current(ana.userId, est.tenantId)).session!;
    const doBruno = (await caixa.current(bruno.userId, est.tenantId)).session!;
    const [pagamento] = await v.q<{ id: string }>(
      `SELECT id FROM sale_payments WHERE cash_session_id = $1 AND method = 'DINHEIRO' AND refunded_at IS NULL`,
      [deAna.id],
    );
    const r = await v.recebimentos.refund(bruno.userId, bruno.sessionId, est.tenantId, pagamento.id, { reason: 'Cliente devolveu' });
    expect(r.payment.cashSession).toEqual({ number: deAna.number });
    expect(r.payment.refund).toMatchObject({ cashSession: { number: doBruno.number } });
    expect((await movimentosDe(doBruno.id)).map((m) => `${m.kind}:${m.method}:${m.amount_cents}`)).toEqual([
      'RECEBIMENTO:PIX:3000',
      'ESTORNO:DINHEIRO:3000',
    ]);
    // O caixa da Ana não muda; repetir o estorno não gera outro movimento.
    expect((await movimentosDe(deAna.id)).length).toBe(1);
    await v.recebimentos.refund(bruno.userId, bruno.sessionId, est.tenantId, pagamento.id, { reason: 'Cliente devolveu' });
    expect((await movimentosDe(doBruno.id)).length).toBe(2);
  });

  it('entrada e sangria: permissões próprias, sangria autorizada e recusada, repetição e saldo da gaveta', async () => {
    const deAna = (await caixa.current(ana.userId, est.tenantId)).session!;
    const chave = novaChave();
    const entrada = await mov(ana, 'ENTRADA', 2_000, { note: 'Troco do dia', requestKey: chave });
    expect(entrada).toMatchObject({ created: true, movement: { kind: 'ENTRADA', amountCents: 2_000, note: 'Troco do dia' } });
    expect((await mov(ana, 'ENTRADA', 2_000, { note: 'Troco do dia', requestKey: chave })).created).toBe(false);
    expect(await codigoDe(mov(ana, 'ENTRADA', 2_500, { note: 'Troco do dia', requestKey: chave }))).toBe('CHAVE_REUTILIZADA');
    // Léo não opera caixa.
    expect(await statusDe(caixa.movement(leo.userId, est.tenantId, { requestKey: novaChave(), kind: 'ENTRADA', amountCents: 100, note: null }))).toBe(403);
    // Sangria da Ana: somente com autorização.
    expect(await statusDe(mov(ana, 'SANGRIA', 4_000))).toBe(403);
    expect(await codigoDe(mov(ana, 'SANGRIA', 4_000, { approval: aprovacao(est.dono, 'senha-errada-1') }))).toBe('AUTORIZACAO_INVALIDA');
    // Bruno faz sangria, mas não autoriza.
    expect(await codigoDe(mov(ana, 'SANGRIA', 4_000, { approval: aprovacao(bruno, SENHA_DO_BRUNO) }))).toBe('AUTORIZACAO_INVALIDA');
    expect((await movimentosDe(deAna.id)).filter((m) => m.kind === 'SANGRIA')).toEqual([]);
    // Gaveta: 100,00 + 30,00 + 20,00 = 150,00. Sangria de 160,00 é recusada.
    expect(await codigoDe(mov(ana, 'SANGRIA', 16_000, { approval: aprovacao(est.dono, SENHA_DO_DONO) }))).toBe('SANGRIA_MAIOR_QUE_A_GAVETA');
    const sangria = await mov(ana, 'SANGRIA', 4_000, { note: 'Cofre', approval: aprovacao(est.dono, SENHA_DO_DONO) });
    expect(sangria.movement).toMatchObject({ kind: 'SANGRIA', amountCents: 4_000, approvedBy: { name: expect.any(String) } });
    expect((await movimentosDe(deAna.id)).find((m) => m.kind === 'SANGRIA')!.approved_by_user_id).toBe(est.dono.userId);
    // Bruno faz sangria direto, sem autorização.
    expect((await mov(bruno, 'SANGRIA', 1_000)).created).toBe(true);
    expect(await codigoDe(mov(bruno, 'SANGRIA', 1_000, { approval: aprovacao(est.dono, SENHA_DO_DONO) }))).toBe('AUTORIZACAO_NAO_SE_APLICA');
  });

  it('conferência e fechamento: diferença, fotografia congelada e o funcionário não consulta depois', async () => {
    const atual = (await caixa.current(ana.userId, est.tenantId)).session!;
    const previa = await caixa.closingPreview(ana.userId, est.tenantId);
    // 100,00 inicial + 30,00 recebido em dinheiro + 20,00 entrada − 40,00 sangria.
    expect(previa.summary).toMatchObject({
      openingCents: 10_000,
      grossCents: 3_000,
      refundedCents: 0,
      netCents: 3_000,
      cashReceivedCents: 3_000,
      entriesCents: 2_000,
      withdrawalsCents: 4_000,
      expectedCashCents: 11_000,
    });
    // Vendas da Ana neste caixa: as quatro de 30,00 registradas com ele aberto
    // (uma recebida, uma recebida por Bruno, e as outras a receber).
    expect(previa.summary.sales.averageTicketCents).toBe(3_000);
    const fechar = (expectedVersion: string, countedCents: number, requestKey = novaChave()) =>
      caixa.closeOwn(ana.userId, est.tenantId, { requestKey, expectedVersion, countedCents, withoutCount: false, note: null });
    expect(await codigoDe(fechar('0:-', 10_500))).toBe('CONFERENCIA_DESATUALIZADA');
    expect(await codigoDe(caixa.closeOwn(ana.userId, est.tenantId, { requestKey: novaChave(), expectedVersion: previa.version, countedCents: null, withoutCount: true, note: null }))).toBe(
      'SEM_CONFERENCIA_SO_DONO',
    );
    const chave = novaChave();
    const r = await fechar(previa.version, 10_500, chave);
    // A funcionária recebe só a confirmação: não consulta o caixa fechado.
    expect(r).toMatchObject({ created: true, closed: { number: atual.number }, session: null });
    const [foto] = await v.q<Record<string, string | number | boolean | null>>(
      `SELECT counted_cents::text AS counted, expected_cash_cents::text AS expected, difference_cents::text AS difference,
              closed_without_count, movements_count, sales_count FROM cash_sessions WHERE id = $1`,
      [atual.id],
    );
    expect(foto).toMatchObject({ counted: '10500', expected: '11000', difference: '-500', closed_without_count: false, movements_count: 3 });
    // A soma dos movimentos bate com a fotografia.
    const soma = (await movimentosDe(atual.id)).reduce((t, m) => {
      const valor = Number(m.amount_cents);
      if (m.method !== 'DINHEIRO') return t;
      return t + (m.kind === 'RECEBIMENTO' || m.kind === 'ENTRADA' ? valor : -valor);
    }, 10_000);
    expect(soma).toBe(11_000);
    expect((await fechar(previa.version, 10_500, chave)).created).toBe(false);
    // Depois de fechar: nem resumo, nem endereço direto, nem movimento novo.
    const depois = await caixa.current(ana.userId, est.tenantId);
    expect(depois.session).toBeNull();
    expect(depois.lastClosed).toMatchObject({ number: atual.number });
    expect(await statusDe(caixa.detail(ana.userId, est.tenantId, atual.id))).toBe(404);
    expect(await statusDe(caixa.list(ana.userId, est.tenantId, { status: 'ALL' }))).toBe(403);
    expect(await codigoDe(mov(ana, 'ENTRADA', 100))).toBe('CAIXA_NAO_ABERTO');
    // Nada reescreve o caixa fechado, nem o banco.
    await expect(v.q(`UPDATE cash_sessions SET counted_cents = 11000 WHERE id = $1`, [atual.id])).rejects.toMatchObject({ driverError: { code: 'AC018' } });
    await expect(v.q(`DELETE FROM cash_movements WHERE cash_session_id = $1`, [atual.id])).rejects.toMatchObject({ driverError: { code: 'AC019' } });
    const vendasAntes = foto.sales_count;
    const [aReceber] = await v.q<{ id: string }>(
      `SELECT s.id FROM sales s WHERE s.cash_session_id = $1 AND s.status = 'ATIVA'
          AND NOT EXISTS (SELECT 1 FROM sale_payments sp WHERE sp.sale_id = s.id AND sp.refunded_at IS NULL) LIMIT 1`,
      [atual.id],
    );
    await v.vendas.cancel(est.dono.userId, est.dono.sessionId, est.tenantId, aReceber.id, { reason: 'Cancelada depois do fechamento' });
    const [fotoDepois] = await v.q<{ sales_count: number }>(`SELECT sales_count FROM cash_sessions WHERE id = $1`, [atual.id]);
    expect(fotoDepois.sales_count).toBe(vendasAntes);
    // Caixa novo depois do fechamento: o pedido antigo repetido devolve o
    // fechamento antigo e a conferência antiga nunca fecha o caixa novo.
    await abrir(ana, 0);
    const novo = (await caixa.current(ana.userId, est.tenantId)).session!;
    expect(novo.id).not.toBe(atual.id);
    expect(await fechar(previa.version, 10_500, chave)).toMatchObject({ created: false, closed: { number: atual.number } });
    expect(await codigoDe(fechar(previa.version, 0))).toBe('CONFERENCIA_DESATUALIZADA');
    expect((await caixa.current(ana.userId, est.tenantId)).session?.id).toBe(novo.id);
    const doNovo = await caixa.closingPreview(ana.userId, est.tenantId);
    expect(doNovo.version).not.toBe(previa.version);
    expect(await fechar(doNovo.version, 0)).toMatchObject({ created: true, closed: { number: novo.number } });
  });

  it('fechamento espera o movimento em andamento e nunca o deixa de fora', async () => {
    const doBruno = (await caixa.current(bruno.userId, est.tenantId)).session!;
    const previa = await caixa.closingPreview(bruno.userId, est.tenantId);
    const qr = db.createQueryRunner();
    await qr.connect();
    try {
      await qr.startTransaction();
      // Um movimento em andamento: trava o caixa como a API trava (FOR SHARE).
      await qr.query(`SELECT id FROM cash_sessions WHERE id = $1 FOR SHARE`, [doBruno.id]);
      const fechamento = caixa
        .closeOwn(bruno.userId, est.tenantId, { requestKey: novaChave(), expectedVersion: previa.version, countedCents: 0, withoutCount: false, note: null })
        .then(
          () => 'FECHADO',
          (e: ErroHttp) => e.getResponse?.()?.code ?? String(e),
        );
      for (let i = 0; i < 200; i++) {
        const [r] = await v.q<{ n: number }>(
          `SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%closed_at IS NULL FOR UPDATE%'`,
        );
        if (r.n > 0) break;
        await new Promise((ok) => setTimeout(ok, 25));
      }
      await qr.query(
        `INSERT INTO cash_movements (id, tenant_id, cash_session_id, kind, amount_cents, method, actor_membership_id, actor_user_id, request_key, request_fingerprint, created_at)
         VALUES ($1, $2, $3, 'ENTRADA', 500, 'DINHEIRO', $4, $5, $6, repeat('0', 64), now())`,
        [novoId(), est.tenantId, doBruno.id, bruno.membershipId, bruno.userId, novaChave()],
      );
      await qr.commitTransaction();
      expect(await fechamento).toBe('CONFERENCIA_DESATUALIZADA');
    } finally {
      if (qr.isTransactionActive) await qr.rollbackTransaction();
      await qr.release();
    }
    // Movimento e fechamento ao mesmo tempo: um dos dois vence, e o caixa
    // fechado nunca recebe movimento.
    const nova = await caixa.closingPreview(bruno.userId, est.tenantId);
    const [fechou, entrou] = await Promise.allSettled([
      caixa.closeOwn(bruno.userId, est.tenantId, { requestKey: novaChave(), expectedVersion: nova.version, countedCents: 0, withoutCount: false, note: null }),
      mov(bruno, 'ENTRADA', 300),
    ]);
    const codigo = (r: PromiseSettledResult<unknown>) => (r.status === 'fulfilled' ? 'ok' : (r.reason as ErroHttp).getResponse?.()?.code);
    expect([['ok', 'CAIXA_NAO_ABERTO'], ['CONFERENCIA_DESATUALIZADA', 'ok']]).toContainEqual([codigo(fechou), codigo(entrou)]);
    const [ultimo] = await v.q<{ closed: boolean; movements_count: number | null; n: number }>(
      `SELECT closed_at IS NOT NULL AS closed, movements_count, (SELECT count(*)::int FROM cash_movements WHERE cash_session_id = cs.id) AS n
         FROM cash_sessions cs WHERE id = $1`,
      [doBruno.id],
    );
    if (ultimo.closed) expect(ultimo.movements_count).toBe(ultimo.n);
  });

  it('Caixas: só o dono consulta abertos e fechados; o dono encerra sem conferência', async () => {
    const doBruno = (await caixa.current(bruno.userId, est.tenantId)).session;
    if (!doBruno) await abrir(bruno, 0);
    const aberto = (await caixa.current(bruno.userId, est.tenantId)).session!;
    const lista = await caixa.list(est.dono.userId, est.tenantId, { status: 'ALL' });
    expect(lista.sessions.some((s) => s.status === 'FECHADO')).toBe(true);
    expect(lista.sessions.some((s) => s.id === aberto.id && s.status === 'ABERTO')).toBe(true);
    const soDaAna = await caixa.list(est.dono.userId, est.tenantId, { status: 'CLOSED', membershipId: ana.membershipId });
    expect(soDaAna.sessions.every((s) => s.operator.membershipId === ana.membershipId && s.status === 'FECHADO')).toBe(true);
    const fechadoDaAna = soDaAna.sessions.find((s) => s.differenceCents === -500)!;
    const detalhe = await caixa.detail(est.dono.userId, est.tenantId, fechadoDaAna.id);
    expect(detalhe.session).toMatchObject({ status: 'FECHADO', countedCents: 10_500, differenceCents: -500 });
    expect(detalhe.session.summary.expectedCashCents).toBe(11_000);
    // Bruno, com todas as permissões de caixa, não consulta nem o próprio.
    expect(await statusDe(caixa.detail(bruno.userId, est.tenantId, aberto.id))).toBe(404);
    expect(await statusDe(caixa.list(bruno.userId, est.tenantId, { status: 'ALL' }))).toBe(403);
    // Outro estabelecimento: 404.
    expect(await statusDe(caixa.detail(vizinha.dono.userId, est.tenantId, aberto.id))).toBe(404);
    expect(await statusDe(caixa.detail(vizinha.dono.userId, vizinha.tenantId, aberto.id))).toBe(404);
    // Encerramento pelo dono, sem conferência: diferença desconhecida.
    const previa = await caixa.detail(est.dono.userId, est.tenantId, aberto.id);
    const r = await caixa.closeByOwner(est.dono.userId, est.tenantId, aberto.id, {
      requestKey: novaChave(),
      expectedVersion: previa.session.version!,
      countedCents: null,
      withoutCount: true,
      note: 'Caixa esquecido',
    });
    expect(r.session).toMatchObject({ status: 'FECHADO', closedWithoutCount: true, countedCents: null, differenceCents: null });
    expect(await codigoDe(caixa.closeByOwner(est.dono.userId, est.tenantId, aberto.id, { requestKey: novaChave(), expectedVersion: 'x', countedCents: 0, withoutCount: false, note: null }))).toBe(
      'CAIXA_FECHADO',
    );
  });

  it('Agenda no caixa: recebimento e estorno de atendimento, com totais à parte das vendas', async () => {
    await abrir(est.dono, 0);
    const doDono = (await caixa.current(est.dono.userId, est.tenantId)).session!;
    const [unidade] = await v.q<{ id: string }>(`SELECT id FROM units WHERE tenant_id = $1`, [est.tenantId]);
    const profissional = novoId();
    await v.q(`INSERT INTO professionals (id, tenant_id, name, avatar_initials, avatar_color) VALUES ($1, $2, 'Profissional Caixa', 'PC', '#000000')`, [
      profissional,
      est.tenantId,
    ]);
    const cliente = await v.cliente(est, 'Cliente do Caixa');
    const atendimento = novoId();
    const inicio = new Date(Date.now() - 3_600_000);
    await v.q(
      `INSERT INTO appointments (id, tenant_id, unit_id, consumer_id, consumer_name_snapshot, consumer_whatsapp_snapshot, professional_id, start_at, end_at, status)
       VALUES ($1, $2, $3, $4, 'Cliente do Caixa', '11999990001', $5, $6, $7, 'COMPLETED')`,
      [atendimento, est.tenantId, unidade.id, cliente, profissional, inicio, new Date(inicio.getTime() + 1_800_000)],
    );
    const pg = await agenda.record(est.dono.userId, est.tenantId, {
      requestKey: novaChave(),
      appointmentId: atendimento,
      amountCents: 7_000,
      method: 'DINHEIRO',
      receivedOn: new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(inicio),
    });
    expect(pg.payment.cashSession).toEqual({ number: doDono.number });
    const s = await vender(est.dono);
    await receber(est.dono, s.id, 'CARTAO_DEBITO');
    const previa = await caixa.closingPreview(est.dono.userId, est.tenantId);
    expect(previa.summary.appointments).toEqual({ grossCents: 7_000, refundedCents: 0, count: 1 });
    // Ticket médio só das vendas (uma de 30,00), nunca com o atendimento.
    expect(previa.summary.sales).toMatchObject({ count: 1, totalCents: 3_000, averageTicketCents: 3_000 });
    expect(previa.summary.expectedCashCents).toBe(7_000);
    const estorno = await agenda.refund(est.dono.userId, est.dono.sessionId, est.tenantId, pg.payment.id, { reason: 'Cobrado em dobro' });
    expect(estorno.refund).toMatchObject({ cashSession: { number: doDono.number } });
    const final = await caixa.closingPreview(est.dono.userId, est.tenantId);
    expect(final.summary).toMatchObject({ grossCents: 10_000, refundedCents: 7_000, netCents: 3_000, expectedCashCents: 0 });
    const r = await caixa.closeOwn(est.dono.userId, est.tenantId, { requestKey: novaChave(), expectedVersion: final.version, countedCents: 0, withoutCount: false, note: null });
    expect(r.session!.summary.byMethod).toEqual([
      { origin: 'ATENDIMENTO', method: 'DINHEIRO', grossCents: 7_000, grossCount: 1, refundedCents: 7_000, refundedCount: 1 },
      { origin: 'VENDA', method: 'CARTAO_DEBITO', grossCents: 3_000, grossCount: 1, refundedCents: 0, refundedCount: 0 },
    ]);
  });

  it('ativação contra recebimento simultâneo: o que começa depois exige caixa aberto', async () => {
    const outra = await v.loja('ativacao');
    const s = (await v.vender(outra, outra.dono, [await v.item(await v.produto(outra, 'Gel', 100_000, { preco: 1_500 }), 1_000)])).sale;
    const qr = db.createQueryRunner();
    await qr.connect();
    try {
      await qr.startTransaction();
      // A ativação em andamento (trava o estabelecimento com FOR UPDATE).
      await qr.query(
        `UPDATE tenants SET cash_control_enabled_at = now(), cash_control_enabled_by_user_id = $2, cash_control_request_key = $3 WHERE id = $1`,
        [outra.tenantId, outra.dono.userId, novaChave()],
      );
      const recebimento = v.recebimentos
        .record(outra.dono.userId, outra.tenantId, s.id, { requestKey: novaChave(), method: 'PIX' as never, receivedOn: hoje(), notes: null })
        .then(
          () => 'GRAVADO',
          (e: ErroHttp) => e.getResponse?.()?.code ?? String(e),
        );
      for (let i = 0; i < 200; i++) {
        const [r] = await v.q<{ n: number }>(
          `SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%cash_control_enabled_at IS NOT NULL AS ativo FROM tenants%'`,
        );
        if (r.n > 0) break;
        await new Promise((ok) => setTimeout(ok, 25));
      }
      await qr.commitTransaction();
      expect(await recebimento).toBe('CAIXA_NAO_ABERTO');
    } finally {
      if (qr.isTransactionActive) await qr.rollbackTransaction();
      await qr.release();
      await v.q(`UPDATE tenants SET cash_control_enabled_at = NULL, cash_control_enabled_by_user_id = NULL, cash_control_request_key = NULL WHERE id = $1`, [
        outra.tenantId,
      ]);
    }
  });

  it('desativação: só com todos os caixas fechados; o histórico fica e recebimentos voltam a ser sem caixa', async () => {
    await abrir(bruno, 0);
    const recusa = await (async () => {
      try {
        await ativacao.deactivate(est.dono.userId, est.dono.sessionId, est.tenantId);
      } catch (e) {
        return (e as ErroHttp).getResponse!() as { code: string; open: unknown[] };
      }
      return null;
    })();
    expect(recusa).toMatchObject({ code: 'CAIXAS_ABERTOS', open: [expect.anything()] });
    const doBruno = (await caixa.current(bruno.userId, est.tenantId)).session!;
    const previa = await caixa.closingPreview(bruno.userId, est.tenantId);
    await caixa.closeOwn(bruno.userId, est.tenantId, { requestKey: novaChave(), expectedVersion: previa.version, countedCents: previa.summary.expectedCashCents, withoutCount: false, note: null });
    expect(await ativacao.deactivate(est.dono.userId, est.dono.sessionId, est.tenantId)).toEqual({ created: true, enabled: false });
    expect(await ativacao.deactivate(est.dono.userId, est.dono.sessionId, est.tenantId)).toEqual({ created: false, enabled: false });
    const [historico] = await v.q<{ n: number }>(`SELECT count(*)::int AS n FROM cash_sessions WHERE tenant_id = $1`, [est.tenantId]);
    expect(historico.n).toBeGreaterThanOrEqual(4);
    expect((await caixa.detail(est.dono.userId, est.tenantId, doBruno.id)).session.status).toBe('FECHADO');
    // Concessões de caixa guardadas, sem efeito; receber volta a ser sem caixa.
    expect(await linhasDe(ana.membershipId)).toContain('CAIXA_ABRIR:GRANTED');
    const s = await vender(ana);
    const r = await receber(ana, s.id, 'DINHEIRO');
    expect(r.payment).not.toHaveProperty('cashSession');
    expect(await codigoDe(abrir(ana))).toBe('CONTROLE_DE_CAIXA_INATIVO');
    const areas = await sessionAreas(db.manager, { id: est.dono.membershipId, tenantId: est.tenantId, role: EstablishmentRole.DONO });
    expect(areas).toContain('CAIXAS_VER');
    expect(areas).not.toContain('CAIXA_MEU');
  });
});
