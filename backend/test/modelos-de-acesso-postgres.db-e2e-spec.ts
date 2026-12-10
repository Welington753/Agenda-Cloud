// Modelos de acesso (docs/plans/modelos-de-acesso.md) pelos serviços reais,
// contra PostgreSQL descartável com dados fictícios: a visão da Equipe manda
// os modelos conforme o controle de caixa; o servidor aceita cada sugestão
// como ela é aplicada pela tela e grava só as permissões (nenhum modelo
// guardado); a edição devolve exatamente o que está salvo; o modelo não
// concede o que o dono não pode liberar; e outro estabelecimento não vê nem
// edita nada.
//
// O banco é dividido com os outros specs: no fim, os vínculos criados aqui
// voltam a LEGADO sem ajustes e deixam de ser GERENTE (o levantamento de
// `pilot-team-manager-check` lista só os primeiros estabelecimentos com
// gerente ativo).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DataSource } from 'typeorm';
import { sessionAreas } from '../src/auth/session-areas.js';
import { EstablishmentRole } from '../src/entities/enums/establishment-role.enum.js';
import { IndividualAccessService } from '../src/team/individual-access.service.js';
import { TeamService } from '../src/team/team.service.js';
import { individualAccessChangeSchema, individualAccountSchema } from '../src/team/team.dto.js';
import { abrirBanco, codigoDe, novaChave, novoId, statusDe, urlDoBancoDescartavel, type Estabelecimento } from './support/estoque.js';
import { apoioDeVendas } from './support/vendas.js';

const url = urlDoBancoDescartavel();
const SENHA = 'senha-ficticia-do-modelo-1';
const PROPRIA_AGENDA = [
  'ATENDIMENTO_PROPRIO_VER',
  'ATENDIMENTO_PROPRIO_INICIAR',
  'ATENDIMENTO_PROPRIO_CONCLUIR',
  'ATENDIMENTO_PROPRIO_FALTA',
  'COMISSOES_PROPRIAS_VISUALIZAR',
];

describe.skipIf(!url)('Modelos de acesso: sugestões aceitas pelo servidor, gravação só das permissões', () => {
  let db: DataSource;
  let v: ReturnType<typeof apoioDeVendas>;
  let individual: IndividualAccessService;
  let equipe: TeamService;
  let est: Estabelecimento;
  let vizinha: Estabelecimento;
  let marca: string;
  const nossos: string[] = [];

  type Visao = Awaited<ReturnType<TeamService['overview']>>;
  const visao = (e: Estabelecimento): Promise<Visao> => equipe.overview(e.dono.userId, e.tenantId);
  const modeloDe = async (e: Estabelecimento, key: string) => (await visao(e)).accessTemplates.find((m) => m.key === key)!;

  async function criar(e: Estabelecimento, username: string, granted: readonly string[], approval: readonly string[], professionalId: string | null = null) {
    const r = await individual.create(
      e.dono.userId,
      e.dono.sessionId,
      e.tenantId,
      individualAccountSchema.parse({
        requestKey: novaChave(),
        name: 'Pessoa Fictícia',
        username,
        password: SENHA,
        jobTitle: null,
        professionalId,
        granted,
        approval,
      }),
    );
    nossos.push(r.membershipId);
    return r;
  }
  const linhas = async (membershipId: string) =>
    (
      await v.q<{ l: string }>(
        `SELECT permission::text || ':' || mode::text AS l FROM membership_permission_overrides WHERE membership_id = $1`,
        [membershipId],
      )
    )
      .map((r) => r.l)
      // Ordem por código, independente da ordenação do banco.
      .sort();
  const acesso = async (e: Estabelecimento, membershipId: string) => (await visao(e)).accesses.find((a) => a.membershipId === membershipId)!;
  async function profissional(e: Estabelecimento, nome: string) {
    const id = novoId();
    await v.q(`INSERT INTO professionals (id, tenant_id, name, avatar_initials, avatar_color) VALUES ($1, $2, $3, 'PX', '#000000')`, [
      id,
      e.tenantId,
      `Profissional ${nome}`,
    ]);
    return id;
  }
  const ligarCaixa = (e: Estabelecimento) =>
    v.q(`UPDATE tenants SET cash_control_enabled_at = now(), cash_control_enabled_by_user_id = $2, cash_control_request_key = $3 WHERE id = $1`, [
      e.tenantId,
      e.dono.userId,
      novaChave(),
    ]);
  const areasDeAutorizacao = async (e: Estabelecimento, membershipId: string) =>
    (await sessionAreas(db.manager, { id: membershipId, tenantId: e.tenantId, role: EstablishmentRole.GERENTE, professionalId: null }))
      .filter((a) => a.endsWith('_COM_AUTORIZACAO'))
      .sort();

  beforeAll(async () => {
    db = await abrirBanco(url!);
    marca = `modelo${novoId().slice(0, 6)}`;
    v = apoioDeVendas(db, marca);
    individual = new IndividualAccessService(db);
    equipe = new TeamService(db);
    est = await v.loja('loja');
    vizinha = await v.loja('vizinha');
  }, 120_000);

  afterAll(async () => {
    if (v && nossos.length) {
      await v.q(`DELETE FROM membership_permission_overrides WHERE membership_id = ANY($1::varchar[])`, [nossos]);
      await v.q(`UPDATE memberships SET access_model = 'LEGADO', role = 'RECEPCIONISTA', job_title = NULL, status = 'SUSPENDED' WHERE id = ANY($1::varchar[])`, [
        nossos,
      ]);
    }
    await v?.dados.limparGerentes();
    await db?.destroy();
  });

  it('sem o controle de caixa: três modelos, sem itens do caixa, e tudo o que sugerem está no catálogo', async () => {
    const { accessTemplates, individualCatalog } = await visao(est);
    expect(accessTemplates.map((m) => [m.key, m.label])).toEqual([
      ['GERENTE', 'Gerente'],
      ['PROFISSIONAL', 'Profissional'],
      ['RECEPCIONISTA', 'Recepcionista'],
    ]);
    const noCatalogo = new Set(individualCatalog.map((c) => c.permission));
    for (const m of accessTemplates) {
      expect([...m.granted, ...m.approval].filter((p) => !noCatalogo.has(p))).toEqual([]);
      expect([...m.granted, ...m.approval].filter((p) => p.startsWith('CAIXA_'))).toEqual([]);
    }
    expect(accessTemplates.find((m) => m.key === 'GERENTE')!.omitted).toHaveLength(1);
    expect(accessTemplates.find((m) => m.key === 'PROFISSIONAL')!.omitted).toEqual([]);
  });

  it('com o controle de caixa: cada sugestão é aceita como está e grava exatamente as permissões', async () => {
    await ligarCaixa(est);
    const { accessTemplates, individualCatalog } = await visao(est);
    // Este dono pode liberar tudo o que os modelos sugerem.
    const disponivel = new Map(individualCatalog.map((c) => [c.permission, c.grantable]));
    for (const m of accessTemplates) {
      expect([...m.granted, ...m.approval].filter((p) => disponivel.get(p) !== true)).toEqual([]);
      expect(m.omitted).toEqual([]);
    }

    const recepcao = await modeloDe(est, 'RECEPCIONISTA');
    const rita = await criar(est, `${marca}.rita`, recepcao.granted, recepcao.approval);
    expect(await linhas(rita.membershipId)).toEqual([
      'AGENDAMENTO_CANCELAR:GRANTED',
      'AGENDAMENTO_CRIAR:GRANTED',
      'AGENDAMENTO_EDITAR:GRANTED',
      'AGENDA_GERENCIAR:GRANTED',
      'AGENDA_VISUALIZAR:GRANTED',
      'CAIXA_ABRIR:GRANTED',
      'CAIXA_ENTRADA:GRANTED',
      'CAIXA_FECHAR:GRANTED',
      'CAIXA_SANGRIA:APPROVAL',
      'CONSUMIDORES_GERENCIAR:GRANTED',
      'CONSUMIDORES_VISUALIZAR:GRANTED',
      'ESTOQUE_VISUALIZAR:GRANTED',
      'PROFISSIONAIS_VISUALIZAR:GRANTED',
      'RECEBIMENTOS_ESTORNAR:APPROVAL',
      'RECEBIMENTOS_REGISTRAR:GRANTED',
      'RECEBIMENTOS_VISUALIZAR:GRANTED',
      'SERVICOS_VISUALIZAR:GRANTED',
      'SOLICITACOES_TRATAR:GRANTED',
      'SOLICITACOES_VISUALIZAR:GRANTED',
      'VENDAS_ALTERAR_PRECO:APPROVAL',
      'VENDAS_CANCELAR:APPROVAL',
      'VENDAS_ESPERA_OUTRAS:GRANTED',
      'VENDAS_RECEBER:GRANTED',
      'VENDAS_RECEBER_OUTRAS:GRANTED',
      'VENDAS_REGISTRAR:GRANTED',
    ]);
    expect(await areasDeAutorizacao(est, rita.membershipId)).toEqual([
      'CAIXA_SANGRIA_COM_AUTORIZACAO',
      'RECEBIMENTOS_ESTORNAR_COM_AUTORIZACAO',
      'VENDAS_ALTERAR_PRECO_COM_AUTORIZACAO',
      'VENDAS_CANCELAR_COM_AUTORIZACAO',
    ]);

    const profissionalDoPaulo = await profissional(est, 'Paulo');
    const prof = await modeloDe(est, 'PROFISSIONAL');
    const paulo = await criar(est, `${marca}.paulo`, prof.granted, prof.approval, profissionalDoPaulo);
    expect(await linhas(paulo.membershipId)).toEqual([
      'ATENDIMENTO_PROPRIO_CONCLUIR:GRANTED',
      'ATENDIMENTO_PROPRIO_FALTA:GRANTED',
      'ATENDIMENTO_PROPRIO_INICIAR:GRANTED',
      'ATENDIMENTO_PROPRIO_VER:GRANTED',
      'COMISSOES_PROPRIAS_VISUALIZAR:GRANTED',
      'VENDAS_CANCELAR:APPROVAL',
      'VENDAS_REGISTRAR:GRANTED',
    ]);

    // Gerente sem profissional ligado: a tela deixa a própria agenda de fora.
    const gerente = await modeloDe(est, 'GERENTE');
    const semAgenda = gerente.granted.filter((p) => !PROPRIA_AGENDA.includes(p));
    const gil = await criar(est, `${marca}.gil`, semAgenda, gerente.approval);
    const doGil = await linhas(gil.membershipId);
    expect(doGil.filter((l) => l.endsWith(':APPROVAL'))).toEqual([]);
    expect(doGil.filter((l) => l.includes('_AUTORIZAR'))).toEqual([
      'CAIXA_SANGRIA_AUTORIZAR:GRANTED',
      'RECEBIMENTOS_ESTORNAR_AUTORIZAR:GRANTED',
      'VENDAS_ALTERAR_PRECO_AUTORIZAR:GRANTED',
      'VENDAS_CANCELAR_AUTORIZAR:GRANTED',
      'VENDAS_ESTORNAR_RECEBIMENTO_AUTORIZAR:GRANTED',
    ]);
    expect(doGil).not.toContain('COMISSOES_GERENCIAR:GRANTED');
    // As quatro operações de estoque gravam também o código anterior.
    expect(doGil).toContain('ESTOQUE_GERENCIAR:GRANTED');
    expect(await areasDeAutorizacao(est, gil.membershipId)).toEqual([]);
  });

  it('o modelo não é guardado: nenhuma coluna de modelo no vínculo e a gravação é de permissões', async () => {
    const colunas = await v.q<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns WHERE table_name = 'memberships' AND (column_name LIKE '%template%' OR column_name LIKE '%modelo%')`,
    );
    expect(colunas).toEqual([]);
    const [{ papeis }] = await v.q<{ papeis: string[] }>(
      `SELECT array_agg(DISTINCT role::text) AS papeis FROM memberships WHERE id = ANY($1::varchar[])`,
      [nossos],
    );
    // O papel interno é sempre GERENTE, qualquer que seja o modelo escolhido.
    expect(papeis).toEqual(['GERENTE']);
  });

  it('a edição devolve exatamente o salvo; ajustar e trocar o cargo não reaplicam modelo', async () => {
    const recepcao = await modeloDe(est, 'RECEPCIONISTA');
    const rita = (await visao(est)).accesses.find((a) => a.user.username === `${marca}.rita`)!;
    expect(rita.individualAccess).toEqual(recepcao.granted);
    expect(rita.individualApproval).toEqual(recepcao.approval);

    // O dono personaliza: tira cadastrar clientes e passa a sangria a direto.
    const granted = [...recepcao.granted.filter((p) => p !== 'CONSUMIDORES_GERENCIAR'), 'CAIXA_SANGRIA'];
    const approval = recepcao.approval.filter((a) => a !== 'CAIXA_SANGRIA');
    await individual.update(
      est.dono.userId,
      est.dono.sessionId,
      est.tenantId,
      rita.membershipId,
      individualAccessChangeSchema.parse({ expectedVersion: rita.accessVersion, jobTitle: 'Caixa', professionalId: null, granted, approval }),
    );
    const depois = await acesso(est, rita.membershipId);
    expect(depois.individualAccess).not.toContain('CONSUMIDORES_GERENCIAR');
    expect(depois.individualAccess).toContain('CAIXA_SANGRIA');
    expect(depois.individualApproval).toEqual(['VENDAS_ALTERAR_PRECO', 'VENDAS_CANCELAR', 'RECEBIMENTOS_ESTORNAR']);
    const salvas = await linhas(rita.membershipId);

    // Só o cargo: nenhuma permissão muda.
    await individual.update(
      est.dono.userId,
      est.dono.sessionId,
      est.tenantId,
      rita.membershipId,
      individualAccessChangeSchema.parse({
        expectedVersion: depois.accessVersion,
        jobTitle: 'Gerente',
        professionalId: null,
        granted: depois.individualAccess,
        approval: depois.individualApproval,
      }),
    );
    expect(await linhas(rita.membershipId)).toEqual(salvas);
    expect((await acesso(est, rita.membershipId)).jobTitle).toBe('Gerente');
  });

  it('o modelo não concede o que o dono não pode liberar nem o que exige profissional', async () => {
    const gerente = await modeloDe(est, 'GERENTE');
    expect(await codigoDe(criar(est, `${marca}.sem-prof`, gerente.granted, []))).toBe('PERMISSAO_NAO_SE_APLICA');
    // Sem o adicional Vendas, a sugestão da Recepcionista tal como veio é recusada.
    const recepcao = await modeloDe(vizinha, 'RECEPCIONISTA');
    await v.desligarVendas(vizinha.tenantId);
    try {
      expect(await codigoDe(criar(vizinha, `${marca}.sem-vendas`, recepcao.granted, recepcao.approval))).toBe('RECURSO_NAO_CONTRATADO');
      const catalogo = (await visao(vizinha)).individualCatalog;
      expect(catalogo.filter((c) => c.permission.startsWith('VENDAS_') && c.grantable)).toEqual([]);
    } finally {
      await v.ligarVendas(vizinha.tenantId);
    }
  });

  it('isolamento: outro estabelecimento não vê nem edita os acessos criados com modelo', async () => {
    const rita = await acesso(est, (await visao(est)).accesses.find((a) => a.user.username === `${marca}.rita`)!.membershipId);
    expect((await visao(vizinha)).accesses.map((a) => a.membershipId)).not.toContain(rita.membershipId);
    const tentativa = individual.update(
      vizinha.dono.userId,
      vizinha.dono.sessionId,
      vizinha.tenantId,
      rita.membershipId,
      individualAccessChangeSchema.parse({
        expectedVersion: rita.accessVersion,
        jobTitle: null,
        professionalId: null,
        granted: ['VENDAS_REGISTRAR'],
        approval: [],
      }),
    );
    expect(await statusDe(tentativa)).toBe(404);
    // Com o tenant de cá e o dono de lá, também 404 (sem vínculo, nunca 403).
    expect(await statusDe(equipe.overview(vizinha.dono.userId, est.tenantId))).toBe(404);
    expect(await linhas(rita.membershipId)).toContain('VENDAS_REGISTRAR:GRANTED');
    expect((await acesso(est, rita.membershipId)).accessVersion).toBe(rita.accessVersion);
  });
});
