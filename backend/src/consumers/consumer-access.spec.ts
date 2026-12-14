// Política de acesso aos clientes (Lote 6D.5).
import { describe, expect, it } from 'vitest';
import { EstablishmentRole } from '../entities/enums/establishment-role.enum.js';
import { Permission } from '../entities/enums/permission.enum.js';
import { PermissionMode } from '../entities/enums/permission-mode.enum.js';
import { canManageConsumers, canMergeConsumers, canRecordWhatsappOptOut, canViewConsumers } from './consumer-access.js';
import { legacySubject } from '../common/access-evaluation.js';

const negado = (permission: Permission) => [{ permission, mode: PermissionMode.DENIED }];
const concedido = (permission: Permission) => [{ permission, mode: PermissionMode.GRANTED }];

describe('canViewConsumers', () => {
  it('DONO busca clientes', () => {
    expect(canViewConsumers(legacySubject(EstablishmentRole.DONO))).toBe(true);
  });

  it.each([
    EstablishmentRole.GERENTE,
    EstablishmentRole.RECEPCIONISTA,
    EstablishmentRole.PROFISSIONAL,
  ])('%s não busca neste lote', (role) => {
    expect(canViewConsumers(legacySubject(role))).toBe(false);
  });

  it('DENIED em CONSUMIDORES_VISUALIZAR tira o acesso do próprio DONO', () => {
    expect(canViewConsumers(legacySubject(EstablishmentRole.DONO), negado(Permission.CONSUMIDORES_VISUALIZAR))).toBe(
      false,
    );
  });

  it('buscar não exige CONSUMIDORES_GERENCIAR', () => {
    expect(canViewConsumers(legacySubject(EstablishmentRole.DONO), negado(Permission.CONSUMIDORES_GERENCIAR))).toBe(
      true,
    );
  });
});

describe('canManageConsumers', () => {
  it('DONO cadastra', () => {
    expect(canManageConsumers(legacySubject(EstablishmentRole.DONO))).toBe(true);
  });

  it.each([Permission.CONSUMIDORES_VISUALIZAR, Permission.CONSUMIDORES_GERENCIAR])(
    'DENIED em %s impede cadastrar',
    (permission) => {
      expect(canManageConsumers(legacySubject(EstablishmentRole.DONO), negado(permission))).toBe(false);
    },
  );

  it('quem não pode gerenciar ainda pode buscar', () => {
    const overrides = negado(Permission.CONSUMIDORES_GERENCIAR);
    expect(canManageConsumers(legacySubject(EstablishmentRole.DONO), overrides)).toBe(false);
    expect(canViewConsumers(legacySubject(EstablishmentRole.DONO), overrides)).toBe(true);
  });

  it('GRANTED nunca amplia: continua sem cadastrar quem não é DONO', () => {
    expect(
      canManageConsumers(legacySubject(EstablishmentRole.RECEPCIONISTA), concedido(Permission.CONSUMIDORES_GERENCIAR)),
    ).toBe(false);
  });
});

describe('canMergeConsumers', () => {
  it('só o DONO unifica', () => {
    expect(canMergeConsumers(legacySubject(EstablishmentRole.DONO))).toBe(true);
  });

  it.each([EstablishmentRole.GERENTE, EstablishmentRole.RECEPCIONISTA, EstablishmentRole.PROFISSIONAL])(
    '%s não unifica, nem com CONSUMIDORES_GERENCIAR concedida',
    (role) => {
      expect(canMergeConsumers(legacySubject(role))).toBe(false);
      expect(
        canMergeConsumers(legacySubject(role), [
          ...concedido(Permission.CONSUMIDORES_VISUALIZAR),
          ...concedido(Permission.CONSUMIDORES_GERENCIAR),
        ]),
      ).toBe(false);
    },
  );

  it.each([Permission.CONSUMIDORES_VISUALIZAR, Permission.CONSUMIDORES_GERENCIAR])(
    'DENIED em %s tira a unificação do próprio DONO',
    (permission) => {
      expect(canMergeConsumers(legacySubject(EstablishmentRole.DONO), negado(permission))).toBe(false);
    },
  );
});

describe('canRecordWhatsappOptOut (D6)', () => {
  const gerente = (overrides: { permission: Permission; mode: PermissionMode }[]) =>
    canRecordWhatsappOptOut(legacySubject(EstablishmentRole.GERENTE), overrides);

  it('quem só consulta registra a retirada, mas não gerencia', () => {
    const soConsulta = concedido(Permission.CONSUMIDORES_VISUALIZAR);
    expect(gerente(soConsulta)).toBe(true);
    expect(canManageConsumers(legacySubject(EstablishmentRole.GERENTE), soConsulta)).toBe(false);
  });

  it('o dono registra; DENIED em visualizar tira', () => {
    expect(canRecordWhatsappOptOut(legacySubject(EstablishmentRole.DONO))).toBe(true);
    expect(
      canRecordWhatsappOptOut(legacySubject(EstablishmentRole.DONO), negado(Permission.CONSUMIDORES_VISUALIZAR)),
    ).toBe(false);
  });

  it.each([EstablishmentRole.GERENTE, EstablishmentRole.RECEPCIONISTA, EstablishmentRole.PROFISSIONAL])(
    '%s sem concessão não registra',
    (role) => {
      expect(canRecordWhatsappOptOut(legacySubject(role))).toBe(false);
    },
  );

  it('é a mesma decisão de canViewConsumers em todos os casos', () => {
    for (const role of Object.values(EstablishmentRole)) {
      for (const ov of [[], concedido(Permission.CONSUMIDORES_VISUALIZAR), negado(Permission.CONSUMIDORES_VISUALIZAR)]) {
        expect(canRecordWhatsappOptOut(legacySubject(role), ov)).toBe(canViewConsumers(legacySubject(role), ov));
      }
    }
  });
});
