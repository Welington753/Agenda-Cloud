// A parte 1 da etapa 2 das permissões individuais só acrescenta valores de
// enum, sem usá-los (QueryRunner falso; contra PostgreSQL real:
// test/permission-model-migrations.db-e2e-spec.ts).
import { describe, expect, it, vi } from 'vitest';
import type { QueryRunner } from 'typeorm';
import {
  APPROVAL_PERMISSION_MODE,
  PERMISSION_MODEL_PERMISSIONS,
  PermissionModelEnumValues1794700800000,
} from './1794700800000-PermissionModelEnumValues.js';
import { Permission } from '../entities/enums/permission.enum.js';
import { PermissionMode } from '../entities/enums/permission-mode.enum.js';

function criarQueryRunnerFalso() {
  return { query: vi.fn().mockResolvedValue(undefined) } as unknown as QueryRunner & { query: ReturnType<typeof vi.fn> };
}

describe('PermissionModelEnumValues1794700800000', () => {
  it('up() só faz ADD VALUE IF NOT EXISTS: as dez permissões e APPROVAL', async () => {
    const qr = criarQueryRunnerFalso();
    await new PermissionModelEnumValues1794700800000().up(qr);
    expect(qr.query.mock.calls.map((c) => String(c[0]))).toEqual([
      ...PERMISSION_MODEL_PERMISSIONS.map((p) => `ALTER TYPE permission ADD VALUE IF NOT EXISTS '${p}'`),
      `ALTER TYPE permission_mode ADD VALUE IF NOT EXISTS 'APPROVAL'`,
    ]);
  });

  it('os valores são os da seção 5.1 do plano (com a própria agenda da escolha 7) e batem com os enums TypeScript', () => {
    expect([...PERMISSION_MODEL_PERMISSIONS]).toEqual([
      'ESTOQUE_PRODUTOS',
      'ESTOQUE_MOVIMENTAR',
      'ESTOQUE_ESTORNAR',
      'ESTOQUE_CONFERIR',
      'VENDAS_RECEBER_OUTRAS',
      'VENDAS_ALTERAR_PRECO_AUTORIZAR',
      'VENDAS_CANCELAR_AUTORIZAR',
      'VENDAS_ESTORNAR_RECEBIMENTO_AUTORIZAR',
      'RECEBIMENTOS_ESTORNAR_AUTORIZAR',
      'ATENDIMENTO_PROPRIO_VER',
    ]);
    for (const p of PERMISSION_MODEL_PERMISSIONS) expect(Object.values(Permission)).toContain(p);
    expect(Object.values(PermissionMode)).toContain(APPROVAL_PERMISSION_MODE);
    // Os de caixa ficam para a migration do caixa (etapa 5).
    expect(PERMISSION_MODEL_PERMISSIONS.some((p) => p.startsWith('CAIXA_'))).toBe(false);
  });

  it('down() não faz nada (ADD VALUE não se desfaz)', async () => {
    const qr = criarQueryRunnerFalso();
    await new PermissionModelEnumValues1794700800000().down();
    expect(qr.query).not.toHaveBeenCalled();
  });
});
