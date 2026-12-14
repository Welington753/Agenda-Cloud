// Conferência de inicialização (src/database/schema-readiness.ts) contra
// PostgreSQL DESCARTÁVEL real, com o manifesto real do código.
//
// ISOLAMENTO: o banco é compartilhado por todos os `*.db-e2e-spec.ts`, e a
// tabela `typeorm_migrations` verdadeira é lida por outros testes. Aqui ela
// nunca é tocada: cada cenário usa uma tabela de controle própria num schema
// temporário, e o DataSource do teste enxerga só esse schema (`search_path`).
// O schema é apagado no fim.
//
// Cenários: todas presentes; última ausente; anterior ausente com a última
// registrada; tabela de controle ausente; banco indisponível; migration a
// mais. E a prova de que a conferência não escreve nada.
import { randomUUID } from 'node:crypto';
import net from 'node:net';
import { Client } from 'pg';
import { DataSource } from 'typeorm';
import { REQUIRED_MIGRATIONS } from '../src/database/required-migrations.js';
import { buildRuntimeDataSourceOptions } from '../src/database/runtime-data-source.js';
import { SchemaNotReadyError, checkRequiredMigrations } from '../src/database/schema-readiness.js';

const url = process.env.DB_E2E_DIRECT_URL;
if (url && !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname)) {
  throw new Error('Este teste exige PostgreSQL descartável local.');
}

const schema = `schema_check_${randomUUID().replaceAll('-', '').slice(0, 12)}`;

/** DataSource com as opções REAIS do runtime, restrito ao schema do teste. */
function dataSourceDoTeste(connectionUrl: string): DataSource {
  return new DataSource({
    ...buildRuntimeDataSourceOptions(connectionUrl),
    entities: [],
    extra: { options: `-c search_path=${schema}`, max: 2 },
  });
}

async function problemaDe(promessa: Promise<unknown>) {
  const erro = await promessa.then(
    () => null,
    (e: unknown) => e,
  );
  expect(erro).toBeInstanceOf(SchemaNotReadyError);
  return erro as SchemaNotReadyError;
}

describe.skipIf(!url)('conferência das migrations exigidas contra PostgreSQL descartável', () => {
  let admin: Client;
  let db: DataSource;

  async function registrar(nomes: readonly string[]): Promise<void> {
    await admin.query(`DROP TABLE IF EXISTS ${schema}.typeorm_migrations`);
    // Mesma forma da tabela que o TypeORM cria.
    await admin.query(
      `CREATE TABLE ${schema}.typeorm_migrations (id SERIAL PRIMARY KEY, "timestamp" bigint NOT NULL, name varchar NOT NULL)`,
    );
    for (const nome of nomes) {
      await admin.query(`INSERT INTO ${schema}.typeorm_migrations ("timestamp", name) VALUES ($1, $2)`, [
        nome.slice(-13),
        nome,
      ]);
    }
  }

  async function nomesRegistrados(): Promise<string[]> {
    const { rows } = await admin.query<{ name: string }>(`SELECT name FROM ${schema}.typeorm_migrations ORDER BY id`);
    return rows.map((linha) => linha.name);
  }

  beforeAll(async () => {
    admin = new Client({ connectionString: url!, ssl: { rejectUnauthorized: true } });
    await admin.connect();
    await admin.query(`CREATE SCHEMA ${schema}`);
    db = dataSourceDoTeste(url!);
    await db.initialize();
  });

  afterAll(async () => {
    if (db?.isInitialized) await db.destroy();
    await admin?.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await admin?.end();
  });

  it('o manifesto real tem as migrations que a conferência vai exigir', () => {
    expect(REQUIRED_MIGRATIONS.length).toBeGreaterThanOrEqual(18);
  });

  it('1. todas as exigidas presentes: aprova', async () => {
    await registrar(REQUIRED_MIGRATIONS);

    await expect(checkRequiredMigrations(db)).resolves.toEqual({
      required: REQUIRED_MIGRATIONS.length,
      applied: REQUIRED_MIGRATIONS.length,
      extra: [],
    });
  });

  it('2. última ausente: recusa e nomeia a ausente', async () => {
    await registrar(REQUIRED_MIGRATIONS.slice(0, -1));

    const erro = await problemaDe(checkRequiredMigrations(db));
    expect(erro.problem).toEqual({
      reason: 'missing-migrations',
      table: 'typeorm_migrations',
      missing: [REQUIRED_MIGRATIONS.at(-1)],
      required: REQUIRED_MIGRATIONS.length,
    });
    expect(erro.message).toContain(REQUIRED_MIGRATIONS.at(-1));
  });

  it('2b. estoque: banco em 21 (sem StockModule) recusa a inicialização; em 22, ainda faltam as dos clientes', async () => {
    expect(REQUIRED_MIGRATIONS).toContain('StockEnumValues1794009600000');
    const ate21 = REQUIRED_MIGRATIONS.slice(0, REQUIRED_MIGRATIONS.indexOf('StockModule1794096000000'));
    expect(ate21).toHaveLength(21);
    await registrar(ate21);
    const erro = await problemaDe(checkRequiredMigrations(db));
    expect(erro.problem).toMatchObject({
      reason: 'missing-migrations',
      missing: ['StockModule1794096000000', 'ConsumerAuditActions1794182400000', 'ConsumerIdentity1794268800000', 'ConsumerSharedPhone1794355200000', 'SelfServicePasswordReset1794441600000', 'SalesEnumValues1794528000000', 'SalesModule1794614400000', 'PermissionModelEnumValues1794700800000', 'PermissionAccessModel1794787200000', 'ApprovalColumns1794873600000', 'CashEnumValues1794960000000', 'CashSessions1795046400000', 'ConsumerOptionalContact1795132800000', 'TypedSaleEnumValues1795219200000', 'TypedSale1795305600000', 'SaleDraftEnumValues1795392000000', 'SaleDrafts1795478400000', 'ProductPdvAvailability1795564800000', 'SaleDraftRequests1795651200000', 'PdvCashRequirement1795737600000', 'WhatsappConsentAuditAction1795824000000', 'NotificationManualWhatsapp1795910400000'],
      required: 43,
    });

    await registrar(REQUIRED_MIGRATIONS.slice(0, 22));
    const depois = await problemaDe(checkRequiredMigrations(db));
    expect(depois.problem).toMatchObject({
      reason: 'missing-migrations',
      missing: ['ConsumerAuditActions1794182400000', 'ConsumerIdentity1794268800000', 'ConsumerSharedPhone1794355200000', 'SelfServicePasswordReset1794441600000', 'SalesEnumValues1794528000000', 'SalesModule1794614400000', 'PermissionModelEnumValues1794700800000', 'PermissionAccessModel1794787200000', 'ApprovalColumns1794873600000', 'CashEnumValues1794960000000', 'CashSessions1795046400000', 'ConsumerOptionalContact1795132800000', 'TypedSaleEnumValues1795219200000', 'TypedSale1795305600000', 'SaleDraftEnumValues1795392000000', 'SaleDrafts1795478400000', 'ProductPdvAvailability1795564800000', 'SaleDraftRequests1795651200000', 'PdvCashRequirement1795737600000', 'WhatsappConsentAuditAction1795824000000', 'NotificationManualWhatsapp1795910400000'],
    });
  });

  // A API do manifesto até 24 (PR 1) sobe com a 25 aplicada: provado no
  // commit dela.
  it('2c. clientes: em 24 (sem ConsumerSharedPhone) recusa a inicialização', async () => {
    expect(REQUIRED_MIGRATIONS.slice(22, 25)).toEqual([
      'ConsumerAuditActions1794182400000',
      'ConsumerIdentity1794268800000',
      'ConsumerSharedPhone1794355200000',
    ]);
    await registrar(REQUIRED_MIGRATIONS.slice(0, 24));
    const erro = await problemaDe(checkRequiredMigrations(db));
    expect(erro.problem).toMatchObject({
      reason: 'missing-migrations',
      missing: ['ConsumerSharedPhone1794355200000', 'SelfServicePasswordReset1794441600000', 'SalesEnumValues1794528000000', 'SalesModule1794614400000', 'PermissionModelEnumValues1794700800000', 'PermissionAccessModel1794787200000', 'ApprovalColumns1794873600000', 'CashEnumValues1794960000000', 'CashSessions1795046400000', 'ConsumerOptionalContact1795132800000', 'TypedSaleEnumValues1795219200000', 'TypedSale1795305600000', 'SaleDraftEnumValues1795392000000', 'SaleDrafts1795478400000', 'ProductPdvAvailability1795564800000', 'SaleDraftRequests1795651200000', 'PdvCashRequirement1795737600000', 'WhatsappConsentAuditAction1795824000000', 'NotificationManualWhatsapp1795910400000'],
      required: 43,
    });
  });

  // A API anterior (manifesto até 25) sobe com a 26 aplicada (extra): a
  // migration só acrescenta.
  it('2d. recuperação de senha: em 25 recusa a inicialização', async () => {
    expect(REQUIRED_MIGRATIONS[25]).toBe('SelfServicePasswordReset1794441600000');
    await registrar(REQUIRED_MIGRATIONS.slice(0, 25));
    const erro = await problemaDe(checkRequiredMigrations(db));
    expect(erro.problem).toMatchObject({
      reason: 'missing-migrations',
      missing: ['SelfServicePasswordReset1794441600000', 'SalesEnumValues1794528000000', 'SalesModule1794614400000', 'PermissionModelEnumValues1794700800000', 'PermissionAccessModel1794787200000', 'ApprovalColumns1794873600000', 'CashEnumValues1794960000000', 'CashSessions1795046400000', 'ConsumerOptionalContact1795132800000', 'TypedSaleEnumValues1795219200000', 'TypedSale1795305600000', 'SaleDraftEnumValues1795392000000', 'SaleDrafts1795478400000', 'ProductPdvAvailability1795564800000', 'SaleDraftRequests1795651200000', 'PdvCashRequirement1795737600000', 'WhatsappConsentAuditAction1795824000000', 'NotificationManualWhatsapp1795910400000'],
      required: 43,
    });
  });

  // Vendas (docs/plans/vendas-v1.md, seção 5.6): esta versão exige a 28. Se
  // a API anterior (manifesto até 26) sobe em 27 e 28 é o ensaio na cópia
  // restaurada do piloto que prova, não este teste.
  it('2e. vendas: em 26 e em 27 recusa a inicialização; em 28, aprova', async () => {
    expect(REQUIRED_MIGRATIONS.slice(26, 28)).toEqual(['SalesEnumValues1794528000000', 'SalesModule1794614400000']);
    await registrar(REQUIRED_MIGRATIONS.slice(0, 26));
    expect((await problemaDe(checkRequiredMigrations(db))).problem).toMatchObject({
      reason: 'missing-migrations',
      missing: ['SalesEnumValues1794528000000', 'SalesModule1794614400000', 'PermissionModelEnumValues1794700800000', 'PermissionAccessModel1794787200000', 'ApprovalColumns1794873600000', 'CashEnumValues1794960000000', 'CashSessions1795046400000', 'ConsumerOptionalContact1795132800000', 'TypedSaleEnumValues1795219200000', 'TypedSale1795305600000', 'SaleDraftEnumValues1795392000000', 'SaleDrafts1795478400000', 'ProductPdvAvailability1795564800000', 'SaleDraftRequests1795651200000', 'PdvCashRequirement1795737600000', 'WhatsappConsentAuditAction1795824000000', 'NotificationManualWhatsapp1795910400000'],
      required: 43,
    });
    await registrar(REQUIRED_MIGRATIONS.slice(0, 27));
    expect((await problemaDe(checkRequiredMigrations(db))).problem).toMatchObject({
      reason: 'missing-migrations',
      missing: ['SalesModule1794614400000', 'PermissionModelEnumValues1794700800000', 'PermissionAccessModel1794787200000', 'ApprovalColumns1794873600000', 'CashEnumValues1794960000000', 'CashSessions1795046400000', 'ConsumerOptionalContact1795132800000', 'TypedSaleEnumValues1795219200000', 'TypedSale1795305600000', 'SaleDraftEnumValues1795392000000', 'SaleDrafts1795478400000', 'ProductPdvAvailability1795564800000', 'SaleDraftRequests1795651200000', 'PdvCashRequirement1795737600000', 'WhatsappConsentAuditAction1795824000000', 'NotificationManualWhatsapp1795910400000'],
      required: 43,
    });
  });

  // Permissões individuais, etapa 2 (docs/plans/permissoes-individuais.md,
  // seção 5.1): esta versão exige a 30. A API anterior (manifesto até 28) não
  // lê as colunas nem os valores novos; a convivência dela com 29 e 30 é
  // provada em test/permission-model-migrations.db-e2e-spec.ts.
  it('2f. permissões individuais: em 28 e em 29 recusa a inicialização', async () => {
    expect(REQUIRED_MIGRATIONS.slice(28, 30)).toEqual(['PermissionModelEnumValues1794700800000', 'PermissionAccessModel1794787200000']);
    await registrar(REQUIRED_MIGRATIONS.slice(0, 28));
    expect((await problemaDe(checkRequiredMigrations(db))).problem).toMatchObject({
      reason: 'missing-migrations',
      missing: ['PermissionModelEnumValues1794700800000', 'PermissionAccessModel1794787200000', 'ApprovalColumns1794873600000', 'CashEnumValues1794960000000', 'CashSessions1795046400000', 'ConsumerOptionalContact1795132800000', 'TypedSaleEnumValues1795219200000', 'TypedSale1795305600000', 'SaleDraftEnumValues1795392000000', 'SaleDrafts1795478400000', 'ProductPdvAvailability1795564800000', 'SaleDraftRequests1795651200000', 'PdvCashRequirement1795737600000', 'WhatsappConsentAuditAction1795824000000', 'NotificationManualWhatsapp1795910400000'],
      required: 43,
    });
    await registrar(REQUIRED_MIGRATIONS.slice(0, 29));
    expect((await problemaDe(checkRequiredMigrations(db))).problem).toMatchObject({
      reason: 'missing-migrations',
      missing: ['PermissionAccessModel1794787200000', 'ApprovalColumns1794873600000', 'CashEnumValues1794960000000', 'CashSessions1795046400000', 'ConsumerOptionalContact1795132800000', 'TypedSaleEnumValues1795219200000', 'TypedSale1795305600000', 'SaleDraftEnumValues1795392000000', 'SaleDrafts1795478400000', 'ProductPdvAvailability1795564800000', 'SaleDraftRequests1795651200000', 'PdvCashRequirement1795737600000', 'WhatsappConsentAuditAction1795824000000', 'NotificationManualWhatsapp1795910400000'],
      required: 43,
    });
  });

  // Autorização pontual, etapa 4 (docs/plans/permissoes-individuais.md, seção
  // 3.3): esta versão grava quem autorizou e exige a 31.
  it('2g. autorização pontual: em 30 recusa a inicialização com a 31 e as do caixa pendentes; completa, aprova', async () => {
    expect(REQUIRED_MIGRATIONS.slice(30, 31)).toEqual(['ApprovalColumns1794873600000']);
    await registrar(REQUIRED_MIGRATIONS.slice(0, 30));
    expect((await problemaDe(checkRequiredMigrations(db))).problem).toMatchObject({
      reason: 'missing-migrations',
      missing: ['ApprovalColumns1794873600000', 'CashEnumValues1794960000000', 'CashSessions1795046400000', 'ConsumerOptionalContact1795132800000', 'TypedSaleEnumValues1795219200000', 'TypedSale1795305600000', 'SaleDraftEnumValues1795392000000', 'SaleDrafts1795478400000', 'ProductPdvAvailability1795564800000', 'SaleDraftRequests1795651200000', 'PdvCashRequirement1795737600000', 'WhatsappConsentAuditAction1795824000000', 'NotificationManualWhatsapp1795910400000'],
      required: 43,
    });

    await registrar(REQUIRED_MIGRATIONS);
    await expect(checkRequiredMigrations(db)).resolves.toEqual({ required: 43, applied: 43, extra: [] });
  });

  // Caixa, etapa 5 (docs/plans/permissoes-individuais.md, seção 4): esta versão
  // lê o controle de caixa nos recebimentos e exige a 32 e a 33.
  it('2h. caixa: em 31 recusa a inicialização; completa, aprova', async () => {
    expect(REQUIRED_MIGRATIONS.slice(31, 33)).toEqual(['CashEnumValues1794960000000', 'CashSessions1795046400000']);
    await registrar(REQUIRED_MIGRATIONS.slice(0, 31));
    expect((await problemaDe(checkRequiredMigrations(db))).problem).toMatchObject({
      reason: 'missing-migrations',
      missing: ['CashEnumValues1794960000000', 'CashSessions1795046400000', 'ConsumerOptionalContact1795132800000', 'TypedSaleEnumValues1795219200000', 'TypedSale1795305600000', 'SaleDraftEnumValues1795392000000', 'SaleDrafts1795478400000', 'ProductPdvAvailability1795564800000', 'SaleDraftRequests1795651200000', 'PdvCashRequirement1795737600000', 'WhatsappConsentAuditAction1795824000000', 'NotificationManualWhatsapp1795910400000'],
      required: 43,
    });
    await registrar(REQUIRED_MIGRATIONS);
    await expect(checkRequiredMigrations(db)).resolves.toEqual({ required: 43, applied: 43, extra: [] });
  });

  // Cadastro rápido de cliente no Balcão (docs/plans/pdv-balcao.md, seção
  // 3.5): esta versão grava cliente sem telefone e com CPF/CNPJ e exige a 34.
  it('2i. cliente sem telefone e com CPF/CNPJ: em 33 recusa a inicialização; em 34, aprova', async () => {
    expect(REQUIRED_MIGRATIONS[33]).toBe('ConsumerOptionalContact1795132800000');
    await registrar(REQUIRED_MIGRATIONS.slice(0, 33));
    expect((await problemaDe(checkRequiredMigrations(db))).problem).toMatchObject({
      reason: 'missing-migrations',
      missing: ['ConsumerOptionalContact1795132800000', 'TypedSaleEnumValues1795219200000', 'TypedSale1795305600000', 'SaleDraftEnumValues1795392000000', 'SaleDrafts1795478400000', 'ProductPdvAvailability1795564800000', 'SaleDraftRequests1795651200000', 'PdvCashRequirement1795737600000', 'WhatsappConsentAuditAction1795824000000', 'NotificationManualWhatsapp1795910400000'],
      required: 43,
    });
    await registrar(REQUIRED_MIGRATIONS);
    await expect(checkRequiredMigrations(db)).resolves.toEqual({ required: 43, applied: 43, extra: [] });
  });

  // Venda digitada (docs/plans/pdv-balcao.md, seção 3.3): esta versão lê e
  // grava `sales.kind` e exige a 35 e a 36.
  it('2j. venda digitada: em 34 recusa a inicialização; em 36, aprova', async () => {
    expect(REQUIRED_MIGRATIONS.slice(34, 36)).toEqual(['TypedSaleEnumValues1795219200000', 'TypedSale1795305600000']);
    await registrar(REQUIRED_MIGRATIONS.slice(0, 34));
    expect((await problemaDe(checkRequiredMigrations(db))).problem).toMatchObject({
      reason: 'missing-migrations',
      missing: ['TypedSaleEnumValues1795219200000', 'TypedSale1795305600000', 'SaleDraftEnumValues1795392000000', 'SaleDrafts1795478400000', 'ProductPdvAvailability1795564800000', 'SaleDraftRequests1795651200000', 'PdvCashRequirement1795737600000', 'WhatsappConsentAuditAction1795824000000', 'NotificationManualWhatsapp1795910400000'],
      required: 43,
    });
    await registrar(REQUIRED_MIGRATIONS);
    await expect(checkRequiredMigrations(db)).resolves.toEqual({ required: 43, applied: 43, extra: [] });
  });

  // Venda em espera (docs/plans/pdv-balcao.md, seção 3.4): esta versão lê e
  // grava `sale_drafts` e exige a 37 e a 38.
  it('2k. venda em espera: em 36 recusa a inicialização; em 38, aprova', async () => {
    expect(REQUIRED_MIGRATIONS.slice(36, 38)).toEqual(['SaleDraftEnumValues1795392000000', 'SaleDrafts1795478400000']);
    await registrar(REQUIRED_MIGRATIONS.slice(0, 36));
    expect((await problemaDe(checkRequiredMigrations(db))).problem).toMatchObject({
      reason: 'missing-migrations',
      missing: ['SaleDraftEnumValues1795392000000', 'SaleDrafts1795478400000', 'ProductPdvAvailability1795564800000', 'SaleDraftRequests1795651200000', 'PdvCashRequirement1795737600000', 'WhatsappConsentAuditAction1795824000000', 'NotificationManualWhatsapp1795910400000'],
      required: 43,
    });
    await registrar(REQUIRED_MIGRATIONS);
    await expect(checkRequiredMigrations(db)).resolves.toEqual({ required: 43, applied: 43, extra: [] });
  });

  // Disponível no PDV (docs/plans/pdv-balcao.md, seção 3.2): esta versão lê
  // `stock_products.pdv_available` e exige a 39.
  it('2l. disponível no PDV: em 38 recusa a inicialização; completa, aprova', async () => {
    expect(REQUIRED_MIGRATIONS.slice(38, 39)).toEqual(['ProductPdvAvailability1795564800000']);
    await registrar(REQUIRED_MIGRATIONS.slice(0, 38));
    expect((await problemaDe(checkRequiredMigrations(db))).problem).toMatchObject({
      reason: 'missing-migrations',
      missing: ['ProductPdvAvailability1795564800000', 'SaleDraftRequests1795651200000', 'PdvCashRequirement1795737600000', 'WhatsappConsentAuditAction1795824000000', 'NotificationManualWhatsapp1795910400000'],
      required: 43,
    });
    await registrar(REQUIRED_MIGRATIONS);
    await expect(checkRequiredMigrations(db)).resolves.toEqual({ required: 43, applied: 43, extra: [] });
  });

  // Reenvio de guardar em espera (docs/plans/pdv-balcao.md, seção 3.4): esta
  // versão grava `sale_draft_requests` e exige a 40.
  it('2m. pedidos de guardar em espera: em 39 recusa a inicialização; completa, aprova', async () => {
    expect(REQUIRED_MIGRATIONS.slice(39, 40)).toEqual(['SaleDraftRequests1795651200000']);
    await registrar(REQUIRED_MIGRATIONS.slice(0, 39));
    expect((await problemaDe(checkRequiredMigrations(db))).problem).toMatchObject({
      reason: 'missing-migrations',
      missing: ['SaleDraftRequests1795651200000', 'PdvCashRequirement1795737600000', 'WhatsappConsentAuditAction1795824000000', 'NotificationManualWhatsapp1795910400000'],
      required: 43,
    });
    await registrar(REQUIRED_MIGRATIONS);
    await expect(checkRequiredMigrations(db)).resolves.toEqual({ required: 43, applied: 43, extra: [] });
  });

  // Caixa obrigatório no PDV (docs/plans/caixa-obrigatorio-no-pdv.md, seção 5):
  // esta versão lê `pdv_cash_requirement` e exige a 41.
  it('2n. caixa obrigatório no PDV: em 40 recusa a inicialização; em 41, aprova', async () => {
    expect(REQUIRED_MIGRATIONS.slice(40, 41)).toEqual(['PdvCashRequirement1795737600000']);
    await registrar(REQUIRED_MIGRATIONS.slice(0, 40));
    expect((await problemaDe(checkRequiredMigrations(db))).problem).toMatchObject({
      reason: 'missing-migrations',
      missing: ['PdvCashRequirement1795737600000', 'WhatsappConsentAuditAction1795824000000', 'NotificationManualWhatsapp1795910400000'],
      required: 43,
    });
    await registrar(REQUIRED_MIGRATIONS);
    await expect(checkRequiredMigrations(db)).resolves.toEqual({ required: 43, applied: 43, extra: [] });
  });

  // Consentimento do WhatsApp (docs/plans/whatsapp-oficial-etapa-2-consentimento.md):
  // esta versão grava a auditoria CONSUMER_WHATSAPP_CONSENT e exige a 42.
  it('2o. consentimento do WhatsApp: em 41 recusa a inicialização; em 42, aprova', async () => {
    expect(REQUIRED_MIGRATIONS.slice(-2, -1)).toEqual(['WhatsappConsentAuditAction1795824000000']);
    await registrar(REQUIRED_MIGRATIONS.slice(0, 41));
    expect((await problemaDe(checkRequiredMigrations(db))).problem).toMatchObject({
      reason: 'missing-migrations',
      missing: ['WhatsappConsentAuditAction1795824000000', 'NotificationManualWhatsapp1795910400000'],
      required: 43,
    });
    await registrar(REQUIRED_MIGRATIONS);
    await expect(checkRequiredMigrations(db)).resolves.toEqual({ required: 43, applied: 43, extra: [] });
  });

  // WhatsApp semiautomático (docs/plans/whatsapp-semiautomatico-etapa-3.md):
  // esta versão lê e grava as tentativas de envio manual e exige a 43.
  it('2p. WhatsApp semiautomático: em 42 recusa a inicialização; em 43, aprova', async () => {
    expect(REQUIRED_MIGRATIONS.slice(-1)).toEqual(['NotificationManualWhatsapp1795910400000']);
    await registrar(REQUIRED_MIGRATIONS.slice(0, 42));
    expect((await problemaDe(checkRequiredMigrations(db))).problem).toMatchObject({
      reason: 'missing-migrations',
      missing: ['NotificationManualWhatsapp1795910400000'],
      required: 43,
    });
    await registrar(REQUIRED_MIGRATIONS);
    await expect(checkRequiredMigrations(db)).resolves.toEqual({ required: 43, applied: 43, extra: [] });
  });

  it('3. anterior ausente, com a última registrada: recusa', async () => {
    const ausente = REQUIRED_MIGRATIONS.at(-3)!;
    await registrar(REQUIRED_MIGRATIONS.filter((nome) => nome !== ausente));

    const erro = await problemaDe(checkRequiredMigrations(db));
    expect(erro.problem).toMatchObject({ reason: 'missing-migrations', missing: [ausente] });
    expect(await nomesRegistrados()).toContain(REQUIRED_MIGRATIONS.at(-1));
  });

  it('3b. mesma quantidade, com uma exigida trocada por uma desconhecida: recusa', async () => {
    const ausente = REQUIRED_MIGRATIONS[1];
    await registrar([...REQUIRED_MIGRATIONS.filter((nome) => nome !== ausente), 'Desconhecida1900000000000']);
    expect(await nomesRegistrados()).toHaveLength(REQUIRED_MIGRATIONS.length);

    const erro = await problemaDe(checkRequiredMigrations(db));
    expect(erro.problem).toMatchObject({ reason: 'missing-migrations', missing: [ausente] });
  });

  it('4. tabela de controle ausente: recusa e NÃO cria a tabela', async () => {
    await admin.query(`DROP TABLE IF EXISTS ${schema}.typeorm_migrations`);

    const erro = await problemaDe(checkRequiredMigrations(db));
    expect(erro.problem).toEqual({ reason: 'control-table-missing', table: 'typeorm_migrations' });
    const { rows } = await admin.query<{ tabela: string | null }>('SELECT to_regclass($1)::text AS tabela', [
      `${schema}.typeorm_migrations`,
    ]);
    expect(rows[0].tabela).toBeNull();
  });

  it('6. migration a mais no banco: aprova e informa qual é', async () => {
    await registrar([...REQUIRED_MIGRATIONS, 'MigrationFutura1900000000000']);

    await expect(checkRequiredMigrations(db)).resolves.toEqual({
      required: REQUIRED_MIGRATIONS.length,
      applied: REQUIRED_MIGRATIONS.length + 1,
      extra: ['MigrationFutura1900000000000'],
    });
  });

  it('só leitura: a tabela de controle fica idêntica e a transação recusa escrita', async () => {
    await registrar(REQUIRED_MIGRATIONS.slice(0, 5));
    const antes = await nomesRegistrados();

    await problemaDe(checkRequiredMigrations(db));
    expect(await nomesRegistrados()).toEqual(antes);

    // A mesma abertura de transação usada pela conferência recusa um INSERT.
    const runner = db.createQueryRunner();
    try {
      await runner.query('BEGIN TRANSACTION READ ONLY');
      await expect(
        runner.query(`INSERT INTO typeorm_migrations ("timestamp", name) VALUES (1, 'x')`),
      ).rejects.toMatchObject({ driverError: { code: '25006' } });
    } finally {
      await runner.query('ROLLBACK');
      await runner.release();
    }
  });

  it('5. banco indisponível na hora da conferência: recusa só com o código, sem dado de conexão', async () => {
    // Um repasse TCP local até o PostgreSQL: a conexão abre normalmente e,
    // derrubado o repasse, o banco fica inalcançável para este DataSource.
    const destino = new URL(url!);
    const sockets = new Set<net.Socket>();
    const repasse = net.createServer((entrada) => {
      const saida = net.connect(Number(destino.port || 5432), destino.hostname);
      for (const s of [entrada, saida]) {
        sockets.add(s);
        s.on('error', () => undefined);
        s.on('close', () => sockets.delete(s));
      }
      entrada.pipe(saida);
      saida.pipe(entrada);
    });
    await new Promise<void>((resolve) => repasse.listen(0, '127.0.0.1', resolve));
    const viaRepasse = new URL(url!);
    viaRepasse.port = String((repasse.address() as net.AddressInfo).port);

    await registrar(REQUIRED_MIGRATIONS);
    const instavel = dataSourceDoTeste(viaRepasse.toString());
    await instavel.initialize();
    try {
      await expect(checkRequiredMigrations(instavel)).resolves.toMatchObject({ extra: [] });

      for (const s of sockets) s.destroy();
      await new Promise<void>((resolve) => repasse.close(() => resolve()));

      const erro = await problemaDe(checkRequiredMigrations(instavel, { totalTimeoutMs: 8_000 }));
      expect(erro.problem.reason).toBe('database-unavailable');
      expect(erro.message).toContain('não foi possível ler a tabela de controle');
      expect(erro.message).not.toContain(viaRepasse.password);
      expect(erro.message).not.toContain(viaRepasse.username);
      expect(erro.message).not.toMatch(/postgres(ql)?:\/\//);
    } finally {
      await instavel.destroy().catch(() => undefined);
      if (repasse.listening) repasse.close();
    }
  });
});
