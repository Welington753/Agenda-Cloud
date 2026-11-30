// Serviços pelo GERENTE, PELA API HTTP real (AppModule inteiro, sessão por
// cookie), contra PostgreSQL DESCARTÁVEL. Prova a correção da confirmação do
// gerente na rota de serviços (docs/plans/permissoes-individuais.md, "Resto da
// etapa 1"): até 8f71335 (o piloto), a rota tinha uma prova própria que
// entregava à política os ajustes GRAVADOS, e um gerente não confirmado com
// `SERVICOS_*` em GRANTED consultava, cadastrava, alterava, desativava e
// reativava serviços. Agora ela passa pelo `resolveAuthorizedTenant` comum,
// que aplica `effectiveOverrides`, como as outras áreas.
//
// O gerente não confirmado com concessão gravada é um estado de dados antigos
// (de antes da tela de equipe): a tela atual sempre confirma ao criar ou mudar
// concessões. Por isso só ele é semeado direto no banco; a confirmação é a do
// dono pela tela de equipe (`PUT .../members/:id/permissions`), e os gerentes
// confirmados são criados pela mesma tela (`POST .../team/staff-accounts`).
//
// Banco compartilhado entre os specs: no fim (mesmo com falha), os gerentes são
// suspensos e perdem as concessões, e depois todos os dados deste spec saem.
// Nenhum gerente ativo fica para o levantamento de pilot-team-manager-check.
import { randomUUID } from 'node:crypto';
import { globSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import cookieParser from 'cookie-parser';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { Client } from 'pg';
import { DataSource } from 'typeorm';
import { hashPassword } from '../src/auth/password-hasher.js';
import { buildRuntimeDataSourceOptions } from '../src/database/runtime-data-source.js';
import { effectiveOverrides } from '../src/common/tenant-authorization.js';
import { canManageServices, canViewServices } from '../src/services/service-access.js';
import { SERVICES_FORBIDDEN_MESSAGE } from '../src/services/services.service.js';
import { comTodosOsRecursos } from './support/plano-de-teste.js';
import { legacySubject } from '../src/common/access-evaluation.js';

const url = process.env.DB_E2E_DIRECT_URL;
if (url && !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname)) {
  throw new Error('Este teste exige PostgreSQL descartável local.');
}
const id = () => randomUUID().replaceAll('-', '').slice(0, 24);
const chave = () => `chave-${id()}`;
const SENHA = 'senha-de-teste-forte-1';
const SENHA_DO_GERENTE = 'senha-escolhida-gerente-1';
const TZ = 'America/Sao_Paulo';
const FRONT = 'http://localhost:3000';
const SEGREDO_DO_PROXY = 'segredo-do-proxy-so-para-este-teste-0123456789';

const SV = 'SERVICOS_VISUALIZAR';
const SG = 'SERVICOS_GERENCIAR';
/** Levantamento dos acessos afetados (roda numa cópia restaurada, nunca no piloto). */
const LEVANTAMENTO = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../docs/runbooks/consultas/impacto-servicos-gerente-somente-leitura.sql',
);
const NOVO = { name: 'Escova', durationMinutes: 45, priceCents: 6000 };

type Agente = ReturnType<typeof request.agent>;

describe.skipIf(!url)('serviços do gerente pela API contra PostgreSQL descartável', () => {
  let app: INestApplication;
  let db: DataSource;
  let hash: string;
  const marca = `sger${id().slice(0, 8)}`;
  const planoId = `${marca}pl`;
  const tenants: string[] = [];
  const usuarios: string[] = [];

  const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await db.query(sql, params)) as T[];

  let ip = 0;
  const comProxy = <T extends request.Test>(chamada: T) => {
    ip += 1;
    return chamada
      .set('Origin', FRONT)
      .set('x-agenda-proxy-secret', SEGREDO_DO_PROXY)
      .set('x-agenda-client-ip', `10.72.${Math.floor(ip / 250)}.${ip % 250}`);
  };

  async function entrar(login: string, senha = SENHA): Promise<Agente> {
    const agente = request.agent(app.getHttpServer());
    await comProxy(agente.post('/auth/login')).send({ login, password: senha }).expect(200);
    return agente;
  }
  const reautenticar = (agente: Agente, senha: string) =>
    comProxy(agente.post('/platform/reauth')).send({ password: senha }).expect(204);

  async function usuario(email: string, nome: string) {
    const userId = id();
    usuarios.push(userId);
    await q(`INSERT INTO users (id, name, email, status, email_verified) VALUES ($1, $2, $3, 'ACTIVE', true)`, [userId, nome, email]);
    await q(`INSERT INTO credentials (id, user_id, password_hash, algorithm) VALUES ($1, $2, $3, 'argon2id')`, [id(), userId, hash]);
    return userId;
  }

  async function estabelecimento(nome: string) {
    const tenantId = id();
    tenants.push(tenantId);
    await q(
      `INSERT INTO tenants (id, slug, category, timezone, plan_id, status, access_legacy_since) VALUES ($1, $2, 'OTHER', $3, $4, 'ACTIVE', now())`,
      [tenantId, `${marca}-${nome}`, TZ, planoId],
    );
    await q(`INSERT INTO units (id, tenant_id, name, address, timezone, is_primary) VALUES ($1, $2, $3, '', $4, true)`, [
      id(),
      tenantId,
      `${marca} ${nome}`,
      TZ,
    ]);
    const email = `${marca}-${nome}-dono@example.test`;
    const donoId = await usuario(email, `Dono ${nome}`);
    await q(`INSERT INTO memberships (id, user_id, tenant_id, role) VALUES ($1, $2, $3, 'DONO')`, [id(), donoId, tenantId]);
    const ativo = id();
    const inativo = id();
    await q(
      `INSERT INTO services (id, tenant_id, name, short_description, duration_minutes, price_cents, active)
       VALUES ($1, $3, 'Corte', '', 30, 5000, true), ($2, $3, 'Barba', '', 20, 3000, false)`,
      [ativo, inativo, tenantId],
    );
    const dono = await entrar(email);
    return { tenantId, donoId, dono, ativo, inativo };
  }
  type Est = Awaited<ReturnType<typeof estabelecimento>>;

  /** Gerente de antes da tela de equipe: concessões gravadas, sem a
   * confirmação do dono (`permissions_confirmed_at` NULL). */
  async function gerenteNaoConfirmado(est: Est, nome: string, granted: string[]) {
    const email = `${marca}-${nome}@example.test`;
    const userId = await usuario(email, `Gerente ${nome}`);
    const membershipId = id();
    await q(`INSERT INTO memberships (id, user_id, tenant_id, role, status) VALUES ($1, $2, $3, 'GERENTE', 'ACTIVE')`, [
      membershipId,
      userId,
      est.tenantId,
    ]);
    for (const permission of granted) {
      await q(
        `INSERT INTO membership_permission_overrides (id, tenant_id, membership_id, permission, mode) VALUES ($1, $2, $3, $4::permission, 'GRANTED')`,
        [id(), est.tenantId, membershipId, permission],
      );
    }
    return { userId, membershipId, agente: await entrar(email) };
  }

  /** Vínculo semeado só para o levantamento (sem conta de acesso). */
  async function vinculoSemeado(
    est: Est,
    dados: { role: string; confirmado: boolean; status?: string; ajustes: [string, 'GRANTED' | 'DENIED'][] },
  ) {
    const userId = id();
    usuarios.push(userId);
    await q(`INSERT INTO users (id, name, email, status, email_verified) VALUES ($1, 'Pessoa', $2, 'ACTIVE', true)`, [
      userId,
      `${marca}-${userId}@example.test`,
    ]);
    const membershipId = id();
    await q(
      `INSERT INTO memberships (id, user_id, tenant_id, role, status, permissions_confirmed_at)
       VALUES ($1, $2, $3, $4::establishment_role, $5, CASE WHEN $6 THEN now() END)`,
      [membershipId, userId, est.tenantId, dados.role, dados.status ?? 'ACTIVE', dados.confirmado],
    );
    for (const [permission, mode] of dados.ajustes) {
      await q(
        `INSERT INTO membership_permission_overrides (id, tenant_id, membership_id, permission, mode) VALUES ($1, $2, $3, $4::permission, $5::permission_mode)`,
        [id(), est.tenantId, membershipId, permission, mode],
      );
    }
    return { membershipId, ...dados };
  }

  /** Gerente criado pelo dono na tela de equipe (já confirmado). */
  async function gerenteConfirmado(est: Est, nome: string, permissions: string[]) {
    const username = `${nome}@${marca}`;
    const criado = await comProxy(est.dono.post(`/tenants/${est.tenantId}/team/staff-accounts`))
      .send({ requestKey: chave(), role: 'GERENTE', professionalId: null, name: `Gerente ${nome}`, username, permissions, password: SENHA_DO_GERENTE })
      .expect(200);
    const corpo = criado.body as { userId: string; membershipId: string };
    usuarios.push(corpo.userId);
    return { ...corpo, agente: await entrar(username, SENHA_DO_GERENTE) };
  }

  /** O dono troca as concessões pela tela, a partir do que ela mostra. */
  async function conceder(est: Est, membershipId: string, granted: string[]) {
    const visao = await comProxy(est.dono.get(`/tenants/${est.tenantId}/team`)).expect(200);
    const atual = (visao.body.accesses as { membershipId: string; grantedPermissions: string[] }[]).find((a) => a.membershipId === membershipId)!;
    return comProxy(est.dono.put(`/tenants/${est.tenantId}/team/members/${membershipId}/permissions`)).send({
      expectedGranted: atual.grantedPermissions,
      granted,
    });
  }

  const listar = (a: Agente, t: string) => comProxy(a.get(`/tenants/${t}/services`));
  const cadastrar = (a: Agente, t: string, corpo: Record<string, unknown> = NOVO) => comProxy(a.post(`/tenants/${t}/services`)).send(corpo);
  const alterar = (a: Agente, t: string, s: string, corpo: Record<string, unknown> = { name: 'Alterado', priceCents: 1 }) =>
    comProxy(a.patch(`/tenants/${t}/services/${s}`)).send(corpo);
  const desativar = (a: Agente, t: string, s: string) => comProxy(a.post(`/tenants/${t}/services/${s}/deactivate`));
  const reativar = (a: Agente, t: string, s: string) => comProxy(a.post(`/tenants/${t}/services/${s}/reactivate`));

  /** As cinco operações sobre o estabelecimento (consulta e cada escrita),
   * uma depois da outra. */
  const todas = async (a: Agente, est: Est): Promise<request.Response[]> => {
    const respostas: request.Response[] = [];
    respostas.push(await listar(a, est.tenantId));
    respostas.push(await cadastrar(a, est.tenantId));
    respostas.push(await alterar(a, est.tenantId, est.ativo));
    respostas.push(await desativar(a, est.tenantId, est.ativo));
    respostas.push(await reativar(a, est.tenantId, est.inativo));
    return respostas;
  };

  /** Retrato das linhas de serviço do estabelecimento (todas as colunas). */
  const retrato = async (tenantId: string) =>
    (
      await q<{ r: string | null; n: number }>(
        `SELECT md5(string_agg(row_to_json(s)::text, '|' ORDER BY s.id)) AS r, count(*)::int AS n FROM services s WHERE tenant_id = $1`,
        [tenantId],
      )
    )[0];

  const proibido = (r: request.Response) => expect({ status: r.status, message: r.body.message }).toEqual({ status: 403, message: SERVICES_FORBIDDEN_MESSAGE });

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
      comTodosOsRecursos(`INSERT INTO plans (id, code, name, short_description, max_professionals, max_units) VALUES ($1, $1, 'Plano fictício', '', 5, 1)`),
      [planoId],
    );
  });

  afterAll(async () => {
    try {
      if (db?.isInitialized && tenants.length) {
        // Primeiro, e sozinho: nenhum gerente deste spec fica ativo nem com
        // concessão, mesmo que a remoção abaixo falhe.
        await q(`UPDATE memberships SET status = 'SUSPENDED' WHERE tenant_id = ANY($1::varchar[]) AND role = 'GERENTE'`, [tenants]);
        await q(`DELETE FROM membership_permission_overrides WHERE tenant_id = ANY($1::varchar[])`, [tenants]);
        // Depois, todos os dados deste spec, numa transação.
        await db.transaction(async (m) => {
          const por = (sql: string, params: unknown[]) => m.query(sql, params);
          await por(
            `DELETE FROM audit_logs WHERE tenant_id = ANY($1::varchar[]) OR actor_user_id = ANY($2::varchar[]) OR target_user_id = ANY($2::varchar[])`,
            [tenants, usuarios],
          );
          for (const tabela of ['memberships', 'services', 'units']) {
            await por(`DELETE FROM ${tabela} WHERE tenant_id = ANY($1::varchar[])`, [tenants]);
          }
          await por(`DELETE FROM tenants WHERE id = ANY($1::varchar[])`, [tenants]);
          await por(`DELETE FROM users WHERE id = ANY($1::varchar[])`, [usuarios]);
          await por(`DELETE FROM plans WHERE id = $1`, [planoId]);
        });
        const [sobras] = await q<{ n: number }>(
          `SELECT ((SELECT count(*) FROM tenants WHERE id = ANY($1::varchar[])) + (SELECT count(*) FROM users WHERE id = ANY($2::varchar[])))::int AS n`,
          [tenants, usuarios],
        );
        expect(sobras.n).toBe(0);
      }
    } finally {
      await app?.close();
      if (db?.isInitialized) await db.destroy();
    }
  });

  it('gerente não confirmado com ver e gerenciar gravados: 403 em consultar, cadastrar, alterar, desativar e reativar, sem gravar nada; depois da confirmação do dono, opera', async () => {
    const est = await estabelecimento('confirmacao');
    const g = await gerenteNaoConfirmado(est, 'antigo', [SV, SG]);
    const antes = await retrato(est.tenantId);
    expect(antes.n).toBe(2);

    for (const resposta of await todas(g.agente, est)) proibido(resposta);
    expect(await retrato(est.tenantId)).toEqual(antes);
    // As concessões continuam gravadas, só não valem.
    const [vinculo] = await q(`SELECT permissions_confirmed_at IS NOT NULL AS confirmado FROM memberships WHERE id = $1`, [g.membershipId]);
    expect(vinculo).toEqual({ confirmado: false });

    // A tela de equipe mostra o que vale (nada); o dono confirma as duas.
    await reautenticar(est.dono, SENHA);
    expect((await conceder(est, g.membershipId, [SV, SG])).status).toBe(200);
    const [confirmado] = await q(`SELECT permissions_confirmed_at IS NOT NULL AS confirmado FROM memberships WHERE id = $1`, [g.membershipId]);
    expect(confirmado).toEqual({ confirmado: true });

    // Vale já na requisição seguinte, com a mesma sessão.
    const lista = await listar(g.agente, est.tenantId).expect(200);
    expect((lista.body.services as { id: string }[]).map((s) => s.id).sort()).toEqual([est.ativo, est.inativo].sort());
    const criado = (await cadastrar(g.agente, est.tenantId).expect(201)).body.service as { id: string };
    expect(await q(`SELECT tenant_id, name, duration_minutes, price_cents::int AS price_cents, active FROM services WHERE id = $1`, [criado.id])).toEqual([
      { tenant_id: est.tenantId, name: 'Escova', duration_minutes: 45, price_cents: 6000, active: true },
    ]);
    await alterar(g.agente, est.tenantId, est.ativo, { name: 'Corte novo', priceCents: 5500 }).expect(200);
    await desativar(g.agente, est.tenantId, est.ativo).expect(200);
    await reativar(g.agente, est.tenantId, est.inativo).expect(200);
    expect(await q(`SELECT id, name, price_cents::int AS price_cents, active FROM services WHERE tenant_id = $1 AND id = ANY($2::varchar[]) ORDER BY name`, [est.tenantId, [est.ativo, est.inativo]])).toEqual([
      { id: est.inativo, name: 'Barba', price_cents: 3000, active: true },
      { id: est.ativo, name: 'Corte novo', price_cents: 5500, active: false },
    ]);
  });

  it('gerente confirmado sem a concessão de serviços: 403 nas cinco operações, sem gravar; só com a consulta, consulta e não escreve', async () => {
    const est = await estabelecimento('sem-concessao');
    await reautenticar(est.dono, SENHA);
    const g = await gerenteConfirmado(est, 'agenda', ['AGENDA_VISUALIZAR', 'PROFISSIONAIS_VISUALIZAR']);
    const antes = await retrato(est.tenantId);

    for (const resposta of await todas(g.agente, est)) proibido(resposta);
    expect(await retrato(est.tenantId)).toEqual(antes);

    expect((await conceder(est, g.membershipId, ['AGENDA_VISUALIZAR', 'PROFISSIONAIS_VISUALIZAR', SV])).status).toBe(200);
    const [consulta, ...escritas] = await todas(g.agente, est);
    expect(consulta.status).toBe(200);
    for (const resposta of escritas) proibido(resposta);
    expect(await retrato(est.tenantId)).toEqual(antes);
  });

  it('dono e gerente confirmado com as concessões seguem operando (comportamento preservado)', async () => {
    const est = await estabelecimento('preservado');
    await reautenticar(est.dono, SENHA);
    await listar(est.dono, est.tenantId).expect(200);
    await alterar(est.dono, est.tenantId, est.ativo, { name: 'Do dono' }).expect(200);
    const g = await gerenteConfirmado(est, 'servicos', [SV, SG]);
    const [consulta, cadastro, alteracao, desativacao, reativacao] = await todas(g.agente, est);
    expect([consulta.status, cadastro.status, alteracao.status, desativacao.status, reativacao.status]).toEqual([200, 201, 200, 200, 200]);
  });

  it('isolamento: o gerente confirmado com tudo de um estabelecimento não alcança serviço de outro, nem por id', async () => {
    const a = await estabelecimento('iso-a');
    const b = await estabelecimento('iso-b');
    await reautenticar(a.dono, SENHA);
    const g = await gerenteConfirmado(a, 'iso', [SV, SG]);
    // Um gerente não confirmado de B com a concessão gravada também não alcança A.
    const antigoB = await gerenteNaoConfirmado(b, 'antigo-b', [SV, SG]);
    const antesB = await retrato(b.tenantId);
    const antesA = await retrato(a.tenantId);

    // Pelo caminho de B: sem vínculo, 404 (nunca 403), sem ids de B na resposta.
    for (const resposta of await todas(g.agente, b)) {
      expect(resposta.status).toBe(404);
      expect(JSON.stringify(resposta.body)).not.toContain(b.ativo);
    }
    // Pelo caminho de A, com ids de B: não acha.
    for (const resposta of [
      await alterar(g.agente, a.tenantId, b.ativo),
      await desativar(g.agente, a.tenantId, b.ativo),
      await reativar(g.agente, a.tenantId, b.inativo),
    ]) {
      expect(resposta.status).toBe(404);
    }
    const listaA = (await listar(g.agente, a.tenantId).expect(200)).body.services as { id: string }[];
    expect(listaA.map((s) => s.id).sort()).toEqual([a.ativo, a.inativo].sort());
    // O gerente antigo de B: 404 em A, 403 em B.
    for (const resposta of await todas(antigoB.agente, a)) expect(resposta.status).toBe(404);
    for (const resposta of await todas(antigoB.agente, b)) proibido(resposta);

    expect(await retrato(b.tenantId)).toEqual(antesB);
    expect(await retrato(a.tenantId)).toEqual(antesA);
  });

  it('levantamento dos acessos afetados: só leitura, e lista exatamente quem a correção recusa (pela política, antes e depois)', async () => {
    const est = await estabelecimento('levantamento');
    const semeados = [
      await vinculoSemeado(est, { role: 'GERENTE', confirmado: false, ajustes: [[SV, 'GRANTED'], [SG, 'GRANTED']] }),
      await vinculoSemeado(est, { role: 'GERENTE', confirmado: false, ajustes: [[SV, 'GRANTED']] }),
      await vinculoSemeado(est, { role: 'GERENTE', confirmado: false, ajustes: [[SV, 'GRANTED'], [SG, 'DENIED']] }),
      await vinculoSemeado(est, { role: 'GERENTE', confirmado: false, status: 'SUSPENDED', ajustes: [[SV, 'GRANTED'], [SG, 'GRANTED']] }),
      await vinculoSemeado(est, { role: 'GERENTE', confirmado: false, ajustes: [[SG, 'GRANTED']] }),
      await vinculoSemeado(est, { role: 'GERENTE', confirmado: false, ajustes: [[SV, 'DENIED'], [SG, 'GRANTED']] }),
      await vinculoSemeado(est, { role: 'GERENTE', confirmado: false, ajustes: [['AGENDA_VISUALIZAR', 'GRANTED']] }),
      await vinculoSemeado(est, { role: 'GERENTE', confirmado: true, ajustes: [[SV, 'GRANTED'], [SG, 'GRANTED']] }),
      await vinculoSemeado(est, { role: 'PROFISSIONAL', confirmado: false, ajustes: [[SV, 'GRANTED'], [SG, 'GRANTED']] }),
      await vinculoSemeado(est, { role: 'RECEPCIONISTA', confirmado: false, ajustes: [[SV, 'GRANTED']] }),
    ];

    const cliente = new Client({ connectionString: url, ssl: { rejectUnauthorized: true } });
    await cliente.connect();
    let respostas: { command: string; rows: Record<string, unknown>[] }[];
    try {
      respostas = (await cliente.query(readFileSync(LEVANTAMENTO, 'utf8'))) as unknown as typeof respostas;
    } finally {
      await cliente.end();
    }
    const comandos = respostas.map((r) => r.command);
    expect(comandos[0]).toBe('BEGIN');
    expect(comandos.at(-1)).toBe('ROLLBACK');
    expect(comandos.filter((c) => !['BEGIN', 'SET', 'SELECT', 'ROLLBACK'].includes(c))).toEqual([]);
    expect(JSON.stringify(respostas.map((r) => r.rows))).not.toContain('@example.test');

    const listados = respostas
      .flatMap((r) => r.rows)
      .filter((l) => l.tenant_id === est.tenantId)
      .map((l) => ({ membershipId: l.membership_id, situacao: l.situacao_do_vinculo, consultar: l.perde_consultar, gerenciar: l.perde_gerenciar }));
    // A mesma resposta pela política: o que o piloto (ajustes gravados) deixava
    // e a rota corrigida (ajustes que valem) recusa.
    const ajustes = (v: (typeof semeados)[number]) => v.ajustes.map(([permission, mode]) => ({ permission, mode })) as never[];
    const perde = (v: (typeof semeados)[number], pode: typeof canViewServices) =>
      pode(legacySubject(v.role), ajustes(v)) && !pode(legacySubject(v.role), effectiveOverrides(legacySubject(v.role), v.confirmado, ajustes(v)));
    const esperados = semeados
      .filter((v) => perde(v, canViewServices))
      .map((v) => ({ membershipId: v.membershipId, situacao: v.status ?? 'ACTIVE', consultar: true, gerenciar: perde(v, canManageServices) }));
    expect(listados.sort((a, b) => String(a.membershipId).localeCompare(String(b.membershipId)))).toEqual(
      esperados.sort((a, b) => a.membershipId.localeCompare(b.membershipId)),
    );
    expect(esperados.map((e) => [e.situacao, e.gerenciar]).sort()).toEqual([
      ['ACTIVE', false],
      ['ACTIVE', false],
      ['ACTIVE', true],
      ['SUSPENDED', true],
    ]);
    // Ninguém perde gerenciar sem perder consultar.
    expect(semeados.filter((v) => perde(v, canManageServices) && !perde(v, canViewServices))).toEqual([]);
  });
});
