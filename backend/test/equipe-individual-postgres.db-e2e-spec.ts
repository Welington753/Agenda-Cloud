// "Equipe e acessos" do dono com permissões individuais
// (docs/plans/permissoes-individuais.md, etapa 3, bloco 3): criação, edição,
// retirada, conversão e as travas, pelos serviços de verdade contra
// PostgreSQL descartável com dados fictícios. Os esperados são listas
// literais escritas a partir do plano, nunca recalculadas pelo código.
//
// O banco é dividido com os outros specs: no fim, os vínculos criados aqui
// voltam a LEGADO sem ajustes e deixam de ser GERENTE (o levantamento de
// `pilot-team-manager-check` lista só os primeiros estabelecimentos com
// gerente ativo).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DataSource } from 'typeorm';
import { AuthService } from '../src/auth/auth.service.js';
import { loginSchema } from '../src/auth/login.dto.js';
import { sessionAreas } from '../src/auth/session-areas.js';
import { EstablishmentRole } from '../src/entities/enums/establishment-role.enum.js';
import { IndividualAccessService } from '../src/team/individual-access.service.js';
import { TeamService } from '../src/team/team.service.js';
import {
  individualAccessChangeSchema,
  individualAccountSchema,
  individualConversionSchema,
  type IndividualAccountDto,
} from '../src/team/team.dto.js';
import { abrirBanco, codigoDe, novaChave, novoId, statusDe, urlDoBancoDescartavel, type Estabelecimento, type Pessoa } from './support/estoque.js';
import { apoioDeVendas } from './support/vendas.js';

const url = urlDoBancoDescartavel();
const SENHA = 'senha-ficticia-da-ana-1';

describe.skipIf(!url)('Equipe e acessos do dono: permissões individuais pelos serviços reais', () => {
  let db: DataSource;
  let v: ReturnType<typeof apoioDeVendas>;
  let individual: IndividualAccessService;
  let equipe: TeamService;
  let auth: AuthService;
  let est: Estabelecimento;
  let vizinha: Estabelecimento;
  let produto: string;
  let marca: string;
  const nossos: string[] = [];

  type Visao = Awaited<ReturnType<TeamService['overview']>>;
  type Acesso = Visao['accesses'][number];

  async function criar(e: Estabelecimento, extra: Partial<IndividualAccountDto> & { username: string }) {
    const r = await individual.create(e.dono.userId, e.dono.sessionId, e.tenantId, {
      requestKey: novaChave(),
      name: 'Ana Fictícia',
      password: SENHA,
      jobTitle: 'Recepcionista',
      professionalId: null,
      granted: [],
      ...extra,
    });
    nossos.push(r.membershipId);
    return r;
  }
  const login = (username: string) =>
    auth.login(loginSchema.parse({ login: username, password: SENHA }), { now: new Date(), userAgent: 'teste', ipAddress: '127.0.0.1' });
  const acesso = async (e: Estabelecimento, membershipId: string): Promise<Acesso> =>
    (await equipe.overview(e.dono.userId, e.tenantId)).accesses.find((a) => a.membershipId === membershipId)!;
  const linhas = async (membershipId: string) =>
    (
      await v.q<{ permission: string; mode: string }>(
        `SELECT permission::text AS permission, mode::text AS mode FROM membership_permission_overrides
          WHERE membership_id = $1 ORDER BY permission::text`,
        [membershipId],
      )
    ).map((l) => `${l.permission}:${l.mode}`);
  const vinculo = async (membershipId: string) =>
    (
      await v.q<{ role: string; access_model: string; job_title: string | null; professional_id: string | null; confirmado: boolean }>(
        `SELECT role::text AS role, access_model, job_title, professional_id, permissions_confirmed_at IS NOT NULL AS confirmado
           FROM memberships WHERE id = $1`,
        [membershipId],
      )
    )[0];
  const areas = async (e: Estabelecimento, membershipId: string) => {
    const l = await vinculo(membershipId);
    return (
      await sessionAreas(db.manager, { id: membershipId, tenantId: e.tenantId, role: l.role as EstablishmentRole, professionalId: l.professional_id })
    ).sort();
  };
  const pessoa = async (membershipId: string): Promise<Pessoa> => {
    const [l] = await v.q<{ user_id: string }>(`SELECT user_id FROM memberships WHERE id = $1`, [membershipId]);
    return { userId: l.user_id, sessionId: '', membershipId };
  };
  const editar = async (e: Estabelecimento, membershipId: string, mudanca: { jobTitle?: string | null; professionalId?: string | null; granted?: string[] }) => {
    const a = await acesso(e, membershipId);
    return individual.update(e.dono.userId, e.dono.sessionId, e.tenantId, membershipId, {
      expectedVersion: a.accessVersion,
      jobTitle: mudanca.jobTitle === undefined ? a.jobTitle : mudanca.jobTitle,
      professionalId: mudanca.professionalId === undefined ? (a.professional?.id ?? null) : mudanca.professionalId,
      granted: (mudanca.granted ?? a.individualAccess) as never,
    });
  };
  async function profissional(e: Estabelecimento, nome: string) {
    const id = novoId();
    await v.q(`INSERT INTO professionals (id, tenant_id, name, avatar_initials, avatar_color) VALUES ($1, $2, $3, 'PX', '#000000')`, [
      id,
      e.tenantId,
      `Profissional ${nome}`,
    ]);
    return id;
  }
  const venderComo = async (p: Pessoa) => (await v.vender(est, p, [await v.item(produto, 1_000)])).sale;

  beforeAll(async () => {
    db = await abrirBanco(url!);
    marca = `eqind${novoId().slice(0, 6)}`;
    v = apoioDeVendas(db, marca);
    individual = new IndividualAccessService(db);
    equipe = new TeamService(db);
    auth = new AuthService(db);
    est = await v.loja('loja');
    vizinha = await v.loja('vizinha');
    produto = await v.produto(est, 'Pomada', 500_000, { preco: 2_000 });
  }, 120_000);

  afterAll(async () => {
    if (v && nossos.length) {
      await v.q(`DELETE FROM membership_permission_overrides WHERE membership_id = ANY($1::varchar[])`, [nossos]);
      await v.q(`UPDATE memberships SET access_model = 'LEGADO', role = 'RECEPCIONISTA', job_title = NULL WHERE id = ANY($1::varchar[])`, [nossos]);
    }
    await v?.dados.limparGerentes();
    await db?.destroy();
  });

  it('o dono cria Ana, cargo Recepcionista: vínculo individual, linhas exatas e histórico sem senha', async () => {
    const ana = await criar(est, {
      username: `${marca}.ana`,
      granted: ['CONSUMIDORES_VISUALIZAR', 'VENDAS_REGISTRAR', 'VENDAS_RECEBER'],
    });
    expect(ana).toMatchObject({ created: true, username: `${marca}.ana` });
    expect(await vinculo(ana.membershipId)).toEqual({
      role: 'GERENTE',
      access_model: 'INDIVIDUAL',
      job_title: 'Recepcionista',
      professional_id: null,
      confirmado: true,
    });
    expect(await linhas(ana.membershipId)).toEqual(['CONSUMIDORES_VISUALIZAR:GRANTED', 'VENDAS_RECEBER:GRANTED', 'VENDAS_REGISTRAR:GRANTED']);
    const [historico] = await v.q<{ action: string; new_data: Record<string, unknown> }>(
      `SELECT action::text AS action, new_data FROM audit_logs WHERE target_user_id = $1 ORDER BY occurred_at DESC LIMIT 1`,
      [ana.userId],
    );
    expect(historico.action).toBe('STAFF_ACCESS_CREATED');
    expect(historico.new_data).toMatchObject({
      accessModel: 'INDIVIDUAL',
      jobTitle: 'Recepcionista',
      granted: ['CONSUMIDORES_VISUALIZAR', 'VENDAS_REGISTRAR', 'VENDAS_RECEBER'],
      mustChangePassword: false,
    });
    expect(JSON.stringify(historico)).not.toContain(SENHA);
    const a = await acesso(est, ana.membershipId);
    expect(a).toMatchObject({ accessModel: 'INDIVIDUAL', jobTitle: 'Recepcionista', role: 'GERENTE', situation: 'ACTIVE' });
    expect(a.individualAccess).toEqual(['CONSUMIDORES_VISUALIZAR', 'VENDAS_REGISTRAR', 'VENDAS_RECEBER']);
  });

  it('Ana entra com o login e a senha e faz só o que foi concedido; o resto a API recusa', async () => {
    const ana = await criar(est, {
      username: `${marca}.ana2`,
      granted: ['CONSUMIDORES_VISUALIZAR', 'VENDAS_REGISTRAR', 'VENDAS_RECEBER'],
    });
    const entrada = await login(`${marca}.ana2`);
    expect(entrada.token).toBeTruthy();
    expect(await areas(est, ana.membershipId)).toEqual(['CLIENTES_VER', 'VENDAS_HISTORICO', 'VENDAS_NOVA', 'VENDAS_RECEBER']);
    const p = await pessoa(ana.membershipId);
    // Permitido: consultar clientes, vender e receber a própria venda.
    expect((await v.clientes.listPage(p.userId, est.tenantId, { limit: 20 } as never)).consumers).toBeInstanceOf(Array);
    const venda = await venderComo(p);
    const recebido = await v.recebimentos.record(p.userId, est.tenantId, venda.id, {
      requestKey: novaChave(),
      method: 'PIX',
      receivedOn: v.hoje(),
      notes: null,
    } as never);
    expect(recebido).toBeTruthy();
    // Recusado: consulta geral de vendas, estoque, equipe e criar acesso.
    expect(await statusDe(v.vendas.list(p.userId, est.tenantId, { scope: 'all' } as never))).toBe(403);
    expect(await statusDe(v.produtos.get(p.userId, est.tenantId, produto))).toBe(403);
    expect(await statusDe(equipe.overview(p.userId, est.tenantId))).toBe(403);
    // Com a senha dela confirmada agora: a recusa é por não ser o dono.
    const [{ id: sessaoDaAna }] = await v.q<{ id: string }>(
      `UPDATE sessions SET reauthenticated_at = now() WHERE user_id = $1 RETURNING id`,
      [p.userId],
    );
    expect(
      await statusDe(
        individual.create(p.userId, sessaoDaAna, est.tenantId, {
          requestKey: novaChave(),
          name: 'Outra',
          username: `${marca}.outra`,
          password: SENHA,
          jobTitle: null,
          professionalId: null,
          granted: [],
        }),
      ),
    ).toBe(403);
  });

  it('retirar uma permissão vale na próxima requisição da sessão já aberta', async () => {
    const ana = await criar(est, { username: `${marca}.ana3`, granted: ['CONSUMIDORES_VISUALIZAR', 'VENDAS_REGISTRAR'] });
    const entrada = await login(`${marca}.ana3`);
    const p = await pessoa(ana.membershipId);
    expect((await v.clientes.listPage(p.userId, est.tenantId, { limit: 20 } as never)).consumers).toBeInstanceOf(Array);
    await editar(est, ana.membershipId, { granted: ['VENDAS_REGISTRAR'] });
    // A mesma sessão continua válida, mas a autorização relê o vínculo.
    const [sessao] = await v.q<{ revoked_at: Date | null }>(`SELECT revoked_at FROM sessions WHERE user_id = $1`, [p.userId]);
    expect(sessao.revoked_at).toBeNull();
    expect(entrada.token).toBeTruthy();
    expect(await statusDe(v.clientes.listPage(p.userId, est.tenantId, { limit: 20 } as never))).toBe(403);
    expect(await areas(est, ana.membershipId)).toEqual(['VENDAS_HISTORICO', 'VENDAS_NOVA']);
    expect(await linhas(ana.membershipId)).toEqual(['VENDAS_REGISTRAR:GRANTED']);
    const [historico] = await v.q<{ previous_data: Record<string, unknown>; new_data: Record<string, unknown> }>(
      `SELECT previous_data, new_data FROM audit_logs WHERE target_user_id = $1 AND action = 'USER_PERMISSION_CHANGED' ORDER BY occurred_at DESC LIMIT 1`,
      [p.userId],
    );
    expect(historico.previous_data).toMatchObject({ granted: ['CONSUMIDORES_VISUALIZAR', 'VENDAS_REGISTRAR'] });
    expect(historico.new_data).toMatchObject({ granted: ['VENDAS_REGISTRAR'], removed: ['CONSUMIDORES_VISUALIZAR'], added: [] });
  });

  it('trocar só o cargo não muda nenhuma permissão; o cargo e o papel interno não concedem nada', async () => {
    const ana = await criar(est, { username: `${marca}.ana4`, granted: ['VENDAS_REGISTRAR'] });
    const antes = { linhas: await linhas(ana.membershipId), areas: await areas(est, ana.membershipId) };
    await editar(est, ana.membershipId, { jobTitle: 'Gerente geral' });
    expect((await vinculo(ana.membershipId)).job_title).toBe('Gerente geral');
    expect(await linhas(ana.membershipId)).toEqual(antes.linhas);
    expect(await areas(est, ana.membershipId)).toEqual(antes.areas);
    // Papel interno GERENTE e cargo "Gerente", sem nenhuma concessão: nada.
    const vazia = await criar(est, { username: `${marca}.vazia`, jobTitle: 'Gerente', granted: [] });
    expect((await vinculo(vazia.membershipId)).role).toBe('GERENTE');
    expect(await areas(est, vazia.membershipId)).toEqual([]);
    expect(await statusDe(v.clientes.listPage((await pessoa(vazia.membershipId)).userId, est.tenantId, {} as never))).toBe(403);
  });

  it('versão esperada: a edição de uma tela desatualizada recebe 409 e não grava', async () => {
    const ana = await criar(est, { username: `${marca}.ana5`, granted: ['VENDAS_REGISTRAR'] });
    const lida = await acesso(est, ana.membershipId);
    await editar(est, ana.membershipId, { granted: ['VENDAS_REGISTRAR', 'VENDAS_RECEBER'] });
    expect(
      await codigoDe(
        individual.update(est.dono.userId, est.dono.sessionId, est.tenantId, ana.membershipId, {
          expectedVersion: lida.accessVersion,
          jobTitle: lida.jobTitle,
          professionalId: null,
          granted: [],
        }),
      ),
    ).toBe('ALTERADO_POR_OUTRA_TELA');
    expect(await linhas(ana.membershipId)).toEqual(['VENDAS_RECEBER:GRANTED', 'VENDAS_REGISTRAR:GRANTED']);
  });

  it('"Liberar todas as disponíveis" grava o conjunto do servidor; desmarcar depois retira (e a sincronia de estoque acompanha)', async () => {
    const visao = await equipe.overview(est.dono.userId, est.tenantId);
    const disponiveis = visao.individualCatalog.filter((c) => c.grantable && !c.needsProfessional).map((c) => c.permission);
    expect(disponiveis).toEqual([
      'AGENDA_VISUALIZAR',
      'AGENDA_GERENCIAR',
      'AGENDAMENTO_CRIAR',
      'AGENDAMENTO_EDITAR',
      'AGENDAMENTO_CANCELAR',
      'SOLICITACOES_VISUALIZAR',
      'SOLICITACOES_TRATAR',
      'CONSUMIDORES_VISUALIZAR',
      'CONSUMIDORES_GERENCIAR',
      'SERVICOS_VISUALIZAR',
      'SERVICOS_GERENCIAR',
      'PROFISSIONAIS_VISUALIZAR',
      'PROFISSIONAIS_GERENCIAR',
      'RECEBIMENTOS_VISUALIZAR',
      'RECEBIMENTOS_REGISTRAR',
      'RECEBIMENTOS_ESTORNAR',
      // Comissões de todos (delegacoes-administrativas.md, etapa A).
      'COMISSOES_VISUALIZAR',
      'COMISSOES_GERENCIAR',
      // Visão geral (etapa B do mesmo plano).
      'DASHBOARD_VISUALIZAR',
      'ESTOQUE_VISUALIZAR',
      'ESTOQUE_PRODUTOS',
      'ESTOQUE_MOVIMENTAR',
      'ESTOQUE_ESTORNAR',
      'ESTOQUE_CONFERIR',
      'VENDAS_REGISTRAR',
      // Venda digitada (pdv-balcao.md, seção 3.3): o dono a tem, então a concede.
      'VENDAS_DIGITAR',
      // Venda em espera (pdv-balcao.md, seção 3.4): retomar as de outras pessoas.
      'VENDAS_ESPERA_OUTRAS',
      'VENDAS_RECEBER',
      'VENDAS_RECEBER_OUTRAS',
      'VENDAS_ALTERAR_PRECO',
      'VENDAS_VISUALIZAR',
      'VENDAS_CANCELAR',
      'VENDAS_ESTORNAR_RECEBIMENTO',
      // Etapa 4: autorizar pedidos de outra pessoa.
      'VENDAS_ALTERAR_PRECO_AUTORIZAR',
      'VENDAS_CANCELAR_AUTORIZAR',
      'VENDAS_ESTORNAR_RECEBIMENTO_AUTORIZAR',
      'RECEBIMENTOS_ESTORNAR_AUTORIZAR',
    ]);
    expect(visao.notYetAvailable.map((n) => n.key)).toEqual(['CAIXA', 'EQUIPE', 'ADMINISTRACAO', 'UNIFICAR_CLIENTES']);
    const todas = await criar(est, { username: `${marca}.todas`, granted: disponiveis as never });
    expect(await linhas(todas.membershipId)).toContain('ESTOQUE_GERENCIAR:GRANTED');
    expect(await areas(est, todas.membershipId)).not.toContain('EQUIPE');
    expect(await areas(est, todas.membershipId)).toEqual(expect.arrayContaining(['COMISSOES_VER', 'COMISSOES_CONFIGURAR']));
    await editar(est, todas.membershipId, { granted: disponiveis.filter((p) => p !== 'ESTOQUE_MOVIMENTAR') });
    const depois = await linhas(todas.membershipId);
    expect(depois).not.toContain('ESTOQUE_GERENCIAR:GRANTED');
    expect(depois).not.toContain('ESTOQUE_MOVIMENTAR:GRANTED');
    expect(await statusDe(
      v.movimentos.create((await pessoa(todas.membershipId)).userId, est.tenantId, {
        requestKey: novaChave(),
        productId: produto,
        kind: 'ENTRADA_COMPRA',
        quantityMilli: 1000,
        expectedUnit: 'UN',
        reason: null,
      } as never),
    )).toBe(403);
  });

  it('dependências, adicionais, restrição do dono e códigos fora do catálogo: recusados no servidor, sem gravar nada', async () => {
    const contar = async (u: string) => (await v.q<{ n: number }>(`SELECT count(*)::int AS n FROM users WHERE username = $1`, [u]))[0].n;
    expect(await codigoDe(criar(est, { username: `${marca}.dep`, granted: ['VENDAS_RECEBER_OUTRAS'] }))).toBe('PERMISSOES_INCOMPLETAS');
    expect(await codigoDe(criar(est, { username: `${marca}.dep2`, granted: ['AGENDAMENTO_CRIAR', 'AGENDA_VISUALIZAR'] }))).toBe('PERMISSOES_INCOMPLETAS');
    expect(await codigoDe(criar(est, { username: `${marca}.agenda`, granted: ['ATENDIMENTO_PROPRIO_VER'] }))).toBe('PERMISSAO_NAO_SE_APLICA');
    expect(await contar(`${marca}.dep`)).toBe(0);
    expect(await contar(`${marca}.agenda`)).toBe(0);
    // Adicional não contratado: Vendas desligado no estabelecimento vizinho.
    await v.desligarVendas(vizinha.tenantId);
    try {
      expect(await codigoDe(criar(vizinha, { username: `${marca}.semvendas`, granted: ['VENDAS_REGISTRAR'] }))).toBe('RECURSO_NAO_CONTRATADO');
    } finally {
      await v.ligarVendas(vizinha.tenantId);
    }
    // O dono restrito não concede o que não pode fazer.
    const negada = novoId();
    await v.q(
      `INSERT INTO membership_permission_overrides (id, tenant_id, membership_id, permission, mode) VALUES ($1, $2, $3, 'VENDAS_CANCELAR', 'DENIED')`,
      [negada, est.tenantId, est.dono.membershipId],
    );
    try {
      expect(await codigoDe(criar(est, { username: `${marca}.cancela`, granted: ['VENDAS_CANCELAR'] }))).toBe('PERMISSAO_NAO_DISPONIVEL');
      const item = (await equipe.overview(est.dono.userId, est.tenantId)).individualCatalog.find((c) => c.permission === 'VENDAS_CANCELAR')!;
      expect(item).toMatchObject({ grantable: false, unavailableReason: 'DONO_SEM_PERMISSAO' });
    } finally {
      await v.q(`DELETE FROM membership_permission_overrides WHERE id = $1`, [negada]);
    }
    // O corpo é estrito: só códigos do catálogo, sem papel nem modelo.
    const base = { requestKey: novaChave(), name: 'Xis', username: `${marca}.x`, password: SENHA, jobTitle: null, professionalId: null };
    // O caixa é do catálogo, mas sem o controle de caixa ativo o servidor recusa.
    expect(await codigoDe(criar(est, { username: `${marca}.caixa`, granted: ['CAIXA_ABRIR'] }))).toBe('PERMISSAO_NAO_DISPONIVEL');
    for (const fora of ['ESTOQUE_GERENCIAR', 'EQUIPE_GERENCIAR', 'CONFIGURACOES_GERENCIAR']) {
      expect(individualAccountSchema.safeParse({ ...base, granted: [fora] }).success).toBe(false);
    }
    expect(individualAccountSchema.safeParse({ ...base, granted: [], role: 'DONO' }).success).toBe(false);
    expect(individualAccountSchema.safeParse({ ...base, granted: [], accessModel: 'LEGADO' }).success).toBe(false);
    expect(individualAccountSchema.safeParse({ ...base, granted: ['VENDAS_REGISTRAR', 'VENDAS_REGISTRAR'] }).success).toBe(false);
    expect(individualAccountSchema.safeParse({ ...base, granted: [], jobTitle: 'x'.repeat(41) }).success).toBe(false);
    expect(individualAccountSchema.parse({ ...base, granted: [], jobTitle: '   ' }).jobTitle).toBeNull();
  });

  it('profissional da Agenda: opcional; a própria agenda só com ele, e um profissional só tem um acesso', async () => {
    const prof = await profissional(est, 'Bia');
    const bia = await criar(est, {
      username: `${marca}.bia`,
      name: 'Bia Fictícia',
      jobTitle: 'Cabeleireira',
      professionalId: prof,
      granted: ['ATENDIMENTO_PROPRIO_VER', 'ATENDIMENTO_PROPRIO_INICIAR'],
    });
    expect(await areas(est, bia.membershipId)).toEqual(['AGENDA_PROPRIA_INICIAR', 'AGENDA_PROPRIA_VER']);
    expect(await codigoDe(editar(est, bia.membershipId, { professionalId: null }))).toBe('PERMISSAO_NAO_SE_APLICA');
    expect((await vinculo(bia.membershipId)).professional_id).toBe(prof);
    expect(await codigoDe(criar(est, { username: `${marca}.bia2`, professionalId: prof, granted: [] }))).toBe('PROFISSIONAL_COM_ACESSO');
    await editar(est, bia.membershipId, { professionalId: null, granted: [] });
    expect(await vinculo(bia.membershipId)).toMatchObject({ professional_id: null, job_title: 'Cabeleireira' });
    expect(await linhas(bia.membershipId)).toEqual([]);
  });

  it('senha recente, vagas, login em uso e repetição do formulário continuam valendo', async () => {
    await v.reconfirmarSenha(est.dono, new Date(Date.now() - 60 * 60_000));
    try {
      expect(await statusDe(criar(est, { username: `${marca}.semsenha` }))).toBe(403);
    } finally {
      await v.reconfirmarSenha(est.dono);
    }
    const [{ usados }] = await v.q<{ usados: number }>(
      `SELECT count(*)::int AS usados FROM memberships WHERE tenant_id = $1 AND role <> 'DONO' AND status = 'ACTIVE'`,
      [est.tenantId],
    );
    await v.q(`UPDATE tenants SET team_user_limit = $2 WHERE id = $1`, [est.tenantId, usados]);
    try {
      expect(await codigoDe(criar(est, { username: `${marca}.semvaga` }))).toBe('LIMITE_DO_PLANO');
    } finally {
      await v.q(`UPDATE tenants SET team_user_limit = NULL WHERE id = $1`, [est.tenantId]);
    }
    expect(await codigoDe(criar(est, { username: `${marca}.ana` }))).toBe('USUARIO_EM_USO');
    expect(individualAccountSchema.safeParse({ requestKey: novaChave(), name: 'Fraca', username: `${marca}.fraca`, password: '123', jobTitle: null, professionalId: null, granted: [] }).success).toBe(false);
    const chave = novaChave();
    const corpo = { requestKey: chave, name: 'Repete', username: `${marca}.repete`, password: SENHA, jobTitle: null, professionalId: null, granted: [] };
    const primeira = await individual.create(est.dono.userId, est.dono.sessionId, est.tenantId, corpo);
    nossos.push(primeira.membershipId);
    const segunda = await individual.create(est.dono.userId, est.dono.sessionId, est.tenantId, corpo);
    expect(segunda).toEqual({ ...primeira, created: false });
    expect((await v.q<{ n: number }>(`SELECT count(*)::int AS n FROM users WHERE username = $1`, [`${marca}.repete`]))[0].n).toBe(1);
  });

  it('conversão: mostra o acesso de hoje sem as linhas ignoradas e aplica só o que o dono confirmou', async () => {
    // Recepcionista do modelo anterior com estoque gravado (ignorado pelo papel).
    const leg = await v.dados.vinculo(est, 'conv', 'RECEPCIONISTA', ['VENDAS_REGISTRAR', 'VENDAS_RECEBER', 'ESTOQUE_VISUALIZAR', 'ESTOQUE_GERENCIAR']);
    nossos.push(leg.membershipId);
    let a = await acesso(est, leg.membershipId);
    expect(a).toMatchObject({ accessModel: 'LEGADO', jobTitle: null, role: 'RECEPCIONISTA' });
    expect(a.individualAccess).toEqual(['VENDAS_REGISTRAR', 'VENDAS_RECEBER']);

    // Abrir, editar pelo formato antigo, suspender e reativar: continua LEGADO.
    await equipe.setPermissions(est.dono.userId, est.dono.sessionId, est.tenantId, leg.membershipId, {
      expectedGranted: ['VENDAS_REGISTRAR', 'VENDAS_RECEBER'],
      granted: ['VENDAS_REGISTRAR', 'VENDAS_RECEBER', 'VENDAS_ALTERAR_PRECO'],
    });
    await equipe.suspend(est.dono.userId, est.dono.sessionId, est.tenantId, leg.membershipId);
    await equipe.reactivate(est.dono.userId, est.dono.sessionId, est.tenantId, leg.membershipId);
    expect((await vinculo(leg.membershipId)).access_model).toBe('LEGADO');
    a = await acesso(est, leg.membershipId);
    expect(a.individualAccess).toEqual(['VENDAS_REGISTRAR', 'VENDAS_RECEBER', 'VENDAS_ALTERAR_PRECO']);
    // A edição individual não converte por conta própria.
    expect(
      await codigoDe(
        individual.update(est.dono.userId, est.dono.sessionId, est.tenantId, leg.membershipId, {
          expectedVersion: a.accessVersion,
          jobTitle: 'Caixa',
          professionalId: null,
          granted: ['VENDAS_REGISTRAR'],
        }),
      ),
    ).toBe('CONVERSAO_NECESSARIA');
    expect(individualConversionSchema.safeParse({ expectedVersion: a.accessVersion, jobTitle: 'Caixa', granted: [] }).success).toBe(false);
    expect(individualConversionSchema.safeParse({ expectedVersion: a.accessVersion, jobTitle: 'Caixa', granted: [], confirmConversion: false }).success).toBe(false);
    expect(await vinculo(leg.membershipId)).toMatchObject({ access_model: 'LEGADO', job_title: null });

    // Conversão confirmada: tira receber, mantém vender e preço, acrescenta clientes.
    const escolhidas = ['CONSUMIDORES_VISUALIZAR', 'VENDAS_REGISTRAR', 'VENDAS_ALTERAR_PRECO'];
    await individual.convert(est.dono.userId, est.dono.sessionId, est.tenantId, leg.membershipId, {
      expectedVersion: a.accessVersion,
      jobTitle: 'Caixa',
      granted: escolhidas as never,
      confirmConversion: true,
    });
    expect(await vinculo(leg.membershipId)).toEqual({ role: 'GERENTE', access_model: 'INDIVIDUAL', job_title: 'Caixa', professional_id: null, confirmado: true });
    expect(await linhas(leg.membershipId)).toEqual(['CONSUMIDORES_VISUALIZAR:GRANTED', 'VENDAS_ALTERAR_PRECO:GRANTED', 'VENDAS_REGISTRAR:GRANTED']);
    expect(await areas(est, leg.membershipId)).toEqual(['CLIENTES_VER', 'VENDAS_ALTERAR_PRECO', 'VENDAS_HISTORICO', 'VENDAS_NOVA']);
    const [historico] = await v.q<{ previous_data: Record<string, unknown>; new_data: Record<string, unknown> }>(
      `SELECT previous_data, new_data FROM audit_logs WHERE target_user_id = $1 AND action = 'USER_PERMISSION_CHANGED' ORDER BY occurred_at DESC LIMIT 1`,
      [leg.userId],
    );
    expect(historico.previous_data).toMatchObject({
      accessModel: 'LEGADO',
      role: 'RECEPCIONISTA',
      effective: ['VENDAS_REGISTRAR', 'VENDAS_RECEBER', 'VENDAS_ALTERAR_PRECO'],
    });
    expect(historico.new_data).toMatchObject({
      accessModel: 'INDIVIDUAL',
      jobTitle: 'Caixa',
      granted: ['CONSUMIDORES_VISUALIZAR', 'VENDAS_REGISTRAR', 'VENDAS_ALTERAR_PRECO'],
      added: ['CONSUMIDORES_VISUALIZAR'],
      removed: ['VENDAS_RECEBER'],
    });

    // As rotas antigas não revertem nem contornam: 409 sem mudar nada.
    const convertido = await acesso(est, leg.membershipId);
    expect(
      await codigoDe(
        equipe.setPermissions(est.dono.userId, est.dono.sessionId, est.tenantId, leg.membershipId, {
          expectedGranted: convertido.grantedPermissions as never,
          granted: ['VENDAS_REGISTRAR'],
        }),
      ),
    ).toBe('PERMISSOES_NO_MODELO_NOVO');
    expect(
      await codigoDe(
        equipe.changeAccess(est.dono.userId, est.dono.sessionId, est.tenantId, leg.membershipId, {
          expected: { role: 'GERENTE', professionalId: null, granted: convertido.grantedPermissions as never },
          role: 'RECEPCIONISTA',
          professionalId: null,
          granted: [],
        }),
      ),
    ).toBe('PERMISSOES_NO_MODELO_NOVO');
    expect(
      await codigoDe(
        individual.convert(est.dono.userId, est.dono.sessionId, est.tenantId, leg.membershipId, {
          expectedVersion: convertido.accessVersion,
          jobTitle: null,
          granted: [],
          confirmConversion: true,
        }),
      ),
    ).toBe('JA_INDIVIDUAL');
    expect(await linhas(leg.membershipId)).toEqual(['CONSUMIDORES_VISUALIZAR:GRANTED', 'VENDAS_ALTERAR_PRECO:GRANTED', 'VENDAS_REGISTRAR:GRANTED']);
    expect((await acesso(est, leg.membershipId)).accessVersion).toBe(convertido.accessVersion);
  });

  it('a conversão com versão desatualizada recebe 409 e o acesso continua LEGADO', async () => {
    const leg = await v.dados.vinculo(est, 'conv2', 'RECEPCIONISTA', ['VENDAS_REGISTRAR']);
    nossos.push(leg.membershipId);
    const lida = await acesso(est, leg.membershipId);
    await equipe.setPermissions(est.dono.userId, est.dono.sessionId, est.tenantId, leg.membershipId, {
      expectedGranted: ['VENDAS_REGISTRAR'],
      granted: ['VENDAS_REGISTRAR', 'VENDAS_RECEBER'],
    });
    expect(
      await codigoDe(
        individual.convert(est.dono.userId, est.dono.sessionId, est.tenantId, leg.membershipId, {
          expectedVersion: lida.accessVersion,
          jobTitle: null,
          granted: ['VENDAS_REGISTRAR'],
          confirmConversion: true,
        }),
      ),
    ).toBe('ALTERADO_POR_OUTRA_TELA');
    expect((await vinculo(leg.membershipId)).access_model).toBe('LEGADO');
  });

  it('outro estabelecimento não consulta nem altera o acesso (404)', async () => {
    const ana = await criar(est, { username: `${marca}.isolada`, granted: ['VENDAS_REGISTRAR'] });
    const a = await acesso(est, ana.membershipId);
    const corpo = { expectedVersion: a.accessVersion, jobTitle: 'Invasora', professionalId: null, granted: [] };
    // O dono vizinho, no estabelecimento dele, com o id do acesso daqui.
    expect(await statusDe(individual.update(vizinha.dono.userId, vizinha.dono.sessionId, vizinha.tenantId, ana.membershipId, corpo))).toBe(404);
    expect(
      await statusDe(
        individual.convert(vizinha.dono.userId, vizinha.dono.sessionId, vizinha.tenantId, ana.membershipId, {
          expectedVersion: a.accessVersion,
          jobTitle: null,
          granted: [],
          confirmConversion: true,
        }),
      ),
    ).toBe(404);
    // O dono vizinho no endereço daqui: sem vínculo, 404.
    expect(await statusDe(individual.update(vizinha.dono.userId, vizinha.dono.sessionId, est.tenantId, ana.membershipId, corpo))).toBe(404);
    expect(await statusDe(equipe.overview(vizinha.dono.userId, est.tenantId))).toBe(404);
    expect((await equipe.overview(vizinha.dono.userId, vizinha.tenantId)).accesses.some((x) => x.membershipId === ana.membershipId)).toBe(false);
    expect((await acesso(est, ana.membershipId)).accessVersion).toBe(a.accessVersion);
    expect(individualAccessChangeSchema.safeParse({ ...corpo, tenantId: vizinha.tenantId }).success).toBe(false);
  });
});
