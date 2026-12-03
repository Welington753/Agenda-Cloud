// Matriz de acesso de vendas (docs/plans/vendas-v1.md, seção 3), só com
// funções puras. Contra PostgreSQL real (concessões gravadas, gate do
// adicional): test/sales-integrity-postgres.db-e2e-spec.ts.
import { describe, expect, it } from 'vitest';
import { EstablishmentRole } from '../entities/enums/establishment-role.enum.js';
import { FeatureKey } from '../entities/enums/feature-key.enum.js';
import { Permission } from '../entities/enums/permission.enum.js';
import { PermissionMode } from '../entities/enums/permission-mode.enum.js';
import {
  SALES_MAINTENANCE_FEATURES,
  SALES_NEW_SALE_FEATURES,
  canAccessSalesHistory,
  canCancelSales,
  canOverrideSalePrice,
  canReceiveSale,
  canRefundSalePayments,
  canRegisterSales,
  canHandleOthersSaleDrafts,
  canHandleSaleDraft,
  canTypeSales,
  canUseSaleDrafts,
  canViewAllSales,
} from './sales-access.js';
import { SALES_PERMISSIONS } from '../migrations/1794528000000-SalesEnumValues.js';
import { canManageStock, canViewStock } from '../stock/stock-access.js';
import { legacySubject } from '../common/access-evaluation.js';

const { DONO, GERENTE, RECEPCIONISTA, PROFISSIONAL } = EstablishmentRole;
const g = (...ps: string[]) => ps.map((p) => ({ permission: p as Permission, mode: PermissionMode.GRANTED }));
const n = (...ps: string[]) => ps.map((p) => ({ permission: p as Permission, mode: PermissionMode.DENIED }));
const TODAS = g(...SALES_PERMISSIONS);

function matriz(role: EstablishmentRole, overrides: ReturnType<typeof g>) {
  return {
    registrar: canRegisterSales(legacySubject(role), overrides),
    receberPropria: canReceiveSale(legacySubject(role), overrides, { ownSale: true }),
    receberDeOutra: canReceiveSale(legacySubject(role), overrides, { ownSale: false }),
    alterarPreco: canOverrideSalePrice(legacySubject(role), overrides),
    historico: canAccessSalesHistory(legacySubject(role), overrides),
    verTodas: canViewAllSales(legacySubject(role), overrides),
    cancelar: canCancelSales(legacySubject(role), overrides),
    estornar: canRefundSalePayments(legacySubject(role), overrides),
    estoque: canViewStock(legacySubject(role), overrides) || canManageStock(legacySubject(role), overrides),
  };
}

const TUDO = {
  registrar: true,
  receberPropria: true,
  receberDeOutra: true,
  alterarPreco: true,
  historico: true,
  verTodas: true,
  cancelar: true,
  estornar: true,
};
const NADA = Object.fromEntries(Object.keys(TUDO).map((k) => [k, false]));

describe('recursos por rota', () => {
  it('nova venda pede VENDAS e ESTOQUE; a manutenção não pede recurso', () => {
    expect(SALES_NEW_SALE_FEATURES).toEqual([FeatureKey.VENDAS, FeatureKey.ESTOQUE]);
    expect(SALES_MAINTENANCE_FEATURES).toBeNull();
  });
});

describe('matriz de vendas', () => {
  it('DONO: tudo; um DENIED tira só aquela ação e as que dependem dela', () => {
    expect(matriz(DONO, [])).toMatchObject({ ...TUDO, estoque: true });
    expect(matriz(DONO, n('VENDAS_REGISTRAR'))).toMatchObject({
      registrar: false,
      receberPropria: false,
      alterarPreco: false,
      verTodas: true,
      cancelar: true,
      historico: true,
    });
    expect(matriz(DONO, n('VENDAS_VISUALIZAR'))).toMatchObject({
      verTodas: false,
      cancelar: false,
      estornar: false,
      receberDeOutra: false,
      receberPropria: true,
    });
  });

  it('GERENTE: nada sem concessão; tudo de vendas com tudo concedido, sem ganhar estoque', () => {
    expect(matriz(GERENTE, [])).toMatchObject({ ...NADA, estoque: false });
    expect(matriz(GERENTE, TODAS)).toMatchObject({ ...TUDO, estoque: false });
  });

  it('GERENTE: receber de outra pessoa exige receber E consultar todas; consulta sozinha não recebe', () => {
    expect(matriz(GERENTE, g('VENDAS_REGISTRAR', 'VENDAS_RECEBER'))).toMatchObject({
      receberPropria: true,
      receberDeOutra: false,
    });
    expect(matriz(GERENTE, g('VENDAS_VISUALIZAR'))).toMatchObject({
      verTodas: true,
      receberPropria: false,
      receberDeOutra: false,
    });
    expect(matriz(GERENTE, g('VENDAS_REGISTRAR', 'VENDAS_RECEBER', 'VENDAS_VISUALIZAR'))).toMatchObject({
      receberDeOutra: true,
    });
  });

  it('GERENTE: dependência que falta não vale (receber sem registrar, cancelar sem consultar)', () => {
    expect(matriz(GERENTE, g('VENDAS_RECEBER')).receberPropria).toBe(false);
    expect(matriz(GERENTE, g('VENDAS_CANCELAR')).cancelar).toBe(false);
    expect(matriz(GERENTE, g('VENDAS_ALTERAR_PRECO')).alterarPreco).toBe(false);
  });

  it('RECEPCIONISTA com TUDO concedido: vende, recebe a própria e altera preço; nunca consulta geral, cancela, estorna ou vê estoque', () => {
    expect(matriz(RECEPCIONISTA, [...TODAS, ...g(Permission.ESTOQUE_VISUALIZAR, Permission.ESTOQUE_GERENCIAR)])).toEqual({
      registrar: true,
      receberPropria: true,
      receberDeOutra: false,
      alterarPreco: true,
      historico: true,
      verTodas: false,
      cancelar: false,
      estornar: false,
      estoque: false,
    });
  });

  it('RECEPCIONISTA: vender não traz preço nem recebimento; cada um é uma concessão separada', () => {
    expect(matriz(RECEPCIONISTA, g('VENDAS_REGISTRAR'))).toMatchObject({
      registrar: true,
      historico: true,
      alterarPreco: false,
      receberPropria: false,
    });
    expect(matriz(RECEPCIONISTA, g('VENDAS_REGISTRAR', 'VENDAS_ALTERAR_PRECO')).alterarPreco).toBe(true);
    expect(matriz(RECEPCIONISTA, [...g('VENDAS_REGISTRAR'), ...n('VENDAS_REGISTRAR')]).registrar).toBe(false);
  });

  it('PROFISSIONAL: nunca, nem com tudo concedido', () => {
    expect(matriz(PROFISSIONAL, TODAS)).toMatchObject({ ...NADA, estoque: false });
  });
});

describe('venda digitada (docs/plans/pdv-balcao.md, seção 3.3)', () => {
  const individual = { role: GERENTE, accessModel: 'INDIVIDUAL' } as const;

  it('INDIVIDUAL: só por concessão explícita, sempre com registrar vendas; registrar nunca a traz', () => {
    expect(canTypeSales(individual, g('VENDAS_REGISTRAR'))).toBe(false);
    expect(canTypeSales(individual, g('VENDAS_DIGITAR'))).toBe(false);
    expect(canTypeSales(individual, g('VENDAS_DIGITAR', 'VENDAS_REGISTRAR'))).toBe(true);
    expect(canTypeSales(individual, g(...SALES_PERMISSIONS))).toBe(false);
  });

  it('LEGADO: o dono (salvo DENIED nela ou em registrar); gerente e recepcionista nunca, nem com a linha gravada', () => {
    expect(canTypeSales(legacySubject(DONO), [])).toBe(true);
    expect(canTypeSales(legacySubject(DONO), n('VENDAS_DIGITAR'))).toBe(false);
    expect(canTypeSales(legacySubject(DONO), n('VENDAS_REGISTRAR'))).toBe(false);
    for (const role of [GERENTE, RECEPCIONISTA, PROFISSIONAL]) {
      expect(canTypeSales(legacySubject(role), g('VENDAS_DIGITAR', ...SALES_PERMISSIONS)), role).toBe(false);
    }
  });
});

describe('venda em espera (docs/plans/pdv-balcao.md, seção 3.4)', () => {
  const individual = { role: GERENTE, accessModel: 'INDIVIDUAL' } as const;
  const propria = { kind: 'PRODUTOS', ownDraft: true } as const;
  const deOutra = { kind: 'PRODUTOS', ownDraft: false } as const;
  const digitadaPropria = { kind: 'DIGITADA', ownDraft: true } as const;
  const digitadaDeOutra = { kind: 'DIGITADA', ownDraft: false } as const;

  it('INDIVIDUAL: a própria espera pelo tipo; a de outra pessoa só com a concessão explícita, nunca automática', () => {
    const registrar = g('VENDAS_REGISTRAR');
    expect(canUseSaleDrafts(individual, registrar)).toBe(true);
    expect(canHandleSaleDraft(individual, registrar, propria)).toBe(true);
    expect(canHandleSaleDraft(individual, registrar, deOutra)).toBe(false);
    expect(canHandleSaleDraft(individual, registrar, digitadaPropria)).toBe(false);
    // Todas as permissões de vendas de antes não trazem as esperas de outras pessoas.
    expect(canHandleOthersSaleDrafts(individual, g(...SALES_PERMISSIONS, 'VENDAS_DIGITAR'))).toBe(false);
    // A concessão exige registrar vendas (dependência técnica).
    expect(canHandleOthersSaleDrafts(individual, g('VENDAS_ESPERA_OUTRAS'))).toBe(false);
    const outras = g('VENDAS_REGISTRAR', 'VENDAS_ESPERA_OUTRAS');
    expect(canHandleSaleDraft(individual, outras, deOutra)).toBe(true);
    // A espera digitada de outra pessoa também exige a venda digitada agora.
    expect(canHandleSaleDraft(individual, outras, digitadaDeOutra)).toBe(false);
    expect(canHandleSaleDraft(individual, g('VENDAS_REGISTRAR', 'VENDAS_ESPERA_OUTRAS', 'VENDAS_DIGITAR'), digitadaDeOutra)).toBe(true);
    // Só a venda digitada: a própria espera digitada, nunca a de produtos.
    const digitar = g('VENDAS_REGISTRAR', 'VENDAS_DIGITAR');
    expect(canHandleSaleDraft(individual, digitar, digitadaPropria)).toBe(true);
    expect(canUseSaleDrafts(individual, [])).toBe(false);
  });

  it('LEGADO: o dono vê todas (salvo DENIED de registrar); gerente e recepcionista só as próprias de produtos', () => {
    expect(canHandleSaleDraft(legacySubject(DONO), [], deOutra)).toBe(true);
    expect(canHandleSaleDraft(legacySubject(DONO), [], digitadaDeOutra)).toBe(true);
    expect(canHandleSaleDraft(legacySubject(DONO), n('VENDAS_REGISTRAR'), deOutra)).toBe(false);
    for (const role of [GERENTE, RECEPCIONISTA]) {
      const tudo = g(...SALES_PERMISSIONS, 'VENDAS_DIGITAR', 'VENDAS_ESPERA_OUTRAS');
      expect(canHandleOthersSaleDrafts(legacySubject(role), tudo), role).toBe(false);
      expect(canHandleSaleDraft(legacySubject(role), tudo, deOutra), role).toBe(false);
      expect(canHandleSaleDraft(legacySubject(role), tudo, digitadaPropria), role).toBe(false);
    }
    expect(canUseSaleDrafts(legacySubject(PROFISSIONAL), g(...SALES_PERMISSIONS))).toBe(false);
  });
});
