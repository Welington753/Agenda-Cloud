// Migrations da etapa 2 das permissões individuais (29 PermissionModelEnumValues
// e 30 PermissionAccessModel; docs/plans/permissoes-individuais.md, seção 5.1)
// com o runtime COMPILADO (`dist-migrations`, o mesmo do CI e do piloto),
// cada cenário num banco TEMPORÁRIO próprio, criado e apagado aqui:
//
// 1. a partir das 28, com vínculos de todos os papéis (confirmados ou não,
//    com ajustes ignorados, conflitantes e restrições do dono): pelo modo
//    `each` e pelo caminho do piloto (uma por vez). Vínculos e ajustes ficam
//    byte a byte iguais e todos ficam LEGADO e sem cargo. O ALCANCE REAL (os
//    serviços de verdade, por vínculo, test/alcance-real) é coletado depois
//    da 30, e linhas APPROVAL e dos valores novos em todos os vínculos não o
//    mudam: no LEGADO são lidas como não concedidas. Até o #165 o alcance
//    também era coletado em 28 e entre a 29 e a 30, com o código da etapa 2;
//    desde a etapa 3 o código lê `access_model` e só roda com a 30 (o
//    manifesto já recusa subir sem ela). A igualdade com o piloto fica em
//    alcance-real-postgres.db-e2e-spec.ts, e a aplicação anterior sobre o
//    banco migrado, no ensaio da seção 5.5;
// 2. os CHECKs das colunas novas, e um vínculo gravado como a API grava hoje
//    (sem as colunas) fica LEGADO;
// 3. falha da 30 seguida de retomada: a 29 fica confirmada, a 30 é desfeita
//    por inteiro, e a segunda execução aplica só a 30;
// 4. down da 30 (só em banco descartável) apaga só as colunas; a 30 volta a
//    aplicar.
//
// Dados fictícios: prova o código, não o piloto. O ensaio numa cópia
// restaurada de um backup novo é outra etapa, antes de publicar.
import { randomUUID } from 'node:crypto';
import { existsSync, globSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Client } from 'pg';
import { DataSource } from 'typeorm';
import { buildRuntimeDataSourceOptions } from '../src/database/runtime-data-source.js';
import { PERMISSION_MODEL_PERMISSIONS } from '../src/migrations/1794700800000-PermissionModelEnumValues.js';
import { comTodosOsRecursos } from './support/plano-de-teste.js';
import { coletarAlcance } from './alcance-real/coletar-alcance.js';

const url = process.env.DB_E2E_DIRECT_URL;
if (url && !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname)) {
  throw new Error('Este teste exige PostgreSQL descartável local.');
}
const FONTE_COMPILADA = new URL('../dist-migrations/database/migrations-data-source.js', import.meta.url);
const ULTIMA_ANTES = 'SalesModule1794614400000';
const ENUMS = 'PermissionModelEnumValues1794700800000';
const MODELO = 'PermissionAccessModel1794787200000';
/** Etapa 4: colunas de quem autorizou. O código desta versão já as lê, então
 * a coleta do alcance real roda depois dela (o conteúdo das 29 e 30 é conferido antes). */
const AUTORIZACAO = 'ApprovalColumns1794873600000';
/** Etapa 5: o caixa. Os serviços desta versão leem as colunas dele, então a coleta roda depois dela. */
const CAIXA_ENUMS = 'CashEnumValues1794960000000';
const CAIXA = 'CashSessions1795046400000';
/** Cadastro rápido do Balcão: os serviços de clientes leem `tax_document`, então a coleta roda depois dela. */
const CLIENTE_OPCIONAL = 'ConsumerOptionalContact1795132800000';
/** Venda digitada: os serviços de vendas leem `sales.kind`, então a coleta roda depois dela. */
const DIGITADA_ENUMS = 'TypedSaleEnumValues1795219200000';
const DIGITADA = 'TypedSale1795305600000';
const ESPERA_ENUMS = 'SaleDraftEnumValues1795392000000';
const ESPERA = 'SaleDrafts1795478400000';
const PDV = 'ProductPdvAvailability1795564800000';
/** Pedidos de guardar em espera. */
const PEDIDOS_DA_ESPERA = 'SaleDraftRequests1795651200000';
/** Caixa obrigatório no PDV: a última do manifesto; a coleta roda com o schema completo desta versão. */
const CAIXA_NO_PDV = 'PdvCashRequirement1795737600000';
const OPCOES = { agora: new Date('2026-11-27T15:00:00.000Z'), de: '2026-11-01', ate: '2026-11-30', dia: '2026-11-28' };

type Opcoes = ConstructorParameters<typeof DataSource>[0];
const id = () => randomUUID().replaceAll('-', '').slice(0, 24);

describe.skipIf(!url)('migrations das permissões individuais (etapa 2) contra PostgreSQL descartável', () => {
  const criados: string[] = [];
  let construirOpcoes: (u: string) => Opcoes;
  let entidades: (new () => object)[] = [];

  const urlDe = (banco: string) => {
    const u = new URL(url!);
    u.pathname = `/${banco}`;
    return u.toString();
  };

  async function comCliente<T>(alvo: string, fn: (client: Client) => Promise<T>): Promise<T> {
    const client = new Client({ connectionString: alvo, ssl: { rejectUnauthorized: true } });
    await client.connect();
    try {
      return await fn(client);
    } finally {
      await client.end();
    }
  }

  async function novoBanco(): Promise<string> {
    const banco = `perm_mig_${randomUUID().replaceAll('-', '').slice(0, 14)}`;
    await comCliente(url!, (c) => c.query(`CREATE DATABASE "${banco}"`));
    criados.push(banco);
    return banco;
  }

  /** Roda as migrations compiladas até `ate`, inclusive. */
  async function migrar(banco: string, ate: string, transaction: 'all' | 'each' = 'each') {
    const ds = new DataSource({ ...construirOpcoes(urlDe(banco)), logging: false } as Opcoes);
    await ds.initialize();
    try {
      const nomes = ds.migrations.map((m) => m.name ?? m.constructor.name);
      ds.migrations.splice(nomes.indexOf(ate) + 1);
      return (await ds.runMigrations({ transaction })).map((m) => m.name);
    } finally {
      await ds.destroy();
    }
  }

  async function desfazerUltima(banco: string) {
    const ds = new DataSource({ ...construirOpcoes(urlDe(banco)), logging: false } as Opcoes);
    await ds.initialize();
    try {
      await ds.undoLastMigration({ transaction: 'each' });
    } finally {
      await ds.destroy();
    }
  }

  /** O runtime da API (entidades de hoje), sobre o banco temporário. */
  async function comRuntime<T>(banco: string, fn: (db: DataSource) => Promise<T>): Promise<T> {
    const db = new DataSource({ ...buildRuntimeDataSourceOptions(urlDe(banco)), entities: entidades, logging: ['error'] });
    await db.initialize();
    try {
      return await fn(db);
    } finally {
      await db.destroy();
    }
  }

  interface Estado {
    migrations: string[];
    enums: string[];
    colunas: string[];
    restricoes: string[];
    /** Colunas que já existiam, de cada vínculo, e todos os ajustes. */
    vinculos: string;
    ajustes: string;
    modelos: { access_model: string; job_title: string | null; n: number }[];
  }

  const estado = (banco: string): Promise<Estado> =>
    comCliente(urlDe(banco), async (c) => {
      const lista = async (sql: string) => (await c.query<{ v: string }>(sql)).rows.map((r) => r.v);
      const temColuna = (await lista(`SELECT column_name AS v FROM information_schema.columns WHERE table_name = 'memberships' AND column_name = 'access_model'`)).length > 0;
      return {
        migrations: await lista('SELECT name AS v FROM typeorm_migrations ORDER BY id'),
        enums: await lista(
          `SELECT t.typname || '.' || e.enumlabel AS v FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
            WHERE e.enumlabel IN (${[...PERMISSION_MODEL_PERMISSIONS, 'APPROVAL'].map((v) => `'${v}'`).join(', ')}) ORDER BY 1`,
        ),
        colunas: await lista(
          `SELECT column_name || ' ' || data_type || COALESCE('(' || character_maximum_length || ')', '') || ' ' || is_nullable || ' ' || COALESCE(column_default, '-') AS v
             FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'memberships'
              AND column_name IN ('access_model', 'job_title') ORDER BY 1`,
        ),
        restricoes: await lista(
          `SELECT conname AS v FROM pg_constraint WHERE conrelid = 'memberships'::regclass
              AND conname IN ('ck_memberships_access_model', 'ck_memberships_job_title') ORDER BY 1`,
        ),
        vinculos: (
          await c.query<{ h: string }>(
            `SELECT md5(COALESCE(string_agg(concat_ws(':', id, user_id, tenant_id, role, professional_id, status, created_at,
                    status_changed_at, status_changed_by_user_id, permissions_confirmed_at), ',' ORDER BY id), '')) AS h FROM memberships`,
          )
        ).rows[0].h,
        ajustes: (
          await c.query<{ h: string }>(
            `SELECT md5(COALESCE(string_agg(concat_ws(':', id, tenant_id, membership_id, permission, mode), ',' ORDER BY id), '')) AS h
               FROM membership_permission_overrides`,
          )
        ).rows[0].h,
        modelos: temColuna
          ? (await c.query(`SELECT access_model, job_title, count(*)::int AS n FROM memberships GROUP BY 1, 2 ORDER BY 1, 2`)).rows
          : [],
      };
    });

  const TODOS_OS_ENUMS = [...PERMISSION_MODEL_PERMISSIONS.map((p) => `permission.${p}`), 'permission_mode.APPROVAL'].sort();
  const COLUNAS = ["access_model character varying(20) NO 'LEGADO'::character varying", 'job_title character varying(40) YES -'];
  const RESTRICOES = ['ck_memberships_access_model', 'ck_memberships_job_title'];

  /** Um estabelecimento com todos os recursos e vínculos de todos os papéis,
   * como o piloto pode ter hoje. Devolve o id do estabelecimento. */
  async function semear(banco: string): Promise<string> {
    return comCliente(urlDe(banco), async (c) => {
      const marca = `pm${id().slice(0, 8)}`;
      const planId = id();
      await c.query(
        comTodosOsRecursos(`INSERT INTO plans (id, code, name, short_description, max_professionals, max_units) VALUES ($1, $2, 'Plano', '', 20, 1)`),
        [planId, marca],
      );
      const t = id();
      const unitId = id();
      await c.query(
        `INSERT INTO tenants (id, slug, category, timezone, plan_id, status, access_legacy_since) VALUES ($1, $2, 'OTHER', 'America/Sao_Paulo', $3, 'ACTIVE', now())`,
        [t, marca, planId],
      );
      await c.query(`INSERT INTO units (id, tenant_id, name, address, timezone, is_primary) VALUES ($1, $2, 'Unidade', '', 'America/Sao_Paulo', true)`, [unitId, t]);
      await c.query(`INSERT INTO tenant_feature_overrides (id, tenant_id, feature_id, enabled) SELECT $1, $2, id, true FROM features WHERE key = 'VENDAS'`, [id(), t]);
      const serviceId = id();
      await c.query(`INSERT INTO services (id, tenant_id, name, short_description, duration_minutes, price_cents) VALUES ($1, $2, 'Corte', '', 60, 5000)`, [serviceId, t]);
      const consumerId = id();
      await c.query(`INSERT INTO consumers (id, tenant_id, name, whatsapp, whatsapp_normalized) VALUES ($1, $2, 'Cliente Fictício', '11999990000', $3)`, [
        consumerId,
        t,
        `5511${Math.floor(Math.random() * 1e9)}`,
      ]);
      const profissionais: Record<'ativo' | 'gerente' | 'inativo', string> = { ativo: id(), gerente: id(), inativo: id() };
      for (const [nome, professionalId] of Object.entries(profissionais)) {
        await c.query(
          `INSERT INTO professionals (id, tenant_id, name, avatar_initials, avatar_color, active) VALUES ($1, $2, $3, 'PX', '#000000', $4)`,
          [professionalId, t, `Profissional ${nome}`, nome !== 'inativo'],
        );
        await c.query(`INSERT INTO professional_services (id, tenant_id, professional_id, service_id) VALUES ($1, $2, $3, $4)`, [id(), t, professionalId, serviceId]);
        const appointmentId = id();
        const inicio = new Date('2026-11-10T13:00:00.000Z');
        await c.query(
          `INSERT INTO appointments (id, tenant_id, unit_id, consumer_id, consumer_name_snapshot, consumer_whatsapp_snapshot, professional_id, start_at, end_at, status, notes)
           VALUES ($1, $2, $3, $4, 'Cliente Fictício', '11999990000', $5, $6, $7, 'COMPLETED'::appointment_status, 'observação interna')`,
          [appointmentId, t, unitId, consumerId, professionalId, inicio, new Date(inicio.getTime() + 3_600_000)],
        );
        await c.query(
          `INSERT INTO appointment_items (id, tenant_id, appointment_id, service_id, duration_minutes_snapshot, price_cents_snapshot) VALUES ($1, $2, $3, $4, 60, 5000)`,
          [id(), t, appointmentId, serviceId],
        );
      }
      const tudo = [
        'AGENDA_VISUALIZAR', 'AGENDA_GERENCIAR', 'AGENDAMENTO_CRIAR', 'SOLICITACOES_VISUALIZAR', 'PROFISSIONAIS_VISUALIZAR',
        'SERVICOS_VISUALIZAR', 'SERVICOS_GERENCIAR', 'CONSUMIDORES_VISUALIZAR', 'RECEBIMENTOS_VISUALIZAR', 'RECEBIMENTOS_REGISTRAR',
        'COMISSOES_VISUALIZAR', 'ESTOQUE_VISUALIZAR', 'ESTOQUE_GERENCIAR', 'VENDAS_VISUALIZAR', 'VENDAS_REGISTRAR', 'VENDAS_RECEBER',
      ];
      const proprias = ['ATENDIMENTO_PROPRIO_INICIAR', 'ATENDIMENTO_PROPRIO_CONCLUIR', 'COMISSOES_PROPRIAS_VISUALIZAR'];
      const G = (...ps: string[]) => ps.map((p) => [p, 'GRANTED'] as const);
      const D = (...ps: string[]) => ps.map((p) => [p, 'DENIED'] as const);
      const vinculos: { role: string; confirmado?: boolean; professionalId?: string; status?: string; ajustes?: (readonly [string, string])[] }[] = [
        { role: 'DONO' },
        { role: 'DONO', ajustes: D('AGENDA_VISUALIZAR', 'RECEBIMENTOS_VISUALIZAR', 'SERVICOS_GERENCIAR') },
        { role: 'GERENTE', confirmado: true, ajustes: G(...tudo) },
        { role: 'GERENTE', confirmado: true, ajustes: [...G(...tudo.filter((p) => p !== 'PROFISSIONAIS_VISUALIZAR')), ...D('PROFISSIONAIS_VISUALIZAR')] },
        { role: 'GERENTE', confirmado: false, ajustes: G(...tudo, ...proprias) },
        { role: 'GERENTE', confirmado: true, professionalId: profissionais.gerente, ajustes: G('AGENDA_VISUALIZAR', 'PROFISSIONAIS_VISUALIZAR', ...proprias) },
        { role: 'PROFISSIONAL', professionalId: profissionais.ativo, ajustes: G(...proprias, 'VENDAS_REGISTRAR') },
        { role: 'PROFISSIONAL', professionalId: profissionais.inativo, ajustes: G(...proprias) },
        { role: 'PROFISSIONAL', ajustes: G(...proprias) },
        { role: 'RECEPCIONISTA', ajustes: G('VENDAS_REGISTRAR', 'VENDAS_RECEBER') },
        { role: 'RECEPCIONISTA', ajustes: G('ESTOQUE_VISUALIZAR', 'AGENDA_VISUALIZAR', ...proprias) },
        // Suspenso no fim: nenhum GERENTE ativo fica nos levantamentos.
        { role: 'GERENTE', confirmado: true, status: 'SUSPENDED', ajustes: G(...tudo) },
      ];
      for (const [i, v] of vinculos.entries()) {
        const userId = id();
        await c.query(`INSERT INTO users (id, name, email, status, email_verified) VALUES ($1, $2, $3, 'ACTIVE', true)`, [
          userId,
          `Pessoa ${i}`,
          `${marca}-${i}@example.test`,
        ]);
        const membershipId = id();
        await c.query(
          `INSERT INTO memberships (id, user_id, tenant_id, role, professional_id, status, permissions_confirmed_at)
           VALUES ($1, $2, $3, $4::establishment_role, $5, $6, CASE WHEN $7 THEN now() END)`,
          [membershipId, userId, t, v.role, v.professionalId ?? null, v.status ?? 'ACTIVE', v.confirmado ?? false],
        );
        for (const [permission, mode] of v.ajustes ?? []) {
          await c.query(
            `INSERT INTO membership_permission_overrides (id, tenant_id, membership_id, permission, mode) VALUES ($1, $2, $3, $4::permission, $5::permission_mode)`,
            [id(), t, membershipId, permission, mode],
          );
        }
      }
      return t;
    });
  }

  const coletar = (banco: string, tenantId: string) =>
    comRuntime(banco, (db) => coletarAlcance(db, { ...OPCOES, estabelecimentos: [tenantId] }));

  function conferirAplicada(e: Estado, antes?: Estado) {
    expect(e.migrations.slice(-3)).toEqual([ULTIMA_ANTES, ENUMS, MODELO]);
    expect(e.migrations).toHaveLength(30);
    expect(e.enums).toEqual(TODOS_OS_ENUMS);
    expect(e.colunas).toEqual(COLUNAS);
    expect(e.restricoes).toEqual(RESTRICOES);
    // Ninguém passa para INDIVIDUAL e ninguém ganha cargo.
    expect(e.modelos.every((m) => m.access_model === 'LEGADO' && m.job_title === null)).toBe(true);
    if (antes) {
      expect(e.vinculos).toBe(antes.vinculos);
      expect(e.ajustes).toBe(antes.ajustes);
    }
  }

  beforeAll(async () => {
    if (!existsSync(FONTE_COMPILADA)) throw new Error('Rode `npm run build:migrations-runtime` antes deste teste.');
    ({ buildMigrationsDataSourceOptions: construirOpcoes } = (await import(FONTE_COMPILADA.href)) as {
      buildMigrationsDataSourceOptions: (u: string) => Opcoes;
    });
    const aqui = path.dirname(fileURLToPath(import.meta.url));
    entidades = [];
    for (const file of globSync(path.join(aqui, '../src/entities/**/*.entity.ts'))) {
      const exports = (await import(pathToFileURL(file).href)) as Record<string, unknown>;
      for (const value of Object.values(exports)) if (typeof value === 'function') entidades.push(value as new () => object);
    }
  });

  afterAll(async () => {
    for (const banco of criados) {
      await comCliente(url!, (c) => c.query(`DROP DATABASE IF EXISTS "${banco}" WITH (FORCE)`));
    }
  });

  it('1. a partir das 28 com vínculos de todos os papéis: each e uma por vez; vínculos e ajustes idênticos, todos LEGADO; alcance real estável depois da 30', async () => {
    for (const umaPorVez of [false, true]) {
      const banco = await novoBanco();
      await migrar(banco, ULTIMA_ANTES);
      const tenantId = await semear(banco);
      const antes = await estado(banco);
      expect(antes.migrations).toHaveLength(28);
      expect(antes.enums).toEqual([]);
      expect(antes.colunas).toEqual([]);

      if (umaPorVez) {
        // Execução 1: só a 29, confirmada ao sair (a 30 fora do DataSource).
        expect(await migrar(banco, ENUMS, 'all')).toEqual([ENUMS]);
        const meio = await estado(banco);
        expect(meio.migrations.at(-1)).toBe(ENUMS);
        expect(meio.enums).toEqual(TODOS_OS_ENUMS);
        expect(meio.colunas).toEqual([]);
        expect(meio.vinculos).toBe(antes.vinculos);
        // Execução 2, conexão nova: só a 30.
        expect(await migrar(banco, MODELO, 'all')).toEqual([MODELO]);
      } else {
        expect(await migrar(banco, MODELO)).toEqual([ENUMS, MODELO]);
      }
      const depois = await estado(banco);
      conferirAplicada(depois, antes);
      expect(depois.modelos).toEqual([{ access_model: 'LEGADO', job_title: null, n: 12 }]);
      expect(await migrar(banco, CAIXA_NO_PDV)).toEqual([AUTORIZACAO, CAIXA_ENUMS, CAIXA, CLIENTE_OPCIONAL, DIGITADA_ENUMS, DIGITADA, ESPERA_ENUMS, ESPERA, PDV, PEDIDOS_DA_ESPERA, CAIXA_NO_PDV]);
      const alcanceDepois = await coletar(banco, tenantId);
      expect(alcanceDepois.vinculos).toHaveLength(12);
      expect(JSON.stringify(alcanceDepois)).not.toContain('QueryFailedError');

      if (umaPorVez) {
        // Linhas que só as etapas 3 e 4 vão gravar: APPROVAL em tudo o que o
        // vínculo não tem gravado e os valores novos em GRANTED. O alcance
        // real não muda: são lidas como não concedidas.
        await comCliente(urlDe(banco), async (c) => {
          await c.query(
            `INSERT INTO membership_permission_overrides (id, tenant_id, membership_id, permission, mode)
             SELECT substr(md5(m.id || p.v), 1, 24), m.tenant_id, m.id, p.v::permission,
                    CASE WHEN p.v = ANY($2::text[]) THEN 'GRANTED' ELSE 'APPROVAL' END::permission_mode
               FROM memberships m CROSS JOIN unnest(enum_range(NULL::permission)::text[]) AS p(v)
              WHERE m.tenant_id = $1
                AND NOT EXISTS (SELECT 1 FROM membership_permission_overrides o WHERE o.membership_id = m.id AND o.permission::text = p.v)`,
            [tenantId, [...PERMISSION_MODEL_PERMISSIONS]],
          );
          const { rows } = await c.query<{ mode: string; n: number }>(
            `SELECT mode::text, count(*)::int AS n FROM membership_permission_overrides WHERE tenant_id = $1 GROUP BY 1 ORDER BY 1`,
            [tenantId],
          );
          expect(rows.map((r) => r.mode)).toEqual(['APPROVAL', 'DENIED', 'GRANTED']);
        });
        expect(await coletar(banco, tenantId)).toEqual(alcanceDepois);
      }
    }
  }, 600_000);

  it('2. CHECKs de access_model e job_title; vínculo gravado como a API grava hoje fica LEGADO', async () => {
    const banco = await novoBanco();
    await migrar(banco, MODELO);
    const tenantId = await semear(banco);
    await comCliente(urlDe(banco), async (c) => {
      const [{ id: membershipId }] = (await c.query<{ id: string }>(`SELECT id FROM memberships WHERE tenant_id = $1 AND role = 'DONO' LIMIT 1`, [tenantId])).rows;
      const falha = async (sql: string, params: unknown[]) => {
        await expect(c.query(sql, params)).rejects.toMatchObject({ code: '23514' });
      };
      await falha(`UPDATE memberships SET access_model = 'OUTRO' WHERE id = $1`, [membershipId]);
      await falha(`UPDATE memberships SET access_model = 'legado' WHERE id = $1`, [membershipId]);
      await falha(`UPDATE memberships SET job_title = '   ' WHERE id = $1`, [membershipId]);
      await falha(`UPDATE memberships SET job_title = '' WHERE id = $1`, [membershipId]);
      await expect(c.query(`UPDATE memberships SET job_title = $2 WHERE id = $1`, [membershipId, 'x'.repeat(41)])).rejects.toMatchObject({ code: '22001' });
      await expect(c.query(`UPDATE memberships SET access_model = NULL WHERE id = $1`, [membershipId])).rejects.toMatchObject({ code: '23502' });
      // Válidos (só para provar o CHECK; nada no código grava isto).
      await c.query(`UPDATE memberships SET job_title = $2 WHERE id = $1`, [membershipId, 'x'.repeat(40)]);
      await c.query(`UPDATE memberships SET access_model = 'INDIVIDUAL', job_title = NULL WHERE id = $1`, [membershipId]);
      await c.query(`UPDATE memberships SET access_model = 'LEGADO' WHERE id = $1`, [membershipId]);

      // Os dois INSERTs de produção em `memberships`, com as colunas que eles
      // listam hoje (nenhum código grava as colunas novas: guarda
      // `permission-model-guard.spec.ts`):
      // - team/staff-accounts.service.ts (acesso criado pelo dono);
      // - accounts/invites.service.ts (convite aceito, inclusive o do DONO).
      const novaConta = async () => {
        const userId = id();
        await c.query(`INSERT INTO users (id, name, email, status, email_verified) VALUES ($1, 'Nova', $2, 'ACTIVE', true)`, [userId, `${userId}@example.test`]);
        return userId;
      };
      const daEquipe = id();
      await c.query(
        `INSERT INTO memberships (id, user_id, tenant_id, role, professional_id, status, created_at, permissions_confirmed_at)
         VALUES ($1, $2, $3, 'RECEPCIONISTA', NULL, 'ACTIVE', now(), NULL)`,
        [daEquipe, await novaConta(), tenantId],
      );
      const doConvite = id();
      await c.query(
        `INSERT INTO memberships (id, user_id, tenant_id, role, professional_id, created_at)
         VALUES ($1, $2, $3, $4::establishment_role, $5, now())`,
        [doConvite, await novaConta(), tenantId, 'GERENTE', null],
      );
      for (const membershipNovo of [daEquipe, doConvite]) {
        const { rows } = await c.query(`SELECT access_model, job_title FROM memberships WHERE id = $1`, [membershipNovo]);
        expect(rows).toEqual([{ access_model: 'LEGADO', job_title: null }]);
      }
    });
  }, 300_000);

  it('3. a 30 falha: a 29 fica confirmada, a 30 não deixa nada; a retomada aplica só a 30', async () => {
    const banco = await novoBanco();
    await migrar(banco, ULTIMA_ANTES);
    // Obstáculo: a segunda instrução da 30 (o CHECK) já existe com o mesmo nome.
    await comCliente(urlDe(banco), (c) => c.query(`ALTER TABLE memberships ADD CONSTRAINT ck_memberships_access_model CHECK (true)`));
    await expect(migrar(banco, MODELO)).rejects.toThrow(/ck_memberships_access_model/);
    const falhou = await estado(banco);
    expect(falhou.migrations).toHaveLength(29);
    expect(falhou.migrations.at(-1)).toBe(ENUMS);
    expect(falhou.enums).toEqual(TODOS_OS_ENUMS);
    expect(falhou.colunas).toEqual([]);

    await comCliente(urlDe(banco), (c) => c.query(`ALTER TABLE memberships DROP CONSTRAINT ck_memberships_access_model`));
    expect(await migrar(banco, MODELO)).toEqual([MODELO]);
    conferirAplicada(await estado(banco));
  }, 240_000);

  it('4. down da 30 apaga só as colunas e os CHECKs; a 30 volta a aplicar', async () => {
    const banco = await novoBanco();
    await migrar(banco, ULTIMA_ANTES);
    await semear(banco);
    const antes = await estado(banco);
    await migrar(banco, MODELO);
    await desfazerUltima(banco);
    const desfeito = await estado(banco);
    expect(desfeito.migrations.at(-1)).toBe(ENUMS);
    expect(desfeito.colunas).toEqual([]);
    expect(desfeito.restricoes).toEqual([]);
    expect(desfeito.vinculos).toBe(antes.vinculos);
    expect(desfeito.ajustes).toBe(antes.ajustes);
    expect(await migrar(banco, MODELO)).toEqual([MODELO]);
    conferirAplicada(await estado(banco), antes);
  }, 240_000);
});
