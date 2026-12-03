// O enum TypeScript `Permission` espelha exatamente o enum `permission` do
// PostgreSQL depois de todas as migrations. Aqui a conferência é estática,
// contra o texto das migrations; test/permission-enum-postgres.db-e2e-spec.ts
// confere contra um banco migrado de verdade.
import { globSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ENUM_STATEMENTS } from '../../migrations/1788782400000-InitialSchema.js';
import { NEW_TEAM_PERMISSIONS } from '../../migrations/1792886400000-TeamAccess.js';
import { MANAGER_NEW_PERMISSIONS } from '../../migrations/1793145600000-TeamManagerAccess.js';
import { COMMISSION_PERMISSIONS } from '../../migrations/1793491200000-ProfessionalCommissions.js';
import { STOCK_PERMISSIONS } from '../../migrations/1794009600000-StockEnumValues.js';
import { SALES_PERMISSIONS } from '../../migrations/1794528000000-SalesEnumValues.js';
import { APPROVAL_PERMISSION_MODE, PERMISSION_MODEL_PERMISSIONS } from '../../migrations/1794700800000-PermissionModelEnumValues.js';
import { CASH_PERMISSIONS } from '../../migrations/1794960000000-CashEnumValues.js';
import { TYPED_SALE_PERMISSIONS } from '../../migrations/1795219200000-TypedSaleEnumValues.js';
import { SALE_DRAFT_PERMISSIONS } from '../../migrations/1795392000000-SaleDraftEnumValues.js';
import { MANAGER_PERMISSIONS } from '../../common/manager-permissions.js';
import { STAFF_PERMISSIONS } from '../../common/staff-permissions.js';
import { EFFECTIVE_TENANT_PERMISSIONS } from '../../accounts/tenant-effective-access.js';
import { PermissionMode } from './permission-mode.enum.js';
import { Permission } from './permission.enum.js';

const MIGRATIONS = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../migrations');

/** Valores do `CREATE TYPE permission AS ENUM (...)` da migration inicial. */
function valoresIniciais(): string[] {
  const criacao = ENUM_STATEMENTS.find((s) => s.startsWith('CREATE TYPE permission AS ENUM'));
  if (!criacao) throw new Error('CREATE TYPE permission não encontrado na migration inicial');
  return [...criacao.matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]);
}

describe('Permission e o enum permission do banco', () => {
  it('só estas nove migrations, além da inicial, acrescentam valores ao enum permission', () => {
    const quemAltera = globSync(path.join(MIGRATIONS, '*.ts'))
      .filter((f) => !f.endsWith('.spec.ts'))
      .filter((f) => /ALTER TYPE permission ADD VALUE/.test(readFileSync(f, 'utf8')))
      .map((f) => path.basename(f))
      .sort();
    expect(quemAltera).toEqual([
      '1792886400000-TeamAccess.ts',
      '1793145600000-TeamManagerAccess.ts',
      '1793491200000-ProfessionalCommissions.ts',
      '1794009600000-StockEnumValues.ts',
      '1794528000000-SalesEnumValues.ts',
      '1794700800000-PermissionModelEnumValues.ts',
      '1794960000000-CashEnumValues.ts',
      '1795219200000-TypedSaleEnumValues.ts',
      '1795392000000-SaleDraftEnumValues.ts',
    ]);
  });

  it('tem exatamente os valores das migrations, nem mais nem menos (53)', () => {
    const doBanco = [
      ...valoresIniciais(),
      ...NEW_TEAM_PERMISSIONS,
      ...MANAGER_NEW_PERMISSIONS,
      ...COMMISSION_PERMISSIONS,
      ...STOCK_PERMISSIONS,
      ...SALES_PERMISSIONS,
      ...PERMISSION_MODEL_PERMISSIONS,
      ...CASH_PERMISSIONS,
      ...TYPED_SALE_PERMISSIONS,
      ...SALE_DRAFT_PERMISSIONS,
    ];
    expect(new Set(doBanco).size).toBe(doBanco.length);
    expect(Object.values(Permission).sort()).toEqual([...doBanco].sort());
    expect(Object.values(Permission)).toHaveLength(53);
    // Nome do membro igual ao valor, como no resto do enum.
    for (const [nome, valor] of Object.entries(Permission)) expect(nome).toBe(valor);
  });

  it('os catálogos de concessão e a lista de restrições do dono estão contidos no enum, e não mudaram', () => {
    const valores = new Set<string>(Object.values(Permission));
    for (const p of [...MANAGER_PERMISSIONS, ...STAFF_PERMISSIONS, ...EFFECTIVE_TENANT_PERMISSIONS]) expect(valores.has(p), p).toBe(true);
    // As listas são explícitas, não derivadas do enum: o alinhamento não as
    // amplia. Tamanhos fixados aqui para que isso fique visível.
    expect(MANAGER_PERMISSIONS).toHaveLength(24);
    expect(STAFF_PERMISSIONS).toHaveLength(4);
    // 24: VENDAS_DIGITAR (venda digitada) entrou como restrição possível do
    // dono pelo portal.
    expect(EFFECTIVE_TENANT_PERMISSIONS).toHaveLength(24);
  });

  it('os valores da etapa 2 não entram em nenhuma lista de concessão nem de restrição', () => {
    // Existem no banco para as etapas 3 e 4; até lá, nenhuma concessão ou
    // restrição os usa (docs/plans/permissoes-individuais.md, seção 5.1).
    const listas = new Set<string>([...MANAGER_PERMISSIONS, ...STAFF_PERMISSIONS, ...EFFECTIVE_TENANT_PERMISSIONS]);
    for (const p of [...PERMISSION_MODEL_PERMISSIONS, ...CASH_PERMISSIONS]) expect(listas.has(p), p).toBe(false);
  });

  it('PermissionMode tem os valores do enum permission_mode: os dois iniciais e APPROVAL', () => {
    const criacao = ENUM_STATEMENTS.find((s) => s.startsWith('CREATE TYPE permission_mode AS ENUM'));
    if (!criacao) throw new Error('CREATE TYPE permission_mode não encontrado na migration inicial');
    const iniciais = [...criacao.matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]);
    expect(iniciais).toEqual(['GRANTED', 'DENIED']);
    expect(Object.values(PermissionMode)).toEqual([...iniciais, APPROVAL_PERMISSION_MODE]);
    const quemAltera = globSync(path.join(MIGRATIONS, '*.ts'))
      .filter((f) => !f.endsWith('.spec.ts'))
      .filter((f) => /ALTER TYPE permission_mode ADD VALUE/.test(readFileSync(f, 'utf8')))
      .map((f) => path.basename(f));
    expect(quemAltera).toEqual(['1794700800000-PermissionModelEnumValues.ts']);
  });
});
