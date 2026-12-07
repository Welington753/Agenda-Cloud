// Visão geral delegada a um funcionário
// (docs/plans/delegacoes-administrativas.md, etapa B), PELA API HTTP real
// (AppModule inteiro, sessão por cookie), contra PostgreSQL DESCARTÁVEL, com
// dados fictícios. O dono concede e retira pelas rotas de "Equipe e acessos";
// a pessoa usa sempre a mesma sessão, aberta antes de cada mudança. Prova:
// - a concessão abre a página e nenhuma outra área; ninguém a recebe por ter
//   as consultas;
// - cada parte só vem com a consulta dela, igual à do dono; as outras vêm
//   `null`, e a resposta não traz nome, valor nem total do que está fora;
// - plano, vagas e o adicional dos indicadores nunca vêm;
// - recurso fora do plano tira a parte, como na tela de origem;
// - retirar uma consulta, a Visão geral ou o acesso vale na próxima
//   requisição da sessão aberta;
// - sem efeito no modelo anterior; outro estabelecimento responde 404, e os
//   números de um nunca entram no outro.
//
// Banco compartilhado entre os specs: no fim (mesmo com falha), os acessos são
// suspensos e voltam a LEGADO sem concessões.
import { randomUUID } from 'node:crypto';
import { globSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import cookieParser from 'cookie-parser';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashPassword } from '../src/auth/password-hasher.js';
import { DASHBOARD_FORBIDDEN_MESSAGE } from '../src/dashboard/dashboard-access.js';
import type { DashboardView } from '../src/dashboard/dashboard.service.js';
import { buildRuntimeDataSourceOptions } from '../src/database/runtime-data-source.js';
import { comTodosOsRecursos } from './support/plano-de-teste.js';

const url = process.env.DB_E2E_DIRECT_URL;
if (url && !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname)) {
  throw new Error('Este teste exige PostgreSQL descartável local.');
}
const id = () => randomUUID().replaceAll('-', '').slice(0, 24);
const chave = () => `chave-${id()}`;
const SENHA = 'senha-de-teste-forte-1';
const SENHA_DA_PESSOA = 'senha-escolhida-pessoa-1';
const FRONT = 'http://localhost:3000';
const SEGREDO_DO_PROXY = 'segredo-do-proxy-so-para-este-teste-0123456789';

const VISAO = 'DASHBOARD_VISUALIZAR';
const AGENDA = ['AGENDA_VISUALIZAR', 'PROFISSIONAIS_VISUALIZAR'];
const RECEBIMENTOS = [...AGENDA, 'RECEBIMENTOS_VISUALIZAR'];
const SOLICITACOES = 'SOLICITACOES_VISUALIZAR';

/** Partes da resposta que dependem do alcance de quem pede. */
const PARTES = ['todaySummary', 'periodSummary', 'upcoming', 'pendingRequests', 'finance', 'indicators', 'plan'] as const;
type Parte = (typeof PARTES)[number];
const DA_AGENDA: Parte[] = ['todaySummary', 'periodSummary', 'upcoming'];

type Agente = ReturnType<typeof request.agent>;

describe.skipIf(!url)('Visão geral delegada, pela API contra PostgreSQL descartável', () => {
  let app: INestApplication;
  let db: DataSource;
  let hash: string;
  const marca = `dvis${id().slice(0, 8)}`;
  const planoId = `${marca}pl`;
  const tenants: string[] = [];

  const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await db.query(sql, params)) as T[];

  let ip = 0;
  const comProxy = <T extends request.Test>(chamada: T) => {
    ip += 1;
    return chamada
      .set('Origin', FRONT)
      .set('x-agenda-proxy-secret', SEGREDO_DO_PROXY)
      .set('x-agenda-client-ip', `10.74.${Math.floor(ip / 250)}.${ip % 250}`);
  };
  async function entrar(login: string, senha: string): Promise<Agente> {
    const agente = request.agent(app.getHttpServer());
    await comProxy(agente.post('/auth/login')).send({ login, password: senha }).expect(200);
    return agente;
  }

  /** Um atendimento concluído e pago, um confirmado e um pedido aguardando,
   * cada um com cliente, serviço e valor próprios deste estabelecimento. */
  async function estabelecimento(nome: string, valorPago: number) {
    const tenantId = id();
    const unidade = id();
    tenants.push(tenantId);
    await q(
      `INSERT INTO tenants (id, slug, category, timezone, plan_id, status, access_legacy_since)
       VALUES ($1, $2, 'OTHER', 'America/Sao_Paulo', $3, 'ACTIVE', now())`,
      [tenantId, `${marca}-${nome}`, planoId],
    );
    await q(`INSERT INTO units (id, tenant_id, name, address, timezone, is_primary) VALUES ($1, $2, $3, '', 'America/Sao_Paulo', true)`, [unidade, tenantId, `${marca} ${nome}`]);
    const userId = id();
    const email = `${marca}-${nome}-dono@example.test`;
    await q(`INSERT INTO users (id, name, email, status, email_verified) VALUES ($1, $2, $3, 'ACTIVE', true)`, [userId, `${nome}-dono`, email]);
    await q(`INSERT INTO credentials (id, user_id, password_hash, algorithm) VALUES ($1, $2, $3, 'argon2id')`, [id(), userId, hash]);
    const donoVinculo = id();
    await q(`INSERT INTO memberships (id, user_id, tenant_id, role) VALUES ($1, $2, $3, 'DONO')`, [donoVinculo, userId, tenantId]);
    const servico = id();
    await q(`INSERT INTO services (id, tenant_id, name, short_description, duration_minutes, price_cents, active) VALUES ($1, $2, $3, '', 30, 5000, true)`, [servico, tenantId, `Servico-${nome}`]);
    const dono = await entrar(email, SENHA);
    await comProxy(dono.post('/platform/reauth')).send({ password: SENHA }).expect(204);
    const prof = await comProxy(dono.post(`/tenants/${tenantId}/professionals`)).send({ name: `Prof-${nome}`, serviceIds: [servico] }).expect(201);
    const profissional = (prof.body as { professional: { id: string } }).professional.id;

    const reserva = async (cliente: string, status: string, horas: number) => {
      const consumidor = id();
      const appointmentId = id();
      const fone = `1197${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`;
      const inicio = new Date(Math.floor((Date.now() + horas * 3_600_000) / 60_000) * 60_000);
      await q(`INSERT INTO consumers (id, tenant_id, name, whatsapp, whatsapp_normalized) VALUES ($1, $2, $3, $4, $5)`, [consumidor, tenantId, cliente, fone, `55${fone}`]);
      await q(
        `INSERT INTO appointments (id, tenant_id, unit_id, consumer_id, consumer_name_snapshot, consumer_whatsapp_snapshot, professional_id, start_at, end_at, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::appointment_status)`,
        [appointmentId, tenantId, unidade, consumidor, cliente, fone, profissional, inicio, new Date(inicio.getTime() + 30 * 60_000), status],
      );
      await q(
        `INSERT INTO appointment_items (id, tenant_id, appointment_id, service_id, duration_minutes_snapshot, price_cents_snapshot, position)
         VALUES ($1, $2, $3, $4, 30, 5000, 0)`,
        [id(), tenantId, appointmentId, servico],
      );
      return appointmentId;
    };
    const concluido = await reserva(`Atendida-${nome}`, 'COMPLETED', -2);
    await reserva(`Confirmada-${nome}`, 'CONFIRMED', 24);
    await reserva(`Pedido-${nome}`, 'PENDING', 48);
    await comProxy(dono.post(`/tenants/${tenantId}/payments`))
      .send({ requestKey: chave(), appointmentId: concluido, amountCents: valorPago, method: 'PIX', receivedOn: HOJE })
      .expect(200);
    return { nome, tenantId, dono, donoVinculo, profissional, valorPago };
  }
  type Est = Awaited<ReturnType<typeof estabelecimento>>;

  const criarPelaTela = (est: Est, username: string, granted: string[], professionalId: string | null = null) =>
    comProxy(est.dono.post(`/tenants/${est.tenantId}/team/individual-accounts`)).send({
      requestKey: chave(),
      name: `Pessoa ${username}`,
      username: `${username}@${marca}`,
      password: SENHA_DA_PESSOA,
      jobTitle: 'Coordenação',
      professionalId,
      granted,
    });
  async function pessoa(est: Est, username: string, granted: string[], professionalId: string | null = null) {
    const r = await criarPelaTela(est, username, granted, professionalId);
    expect(r.status, JSON.stringify(r.body)).toBeLessThan(300);
    return { ...(r.body as { membershipId: string; userId: string }), agente: await entrar(`${username}@${marca}`, SENHA_DA_PESSOA) };
  }
  const equipe = async (est: Est) =>
    (await comProxy(est.dono.get(`/tenants/${est.tenantId}/team`)).expect(200)).body as {
      accesses: { membershipId: string; accessVersion: string; jobTitle: string | null; professional: { id: string } | null; individualAccess: string[] }[];
      individualCatalog: { permission: string; areaLabel: string; requires: string[]; suggests: string[]; grantable: boolean; unavailableReason: string | null }[];
      notYetAvailable: { label: string }[];
    };
  /** O dono troca o conjunto pela tela, a partir da versão que ela leu. */
  async function trocar(est: Est, membershipId: string, granted: string[]) {
    const a = (await equipe(est)).accesses.find((x) => x.membershipId === membershipId)!;
    const r = await comProxy(est.dono.put(`/tenants/${est.tenantId}/team/members/${membershipId}/individual-access`)).send({
      expectedVersion: a.accessVersion,
      jobTitle: a.jobTitle,
      professionalId: a.professional?.id ?? null,
      granted,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
  }

  const dia = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(d);
  const HOJE = dia(new Date());
  // Cobre o concluído e os futuros mesmo na virada do dia ou do mês.
  const PERIODO = `from=${dia(new Date(Date.now() - 2 * 86_400_000))}&to=${dia(new Date(Date.now() + 3 * 86_400_000))}`;
  const pedir = (a: Agente, tenantId: string) => comProxy(a.get(`/tenants/${tenantId}/dashboard?${PERIODO}`));
  const painel = async (a: Agente, tenantId: string) => (await pedir(a, tenantId).expect(200)).body as DashboardView;
  const proibido = (r: request.Response) =>
    expect({ status: r.status, body: (r.body as { message: string }).message }).toEqual({ status: 403, body: DASHBOARD_FORBIDDEN_MESSAGE });
  const areas = async (a: Agente, tenantId: string) =>
    ((await comProxy(a.get('/auth/me')).expect(200)).body as { contexts: { tenantId: string; areas: string[] }[] }).contexts.find((c) => c.tenantId === tenantId)!.areas;

  /** As partes pedidas vêm iguais às do dono; as outras, `null`. E o texto da
   * resposta inteira não traz nada do que ficou de fora. */
  function conferirRecorte(visto: DashboardView, doDono: DashboardView, est: Est, partes: readonly Parte[], caso = '') {
    expect(Object.keys(visto).sort()).toEqual(Object.keys(doDono).sort());
    for (const parte of PARTES) {
      if (partes.includes(parte)) expect(visto[parte], `${caso} ${parte}`).toEqual(doDono[parte]);
      else expect(visto[parte], `${caso} ${parte}`).toBeNull();
    }
    const texto = JSON.stringify(visto);
    if (!partes.includes('upcoming')) for (const nome of ['Atendida-', 'Confirmada-', 'Pedido-', 'Servico-', 'Prof-']) expect(texto).not.toContain(nome);
    if (!partes.includes('finance')) {
      expect(texto).not.toContain(String(est.valorPago));
      expect(texto).not.toMatch(/Cents/);
    }
    expect(texto).not.toMatch(/Plano fictício|staffSeats|maxProfessionals|contracted|addonName/);
  }

  const negarAoDono = async (est: Est, permission: string) => {
    const linha = id();
    await q(`INSERT INTO membership_permission_overrides (id, tenant_id, membership_id, permission, mode) VALUES ($1, $2, $3, $4::permission, 'DENIED')`, [linha, est.tenantId, est.donoVinculo, permission]);
    return () => q(`DELETE FROM membership_permission_overrides WHERE id = $1`, [linha]);
  };
  const semRecurso = async (est: Est, ...recursos: string[]) => {
    await q(
      `INSERT INTO tenant_feature_overrides (id, tenant_id, feature_id, enabled)
       SELECT substr(md5($1 || id), 1, 24), $2, id, false FROM features WHERE key::text = ANY($3::text[])`,
      [id(), est.tenantId, recursos],
    );
    return () => q(`DELETE FROM tenant_feature_overrides WHERE tenant_id = $1`, [est.tenantId]);
  };

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.IGNORE_DOTENV_FILE = 'true';
    process.env.DATABASE_URL = url!;
    process.env.DIRECT_URL = url!;
    process.env.FRONTEND_URL = FRONT;
    process.env.API_PROXY_SECRET = SEGREDO_DO_PROXY;
    // Nenhuma mensagem sai deste teste: sem provedor de e-mail.
    delete process.env.EMAIL_PROVIDER;
    delete process.env.EMAIL_API_KEY;
    const pasta = path.dirname(fileURLToPath(import.meta.url));
    const entities: (new () => object)[] = [];
    for (const file of globSync(path.join(pasta, '../src/entities/**/*.entity.ts'))) {
      const exports = (await import(pathToFileURL(file).href)) as Record<string, unknown>;
      for (const value of Object.values(exports)) if (typeof value === 'function') entities.push(value as new () => object);
    }
    db = new DataSource({ ...buildRuntimeDataSourceOptions(url!), entities, logging: ['error'] });
    await db.initialize();
    const { AppModule } = await import('../src/app.module.js');
    const modulo = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(DataSource).useValue(db).compile();
    app = modulo.createNestApplication();
    app.use(cookieParser());
    await app.init();
    hash = await hashPassword(SENHA);
    await q(
      comTodosOsRecursos(`INSERT INTO plans (id, code, name, short_description, max_professionals, max_units) VALUES ($1, $1, 'Plano fictício', '', 20, 1)`),
      [planoId],
    );
  }, 120_000);

  afterAll(async () => {
    try {
      if (db?.isInitialized && tenants.length) {
        await q(`DELETE FROM membership_permission_overrides WHERE tenant_id = ANY($1::varchar[])`, [tenants]);
        await q(
          `UPDATE memberships SET status = 'SUSPENDED', access_model = 'LEGADO', role = 'RECEPCIONISTA', job_title = NULL
            WHERE tenant_id = ANY($1::varchar[]) AND role <> 'DONO'`,
          [tenants],
        );
      }
    } finally {
      await app?.close();
      if (db?.isInitialized) await db.destroy();
    }
  });

  it('conceder: item próprio, sem exigir nem trazer outra área; sozinho, abre a página vazia', async () => {
    const est = await estabelecimento('conceder', 7311);
    const { individualCatalog, notYetAvailable } = await equipe(est);
    expect(individualCatalog.filter((c) => c.areaLabel === 'Visão geral')).toMatchObject([{ permission: VISAO, requires: [], suggests: [], grantable: true }]);
    expect(individualCatalog.filter((c) => [...c.requires, ...c.suggests].includes(VISAO))).toEqual([]);
    expect(JSON.stringify(notYetAvailable)).not.toMatch(/visão geral/i);

    const p = await pessoa(est, 'so-visao', [VISAO]);
    expect(await areas(p.agente, est.tenantId)).toEqual(['VISAO_GERAL']);
    conferirRecorte(await painel(p.agente, est.tenantId), await painel(est.dono, est.tenantId), est, []);
    const t = `/tenants/${est.tenantId}`;
    for (const rota of [`/appointments?date=${HOJE}`, '/booking-requests', `/payments?${PERIODO}`, '/consumers/page', '/professionals', '/services', '/commissions', '/team', '/public-booking']) {
      expect((await comProxy(p.agente.get(t + rota))).status, rota).toBe(403);
    }

    // As consultas, sem a concessão, não abrem a Visão geral.
    const sem = await pessoa(est, 'sem-visao', [...RECEBIMENTOS, SOLICITACOES]);
    expect(await areas(sem.agente, est.tenantId)).not.toContain('VISAO_GERAL');
    proibido(await pedir(sem.agente, est.tenantId));
  });

  it('dono restrito na agenda: continua sem a Visão geral e não a concede; o resto da regra dele não muda', async () => {
    const est = await estabelecimento('restrito', 7322);
    const liberar = await negarAoDono(est, 'AGENDA_VISUALIZAR');
    proibido(await pedir(est.dono, est.tenantId));
    const r = await criarPelaTela(est, 'recusa', [VISAO]);
    expect([r.status, (r.body as { code: string }).code]).toEqual([409, 'PERMISSAO_NAO_DISPONIVEL']);
    await liberar();
    // Negar ao dono o próprio código nunca teve efeito, e continua sem.
    const outra = await negarAoDono(est, VISAO);
    expect((await painel(est.dono, est.tenantId)).plan).not.toBeNull();
    await outra();
  });

  it('acesso parcial: cada parte só com a consulta dela, igual à do dono e sem rastro do resto', async () => {
    const est = await estabelecimento('parcial', 7333);
    const doDono = await painel(est.dono, est.tenantId);
    // O dono vê tudo, e os números são os dos dados acima.
    expect(doDono).toMatchObject({
      periodSummary: { servedClients: 1, appointmentsTotal: 3, appointmentsByStatus: { COMPLETED: 1, CONFIRMED: 1, PENDING: 1 } },
      pendingRequests: 1,
      finance: { receivedCents: 7333, refundedCents: 0, netCents: 7333, paidAppointments: 1, averageTicketCents: 7333 },
      indicators: { contracted: true },
      plan: { name: 'Plano fictício', activeProfessionals: 1 },
    });
    expect(doDono.upcoming!.map((a) => a.consumer.name)).toEqual(['Confirmada-parcial', 'Pedido-parcial']);

    const combinacoes: [string, string[], Parte[]][] = [
      ['agenda', [VISAO, ...AGENDA], DA_AGENDA],
      ['solicitacoes', [VISAO, SOLICITACOES], ['pendingRequests']],
      ['recebimentos', [VISAO, ...RECEBIMENTOS], [...DA_AGENDA, 'finance']],
      ['agenda-e-solicitacoes', [VISAO, ...AGENDA, SOLICITACOES], [...DA_AGENDA, 'pendingRequests']],
      ['tudo', [VISAO, ...RECEBIMENTOS, SOLICITACOES], [...DA_AGENDA, 'pendingRequests', 'finance']],
      // Outras áreas não trazem indicador nenhum.
      ['cadastros', [VISAO, 'CONSUMIDORES_VISUALIZAR', 'SERVICOS_VISUALIZAR', 'PROFISSIONAIS_GERENCIAR', 'PROFISSIONAIS_VISUALIZAR'], []],
    ];
    const p = await pessoa(est, 'parcial', [VISAO]);
    for (const [nome, granted, partes] of combinacoes) {
      await trocar(est, p.membershipId, granted);
      conferirRecorte(await painel(p.agente, est.tenantId), doDono, est, partes, nome);
    }
    // Sem período na URL, o mês corrente também sai recortado.
    const doMes = (await comProxy(p.agente.get(`/tenants/${est.tenantId}/dashboard`)).expect(200)).body as DashboardView;
    for (const parte of PARTES) expect(doMes[parte], parte).toBeNull();
    // A própria agenda não é a do estabelecimento.
    const propria = await pessoa(est, 'propria', [VISAO, 'ATENDIMENTO_PROPRIO_VER'], est.profissional);
    conferirRecorte(await painel(propria.agente, est.tenantId), doDono, est, []);
    // A delegação não escreve nada: o dono segue com os mesmos números.
    const { generatedAt: _antes, plan: _planoAntes, ...antes } = doDono;
    const { generatedAt: _depois, plan: _planoDepois, ...depois } = await painel(est.dono, est.tenantId);
    expect(depois).toEqual(antes);
  });

  it('recurso fora do plano: a parte some para a pessoa, como na tela de origem; o dono fica como antes', async () => {
    const est = await estabelecimento('recursos', 7344);
    const p = await pessoa(est, 'recursos', [VISAO, ...RECEBIMENTOS, SOLICITACOES]);
    const casos: [string, Parte[]][] = [
      ['PAGAMENTOS', [...DA_AGENDA, 'pendingRequests']],
      ['RELATORIOS', ['todaySummary', 'upcoming', 'pendingRequests']],
      ['AGENDA', ['finance']],
    ];
    for (const [recurso, partes] of casos) {
      const devolver = await semRecurso(est, recurso);
      const doDono = await painel(est.dono, est.tenantId);
      conferirRecorte(await painel(p.agente, est.tenantId), doDono, est, partes, recurso);
      expect(doDono.plan, recurso).not.toBeNull();
      expect(doDono.todaySummary, recurso).not.toBeNull();
      expect(doDono.finance === null, recurso).toBe(recurso === 'RELATORIOS');
      await devolver();
    }
  });

  it('retirada com a sessão aberta: uma consulta, a Visão geral e o acesso inteiro', async () => {
    const est = await estabelecimento('retirada', 7355);
    const p = await pessoa(est, 'retirada', [VISAO, ...RECEBIMENTOS, SOLICITACOES]);
    const doDono = await painel(est.dono, est.tenantId);
    conferirRecorte(await painel(p.agente, est.tenantId), doDono, est, [...DA_AGENDA, 'pendingRequests', 'finance']);

    await trocar(est, p.membershipId, [VISAO, ...AGENDA, SOLICITACOES]);
    conferirRecorte(await painel(p.agente, est.tenantId), doDono, est, [...DA_AGENDA, 'pendingRequests']);
    await trocar(est, p.membershipId, [VISAO, SOLICITACOES]);
    conferirRecorte(await painel(p.agente, est.tenantId), doDono, est, ['pendingRequests']);

    // Retirar a Visão geral não mexe nas outras consultas.
    await trocar(est, p.membershipId, [...RECEBIMENTOS, SOLICITACOES]);
    proibido(await pedir(p.agente, est.tenantId));
    expect(await areas(p.agente, est.tenantId)).not.toContain('VISAO_GERAL');
    await comProxy(p.agente.get(`/tenants/${est.tenantId}/payments?${PERIODO}`)).expect(200);

    await trocar(est, p.membershipId, [VISAO, ...AGENDA]);
    await pedir(p.agente, est.tenantId).expect(200);
    await q(`UPDATE memberships SET status = 'SUSPENDED' WHERE id = $1`, [p.membershipId]);
    expect((await pedir(p.agente, est.tenantId)).status).toBe(403);
  });

  it('isolamento e modelo anterior: 404 no vizinho, nenhum número misturado e nada liberado no LEGADO', async () => {
    const est = await estabelecimento('casa', 7366);
    const vizinha = await estabelecimento('vizinha', 9477);
    const TUDO = [VISAO, ...RECEBIMENTOS, SOLICITACOES];
    const p = await pessoa(est, 'isolada', TUDO);
    const visto = await painel(p.agente, est.tenantId);
    expect(visto.finance).toMatchObject({ receivedCents: 7366, paidAppointments: 1 });
    expect(visto).toMatchObject({ pendingRequests: 1, periodSummary: { appointmentsTotal: 3 } });
    expect(JSON.stringify(visto)).not.toMatch(/vizinha|9477/);
    const fora = await pedir(p.agente, vizinha.tenantId);
    expect(fora.status).toBe(404);
    expect(JSON.stringify(fora.body)).not.toMatch(/vizinha|9477/);

    // Com vínculo também no vizinho, a concessão de um não vale no outro.
    const vinculo = id();
    await q(
      `INSERT INTO memberships (id, user_id, tenant_id, role, access_model, job_title, permissions_confirmed_at) VALUES ($1, $2, $3, 'GERENTE', 'INDIVIDUAL', 'Apoio', now())`,
      [vinculo, p.userId, vizinha.tenantId],
    );
    proibido(await pedir(p.agente, vizinha.tenantId));
    await pedir(p.agente, est.tenantId).expect(200);

    // Modelo anterior: as mesmas linhas gravadas e confirmadas não liberam em
    // nenhum papel, e a proposta de conversão não traz a Visão geral.
    for (const role of ['GERENTE', 'RECEPCIONISTA', 'PROFISSIONAL']) {
      await q(`UPDATE memberships SET access_model = 'LEGADO', role = $2::establishment_role, professional_id = $3 WHERE id = $1`, [p.membershipId, role, role === 'PROFISSIONAL' ? est.profissional : null]);
      proibido(await pedir(p.agente, est.tenantId));
      expect(await areas(p.agente, est.tenantId), role).not.toContain('VISAO_GERAL');
      const proposta = (await equipe(est)).accesses.find((a) => a.membershipId === p.membershipId)!.individualAccess;
      expect(proposta, role).not.toContain(VISAO);
    }
  });
});
