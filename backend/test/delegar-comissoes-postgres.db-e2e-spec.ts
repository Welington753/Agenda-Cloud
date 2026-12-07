// Comissões de todos delegadas a um funcionário
// (docs/plans/delegacoes-administrativas.md, etapa A), PELA API HTTP real
// (AppModule inteiro, sessão por cookie), contra PostgreSQL DESCARTÁVEL, com
// dados fictícios. O dono concede e retira pelas rotas de "Equipe e acessos";
// a pessoa usa sempre a mesma sessão, aberta antes de cada mudança. Prova:
// - consultar e configurar são concessões separadas, com as dependências
//   conferidas no servidor (configurar exige consultar; consultar exige a
//   agenda e os recebimentos), o adicional contratado e a restrição do dono;
// - quem só consulta vê o mesmo relatório do dono e não configura nada;
// - quem configura muda só as próximas conclusões: o apurado não muda;
// - quem vê as próprias não ganha a consulta de todas;
// - a retirada vale na próxima requisição, inclusive para uma prévia em massa
//   aberta antes dela;
// - as consultas exigidas (agenda, profissionais, serviços e recebimentos) só
//   leem: nenhum cadastro, edição ou lançamento;
// - sem efeito no modelo anterior, e outro estabelecimento responde 404.
//
// Banco compartilhado entre os specs: no fim (mesmo com falha), os acessos são
// suspensos e voltam a LEGADO sem concessões. O estabelecimento fica (as
// apurações e o histórico não se apagam).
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
import { COMMISSIONS_FORBIDDEN_MESSAGE, COMMISSION_RULES_FORBIDDEN_MESSAGE } from '../src/commissions/commission-access.js';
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

const BASE = ['AGENDA_VISUALIZAR', 'PROFISSIONAIS_VISUALIZAR', 'RECEBIMENTOS_VISUALIZAR'];
const CONSULTA = [...BASE, 'COMISSOES_VISUALIZAR'];
const CONFIGURA = [...CONSULTA, 'SERVICOS_VISUALIZAR', 'COMISSOES_GERENCIAR'];

type Agente = ReturnType<typeof request.agent>;

describe.skipIf(!url)('comissões de todos delegadas, pela API contra PostgreSQL descartável', () => {
  let app: INestApplication;
  let db: DataSource;
  let hash: string;
  const marca = `dcom${id().slice(0, 8)}`;
  const planoId = `${marca}pl`;
  const tenants: string[] = [];

  const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await db.query(sql, params)) as T[];

  let ip = 0;
  const comProxy = <T extends request.Test>(chamada: T) => {
    ip += 1;
    return chamada
      .set('Origin', FRONT)
      .set('x-agenda-proxy-secret', SEGREDO_DO_PROXY)
      .set('x-agenda-client-ip', `10.73.${Math.floor(ip / 250)}.${ip % 250}`);
  };
  async function entrar(login: string, senha: string): Promise<Agente> {
    const agente = request.agent(app.getHttpServer());
    await comProxy(agente.post('/auth/login')).send({ login, password: senha }).expect(200);
    return agente;
  }

  async function conta(nome: string) {
    const userId = id();
    const email = `${marca}-${nome}@example.test`;
    await q(`INSERT INTO users (id, name, email, status, email_verified) VALUES ($1, $2, $3, 'ACTIVE', true)`, [userId, nome, email]);
    await q(`INSERT INTO credentials (id, user_id, password_hash, algorithm) VALUES ($1, $2, $3, 'argon2id')`, [id(), userId, hash]);
    return { userId, email };
  }

  /** Dois profissionais que recebem comissão (Ana 40%, Bia 10%) e o dono com a
   * senha confirmada há pouco. */
  async function estabelecimento(nome: string) {
    const tenantId = id();
    const unidade = id();
    tenants.push(tenantId);
    await q(
      `INSERT INTO tenants (id, slug, category, timezone, plan_id, status, access_legacy_since)
       VALUES ($1, $2, 'OTHER', 'America/Sao_Paulo', $3, 'ACTIVE', now())`,
      [tenantId, `${marca}-${nome}`, planoId],
    );
    await q(`INSERT INTO units (id, tenant_id, name, address, timezone, is_primary) VALUES ($1, $2, $3, '', 'America/Sao_Paulo', true)`, [unidade, tenantId, `${marca} ${nome}`]);
    const doDono = await conta(`${nome}-dono`);
    const donoVinculo = id();
    await q(`INSERT INTO memberships (id, user_id, tenant_id, role) VALUES ($1, $2, $3, 'DONO')`, [donoVinculo, doDono.userId, tenantId]);
    const corte = id();
    await q(
      `INSERT INTO services (id, tenant_id, name, short_description, duration_minutes, price_cents, active) VALUES ($1, $2, 'Corte', '', 30, 5000, true)`,
      [corte, tenantId],
    );
    const consumidor = id();
    await q(`INSERT INTO consumers (id, tenant_id, name, whatsapp, whatsapp_normalized) VALUES ($1, $2, 'Cliente Fiel', '(11) 98888-1111', '5511988881111')`, [consumidor, tenantId]);
    const dono = await entrar(doDono.email, SENHA);
    await comProxy(dono.post('/platform/reauth')).send({ password: SENHA }).expect(204);
    const profissional = async (name: string, value: number) => {
      const r = await comProxy(dono.post(`/tenants/${tenantId}/professionals`)).send({ name, serviceIds: [corte] }).expect(201);
      const professionalId = (r.body as { professional: { id: string } }).professional.id;
      await comProxy(dono.put(`/tenants/${tenantId}/commissions/settings/${professionalId}`))
        .send({ receivesCommission: true, defaultRule: { kind: 'PERCENTAGE', value } })
        .expect(200);
      return professionalId;
    };
    const ana = await profissional('Ana', 4000);
    const bia = await profissional('Bia', 1000);
    return { tenantId, unidade, dono, donoVinculo, corte, consumidor, ana, bia };
  }
  type Est = Awaited<ReturnType<typeof estabelecimento>>;

  /** Atendimento fictício em andamento, concluído pelo dono pela rota real. */
  async function concluir(est: Est, professionalId: string, horasAtras: number) {
    const reserva = id();
    const inicio = new Date(Math.floor((Date.now() - horasAtras * 3_600_000) / 60_000) * 60_000);
    await q(
      `INSERT INTO appointments (id, tenant_id, unit_id, consumer_id, consumer_name_snapshot, consumer_whatsapp_snapshot, professional_id, start_at, end_at, status)
       VALUES ($1, $2, $3, $4, 'Cliente Fiel', '(11) 98888-1111', $5, $6, $7, 'IN_PROGRESS')`,
      [reserva, est.tenantId, est.unidade, est.consumidor, professionalId, inicio, new Date(inicio.getTime() + 30 * 60_000)],
    );
    await q(
      `INSERT INTO appointment_items (id, tenant_id, appointment_id, service_id, duration_minutes_snapshot, price_cents_snapshot, position)
       VALUES ($1, $2, $3, $4, 30, 5000, 0)`,
      [id(), est.tenantId, reserva, est.corte],
    );
    await comProxy(est.dono.post(`/tenants/${est.tenantId}/appointments/${reserva}/complete`)).send({ expectedStartAt: inicio.toISOString() }).expect(201);
    return reserva;
  }

  const criarPelaTela = (est: Est, username: string, granted: string[], professionalId: string | null = null) =>
    comProxy(est.dono.post(`/tenants/${est.tenantId}/team/individual-accounts`)).send({
      requestKey: chave(),
      name: `Pessoa ${username}`,
      username: `${username}@${marca}`,
      password: SENHA_DA_PESSOA,
      jobTitle: 'Financeiro',
      professionalId,
      granted,
    });
  async function pessoa(est: Est, username: string, granted: string[], professionalId: string | null = null) {
    const r = await criarPelaTela(est, username, granted, professionalId);
    expect(r.status, JSON.stringify(r.body)).toBeLessThan(300);
    return { ...(r.body as { membershipId: string; userId: string }), agente: await entrar(`${username}@${marca}`, SENHA_DA_PESSOA) };
  }
  const visao = async (est: Est) =>
    (await comProxy(est.dono.get(`/tenants/${est.tenantId}/team`)).expect(200)).body as {
      accesses: { membershipId: string; accessVersion: string; jobTitle: string | null; professional: { id: string } | null; individualAccess: string[] }[];
      individualCatalog: { permission: string; areaLabel: string; requires: string[]; grantable: boolean; unavailableReason: string | null }[];
      notYetAvailable: { label: string }[];
    };
  /** O dono troca o conjunto pela tela, a partir da versão que ela leu. */
  async function trocar(est: Est, membershipId: string, granted: string[]) {
    const a = (await visao(est)).accesses.find((x) => x.membershipId === membershipId)!;
    return comProxy(est.dono.put(`/tenants/${est.tenantId}/team/members/${membershipId}/individual-access`)).send({
      expectedVersion: a.accessVersion,
      jobTitle: a.jobTitle,
      professionalId: a.professional?.id ?? null,
      granted,
    });
  }

  // O período dos dois últimos dias cobre as conclusões mesmo na virada do mês.
  const dia = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(d);
  const PERIODO = `from=${dia(new Date(Date.now() - 2 * 86_400_000))}&to=${dia(new Date())}`;
  const relatorio = (a: Agente, tenantId: string) => comProxy(a.get(`/tenants/${tenantId}/commissions?${PERIODO}`));
  const REGRA = { receivesCommission: true, defaultRule: { kind: 'PERCENTAGE', value: 2000 } };
  const EM_MASSA = { target: 'ALL', defaultRule: { kind: 'PERCENTAGE', value: 3000 }, mode: 'REPLACE' };
  /** Todas as rotas de configuração, inclusive as de leitura das regras. */
  const configuracoes = (a: Agente, est: Est): [string, () => request.Test][] => {
    const c = `/tenants/${est.tenantId}/commissions`;
    return [
      ['ler o resumo', () => comProxy(a.get(`${c}/settings`))],
      ['ler as regras', () => comProxy(a.get(`${c}/rules/${est.ana}`))],
      ['regra geral', () => comProxy(a.put(`${c}/settings/${est.ana}`)).send(REGRA)],
      ['exceção por serviço', () => comProxy(a.put(`${c}/rules/${est.ana}/${est.corte}`)).send({ kind: 'FIXED', value: 700 })],
      ['retirar exceção', () => comProxy(a.delete(`${c}/rules/${est.ana}/${est.corte}`))],
      ['prévia em massa', () => comProxy(a.post(`${c}/bulk-settings/preview`)).send(EM_MASSA)],
      ['aplicar em massa', () => comProxy(a.post(`${c}/bulk-settings`)).send({ ...EM_MASSA, confirmReplace: true, fingerprint: 'f'.repeat(64) })],
    ];
  };
  async function recusaConfigurar(a: Agente, est: Est, status = 403) {
    const antes = await regrasGravadas(est);
    for (const [nome, chamar] of configuracoes(a, est)) {
      const r = await chamar();
      expect(r.status, nome).toBe(status);
      if (status === 403) expect((r.body as { message: string }).message, nome).toBe(COMMISSION_RULES_FORBIDDEN_MESSAGE);
    }
    expect(await regrasGravadas(est)).toEqual(antes);
  }
  const regrasGravadas = async (est: Est) => ({
    geral: await q(`SELECT row_to_json(s)::text AS l FROM professional_commission_settings s WHERE tenant_id = $1 ORDER BY professional_id`, [est.tenantId]),
    excecoes: await q(`SELECT row_to_json(r)::text AS l FROM commission_rules r WHERE tenant_id = $1 ORDER BY id`, [est.tenantId]),
  });
  const apuradas = (est: Est) =>
    q<{ l: string }>(`SELECT row_to_json(e)::text AS l FROM commission_entries e WHERE tenant_id = $1 ORDER BY id`, [est.tenantId]);
  const areasDaSessao = async (a: Agente, tenantId: string) => {
    const corpo = (await comProxy(a.get('/auth/me')).expect(200)).body as { contexts: { tenantId: string; areas: string[] }[] };
    return corpo.contexts.find((c) => c.tenantId === tenantId)!.areas.filter((x) => x.includes('COMISSOES')).sort();
  };
  const proibido = (r: request.Response) =>
    expect({ status: r.status, message: (r.body as { message: string }).message }).toEqual({ status: 403, message: COMMISSIONS_FORBIDDEN_MESSAGE });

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

  it('conceder: duas concessões separadas, com dependências, adicional e restrição do dono conferidos no servidor', async () => {
    const est = await estabelecimento('conceder');
    const { individualCatalog, notYetAvailable } = await visao(est);
    const doGrupo = individualCatalog.filter((c) => c.areaLabel === 'Comissões');
    expect(doGrupo.map((c) => [c.permission, [...c.requires].sort(), c.grantable])).toEqual([
      ['COMISSOES_VISUALIZAR', [...BASE].sort(), true],
      ['COMISSOES_GERENCIAR', [...CONSULTA, 'SERVICOS_VISUALIZAR'].sort(), true],
    ]);
    expect(JSON.stringify(notYetAvailable)).not.toMatch(/comiss/i);

    const recusas: [string, string[]][] = [
      ['sem a agenda e os recebimentos', ['COMISSOES_VISUALIZAR']],
      ['sem os recebimentos', ['AGENDA_VISUALIZAR', 'PROFISSIONAIS_VISUALIZAR', 'COMISSOES_VISUALIZAR']],
      ['configurar sem consultar', [...BASE, 'SERVICOS_VISUALIZAR', 'COMISSOES_GERENCIAR']],
      ['configurar sem ver serviços', [...CONSULTA, 'COMISSOES_GERENCIAR']],
    ];
    for (const [nome, granted] of recusas) {
      const r = await criarPelaTela(est, 'recusa', granted);
      expect([r.status, (r.body as { code: string }).code], nome).toEqual([409, 'PERMISSOES_INCOMPLETAS']);
    }

    // O dono restrito pelo portal não concede o que ele mesmo não pode.
    const negar = async (permission: string) => {
      const linha = id();
      await q(`INSERT INTO membership_permission_overrides (id, tenant_id, membership_id, permission, mode) VALUES ($1, $2, $3, $4::permission, 'DENIED')`, [linha, est.tenantId, est.donoVinculo, permission]);
      return () => q(`DELETE FROM membership_permission_overrides WHERE id = $1`, [linha]);
    };
    const liberarConfigurar = await negar('COMISSOES_GERENCIAR');
    const semConfigurar = await criarPelaTela(est, 'recusa', CONFIGURA);
    expect([semConfigurar.status, (semConfigurar.body as { code: string }).code]).toEqual([409, 'PERMISSAO_NAO_DISPONIVEL']);
    await liberarConfigurar();
    const liberarConsultar = await negar('COMISSOES_VISUALIZAR');
    const semConsultar = await criarPelaTela(est, 'recusa', CONSULTA);
    expect([semConsultar.status, (semConsultar.body as { code: string }).code]).toEqual([409, 'PERMISSAO_NAO_DISPONIVEL']);
    proibido(await relatorio(est.dono, est.tenantId));
    await liberarConsultar();

    // Sem o adicional, não se concede.
    await q(`INSERT INTO tenant_feature_overrides (id, tenant_id, feature_id, enabled) SELECT $1, $2, id, false FROM features WHERE key = 'COMISSOES'`, [id(), est.tenantId]);
    const semAdicional = await criarPelaTela(est, 'recusa', CONSULTA);
    expect([semAdicional.status, (semAdicional.body as { code: string }).code]).toEqual([409, 'RECURSO_NAO_CONTRATADO']);
    expect((await q<{ n: number }>(`SELECT count(*)::int AS n FROM users WHERE username = $1`, [`recusa@${marca}`]))[0].n).toBe(0);
  });

  it('só a consulta: o mesmo relatório do dono e nenhuma configuração; retirada com a sessão aberta', async () => {
    const est = await estabelecimento('consulta');
    await concluir(est, est.ana, 3);
    await concluir(est, est.bia, 2);
    // Ninguém recebe sozinho: com a agenda e os recebimentos, nada de comissões.
    const p = await pessoa(est, 'carla', BASE);
    proibido(await relatorio(p.agente, est.tenantId));
    expect(await areasDaSessao(p.agente, est.tenantId)).toEqual([]);

    expect((await trocar(est, p.membershipId, CONSULTA)).status).toBe(200);
    const dela = await relatorio(p.agente, est.tenantId).expect(200);
    expect(dela.body).toEqual((await relatorio(est.dono, est.tenantId).expect(200)).body);
    expect(dela.body).toMatchObject({ totalAccruedCents: 2500 });
    expect((dela.body as { professionals: { professional: { name: string }; accruedCents: number }[] }).professionals.map((x) => [x.professional.name, x.accruedCents])).toEqual([
      ['Ana', 2000],
      ['Bia', 500],
    ]);
    expect(await areasDaSessao(p.agente, est.tenantId)).toEqual(['COMISSOES_VER']);
    await recusaConfigurar(p.agente, est);

    // Os recebimentos não saem deixando a consulta para trás.
    const incompleta = await trocar(est, p.membershipId, CONSULTA.filter((x) => x !== 'RECEBIMENTOS_VISUALIZAR'));
    expect([incompleta.status, (incompleta.body as { code: string }).code]).toEqual([409, 'PERMISSOES_INCOMPLETAS']);
    // Mesmo que a linha sumisse do banco, a consulta sozinha não vale.
    await q(`DELETE FROM membership_permission_overrides WHERE membership_id = $1 AND permission = 'RECEBIMENTOS_VISUALIZAR'`, [p.membershipId]);
    proibido(await relatorio(p.agente, est.tenantId));
    expect((await trocar(est, p.membershipId, CONSULTA)).status).toBe(200);
    await relatorio(p.agente, est.tenantId).expect(200);

    // Retirada: a mesma sessão segue válida, e a próxima requisição é recusada.
    expect((await trocar(est, p.membershipId, BASE)).status).toBe(200);
    proibido(await relatorio(p.agente, est.tenantId));
    expect(await areasDaSessao(p.agente, est.tenantId)).toEqual([]);
    expect(await q(`SELECT permission::text AS p FROM membership_permission_overrides WHERE membership_id = $1 ORDER BY 1`, [p.membershipId])).toEqual([...BASE].sort().map((x) => ({ p: x })));
  });

  it('configurar: muda as regras com a autoria dela, só para as próximas conclusões; retirar deixa só a consulta', async () => {
    const est = await estabelecimento('configurar');
    await concluir(est, est.ana, 5);
    const p = await pessoa(est, 'davi', CONFIGURA);
    expect(await areasDaSessao(p.agente, est.tenantId)).toEqual(['COMISSOES_CONFIGURAR', 'COMISSOES_VER']);
    const apuradoAntes = await apuradas(est);
    expect(apuradoAntes).toHaveLength(1);

    const c = `/tenants/${est.tenantId}/commissions`;
    await comProxy(p.agente.get(`${c}/settings`)).expect(200);
    await comProxy(p.agente.put(`${c}/settings/${est.ana}`)).send(REGRA).expect(200);
    const previa = await comProxy(p.agente.post(`${c}/bulk-settings/preview`)).send(EM_MASSA).expect(200);
    await comProxy(p.agente.post(`${c}/bulk-settings`)).send({ ...EM_MASSA, confirmReplace: true, fingerprint: (previa.body as { fingerprint: string }).fingerprint }).expect(200);
    await comProxy(p.agente.put(`${c}/rules/${est.ana}/${est.corte}`)).send({ kind: 'FIXED', value: 700 }).expect(200);
    const regras = await comProxy(p.agente.get(`${c}/rules/${est.ana}`)).expect(200);
    expect(regras.body).toMatchObject({
      settings: { receivesCommission: true, defaultRule: { kind: 'PERCENTAGE', value: 3000 } },
      services: [{ rule: { kind: 'FIXED', value: 700 } }],
    });
    const autoria = await q<{ actor_user_id: string; n: number }>(
      `SELECT actor_user_id, count(*)::int AS n FROM audit_logs WHERE tenant_id = $1 AND action = 'COMMISSION_RULE_CHANGED' AND actor_user_id = $2 GROUP BY 1`,
      [est.tenantId, p.userId],
    );
    // Regra geral de Ana, massa em Ana e Bia, exceção de Ana.
    expect(autoria).toEqual([{ actor_user_id: p.userId, n: 4 }]);

    // O apurado fica como estava; a próxima conclusão usa a regra nova.
    expect(await apuradas(est)).toEqual(apuradoAntes);
    const nova = await concluir(est, est.ana, 2);
    expect(await q(`SELECT professional_cents::int AS c FROM commission_entries WHERE appointment_id = $1`, [nova])).toEqual([{ c: 700 }]);
    expect((await relatorio(p.agente, est.tenantId).expect(200)).body).toMatchObject({ totalAccruedCents: 2700 });

    // Retirada com uma prévia válida já na tela: a próxima requisição é a
    // aplicação, com a impressão certa, e o servidor recusa sem gravar.
    const outra = { ...EM_MASSA, defaultRule: { kind: 'PERCENTAGE', value: 9000 } };
    const aberta = await comProxy(p.agente.post(`${c}/bulk-settings/preview`)).send(outra).expect(200);
    const aplicar = { ...outra, confirmReplace: true, fingerprint: (aberta.body as { fingerprint: string }).fingerprint };
    const gravadas = await regrasGravadas(est);
    expect((await trocar(est, p.membershipId, CONSULTA)).status).toBe(200);
    const recusada = await comProxy(p.agente.post(`${c}/bulk-settings`)).send(aplicar);
    expect([recusada.status, (recusada.body as { message: string }).message]).toEqual([403, COMMISSION_RULES_FORBIDDEN_MESSAGE]);
    expect(await regrasGravadas(est)).toEqual(gravadas);
    await recusaConfigurar(p.agente, est);
    await relatorio(p.agente, est.tenantId).expect(200);
    expect((await apuradas(est)).length).toBe(2);
    // O mesmo pedido ainda valia: com a concessão de volta, ele é aceito.
    expect((await trocar(est, p.membershipId, CONFIGURA)).status).toBe(200);
    await comProxy(p.agente.post(`${c}/bulk-settings`)).send(aplicar).expect(200);
  });

  it('as consultas exigidas só leem: quem configura comissões não cadastra, não edita e não lança nada', async () => {
    const est = await estabelecimento('so-leitura');
    const reserva = await concluir(est, est.ana, 3);
    const p = await pessoa(est, 'lia', CONFIGURA);
    // Com a senha confirmada há pouco, a recusa do estorno é a da permissão.
    await comProxy(p.agente.post('/platform/reauth')).send({ password: SENHA_DA_PESSOA }).expect(204);
    const t = `/tenants/${est.tenantId}`;
    const a = p.agente;
    const hoje = dia(new Date());
    for (const leitura of ['/professionals', `/professionals/${est.ana}/schedule`, '/services', `/appointments?date=${hoje}`, '/payments']) {
      expect((await comProxy(a.get(t + leitura))).status, leitura).toBe(200);
    }

    const cadastros = async () => {
      const r: Record<string, unknown> = {};
      for (const tabela of ['professionals', 'services', 'professional_services', 'professional_schedules', 'appointments', 'appointment_payments', 'consumers', 'memberships']) {
        r[tabela] = await q(`SELECT row_to_json(x)::text AS l FROM ${tabela} x WHERE tenant_id = $1 ORDER BY 1`, [est.tenantId]);
      }
      return r;
    };
    const antes = await cadastros();
    const [{ start_at: inicio }] = await q<{ start_at: Date }>(`SELECT start_at FROM appointments WHERE id = $1`, [reserva]);
    const esperado = { expectedStartAt: inicio.toISOString() };
    const escritas: [string, () => request.Test][] = [
      ['criar profissional', () => comProxy(a.post(`${t}/professionals`)).send({ name: 'Intrusa' })],
      ['editar profissional', () => comProxy(a.patch(`${t}/professionals/${est.ana}`)).send({ name: 'Outra' })],
      ['desativar profissional', () => comProxy(a.post(`${t}/professionals/${est.ana}/deactivate`))],
      ['reativar profissional', () => comProxy(a.post(`${t}/professionals/${est.ana}/reactivate`))],
      ['serviços do profissional', () => comProxy(a.put(`${t}/professionals/${est.ana}/services`)).send({ serviceIds: [] })],
      ['horários do profissional', () => comProxy(a.put(`${t}/professionals/${est.ana}/schedule`)).send({ days: [] })],
      ['criar serviço', () => comProxy(a.post(`${t}/services`)).send({ name: 'Intruso', durationMinutes: 30 })],
      ['editar serviço', () => comProxy(a.patch(`${t}/services/${est.corte}`)).send({ priceCents: 1 })],
      ['desativar serviço', () => comProxy(a.post(`${t}/services/${est.corte}/deactivate`))],
      ['reativar serviço', () => comProxy(a.post(`${t}/services/${est.corte}/reactivate`))],
      [
        'criar atendimento',
        () =>
          comProxy(a.post(`${t}/appointments`)).send({
            professionalId: est.ana,
            serviceId: est.corte,
            startAt: new Date(Date.now() + 86_400_000).toISOString(),
            consumer: { mode: 'existing', consumerId: est.consumidor },
          }),
      ],
      ...['cancel', 'confirm', 'start', 'complete', 'no-show'].map((acao): [string, () => request.Test] => [
        `atendimento: ${acao}`,
        () => comProxy(a.post(`${t}/appointments/${reserva}/${acao}`)).send(esperado),
      ]),
      ['remarcar atendimento', () => comProxy(a.post(`${t}/appointments/${reserva}/reschedule`)).send({ ...esperado, startAt: new Date(Date.now() + 86_400_000).toISOString() })],
      [
        'registrar recebimento',
        () => comProxy(a.post(`${t}/payments`)).send({ requestKey: chave(), appointmentId: reserva, amountCents: 5000, method: 'PIX', receivedOn: hoje }),
      ],
      ['estornar recebimento', () => comProxy(a.post(`${t}/payments/${id()}/refund`)).send({ reason: 'tentativa' })],
    ];
    for (const [nome, chamar] of escritas) {
      const r = await chamar();
      expect([r.status, (r.body as { message: string }).message], nome).toEqual([403, expect.stringContaining('não tem permissão')]);
    }
    for (const fechada of ['/consumers/page', '/team', '/dashboard']) expect((await comProxy(a.get(t + fechada))).status, fechada).toBe(403);
    expect(await cadastros()).toEqual(antes);
  });

  it('quem vê só as próprias comissões não ganha a consulta de todas, nem com a agenda e os recebimentos', async () => {
    const est = await estabelecimento('proprias');
    await concluir(est, est.ana, 3);
    await concluir(est, est.bia, 2);
    const p = await pessoa(est, 'ana', ['ATENDIMENTO_PROPRIO_VER', 'COMISSOES_PROPRIAS_VISUALIZAR', ...BASE], est.ana);
    const proprias = async () => (await comProxy(p.agente.get(`/tenants/${est.tenantId}/my-agenda/commissions?${PERIODO}`)).expect(200)).body as { totalAccruedCents: number };
    const antes = await proprias();
    expect(antes.totalAccruedCents).toBe(2000);
    expect(JSON.stringify(antes)).not.toMatch(/Bia|clientPayment/);
    proibido(await relatorio(p.agente, est.tenantId));
    proibido(await comProxy(p.agente.get(`/tenants/${est.tenantId}/commissions?${PERIODO}&professionalId=${est.ana}`)));
    await recusaConfigurar(p.agente, est);
    expect(await areasDaSessao(p.agente, est.tenantId)).toEqual(['AGENDA_PROPRIA_COMISSOES']);

    // Com a consulta de todas, as próprias continuam só as dela; e as duas
    // concessões saem em separado.
    expect((await trocar(est, p.membershipId, ['ATENDIMENTO_PROPRIO_VER', 'COMISSOES_PROPRIAS_VISUALIZAR', ...CONSULTA])).status).toBe(200);
    expect(await proprias()).toEqual(antes);
    expect((await relatorio(p.agente, est.tenantId).expect(200)).body).toMatchObject({ totalAccruedCents: 2500 });
    expect((await trocar(est, p.membershipId, ['ATENDIMENTO_PROPRIO_VER', ...CONSULTA])).status).toBe(200);
    expect((await comProxy(p.agente.get(`/tenants/${est.tenantId}/my-agenda/commissions?${PERIODO}`))).status).toBe(403);
    await relatorio(p.agente, est.tenantId).expect(200);
  });

  it('adicional retirado, outro estabelecimento e modelo anterior: nada é liberado', async () => {
    const est = await estabelecimento('limites');
    const vizinha = await estabelecimento('vizinha');
    await concluir(est, est.ana, 2);
    const p = await pessoa(est, 'edu', CONFIGURA);
    await relatorio(p.agente, est.tenantId).expect(200);

    // Outro estabelecimento: 404 em tudo, e um profissional de lá não existe aqui.
    expect((await relatorio(p.agente, vizinha.tenantId)).status).toBe(404);
    await recusaConfigurar(p.agente, vizinha, 404);
    expect((await comProxy(p.agente.put(`/tenants/${est.tenantId}/commissions/settings/${vizinha.ana}`)).send(REGRA)).status).toBe(404);
    expect((await comProxy(p.agente.get(`/tenants/${est.tenantId}/commissions?professionalId=${vizinha.ana}`))).status).toBe(404);

    // Adicional retirado: a concessão fica guardada, sem efeito, e volta com ele.
    const ajuste = id();
    await q(`INSERT INTO tenant_feature_overrides (id, tenant_id, feature_id, enabled) SELECT $1, $2, id, false FROM features WHERE key = 'COMISSOES'`, [ajuste, est.tenantId]);
    expect((await relatorio(p.agente, est.tenantId)).status).toBe(403);
    for (const [nome, chamar] of configuracoes(p.agente, est)) expect((await chamar()).status, nome).toBe(403);
    expect(await areasDaSessao(p.agente, est.tenantId)).toEqual([]);
    await q(`DELETE FROM tenant_feature_overrides WHERE id = $1`, [ajuste]);
    await relatorio(p.agente, est.tenantId).expect(200);

    // Modelo anterior: as mesmas linhas gravadas e confirmadas não liberam, e
    // a proposta de conversão não as traz.
    await q(`UPDATE memberships SET access_model = 'LEGADO' WHERE id = $1`, [p.membershipId]);
    proibido(await relatorio(p.agente, est.tenantId));
    await recusaConfigurar(p.agente, est);
    const proposta = (await visao(est)).accesses.find((a) => a.membershipId === p.membershipId)!.individualAccess;
    expect([...proposta].sort()).toEqual([...BASE, 'SERVICOS_VISUALIZAR'].sort());
  });
});
