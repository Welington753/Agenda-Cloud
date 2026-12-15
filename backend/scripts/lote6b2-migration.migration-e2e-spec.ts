// Teste de integração real do Lote 6B.10 — prova, contra um PostgreSQL
// DESCARTÁVEL de verdade (nunca Neon, nunca banco existente), que o
// caminho real de production (artefatos compilados em `dist-migrations/` →
// `createChildProcessRunner()` real → `npm run migration:show:compiled`/
// `migration:run:compiled` → `parseMigrationShowOutput`/
// `validateMigrationShowStatus` reais) funciona ponta a ponta, inclusive
// sob as condições de ambiente do runner real (`CI=true`, que ativa a
// injeção de ANSI do TypeORM via `ansis` — causa raiz comprovada da
// execução real #6).
//
// Só roda quando `MIGRATION_E2E_DIRECT_URL` está definida — nunca
// localmente por acidente, nunca contra um banco que não seja o descartável
// provisionado pelo workflow de CI (ver
// .github/workflows/test-migration-lote6b2.yml). `rejectUnauthorized: true`
// nunca é enfraquecido: TLS real, confiado via `NODE_EXTRA_CA_CERTS`
// (certificado autoassinado gerado só para este teste).
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DataSource } from 'typeorm';
import { describe, expect, it, beforeAll } from 'vitest';
import { createPgClient } from './lib/pg-client.js';
import { createChildProcessRunner } from './lib/process-runner.js';
import {
  EXPECTED_LOTE_6B2_MIGRATION_NAMES,
  parseMigrationShowOutput,
  validateMigrationShowStatus,
} from './lib/migration-output.js';
import { EXPECTED_INITIAL_SCHEMA_MIGRATION_NAME } from './lib/baseline-checks.js';
import { ehPlanos, LISTA_DE_PLANOS_DA_API_ANTERIOR } from '../test/support/contrato-web-anterior-assinatura.js';

const DIRECT_URL = process.env.MIGRATION_E2E_DIRECT_URL;

// Migrations criadas DEPOIS do Lote 6B.2. Elas existem no mesmo
// `dist-migrations/`, então o guarda do 6B.2 (`validateMigrationShowStatus`,
// usado por apply-lote6b2-production.ts) passa a RECUSAR a lista — de
// propósito: aquele workflow só aplica as migrations dele, e uma migration
// posterior precisa de roteiro próprio. Este teste prova as duas coisas: o
// caminho compilado real continua aplicando tudo, e o guarda continua
// fechado para o que não é do lote dele.
const MIGRATIONS_POSTERIORES_AO_6B2 = [
  'NotificationJobs1792540800000',
  'PublicBooking1792627200000',
  'WebPush1792713600000',
  'AccountsAdministration1792800000000',
  'TeamAccess1792886400000',
  'StaffLogin1792972800000',
  'AppointmentPayments1793059200000',
  'TeamManagerAccess1793145600000',
  'CommercialAccess1793232000000',
  'PlatformPortal1793318400000',
  'AppointmentServiceSnapshots1793404800000',
  'ProfessionalCommissions1793491200000',
  'ProfessionalCommissionSettings1793577600000',
  'TenantTestFlag1793664000000',
  'AdminSecondFactor1793750400000',
  'ModularSubscription1793836800000',
  'CatalogItemEdit1793923200000',
  'StockEnumValues1794009600000',
  'StockModule1794096000000',
  'ConsumerAuditActions1794182400000',
  'ConsumerIdentity1794268800000',
  'ConsumerSharedPhone1794355200000',
  'SelfServicePasswordReset1794441600000',
  'SalesEnumValues1794528000000',
  'SalesModule1794614400000',
  'PermissionModelEnumValues1794700800000',
  'PermissionAccessModel1794787200000',
  'ApprovalColumns1794873600000',
  'CashEnumValues1794960000000',
  'CashSessions1795046400000',
  'ConsumerOptionalContact1795132800000',
  'TypedSaleEnumValues1795219200000',
  'TypedSale1795305600000',
  'SaleDraftEnumValues1795392000000',
  'SaleDrafts1795478400000',
  'ProductPdvAvailability1795564800000',
  'SaleDraftRequests1795651200000',
  'PdvCashRequirement1795737600000',
  'WhatsappConsentAuditAction1795824000000',
  'NotificationManualWhatsapp1795910400000',
] as const;
const TODAS_AS_MIGRATIONS = [...EXPECTED_LOTE_6B2_MIGRATION_NAMES, ...MIGRATIONS_POSTERIORES_AO_6B2];
const PENDENTES_APOS_O_BASELINE = [
  'AllowUndefinedPlanPrice1788782450000',
  'InitialPlanCatalog1788782460000',
  ...MIGRATIONS_POSTERIORES_AO_6B2,
];

describe.skipIf(!DIRECT_URL)('Lote 6B.2 — integração real com PostgreSQL descartável', () => {
  const directUrl = DIRECT_URL as string;
  const processRunner = createChildProcessRunner();
  const backendDir = process.cwd();
  const distMigrationsDataSource = path.join(backendDir, 'dist-migrations/database/migrations-data-source.js');
  const distInitialSchemaMigration = path.join(
    backendDir,
    'dist-migrations/migrations/1788782400000-InitialSchema.js',
  );

  // Ambiente do subprocesso: espelha exatamente o que
  // apply-lote6b2-production.ts monta (DIRECT_URL + NO_COLOR), nunca
  // secrets de verdade — só a URL fictícia/local deste banco descartável.
  // `process.env` é repassado (não substituído) porque o subprocesso real
  // precisa achar `node`/`npm` via PATH, igual em production.
  const guardedEnv = { ...process.env, DIRECT_URL: directUrl, NO_COLOR: '1' };

  beforeAll(async () => {
    // Harness real (nunca reescreve a migration): usa a CLASSE compilada de
    // verdade, rodando só via o mecanismo real do TypeORM
    // (`DataSource.runMigrations`), pra preparar o baseline "1 aplicada, 2
    // pendentes" antes do teste real do CLI.
    const migrationModule = (await import(pathToFileURL(distInitialSchemaMigration).href)) as Record<
      string,
      new () => import('typeorm').MigrationInterface
    >;
    const InitialSchemaClass = migrationModule.InitialSchema1788782400000;
    if (!InitialSchemaClass) {
      throw new Error('InitialSchema1788782400000 não exportada pelo módulo compilado (dist-migrations quebrado)');
    }

    const setupDataSource = new DataSource({
      type: 'postgres',
      url: directUrl,
      ssl: { rejectUnauthorized: true },
      entities: [],
      migrations: [InitialSchemaClass],
      migrationsTableName: 'typeorm_migrations',
      synchronize: false,
      migrationsRun: false,
      logging: false,
    });
    await setupDataSource.initialize();
    await setupDataSource.runMigrations({ transaction: 'all' });
    await setupDataSource.destroy();
  });

  it('DataSource de migrations compilado expõe exatamente uma instância e todas as migrations versionadas', async () => {
    const mod = (await import(pathToFileURL(distMigrationsDataSource).href)) as Record<string, unknown>;
    const dataSourceExports = Object.values(mod).filter((value) => value instanceof DataSource);
    expect(dataSourceExports).toHaveLength(1);

    const { importClassesFromDirectories } = await import('typeorm/util/DirectoryExportedClassesLoader.js');
    const options = (mod.migrationsDataSourceOptions ?? {}) as { migrations: string[] };
    const fakeLogger = { log: () => {} };
    const migrationClasses = (await importClassesFromDirectories(
      fakeLogger as never,
      options.migrations,
    )) as Array<{ name: string }>;
    expect(new Set(migrationClasses.map((c) => c.name))).toEqual(new Set(TODAS_AS_MIGRATIONS));
  });

  it('migration:show:compiled via process-runner real: reconhece 1 aplicada + as pendentes, e o guarda do 6B.2 recusa a posterior', async () => {
    const result = await processRunner.run('npm', ['run', 'migration:show:compiled'], { env: guardedEnv });

    expect(result.code).toBe(0);
    const status = parseMigrationShowOutput(result.stdout);
    expect(validateMigrationShowStatus(status)).toEqual({
      category: 'unexpected_names',
      names: [...MIGRATIONS_POSTERIORES_AO_6B2],
    });
    expect(status.appliedNames).toEqual([EXPECTED_INITIAL_SCHEMA_MIGRATION_NAME]);
    expect(status.pendingNames.sort()).toEqual([...PENDENTES_APOS_O_BASELINE].sort());
  });

  // Prova real (não simulada) da causa raiz da execução #6: sob `CI=true`
  // (sempre presente neste runner), o TypeORM emite ANSI mesmo sem
  // `NO_COLOR` — e o parser (`migration-output.ts`) precisa reconhecer as
  // migrations mesmo assim, como defesa em profundidade independente da
  // correção primária.
  it('defesa em profundidade: migration:show:compiled SEM NO_COLOR ainda é reconhecido pelo parser sob CI real', async () => {
    const envWithoutNoColor: NodeJS.ProcessEnv = { ...process.env, DIRECT_URL: directUrl };
    delete envWithoutNoColor.NO_COLOR;
    const result = await processRunner.run('npm', ['run', 'migration:show:compiled'], { env: envWithoutNoColor });

    expect(result.code).toBe(0);
    const status = parseMigrationShowOutput(result.stdout);
    expect(validateMigrationShowStatus(status)?.category).toBe('unexpected_names');
    expect(status.pendingNames).toHaveLength(PENDENTES_APOS_O_BASELINE.length);
  });

  // `-t each`: a migration 22 (StockModule) usa valores de enum criados pela
  // 21, que só valem depois do COMMIT da 21 (PostgreSQL 55P04). Com `-t all`
  // a 22 falha e tudo é desfeito (test/stock-migrations.db-e2e-spec.ts). O
  // orquestrador do 6B.2 (`-t all`) nunca chega lá: o guarda dele recusa
  // antes qualquer migration posterior ao lote dele (`unexpected_names`).
  it('migration:run:compiled -- -t each via process-runner real: aplica todas as pendentes', async () => {
    const result = await processRunner.run('npm', ['run', 'migration:run:compiled', '--', '-t', 'each'], {
      env: guardedEnv,
    });

    expect(result.code).toBe(0);
  });

  it('estado final do banco bate exatamente com o baseline pós-migration esperado', async () => {
    const client = await createPgClient(directUrl);
    await client.connect();
    try {
      const tables = await client.query<{ n: string }>(
        "SELECT count(*)::text AS n FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'",
      );
      const migrations = await client.query<{ name: string }>('SELECT name FROM typeorm_migrations ORDER BY id');
      const extensions = await client.query<{ extname: string }>(
        "SELECT extname FROM pg_extension WHERE extname IN ('citext','btree_gist')",
      );
      const priceNullable = await client.query<{ is_nullable: string }>(
        "SELECT is_nullable FROM information_schema.columns WHERE table_schema='public' AND table_name='plans' AND column_name='price_cents'",
      );
      const plans = await client.query<{ price_cents: string | null }>('SELECT price_cents FROM plans');
      const features = await client.query<{ n: string }>('SELECT count(*)::text AS n FROM features');
      const planFeatures = await client.query<{ n: string }>('SELECT count(*)::text AS n FROM plan_features');
      const tenants = await client.query<{ n: string }>('SELECT count(*)::text AS n FROM tenants');
      const users = await client.query<{ n: string }>('SELECT count(*)::text AS n FROM users');

      // 31 do 6B.2 + notification_jobs + public_booking_settings + public_booking_requests
      // + push_subscriptions + booking_request_alerts + push_deliveries + password_resets
      // + staff_account_requests (TeamAccess não cria tabela) + appointment_payments
      // + tenant_access_periods + plan_prices + tenant_contract_prices
      // + tenant_no_expiry_grants (PlatformPortal).
      // 44 até ProfessionalCommissions + professional_commission_settings.
      // 45 até TenantTestFlag (não cria tabela) + user_second_factors,
      // second_factor_enrollments, second_factor_recovery_codes,
      // second_factor_grants e second_factor_attempts (AdminSecondFactor).
      // 54 com addon_modules, addon_module_prices, tenant_subscriptions e
      // tenant_subscription_items (ModularSubscription).
      // 60 com stock_categories, stock_subcategories, stock_products,
      // stock_counts, stock_movements e stock_count_items (StockModule).
      // 62 com consumer_create_requests e whatsapp_consent_events
      // (ConsumerIdentity; ConsumerAuditActions e ConsumerSharedPhone não
      // criam tabela).
      // 63 com password_reset_requests (SelfServicePasswordReset).
      // 66 com sales, sale_items e sale_payments (SalesModule).
      // 70 com cash_session_counters, cash_sessions, cash_movements e
      // cash_session_totals (CashSessions).
      // 73 com sale_draft_counters, sale_drafts e sale_draft_lines
      // (SaleDrafts); 74 com sale_draft_requests (SaleDraftRequests); 75 com
      // pdv_cash_requirement (PdvCashRequirement); 76 com
      // notification_manual_attempts (NotificationManualWhatsapp).
      expect(Number(tables.rows[0]?.n)).toBe(76);
      expect(migrations.rows.map((r) => r.name).sort()).toEqual([...TODAS_AS_MIGRATIONS].sort());
      expect(extensions.rows.map((r) => r.extname).sort()).toEqual(['btree_gist', 'citext']);
      expect(priceNullable.rows[0]?.is_nullable).toBe('YES');
      expect(plans.rows).toHaveLength(3);
      expect(plans.rows.every((p) => p.price_cents === null)).toBe(true);
      // ModularSubscription não cria o plano modular: com a API anterior no
      // ar, a lista de planos dela continua aceita pelo web anterior.
      const listaAnterior = await client.query(LISTA_DE_PLANOS_DA_API_ANTERIOR);
      expect(ehPlanos(listaAnterior.rows)).toBe(true);
      expect(Number(features.rows[0]?.n)).toBe(15); // + feat_estoque (StockModule) + feat_vendas (SalesModule)
      // 22 do catálogo inicial + 4 da CommercialAccess (o que o código já usava)
      // + 1 da ProfessionalCommissions (comissões no Pro) + 1 da
      // ModularSubscription (RELATORIOS no Básico; o Pro já tinha).
      expect(Number(planFeatures.rows[0]?.n)).toBe(28);
      expect(Number(tenants.rows[0]?.n)).toBe(0);
      expect(Number(users.rows[0]?.n)).toBe(0);
    } finally {
      await client.end();
    }
  });

  it('segunda execução de migration:show:compiled: todas aparecem aplicadas', async () => {
    const result = await processRunner.run('npm', ['run', 'migration:show:compiled'], { env: guardedEnv });

    expect(result.code).toBe(0);
    const status = parseMigrationShowOutput(result.stdout);
    expect(status.pendingNames).toHaveLength(0);
    expect(status.appliedNames.sort()).toEqual([...TODAS_AS_MIGRATIONS].sort());
    // O guarda do 6B.2 continua fechado para a migration que não é dele.
    expect(validateMigrationShowStatus(status)?.category).toBe('unexpected_names');
  });

  it('idempotência: repetir migration:run:compiled não duplica dados nem migrations', async () => {
    const result = await processRunner.run('npm', ['run', 'migration:run:compiled', '--', '-t', 'each'], {
      env: guardedEnv,
    });
    expect(result.code).toBe(0);

    const client = await createPgClient(directUrl);
    await client.connect();
    try {
      const migrations = await client.query<{ n: string }>('SELECT count(*)::text AS n FROM typeorm_migrations');
      const plans = await client.query<{ n: string }>('SELECT count(*)::text AS n FROM plans');
      const features = await client.query<{ n: string }>('SELECT count(*)::text AS n FROM features');
      const planFeatures = await client.query<{ n: string }>('SELECT count(*)::text AS n FROM plan_features');

      expect(Number(migrations.rows[0]?.n)).toBe(TODAS_AS_MIGRATIONS.length);
      expect(Number(plans.rows[0]?.n)).toBe(3);
      expect(Number(features.rows[0]?.n)).toBe(15); // + feat_estoque (StockModule) + feat_vendas (SalesModule)
      // 22 do catálogo inicial + 4 da CommercialAccess + 1 da
      // ProfessionalCommissions + 1 da ModularSubscription, sem duplicar.
      expect(Number(planFeatures.rows[0]?.n)).toBe(28);
    } finally {
      await client.end();
    }
  });
});
