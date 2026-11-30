// Etapa 3 das permissões individuais (docs/plans/permissoes-individuais.md):
// a avaliação do modelo INDIVIDUAL pelos serviços de verdade, contra
// PostgreSQL descartável com dados fictícios. Nenhuma rota converte vínculo
// ainda: o teste marca `access_model = 'INDIVIDUAL'` por SQL, como a
// conversão futura fará, e confere o que a API libera e recusa.
//
// O banco é dividido com os outros specs: no fim, os vínculos deste spec
// voltam para LEGADO e perdem os ajustes, e os gerentes saem como nos
// outros specs (check do piloto de gerentes).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DataSource } from 'typeorm';
import { sessionAreas } from '../src/auth/session-areas.js';
import { AppointmentsService } from '../src/appointments/appointments.service.js';
import { AvailabilityService } from '../src/availability/availability.service.js';
import { ConsumersService } from '../src/consumers/consumers.service.js';
import { EstablishmentRole } from '../src/entities/enums/establishment-role.enum.js';
import { ServicesService } from '../src/services/services.service.js';
import { StockCountsService } from '../src/stock/stock-counts.service.js';
import { MyAgendaService } from '../src/team/my-agenda.service.js';
import { TeamService } from '../src/team/team.service.js';
import { abrirBanco, codigoDe, novaChave, novoId, statusDe, urlDoBancoDescartavel, type Estabelecimento, type Pessoa } from './support/estoque.js';
import { apoioDeVendas } from './support/vendas.js';

const url = urlDoBancoDescartavel();

describe.skipIf(!url)('permissões individuais, etapa 3: avaliação INDIVIDUAL pelos serviços reais', () => {
  let db: DataSource;
  let v: ReturnType<typeof apoioDeVendas>;
  let servicos: ServicesService;
  let conferencias: StockCountsService;
  let agendaPropria: MyAgendaService;
  let equipe: TeamService;
  let est: Estabelecimento;
  let vizinha: Estabelecimento;
  let produto: string;
  const nossos: string[] = [];

  type Papel = 'GERENTE' | 'RECEPCIONISTA' | 'PROFISSIONAL';
  /** Vínculo INDIVIDUAL confirmado, com as concessões dadas. */
  async function individual(
    e: Estabelecimento,
    nome: string,
    role: Papel,
    concedidas: string[],
    opcoes: { confirmado?: boolean; profissional?: boolean } = {},
  ): Promise<Pessoa & { role: Papel; professionalId: string | null }> {
    const p = await v.dados.vinculo(e, nome, role, concedidas);
    nossos.push(p.membershipId);
    let [{ professional_id: professionalId }] = await v.q<{ professional_id: string | null }>(
      `SELECT professional_id FROM memberships WHERE id = $1`,
      [p.membershipId],
    );
    if (opcoes.profissional && !professionalId) {
      professionalId = novoId();
      await v.q(`INSERT INTO professionals (id, tenant_id, name, avatar_initials, avatar_color) VALUES ($1, $2, $3, 'PX', '#000000')`, [
        professionalId,
        e.tenantId,
        `Profissional ${nome}`,
      ]);
      await v.q(`UPDATE memberships SET professional_id = $2 WHERE id = $1`, [p.membershipId, professionalId]);
    }
    await v.q(
      `UPDATE memberships SET access_model = 'INDIVIDUAL', permissions_confirmed_at = ${opcoes.confirmado === false ? 'NULL' : 'now()'} WHERE id = $1`,
      [p.membershipId],
    );
    return { ...p, role, professionalId };
  }

  const areasDe = (e: Estabelecimento, p: Pessoa & { role: Papel; professionalId: string | null }) =>
    sessionAreas(db.manager, { id: p.membershipId, tenantId: e.tenantId, role: p.role as EstablishmentRole, professionalId: p.professionalId });
  const movimento = (p: Pessoa, e = est, prod = produto) =>
    v.movimentos.create(p.userId, e.tenantId, {
      requestKey: novaChave(),
      productId: prod,
      kind: 'ENTRADA_COMPRA',
      quantityMilli: 1000,
      expectedUnit: 'UN',
      reason: null,
    } as never);
  const recebimento = () => ({ requestKey: novaChave(), method: 'PIX' as const, receivedOn: v.hoje(), notes: null });
  const hojeLocal = () => v.hoje();

  beforeAll(async () => {
    db = await abrirBanco(url!);
    v = apoioDeVendas(db, `perm-ind-${Date.now()}`);
    servicos = new ServicesService(db);
    conferencias = new StockCountsService(db);
    const disponibilidade = new AvailabilityService(db);
    agendaPropria = new MyAgendaService(db, new AppointmentsService(db, disponibilidade, new ConsumersService(db)));
    equipe = new TeamService(db);
    est = await v.loja('loja');
    vizinha = await v.loja('vizinha');
    produto = await v.produto(est, 'Pomada', 100_000, { preco: 2_000 });
  }, 120_000);

  afterAll(async () => {
    if (v && nossos.length) {
      await v.q(`DELETE FROM membership_permission_overrides WHERE membership_id = ANY($1::varchar[])`, [nossos]);
      await v.q(`UPDATE memberships SET access_model = 'LEGADO' WHERE id = ANY($1::varchar[])`, [nossos]);
    }
    await v?.dados.limparGerentes();
    await db?.destroy();
  });

  describe('estoque: as quatro operações, cada uma pela própria concessão', () => {
    it('recepcionista INDIVIDUAL que só movimenta: movimenta e consulta; não estorna, não cadastra, não confere', async () => {
      const rita = await individual(est, 'rita-mov', 'RECEPCIONISTA', ['ESTOQUE_VISUALIZAR', 'ESTOQUE_MOVIMENTAR']);
      const { movement } = await movimento(rita);
      expect(movement.productId).toBe(produto);
      expect((await v.produtos.get(rita.userId, est.tenantId, produto)).id).toBe(produto);
      expect(await statusDe(v.movimentos.reverse(rita.userId, est.tenantId, movement.id, { requestKey: novaChave(), reason: 'Teste' }))).toBe(403);
      const [cat] = await v.q<{ id: string }>(`SELECT id FROM stock_categories WHERE tenant_id = $1 LIMIT 1`, [est.tenantId]);
      expect(
        await statusDe(
          v.produtos.create(rita.userId, est.tenantId, {
            requestKey: novaChave(),
            name: 'Novo',
            description: null,
            internalCode: null,
            categoryId: cat.id,
            subcategoryId: null,
            purpose: 'VENDA',
            unit: 'UN',
            minQuantityMilli: 0,
            initialQuantityMilli: null,
            salePriceCents: 1_000,
          } as never),
        ),
      ).toBe(403);
      expect(
        await statusDe(
          conferencias.create(rita.userId, est.tenantId, {
            requestKey: novaChave(),
            note: null,
            items: [{ productId: produto, expectedBalanceVersion: 0, expectedUnit: 'UN', countedMilli: 0 }],
          } as never),
        ),
      ).toBe(403);
      const areas = await areasDe(est, rita);
      expect(areas).toEqual(expect.arrayContaining(['ESTOQUE_VER', 'ESTOQUE_GERENCIAR']));
      expect(areas.filter((a) => a.startsWith('VENDAS_') || a.startsWith('AGENDA'))).toEqual([]);
    });

    it('profissional INDIVIDUAL que só estorna: estorna o movimento de outra pessoa; não movimenta', async () => {
      const paulo = await individual(est, 'paulo-estorna', 'PROFISSIONAL', ['ESTOQUE_VISUALIZAR', 'ESTOQUE_ESTORNAR']);
      const { movement } = await movimento(est.dono);
      const r = await v.movimentos.reverse(paulo.userId, est.tenantId, movement.id, { requestKey: novaChave(), reason: 'Lançado errado' });
      expect(r.created).toBe(true);
      expect(await statusDe(movimento(paulo))).toBe(403);
    });

    it('dependência: a operação sem ESTOQUE_VISUALIZAR é recusada', async () => {
      const sem = await individual(est, 'sem-ver', 'RECEPCIONISTA', ['ESTOQUE_MOVIMENTAR', 'ESTOQUE_PRODUTOS', 'ESTOQUE_ESTORNAR', 'ESTOQUE_CONFERIR']);
      expect(await statusDe(movimento(sem))).toBe(403);
      expect(await statusDe(v.produtos.get(sem.userId, est.tenantId, produto))).toBe(403);
      expect((await areasDe(est, sem)).filter((a) => a.startsWith('ESTOQUE'))).toEqual([]);
    });

    it('ESTOQUE_GERENCIAR não vale no INDIVIDUAL', async () => {
      const antigo = await individual(est, 'antigo', 'GERENTE', ['ESTOQUE_VISUALIZAR', 'ESTOQUE_GERENCIAR']);
      expect(await statusDe(movimento(antigo))).toBe(403);
      expect(await areasDe(est, antigo)).toEqual(['ESTOQUE_VER']);
    });

    it('sem o adicional, a concessão não basta (RECURSO_NAO_CONTRATADO)', async () => {
      const semAdicional = await v.loja('sem-adicional');
      const prod = await v.produto(semAdicional, 'Óleo', 10_000);
      const ana = await individual(semAdicional, 'ana', 'RECEPCIONISTA', ['ESTOQUE_VISUALIZAR', 'ESTOQUE_MOVIMENTAR']);
      expect((await movimento(ana, semAdicional, prod)).created).toBe(true);
      await v.dados.desligarEstoque(semAdicional.tenantId);
      expect(await codigoDe(movimento(ana, semAdicional, prod))).toBe('RECURSO_NAO_CONTRATADO');
      expect((await areasDe(semAdicional, ana)).filter((a) => a.startsWith('ESTOQUE'))).toEqual([]);
    });
  });

  describe('vendas: receber a própria e a de outra pessoa (seção 2.5)', () => {
    it('VENDAS_RECEBER: recebe a própria venda; a de outra pessoa é recusada e a consulta geral também', async () => {
      const vende = await individual(est, 'vende-e-recebe', 'PROFISSIONAL', ['VENDAS_REGISTRAR', 'VENDAS_RECEBER']);
      const minha = (await v.vender(est, vende, [await v.item(produto, 1_000)])).sale;
      const doDono = (await v.vender(est, est.dono, [await v.item(produto, 1_000)])).sale;
      expect((await v.recebimentos.record(vende.userId, est.tenantId, minha.id, recebimento())).created).toBe(true);
      expect(await codigoDe(v.recebimentos.record(vende.userId, est.tenantId, doDono.id, recebimento()))).toBe('VENDA_DE_OUTRA_PESSOA');
      expect(await statusDe(v.vendas.list(vende.userId, est.tenantId, { scope: 'all' } as never))).toBe(403);
    });

    it('VENDAS_RECEBER_OUTRAS sem a consulta geral: recebe a venda de outra pessoa e não lista todas', async () => {
      const caixa = await individual(est, 'recebe-todas', 'RECEPCIONISTA', ['VENDAS_RECEBER', 'VENDAS_RECEBER_OUTRAS']);
      const doDono = (await v.vender(est, est.dono, [await v.item(produto, 1_000)])).sale;
      expect((await v.recebimentos.record(caixa.userId, est.tenantId, doDono.id, recebimento())).created).toBe(true);
      expect(await statusDe(v.vendas.list(caixa.userId, est.tenantId, { scope: 'all' } as never))).toBe(403);
      const areas = await areasDe(est, caixa);
      expect(areas).toContain('VENDAS_RECEBER');
      expect(areas).not.toContain('VENDAS_VER_TODAS');
    });

    it('consulta geral sem VENDAS_RECEBER_OUTRAS: vê todas, mas recebe só a própria', async () => {
      const consulta = await individual(est, 'consulta', 'GERENTE', ['VENDAS_REGISTRAR', 'VENDAS_RECEBER', 'VENDAS_VISUALIZAR']);
      const doDono = (await v.vender(est, est.dono, [await v.item(produto, 1_000)])).sale;
      expect((await v.vendas.list(consulta.userId, est.tenantId, { scope: 'all' } as never)).sales.map((s) => s.id)).toContain(doDono.id);
      expect(await codigoDe(v.recebimentos.record(consulta.userId, est.tenantId, doDono.id, recebimento()))).toBe('VENDA_DE_OUTRA_PESSOA');
    });

    it('APPROVAL não concede: receber de outra pessoa em APPROVAL é recusado', async () => {
      const pedido = await individual(est, 'approval', 'RECEPCIONISTA', ['VENDAS_RECEBER']);
      await v.q(
        `INSERT INTO membership_permission_overrides (id, tenant_id, membership_id, permission, mode)
         VALUES ($1, $2, $3, 'VENDAS_RECEBER_OUTRAS', 'APPROVAL')`,
        [novoId(), est.tenantId, pedido.membershipId],
      );
      const doDono = (await v.vender(est, est.dono, [await v.item(produto, 1_000)])).sale;
      expect(await codigoDe(v.recebimentos.record(pedido.userId, est.tenantId, doDono.id, recebimento()))).toBe('VENDA_DE_OUTRA_PESSOA');
    });
  });

  describe('agenda própria (escolha 7)', () => {
    it('PROFISSIONAL INDIVIDUAL sem ATENDIMENTO_PROPRIO_VER não abre a própria agenda; com ela, abre', async () => {
      const sem = await individual(est, 'prof-sem', 'PROFISSIONAL', ['ATENDIMENTO_PROPRIO_INICIAR']);
      expect(await statusDe(agendaPropria.day(sem.userId, est.tenantId, { date: hojeLocal() } as never))).toBe(403);
      expect(await areasDe(est, sem)).not.toContain('AGENDA_PROPRIA_VER');
      const com = await individual(est, 'prof-com', 'PROFISSIONAL', ['ATENDIMENTO_PROPRIO_VER', 'ATENDIMENTO_PROPRIO_INICIAR']);
      const dia = await agendaPropria.day(com.userId, est.tenantId, { date: hojeLocal() } as never);
      expect(dia).toBeTruthy();
      expect(await areasDe(est, com)).toEqual(expect.arrayContaining(['AGENDA_PROPRIA_VER', 'AGENDA_PROPRIA_INICIAR']));
    });

    it('a concessão sem profissional ligado não abre (PROFISSIONAL_INATIVO); sem confirmação, nada vale', async () => {
      const semProfissional = await individual(est, 'ger-sem-prof', 'GERENTE', ['ATENDIMENTO_PROPRIO_VER']);
      expect(await statusDe(agendaPropria.day(semProfissional.userId, est.tenantId, { date: hojeLocal() } as never))).toBe(403);
      expect(await areasDe(est, semProfissional)).not.toContain('AGENDA_PROPRIA_VER');
      const gerenteComProf = await individual(est, 'rec-prof', 'GERENTE', ['ATENDIMENTO_PROPRIO_VER'], { profissional: true });
      expect(await agendaPropria.day(gerenteComProf.userId, est.tenantId, { date: hojeLocal() } as never)).toBeTruthy();
      const naoConfirmado = await individual(est, 'nao-conf', 'PROFISSIONAL', ['ATENDIMENTO_PROPRIO_VER'], { confirmado: false });
      expect(await statusDe(agendaPropria.day(naoConfirmado.userId, est.tenantId, { date: hojeLocal() } as never))).toBe(403);
      expect(await areasDe(est, naoConfirmado)).toEqual([]);
    });
  });

  describe('Serviços pela concessão, sem o teto do papel', () => {
    it('PROFISSIONAL INDIVIDUAL com SERVICOS_VISUALIZAR lista; sem ela, 403', async () => {
      const com = await individual(est, 'serv-com', 'PROFISSIONAL', ['SERVICOS_VISUALIZAR']);
      expect(Array.isArray(await servicos.list(com.userId, est.tenantId))).toBe(true);
      const sem = await individual(est, 'serv-sem', 'PROFISSIONAL', ['ATENDIMENTO_PROPRIO_VER']);
      expect(await statusDe(servicos.list(sem.userId, est.tenantId))).toBe(403);
    });
  });

  describe('isolamento e Equipe', () => {
    it('com todas as concessões num estabelecimento, o outro devolve 404', async () => {
      const tudo = await individual(est, 'tudo', 'GERENTE', [
        'ESTOQUE_VISUALIZAR',
        'ESTOQUE_MOVIMENTAR',
        'VENDAS_REGISTRAR',
        'VENDAS_RECEBER',
        'VENDAS_RECEBER_OUTRAS',
        'VENDAS_VISUALIZAR',
        'SERVICOS_VISUALIZAR',
      ]);
      expect(await statusDe(v.produtos.list(tudo.userId, vizinha.tenantId, { status: 'ALL' } as never))).toBe(404);
      expect(await statusDe(v.vendas.list(tudo.userId, vizinha.tenantId, { scope: 'all' } as never))).toBe(404);
      expect(await statusDe(servicos.list(tudo.userId, vizinha.tenantId))).toBe(404);
      const daVizinha = (await v.vender(vizinha, vizinha.dono, [await v.item(await v.produto(vizinha, 'Cera', 10_000), 1_000)])).sale;
      expect(await statusDe(v.recebimentos.record(tudo.userId, vizinha.tenantId, daVizinha.id, recebimento()))).toBe(404);
      expect(await statusDe(v.recebimentos.record(tudo.userId, est.tenantId, daVizinha.id, recebimento()))).toBe(404);
    });

    it('a tela atual de Equipe não altera um vínculo INDIVIDUAL (409 PERMISSOES_NO_MODELO_NOVO), e nada muda no banco', async () => {
      const alvo = await individual(est, 'alvo-equipe', 'PROFISSIONAL', ['ATENDIMENTO_PROPRIO_VER', 'SERVICOS_VISUALIZAR']);
      const antes = await v.q(`SELECT permission::text, mode::text FROM membership_permission_overrides WHERE membership_id = $1 ORDER BY 1, 2`, [
        alvo.membershipId,
      ]);
      expect(
        await codigoDe(
          equipe.setPermissions(est.dono.userId, est.dono.sessionId, est.tenantId, alvo.membershipId, { expectedGranted: [], granted: [] } as never),
        ),
      ).toBe('PERMISSOES_NO_MODELO_NOVO');
      expect(
        await codigoDe(
          equipe.changeAccess(est.dono.userId, est.dono.sessionId, est.tenantId, alvo.membershipId, {
            expected: { role: 'PROFISSIONAL', professionalId: alvo.professionalId, granted: [] },
            role: 'RECEPCIONISTA',
            professionalId: null,
            granted: [],
          } as never),
        ),
      ).toBe('PERMISSOES_NO_MODELO_NOVO');
      const [linha] = await v.q<{ role: string; access_model: string }>(`SELECT role::text, access_model FROM memberships WHERE id = $1`, [
        alvo.membershipId,
      ]);
      expect(linha).toEqual({ role: 'PROFISSIONAL', access_model: 'INDIVIDUAL' });
      expect(
        await v.q(`SELECT permission::text, mode::text FROM membership_permission_overrides WHERE membership_id = $1 ORDER BY 1, 2`, [alvo.membershipId]),
      ).toEqual(antes);
    });

    it('a visão de Equipe mostra as concessões que valem no INDIVIDUAL (agenda própria incluída)', async () => {
      const visto = await individual(est, 'visto', 'RECEPCIONISTA', ['ATENDIMENTO_PROPRIO_VER', 'ESTOQUE_VISUALIZAR', 'ESTOQUE_CONFERIR', 'ESTOQUE_GERENCIAR']);
      const visao = await equipe.overview(est.dono.userId, est.tenantId);
      const linha = visao.accesses.find((a) => a.membershipId === visto.membershipId)!;
      expect([...linha.grantedPermissions].sort()).toEqual(['ATENDIMENTO_PROPRIO_VER', 'ESTOQUE_CONFERIR', 'ESTOQUE_VISUALIZAR']);
    });
  });
});
