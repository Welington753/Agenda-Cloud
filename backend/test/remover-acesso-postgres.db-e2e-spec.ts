// Remover o acesso de quem tem venda em espera ou histórico de caixa
// (docs/plans/equipe-acessos-e-plano.md, "Remover ou suspender"), pelos
// serviços de verdade contra PostgreSQL descartável, com dados fictícios.
//
// "Remover acesso" apaga o vínculo. As chaves de `sale_drafts`,
// `cash_sessions` e `cash_movements` recusam isso, e a recusa do banco saía
// como erro genérico. Agora a API recusa antes, com um código para o que o
// dono ainda resolve (`ACESSO_COM_ESPERAS`) e outro para o que é permanente
// (`ACESSO_COM_HISTORICO`). Nada é descartado nem muda de autoria. Suspender
// continua possível e vale já na próxima requisição.
//
// O banco é dividido com os outros specs: no fim, os vínculos individuais
// criados aqui voltam a LEGADO sem ajustes e deixam de ser GERENTE, e a conta
// da administração perde o papel.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { DataSource } from 'typeorm';
import { AccountsAdminService } from '../src/accounts/accounts-admin.service.js';
import { tentativasDeAutorizacao } from '../src/approvals/approval-attempts.js';
import { CashActivationService } from '../src/cash/cash-activation.service.js';
import { CASH_CONTROL_ACTIVATION_TENANTS_ENV } from '../src/cash/cash-control.js';
import { CashService } from '../src/cash/cash.service.js';
import { SaleDraftsService } from '../src/sales/sale-drafts.service.js';
import type { CreateSaleDraftDto, UpdateSaleDraftDto } from '../src/sales/sales.dto.js';
import { IndividualAccessService } from '../src/team/individual-access.service.js';
import { TeamService } from '../src/team/team.service.js';
import { abrirBanco, erroDe, novaChave, novoId, statusDe, urlDoBancoDescartavel, type Estabelecimento, type Pessoa } from './support/estoque.js';
import { apoioDeVendas } from './support/vendas.js';

const url = urlDoBancoDescartavel();

describe.skipIf(!url)('remover o acesso com esperas ou histórico de caixa', () => {
  let db: DataSource;
  let v: ReturnType<typeof apoioDeVendas>;
  let esperas: SaleDraftsService;
  let caixa: CashService;
  let individual: IndividualAccessService;
  let equipe: TeamService;
  let portal: AccountsAdminService;
  let est: Estabelecimento;
  let vizinha: Estabelecimento;
  let admin: { userId: string; sessionId: string };
  let marca: string;
  let pomada: string;
  let contador = 0;
  const nossos: string[] = [];
  const envAntes = process.env[CASH_CONTROL_ACTIVATION_TENANTS_ENV];
  const VENDE = ['VENDAS_REGISTRAR', 'VENDAS_DIGITAR'];

  async function criar(nome: string, granted: string[], approval: string[] = []): Promise<Pessoa & { senha: string }> {
    contador += 1;
    const senha = `senha-ficticia-remover-${contador}`;
    const r = await individual.create(est.dono.userId, est.dono.sessionId, est.tenantId, {
      requestKey: novaChave(),
      name: `${nome} Fictícia`,
      username: `${marca}.${nome.toLowerCase()}${contador}`,
      password: senha,
      jobTitle: null,
      professionalId: null,
      granted: granted as never,
      approval: approval as never,
    });
    nossos.push(r.membershipId);
    const sessionId = novoId();
    await v.q(`INSERT INTO sessions (id, user_id, token_hash, expires_at, reauthenticated_at) VALUES ($1, $2, $3, now() + interval '1 day', now())`, [
      sessionId,
      r.userId,
      novoId() + novoId(),
    ]);
    return { userId: r.userId, sessionId, membershipId: r.membershipId, senha };
  }

  const digitada = (amountCents = 4_500): CreateSaleDraftDto =>
    ({ requestKey: novaChave(), kind: 'DIGITADA', consumerId: null, description: 'Avulso', amountCents }) as CreateSaleDraftDto;
  const guardar = async (quem: Pessoa, corpo = digitada()) => (await esperas.create(quem.userId, est.tenantId, corpo)).draft;
  const descartar = (quem: Pessoa, d: { id: string; version: number }) => esperas.discard(quem.userId, est.tenantId, d.id, { expectedVersion: d.version });
  const abrirCaixa = (quem: Pessoa, openingCents = 0) => caixa.open(quem.userId, est.tenantId, { requestKey: novaChave(), openingCents });
  const fecharCaixa = async (quem: Pessoa) => {
    const previa = await caixa.closingPreview(quem.userId, est.tenantId);
    await caixa.closeOwn(quem.userId, est.tenantId, {
      requestKey: novaChave(),
      expectedVersion: previa.version,
      countedCents: previa.summary.expectedCashCents,
      withoutCount: false,
      note: null,
    });
  };
  const remover = (p: { membershipId: string }) => equipe.remove(est.dono.userId, est.dono.sessionId, est.tenantId, p.membershipId);
  const suspender = (p: { membershipId: string }) => equipe.suspend(est.dono.userId, est.dono.sessionId, est.tenantId, p.membershipId);
  const removerPeloPortal = (p: { membershipId: string }) => portal.removeMembership(admin.userId, admin.sessionId, p.membershipId);
  /** O corpo da recusa; um erro do banco (sem resposta HTTP) aparece inteiro. */
  const recusa = async (p: Promise<unknown>) => {
    const erro = await erroDe(p);
    if (!erro.getResponse) throw erro;
    return { status: erro.getStatus?.(), ...erro.getResponse() } as { status: number; code: string; message: string; heldSales: { count: number; numbers: number[]; canResolve?: boolean } };
  };
  /** Tudo o que a recusa e a suspensão não podem tocar. */
  const registros = async (p: Pessoa) => ({
    vinculo: await v.q(`SELECT id, user_id, role::text, access_model FROM memberships WHERE id = $1`, [p.membershipId]),
    ajustes: await v.q(`SELECT permission::text, mode::text FROM membership_permission_overrides WHERE membership_id = $1 ORDER BY 1`, [p.membershipId]),
    esperas: await v.q(
      `SELECT id, number, version, created_by_membership_id, updated_by_membership_id FROM sale_drafts
        WHERE tenant_id = $1 AND $2 IN (created_by_membership_id, updated_by_membership_id) ORDER BY number`,
      [est.tenantId, p.membershipId],
    ),
    pedidos: await v.q(`SELECT draft_id, outcome FROM sale_draft_requests WHERE created_by_membership_id = $1 ORDER BY number`, [p.membershipId]),
    caixas: await v.q(`SELECT id, membership_id, closed_at, closed_by_membership_id FROM cash_sessions WHERE membership_id = $1 ORDER BY number`, [p.membershipId]),
    movimentos: await v.q(
      `SELECT id, kind, amount_cents::text, actor_membership_id, approved_by_membership_id FROM cash_movements
        WHERE tenant_id = $1 AND $2 IN (actor_membership_id, approved_by_membership_id) ORDER BY id`,
      [est.tenantId, p.membershipId],
    ),
    vendas: await v.q(`SELECT id, recorded_by_user_id FROM sales WHERE tenant_id = $1 AND recorded_by_user_id = $2 ORDER BY id`, [est.tenantId, p.userId]),
    sessoes: await v.q(`SELECT id, revoked_at FROM sessions WHERE user_id = $1 ORDER BY id`, [p.userId]),
  });
  const auditorias = async (p: Pessoa, acao: string) =>
    (await v.q<{ n: number }>(`SELECT count(*)::int AS n FROM audit_logs WHERE tenant_id = $1 AND target_user_id = $2 AND action::text = $3`, [est.tenantId, p.userId, acao]))[0].n;

  beforeAll(async () => {
    db = await abrirBanco(url!);
    marca = `rm${novoId().slice(0, 6)}`;
    v = apoioDeVendas(db, marca);
    esperas = new SaleDraftsService(db);
    caixa = new CashService(db);
    individual = new IndividualAccessService(db);
    equipe = new TeamService(db);
    portal = new AccountsAdminService(db);
    est = await v.loja('remover');
    vizinha = await v.loja('remover-vizinha');
    admin = await v.dados.conta('remover-admin', { platformRole: 'MASTER_OWNER' });
    pomada = await v.produto(est, 'Pomada', 500_000, { preco: 3_000 });
    process.env[CASH_CONTROL_ACTIVATION_TENANTS_ENV] = est.tenantId;
    const ativacao = new CashActivationService(db);
    const previa = await ativacao.preview(est.dono.userId, est.tenantId);
    await ativacao.activate(est.dono.userId, est.dono.sessionId, est.tenantId, { requestKey: novaChave(), expectedVersion: previa.version, choices: [] });
  }, 180_000);

  beforeEach(() => tentativasDeAutorizacao.limpar());

  afterAll(async () => {
    if (envAntes === undefined) delete process.env[CASH_CONTROL_ACTIVATION_TENANTS_ENV];
    else process.env[CASH_CONTROL_ACTIVATION_TENANTS_ENV] = envAntes;
    tentativasDeAutorizacao.limpar();
    if (v && nossos.length) {
      await v.q(`DELETE FROM membership_permission_overrides WHERE membership_id = ANY($1::varchar[])`, [nossos]);
      await v.q(`UPDATE memberships SET access_model = 'LEGADO', role = 'RECEPCIONISTA', job_title = NULL WHERE id = ANY($1::varchar[])`, [nossos]);
    }
    if (admin) await v.q(`UPDATE users SET platform_role = NULL WHERE id = $1`, [admin.userId]);
    await v?.dados.limparGerentes();
    await db?.destroy();
  });

  it('com espera guardada: recusa dizendo quais, sem apagar nem transferir; resolvidas pelo dono, remove', async () => {
    const dina = await criar('Dina', VENDE);
    const a = await guardar(dina);
    const b = await guardar(dina, { requestKey: novaChave(), kind: 'PRODUTOS', consumerId: null, items: [await v.item(pomada, 1_000)] } as CreateSaleDraftDto);
    const antes = await registros(dina);
    const r = await recusa(remover(dina));
    expect(r).toMatchObject({ status: 409, code: 'ACESSO_COM_ESPERAS', heldSales: { count: 2, numbers: [a.number, b.number], canResolve: true } });
    expect(r.message).toContain(`nº ${a.number} e ${b.number}`);
    expect(await registros(dina)).toEqual(antes);
    expect(await auditorias(dina, 'MEMBERSHIP_REMOVED')).toBe(0);

    // O dono conclui uma e descarta a outra, pelas permissões que já tem.
    await v.vender(est, est.dono, [await v.item(pomada, 1_000)], { draft: { id: b.id, version: b.version } });
    expect(await recusa(remover(dina))).toMatchObject({ code: 'ACESSO_COM_ESPERAS', heldSales: { count: 1, numbers: [a.number] } });
    await descartar(est.dono, a);
    await remover(dina);
    expect((await registros(dina)).vinculo).toEqual([]);
    expect(await auditorias(dina, 'MEMBERSHIP_REMOVED')).toBe(1);
  });

  it('espera de outra pessoa que ela só alterou também conta, e a autoria fica como está', async () => {
    const olga = await criar('Olga', [...VENDE, 'VENDAS_ESPERA_OUTRAS']);
    const d = await guardar(est.dono);
    await esperas.update(olga.userId, est.tenantId, d.id, {
      kind: 'DIGITADA',
      consumerId: null,
      description: 'Avulso',
      amountCents: 5_000,
      expectedVersion: d.version,
      requestKey: novaChave(),
    } as unknown as UpdateSaleDraftDto);
    const antes = await registros(olga);
    expect(antes.esperas).toEqual([expect.objectContaining({ created_by_membership_id: est.dono.membershipId, updated_by_membership_id: olga.membershipId })]);
    expect(await recusa(remover(olga))).toMatchObject({ code: 'ACESSO_COM_ESPERAS', heldSales: { count: 1, numbers: [d.number] } });
    expect(await registros(olga)).toEqual(antes);
    await descartar(est.dono, { id: d.id, version: 2 });
    await remover(olga);
  });

  it('só vendas registradas não impedem: o vínculo sai e a venda continua com a autoria', async () => {
    const vera = await criar('Vera', VENDE);
    const { sale } = await v.vender(est, vera, [await v.item(pomada, 1_000)]);
    await remover(vera);
    const depois = await registros(vera);
    expect(depois.vinculo).toEqual([]);
    expect(depois.vendas).toEqual([{ id: sale.id, recorded_by_user_id: vera.userId }]);
  });

  it('histórico de caixa é permanente: fechar o caixa e descartar a espera não libera a remoção', async () => {
    const caio = await criar('Caio', [...VENDE, 'CAIXA_ABRIR', 'CAIXA_FECHAR', 'CAIXA_ENTRADA']);
    await abrirCaixa(caio, 1_000);
    await caixa.movement(caio.userId, est.tenantId, { requestKey: novaChave(), kind: 'ENTRADA', amountCents: 500, note: null });
    const d = await guardar(caio);
    const antes = await registros(caio);
    const comOsDois = await recusa(remover(caio));
    expect(comOsDois).toMatchObject({ status: 409, code: 'ACESSO_COM_HISTORICO', heldSales: { count: 1, numbers: [d.number] } });
    // Não promete que basta resolver as esperas.
    expect(comOsDois.message).toContain('Concluir ou descartar as vendas em espera não muda isso');
    expect(comOsDois.message).not.toContain('tente remover de novo');
    expect(await registros(caio)).toEqual(antes);

    await fecharCaixa(caio);
    await descartar(est.dono, d);
    const soHistorico = await recusa(remover(caio));
    expect(soHistorico).toMatchObject({ code: 'ACESSO_COM_HISTORICO', heldSales: { count: 0, numbers: [] } });
    expect(soHistorico.message).not.toContain('espera');
    expect((await registros(caio)).movimentos).toEqual(antes.movimentos);
  });

  it('quem nunca abriu caixa, mas autorizou uma sangria, também tem histórico', async () => {
    const gil = await criar('Gil', ['CAIXA_ABRIR', 'CAIXA_SANGRIA', 'CAIXA_SANGRIA_AUTORIZAR']);
    const ana = await criar('Ana', ['CAIXA_ABRIR'], ['CAIXA_SANGRIA']);
    await abrirCaixa(ana, 2_000);
    await caixa.movement(ana.userId, est.tenantId, {
      requestKey: novaChave(),
      kind: 'SANGRIA',
      amountCents: 500,
      note: null,
      approval: { approverMembershipId: gil.membershipId, password: gil.senha },
    });
    const antes = await registros(gil);
    expect(antes.caixas).toEqual([]);
    expect(antes.movimentos).toHaveLength(1);
    expect(await recusa(remover(gil))).toMatchObject({ code: 'ACESSO_COM_HISTORICO' });
    expect(await registros(gil)).toEqual(antes);
  });

  it('dono que não alcança as esperas agora: a recusa não manda concluir nem descartar', async () => {
    const lia = await criar('Lia', VENDE);
    await guardar(lia);
    await v.desligarVendas(est.tenantId);
    try {
      const r = await recusa(remover(lia));
      expect(r).toMatchObject({ code: 'ACESSO_COM_ESPERAS', heldSales: { count: 1, canResolve: false } });
      expect(r.message).not.toContain('tente remover de novo');
    } finally {
      await v.ligarVendas(est.tenantId);
    }
    // Restrição gravada pela administração na venda digitada.
    await v.q(`INSERT INTO membership_permission_overrides (id, tenant_id, membership_id, permission, mode) VALUES ($1, $2, $3, 'VENDAS_DIGITAR', 'DENIED')`, [
      novoId(),
      est.tenantId,
      est.dono.membershipId,
    ]);
    try {
      expect(await recusa(remover(lia))).toMatchObject({ code: 'ACESSO_COM_ESPERAS', heldSales: { canResolve: false } });
    } finally {
      await v.q(`DELETE FROM membership_permission_overrides WHERE membership_id = $1`, [est.dono.membershipId]);
    }
    expect(await recusa(remover(lia))).toMatchObject({ heldSales: { canResolve: true } });
  });

  it('pelo portal: a mesma recusa para a equipe e para o dono', async () => {
    const nina = await criar('Nina', VENDE);
    const d = await guardar(nina);
    const antes = await registros(nina);
    const daEquipe = await recusa(removerPeloPortal(nina));
    expect(daEquipe).toMatchObject({ status: 409, code: 'ACESSO_COM_ESPERAS', heldSales: { count: 1 } });
    expect(daEquipe.message).toContain('Equipe e acessos');
    expect(await registros(nina)).toEqual(antes);
    await descartar(est.dono, d);
    await removerPeloPortal(nina);
    expect((await registros(nina)).vinculo).toEqual([]);

    await abrirCaixa(est.dono);
    await fecharCaixa(est.dono);
    const antesDoDono = await registros(est.dono);
    const doDono = await recusa(removerPeloPortal(est.dono));
    expect(doDono).toMatchObject({ status: 409, code: 'ACESSO_COM_HISTORICO' });
    // O dono não é suspenso em Equipe e acessos: a saída é bloquear a conta.
    expect(doDono.message).toContain('bloqueie a conta');
    expect(doDono.message).not.toContain('Equipe e acessos');
    expect(await registros(est.dono)).toEqual(antesDoDono);
  });

  it('espera sendo guardada no mesmo instante: a remoção espera e recusa', async () => {
    const zoe = await criar('Zoe', VENDE);
    const d = await guardar(est.dono);
    const runner = db.createQueryRunner();
    await runner.connect();
    try {
      await runner.startTransaction();
      await runner.query(`UPDATE sale_drafts SET updated_by_membership_id = $2, version = version + 1, updated_at = now() WHERE id = $1`, [d.id, zoe.membershipId]);
      let terminou = false;
      const remocao = recusa(remover(zoe)).finally(() => (terminou = true));
      await new Promise((ok) => setTimeout(ok, 400));
      expect(terminou).toBe(false);
      await runner.commitTransaction();
      expect(await remocao).toMatchObject({ code: 'ACESSO_COM_ESPERAS', heldSales: { numbers: [d.number] } });
    } finally {
      if (runner.isTransactionActive) await runner.rollbackTransaction();
      await runner.release();
    }
  });

  it('suspender: a sessão já aberta para na próxima requisição e nenhum registro sai; o dono segue com a espera e o caixa', async () => {
    const rui = await criar('Rui', [...VENDE, 'CAIXA_ABRIR', 'CAIXA_FECHAR']);
    await abrirCaixa(rui, 1_000);
    const d = await guardar(rui);
    const outra = await guardar(rui);
    // A mesma sessão opera antes...
    expect((await esperas.list(rui.userId, est.tenantId)).drafts).toHaveLength(2);
    const antes = await registros(rui);
    await suspender(rui);
    // ...e é recusada em seguida, na leitura e na escrita.
    expect(await statusDe(esperas.list(rui.userId, est.tenantId))).toBe(403);
    expect(await statusDe(guardar(rui))).toBe(403);
    expect(await statusDe(caixa.current(rui.userId, est.tenantId))).toBe(403);
    expect(await statusDe(descartar(rui, d))).toBe(403);
    expect(await registros(rui)).toEqual(antes);
    expect(await auditorias(rui, 'MEMBERSHIP_SUSPENDED')).toBe(1);

    // Já suspenso: a recusa da remoção não manda suspender de novo.
    const r = await recusa(remover(rui));
    expect(r.code).toBe('ACESSO_COM_HISTORICO');
    expect(r.message).toContain('já está suspenso');

    // O dono retoma e descarta, e encerra o caixa que ficou aberto.
    expect((await esperas.get(est.dono.userId, est.tenantId, d.id)).draft.createdBy.name).toBe('Rui Fictícia');
    await descartar(est.dono, d);
    await v.vendas.createTyped(est.dono.userId, est.tenantId, {
      requestKey: novaChave(),
      consumerId: null,
      description: 'Avulso',
      amountCents: 4_500,
      draft: { id: outra.id, version: outra.version },
    });
    const [aberto] = antes.caixas as { id: string }[];
    const { session } = await caixa.detail(est.dono.userId, est.tenantId, aberto.id);
    await caixa.closeByOwner(est.dono.userId, est.tenantId, aberto.id, {
      requestKey: novaChave(),
      expectedVersion: session.version!,
      countedCents: null,
      withoutCount: true,
      note: null,
    });
    expect((await registros(rui)).caixas).toEqual([
      { id: aberto.id, membership_id: rui.membershipId, closed_at: expect.any(Date), closed_by_membership_id: est.dono.membershipId },
    ]);
  });

  it('acesso de outro estabelecimento continua 404, sem revelar esperas nem caixa', async () => {
    const eva = await criar('Eva', VENDE);
    await guardar(eva);
    expect(await statusDe(equipe.remove(vizinha.dono.userId, vizinha.dono.sessionId, vizinha.tenantId, eva.membershipId))).toBe(404);
  });

  it('toda chave que impede apagar um vínculo está classificada na regra', async () => {
    const chaves = await v.q<{ chave: string }>(
      `SELECT c.conrelid::regclass::text || '.' || a.attname AS chave
         FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey) AND a.attname <> 'tenant_id'
        WHERE c.contype = 'f' AND c.confrelid = 'memberships'::regclass AND c.confdeltype IN ('a', 'r') ORDER BY 1`,
    );
    // Chave nova aqui: decida se é pendência ou histórico em
    // team/membership-removal.ts, ou a remoção volta a falhar sem explicação.
    expect(chaves.map((c) => c.chave)).toEqual([
      'cash_movements.actor_membership_id',
      'cash_movements.approved_by_membership_id',
      'cash_sessions.closed_by_membership_id',
      'cash_sessions.membership_id',
      'sale_drafts.created_by_membership_id',
      'sale_drafts.updated_by_membership_id',
    ]);
  });
});
