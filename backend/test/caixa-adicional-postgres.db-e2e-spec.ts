// Quem pode ATIVAR o controle de caixa (docs/plans/permissoes-individuais.md,
// seção 4.1): o dono de qualquer estabelecimento com o adicional Vendas, o do
// PDV. Serviços de verdade contra PostgreSQL descartável, com dados fictícios;
// o adicional é concedido e retirado pela assinatura, como no portal.
//
// As variáveis das versões anteriores ficam gravadas de propósito com valores
// que, se fossem lidas, inverteriam os resultados.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DataSource } from 'typeorm';
import { sessionAreas } from '../src/auth/session-areas.js';
import { CashActivationService } from '../src/cash/cash-activation.service.js';
import { CashService } from '../src/cash/cash.service.js';
import { EstablishmentRole } from '../src/entities/enums/establishment-role.enum.js';
import { SubscriptionService } from '../src/platform/subscription.service.js';
import { garantirPrecoBase } from './support/assinatura.js';
import { abrirBanco, codigoDe, novaChave, novoId, statusDe, urlDoBancoDescartavel, type Estabelecimento, type Pessoa } from './support/estoque.js';
import { apoioDeVendas } from './support/vendas.js';

const url = urlDoBancoDescartavel();
const VARIAVEIS_ANTIGAS = ['CASH_CONTROL_ACTIVATION_ENABLED', 'CASH_CONTROL_ACTIVATION_TENANTS'] as const;

describe.skipIf(!url)('ativação do caixa pelo adicional Vendas', () => {
  let db: DataSource;
  let v: ReturnType<typeof apoioDeVendas>;
  let ativacao: CashActivationService;
  let caixa: CashService;
  let assinaturas: SubscriptionService;
  let master: { userId: string; sessionId: string };
  let comPdv: Estabelecimento;
  let outroComPdv: Estabelecimento;
  let semPdv: Estabelecimento;
  const lojas: string[] = [];
  const envAntes = VARIAVEIS_ANTIGAS.map((nome) => [nome, process.env[nome]] as const);

  const guardar = (e: Estabelecimento) => {
    lojas.push(e.tenantId);
    return e;
  };
  const areasDe = (e: Estabelecimento, p: Pessoa = e.dono, role = EstablishmentRole.DONO) =>
    sessionAreas(db.manager, { id: p.membershipId, tenantId: e.tenantId, role });
  const estado = (e: Estabelecimento) => ativacao.status(e.dono.userId, e.tenantId);
  async function ativar(e: Estabelecimento, requestKey = novaChave()) {
    const previa = await ativacao.preview(e.dono.userId, e.tenantId);
    const choices = previa.people.map((p) => ({ membershipId: p.membershipId, choice: 'SEM_CAIXA' as const }));
    return ativacao.activate(e.dono.userId, e.dono.sessionId, e.tenantId, { requestKey, expectedVersion: previa.version, choices });
  }
  const desativar = (e: Estabelecimento) => ativacao.deactivate(e.dono.userId, e.dono.sessionId, e.tenantId);
  /** Pela assinatura, como o portal faz. */
  async function contratar(e: Estabelecimento, addons: string[]) {
    const [t] = await v.q<{ updated_at: Date }>('SELECT updated_at FROM tenants WHERE id = $1', [e.tenantId]);
    return assinaturas.change(master.userId, master.sessionId, e.tenantId, {
      expectedUpdatedAt: t.updated_at.toISOString(),
      requestKey: novaChave(),
      addons,
      teamUserLimit: 5,
      confirmRemoval: true,
    } as never);
  }
  /** Tudo o que uma ativação gravaria no estabelecimento. */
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
  async function semDireito(e: Estabelecimento) {
    const antes = await gravado(e.tenantId);
    expect(await areasDe(e)).not.toContain('CAIXA_CONTROLE');
    expect(await estado(e)).toMatchObject({ enabled: false, addonContracted: false });
    // Prévia em dia e escolhas completas: a recusa é só pelo adicional.
    expect(await codigoDe(ativar(e))).toBe('RECURSO_NAO_CONTRATADO');
    expect(await gravado(e.tenantId)).toEqual(antes);
  }
  async function disponivelEDesligado(e: Estabelecimento) {
    expect(await areasDe(e)).toContain('CAIXA_CONTROLE');
    expect(await areasDe(e)).not.toContain('CAIXA_ATIVO');
    expect(await estado(e)).toMatchObject({ enabled: false, activationReleased: true, addonContracted: true });
  }

  beforeAll(async () => {
    db = await abrirBanco(url!);
    v = apoioDeVendas(db, `cad${novoId().slice(0, 6)}`);
    ativacao = new CashActivationService(db);
    caixa = new CashService(db);
    assinaturas = new SubscriptionService(db);
    master = await v.dados.conta('master', { platformRole: 'MASTER_OWNER' });
    await garantirPrecoBase(db, master.userId);
    for (const code of ['ESTOQUE', 'VENDAS']) {
      const atual = (await assinaturas.catalog(master.userId)).addons.find((a) => a.code === code)!.priceCents;
      if (atual === null) await assinaturas.setAddonPrice(master.userId, master.sessionId, code, { requestKey: novaChave(), expectedCurrentCents: null, amountCents: 990 });
    }
    comPdv = guardar(await v.loja('com-pdv'));
    outroComPdv = guardar(await v.loja('outro-com-pdv'));
    semPdv = guardar(await v.dados.estabelecimento('sem-pdv'));
    // Se valessem, só quem NÃO tem o adicional poderia ativar.
    process.env.CASH_CONTROL_ACTIVATION_ENABLED = 'true';
    process.env.CASH_CONTROL_ACTIVATION_TENANTS = semPdv.tenantId;
  }, 180_000);

  afterAll(async () => {
    for (const [nome, valor] of envAntes) {
      if (valor === undefined) delete process.env[nome];
      else process.env[nome] = valor;
    }
    if (v && lojas.length) {
      await v.q(`UPDATE tenants SET cash_control_enabled_at = NULL, cash_control_enabled_by_user_id = NULL, cash_control_request_key = NULL WHERE id = ANY($1::varchar[])`, [lojas]);
      const vinculos = `SELECT id FROM memberships WHERE tenant_id = ANY($1::varchar[]) AND role <> 'DONO'`;
      await v.q(`DELETE FROM membership_permission_overrides WHERE membership_id IN (${vinculos})`, [lojas]);
      await v.q(`UPDATE memberships SET access_model = 'LEGADO', role = 'RECEPCIONISTA' WHERE id IN (${vinculos})`, [lojas]);
    }
    await db?.destroy();
  });

  it('todo estabelecimento com Vendas pode ativar, e nenhum é ativado sozinho; sem Vendas, recusa sem gravar nada', async () => {
    await disponivelEDesligado(comPdv);
    await disponivelEDesligado(outroComPdv);
    await semDireito(semPdv);
  });

  it('estoque sem Vendas não basta, e Vendas negado ao estabelecimento vence o plano que o inclui', async () => {
    const loja = guardar(await v.dados.estabelecimento('plano-com-vendas'));
    const planId = novoId();
    await v.q(`INSERT INTO plans (id, code, name, short_description, max_professionals, max_units) VALUES ($1, $1, 'Plano fictício com Vendas', '', 5, 1)`, [planId]);
    await v.q(`INSERT INTO plan_features (id, plan_id, feature_id) SELECT 'pf' || substr(md5($1 || f.id), 1, 26), $1, f.id FROM features f`, [planId]);
    await semDireito(loja);
    await v.q('UPDATE tenants SET plan_id = $2 WHERE id = $1', [loja.tenantId, planId]);
    await disponivelEDesligado(loja);
    await v.q(`INSERT INTO tenant_feature_overrides (id, tenant_id, feature_id, enabled) VALUES ($1, $2, 'feat_vendas', false)`, [novoId(), loja.tenantId]);
    await semDireito(loja);
  });

  it('adicional concedido depois: disponível na hora e desligado; retirado com o caixa ativo, opera, fecha e desativa; devolvido, reativa', async () => {
    const loja = guardar(await v.dados.estabelecimento('contrata-depois', false));
    const { dono } = loja;
    await semDireito(loja);
    const vinculosAntes = (await gravado(loja.tenantId)).vinculos;
    await contratar(loja, ['ESTOQUE', 'VENDAS']);
    await disponivelEDesligado(loja);
    expect((await gravado(loja.tenantId)).vinculos).toEqual(vinculosAntes);

    const chave = novaChave();
    expect(await ativar(loja, chave)).toEqual({ created: true, enabled: true });
    await caixa.open(dono.userId, loja.tenantId, { requestKey: novaChave(), openingCents: 1_000 });

    await contratar(loja, []);
    expect(await estado(loja)).toMatchObject({ enabled: true, addonContracted: false });
    expect(await areasDe(loja)).toEqual(expect.arrayContaining(['CAIXA_ATIVO', 'CAIXA_MEU', 'CAIXAS_VER', 'CAIXA_CONTROLE']));
    // A repetição do mesmo pedido continua devolvendo o estado gravado.
    expect(await ativar(loja, chave)).toEqual({ created: false, enabled: true });
    const fechar = async () => {
      const p = await caixa.closingPreview(dono.userId, loja.tenantId);
      await caixa.closeOwn(dono.userId, loja.tenantId, { requestKey: novaChave(), expectedVersion: p.version, countedCents: p.summary.expectedCashCents, withoutCount: false, note: null });
      return p.summary.expectedCashCents;
    };
    await caixa.movement(dono.userId, loja.tenantId, { requestKey: novaChave(), kind: 'SANGRIA', amountCents: 400, note: null });
    expect(await codigoDe(desativar(loja))).toBe('CAIXAS_ABERTOS');
    expect(await fechar()).toBe(600);
    await caixa.open(dono.userId, loja.tenantId, { requestKey: novaChave(), openingCents: 200 });
    expect(await fechar()).toBe(200);
    expect(await desativar(loja)).toEqual({ created: true, enabled: false });
    expect(await areasDe(loja)).toContain('CAIXAS_VER');
    await semDireito(loja);

    await contratar(loja, ['ESTOQUE', 'VENDAS']);
    await disponivelEDesligado(loja);
    expect(await ativar(loja)).toEqual({ created: true, enabled: true });
  });

  it('retirada do adicional em andamento: a ativação espera e é recusada', async () => {
    const loja = guardar(await v.loja('corrida'));
    const previa = await ativacao.preview(loja.dono.userId, loja.tenantId);
    const retirada = db.createQueryRunner();
    await retirada.connect();
    try {
      await retirada.startTransaction();
      // A mesma trava da assinatura (platform/establishment-admin.service.ts).
      await retirada.query('SELECT id FROM tenants WHERE id = $1 FOR NO KEY UPDATE', [loja.tenantId]);
      await retirada.query(`DELETE FROM tenant_feature_overrides WHERE tenant_id = $1 AND feature_id = 'feat_vendas'`, [loja.tenantId]);
      const [{ pid }] = (await retirada.query('SELECT pg_backend_pid() AS pid')) as { pid: number }[];
      const pedido = codigoDe(ativacao.activate(loja.dono.userId, loja.dono.sessionId, loja.tenantId, { requestKey: novaChave(), expectedVersion: previa.version, choices: [] }));
      await expect
        .poll(async () => (await v.q<{ n: number }>(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE $1::int = ANY(pg_blocking_pids(pid))`, [pid]))[0].n, { timeout: 10_000 })
        .toBe(1);
      await retirada.commitTransaction();
      expect(await pedido).toBe('RECURSO_NAO_CONTRATADO');
    } finally {
      if (retirada.isTransactionActive) await retirada.rollbackTransaction();
      await retirada.release();
    }
    await semDireito(loja);
  });

  it('isolamento: ativar um não muda o outro, e o dono de um não lê, não ativa e não desativa o outro', async () => {
    const antes = await gravado(outroComPdv.tenantId);
    expect(await ativar(comPdv)).toEqual({ created: true, enabled: true });
    expect(await gravado(outroComPdv.tenantId)).toEqual(antes);
    await disponivelEDesligado(outroComPdv);
    const ativo = await gravado(comPdv.tenantId);
    const { userId, sessionId } = outroComPdv.dono;
    const corpo = { requestKey: novaChave(), expectedVersion: 'x', choices: [] };
    expect(await statusDe(ativacao.status(userId, comPdv.tenantId))).toBe(404);
    expect(await statusDe(ativacao.preview(userId, comPdv.tenantId))).toBe(404);
    expect(await statusDe(ativacao.activate(userId, sessionId, comPdv.tenantId, corpo))).toBe(404);
    expect(await statusDe(ativacao.deactivate(userId, sessionId, comPdv.tenantId))).toBe(404);
    expect(await gravado(comPdv.tenantId)).toEqual(ativo);
  });

  it('administrar a plataforma não substitui o vínculo, o papel de dono nem o adicional', async () => {
    const corpo = { requestKey: novaChave(), expectedVersion: 'x', choices: [] };
    // Sem vínculo: o estabelecimento nem existe para essa conta.
    expect(await statusDe(ativacao.status(master.userId, outroComPdv.tenantId))).toBe(404);
    expect(await statusDe(ativacao.activate(master.userId, master.sessionId, outroComPdv.tenantId, corpo))).toBe(404);
    // Com vínculo que não é de dono.
    const recepcao = await v.dados.vinculo(outroComPdv, 'adm', 'RECEPCIONISTA');
    await v.q(`UPDATE users SET platform_role = 'MASTER_OWNER' WHERE id = $1`, [recepcao.userId]);
    expect(await areasDe(outroComPdv, recepcao, EstablishmentRole.RECEPCIONISTA)).not.toContain('CAIXA_CONTROLE');
    expect(await statusDe(ativacao.activate(recepcao.userId, recepcao.sessionId, outroComPdv.tenantId, corpo))).toBe(403);
    // Dono, sem o adicional.
    await v.q(`UPDATE users SET platform_role = 'MASTER_OWNER' WHERE id = $1`, [semPdv.dono.userId]);
    await semDireito(semPdv);
    await v.q(`UPDATE users SET platform_role = NULL WHERE id = ANY($1::varchar[])`, [[recepcao.userId, semPdv.dono.userId]]);
  });

  it('com o adicional, continuam exigidos o dono, a senha recente e a escolha para cada pessoa', async () => {
    const loja = guardar(await v.loja('exigencias'));
    const gerente = await v.dados.vinculo(loja, 'gerente', 'GERENTE', ['VENDAS_REGISTRAR', 'VENDAS_RECEBER']);
    const antes = await gravado(loja.tenantId);
    const previa = await ativacao.preview(loja.dono.userId, loja.tenantId);
    expect(previa.people.map((p) => p.membershipId)).toEqual([gerente.membershipId]);
    const pedir = (quem: Pessoa, choices: { membershipId: string; choice: 'SEM_CAIXA' }[] = []) =>
      ativacao.activate(quem.userId, quem.sessionId, loja.tenantId, { requestKey: novaChave(), expectedVersion: previa.version, choices });

    expect(await areasDe(loja, gerente, EstablishmentRole.GERENTE)).not.toContain('CAIXA_CONTROLE');
    expect(await statusDe(pedir(gerente))).toBe(403);
    expect(await codigoDe(pedir(loja.dono))).toBe('ATIVACAO_INCOMPLETA');
    await v.q(`UPDATE sessions SET reauthenticated_at = NULL WHERE id = $1`, [loja.dono.sessionId]);
    const escolhas = [{ membershipId: gerente.membershipId, choice: 'SEM_CAIXA' as const }];
    expect(await codigoDe(pedir(loja.dono, escolhas))).toBe('REAUTENTICACAO_NECESSARIA');
    expect(await gravado(loja.tenantId)).toEqual(antes);
    // Confirmação um minuto atrás, dentro da janela de 10 minutos. Este teste
    // não mede o limite de tempo; gravar `now()` do banco podia ficar alguns
    // milissegundos à frente do relógio do processo e ser lido como futuro.
    await v.q(`UPDATE sessions SET reauthenticated_at = now() - interval '1 minute' WHERE id = $1`, [loja.dono.sessionId]);
    expect(await pedir(loja.dono, escolhas)).toEqual({ created: true, enabled: true });
  });
});
