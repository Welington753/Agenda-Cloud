// Os enums TypeScript `Permission` e `PermissionMode` e as colunas da entidade
// `MembershipPermissionOverride` contra os enums `permission` e
// `permission_mode` de um PostgreSQL DESCARTÁVEL já migrado (como no CI). Só leitura: nenhuma linha é gravada.
// A conferência estática, contra o texto das migrations, fica em
// src/entities/enums/permission.enum.spec.ts.
import { Client } from 'pg';
import { getMetadataArgsStorage } from 'typeorm';
import { Permission } from '../src/entities/enums/permission.enum.js';
import { PermissionMode } from '../src/entities/enums/permission-mode.enum.js';
import { MembershipPermissionOverride } from '../src/entities/membership-permission-override.entity.js';

const url = process.env.DB_E2E_DIRECT_URL;
if (url && !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname)) {
  throw new Error('Este teste exige PostgreSQL descartável local.');
}

describe.skipIf(!url)('enum permission: TypeScript e banco migrado', () => {
  let client: Client;

  beforeAll(async () => {
    client = new Client({ connectionString: url, ssl: { rejectUnauthorized: true } });
    await client.connect();
  });

  afterAll(async () => {
    await client?.end();
  });

  it('o enum Permission tem exatamente os valores do enum permission do banco', async () => {
    const { rows } = await client.query<{ valor: string }>(
      `SELECT e.enumlabel AS valor FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
        WHERE t.typname = 'permission' ORDER BY e.enumsortorder`,
    );
    const doBanco = rows.map((r) => r.valor);
    // 46 até a migration 31; mais as cinco do caixa (CashEnumValues1794960000000)
    // a venda digitada (TypedSaleEnumValues1795219200000) e as esperas de outras
    // pessoas (SaleDraftEnumValues1795392000000).
    expect(doBanco).toHaveLength(53);
    expect(new Set(doBanco).size).toBe(doBanco.length);
    expect(Object.values(Permission).sort()).toEqual([...doBanco].sort());
  });

  it('a coluna permission da entidade usa o tipo do banco e declara os mesmos valores', async () => {
    const { rows } = await client.query<{ tipo: string }>(
      `SELECT udt_name AS tipo FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'membership_permission_overrides' AND column_name = 'permission'`,
    );
    expect(rows).toEqual([{ tipo: 'permission' }]);
    const coluna = getMetadataArgsStorage().columns.find(
      (c) => c.target === MembershipPermissionOverride && c.propertyName === 'permission',
    );
    expect(coluna?.options.enumName).toBe('permission');
    const declarados = Object.values(coluna?.options.enum as Record<string, string>);
    const { rows: banco } = await client.query<{ valores: string[] }>(`SELECT enum_range(NULL::permission)::text[] AS valores`);
    expect([...declarados].sort()).toEqual([...banco[0].valores].sort());
  });

  it('o enum PermissionMode e a coluna mode batem com permission_mode do banco (GRANTED, DENIED e APPROVAL)', async () => {
    const { rows } = await client.query<{ valores: string[] }>(`SELECT enum_range(NULL::permission_mode)::text[] AS valores`);
    expect(rows[0].valores).toEqual(['GRANTED', 'DENIED', 'APPROVAL']);
    expect(Object.values(PermissionMode)).toEqual(rows[0].valores);
    const coluna = getMetadataArgsStorage().columns.find(
      (c) => c.target === MembershipPermissionOverride && c.propertyName === 'mode',
    );
    expect(coluna?.options.enumName).toBe('permission_mode');
    expect(Object.values(coluna?.options.enum as Record<string, string>)).toEqual(rows[0].valores);
  });
});
