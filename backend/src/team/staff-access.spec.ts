import { describe, expect, it } from 'vitest';
import { EstablishmentRole } from '../entities/enums/establishment-role.enum.js';
import { Permission } from '../entities/enums/permission.enum.js';
import { PermissionMode } from '../entities/enums/permission-mode.enum.js';
import { isMembershipActive } from '../common/tenant-authorization.js';
import {
  STAFF_PERMISSIONS,
  canManageTeam,
  canViewOwnAgenda,
  grantableStaffPermissions,
  staffGrantedPermissions,
  staffPermissionGranted,
} from './staff-access.js';
import { legacySubject } from '../common/access-evaluation.js';

const granted = (permission: string) => ({ permission, mode: PermissionMode.GRANTED as string });
const denied = (permission: string) => ({ permission, mode: PermissionMode.DENIED as string });

describe('política do funcionário', () => {
  it('só PROFISSIONAL vê a própria agenda', () => {
    expect(canViewOwnAgenda(legacySubject(EstablishmentRole.PROFISSIONAL))).toBe(true);
    for (const role of [EstablishmentRole.DONO, EstablishmentRole.GERENTE, EstablishmentRole.RECEPCIONISTA]) {
      expect(canViewOwnAgenda(legacySubject(role))).toBe(false);
    }
  });

  it('ações começam desligadas; GRANTED liga uma a uma; DENIED sempre vence', () => {
    const role = EstablishmentRole.PROFISSIONAL;
    expect(staffGrantedPermissions(legacySubject(role), [])).toEqual([]);
    expect(staffGrantedPermissions(legacySubject(role), [granted('ATENDIMENTO_PROPRIO_INICIAR')])).toEqual([
      'ATENDIMENTO_PROPRIO_INICIAR',
    ]);
    expect(
      staffPermissionGranted(legacySubject(role), [granted('ATENDIMENTO_PROPRIO_FALTA'), denied('ATENDIMENTO_PROPRIO_FALTA')], 'ATENDIMENTO_PROPRIO_FALTA'),
    ).toBe(false);
  });

  it('permissões do dono com GRANTED não liberam nada ao funcionário', () => {
    // Todas as que não são do funcionário (o enum alinhado ao banco também
    // traz as dele, que liberam de propósito). Inclui os dez valores da etapa
    // 2 das permissões individuais, os cinco do caixa, o da venda digitada e o das esperas, entre eles `ATENDIMENTO_PROPRIO_VER`, que
    // no modelo LEGADO não libera nada: a agenda própria continua automática.
    const todas = Object.values(Permission)
      .filter((p) => !(STAFF_PERMISSIONS as readonly string[]).includes(p))
      .map(granted);
    expect(todas).toHaveLength(49);
    expect(todas.map((o) => o.permission)).toContain('ATENDIMENTO_PROPRIO_VER');
    expect(staffGrantedPermissions(legacySubject(EstablishmentRole.PROFISSIONAL), todas)).toEqual([]);
  });

  it('GRANTED de funcionário num DONO não vira ação de funcionário', () => {
    expect(staffGrantedPermissions(legacySubject(EstablishmentRole.DONO), STAFF_PERMISSIONS.map(granted))).toEqual([]);
  });
});

describe('gestão da equipe pelo dono', () => {
  it('só DONO, e EQUIPE_GERENCIAR negado tira a gestão', () => {
    expect(canManageTeam(legacySubject(EstablishmentRole.DONO))).toBe(true);
    expect(canManageTeam(legacySubject(EstablishmentRole.PROFISSIONAL))).toBe(false);
    expect(canManageTeam(legacySubject(EstablishmentRole.GERENTE))).toBe(false);
    expect(
      canManageTeam(legacySubject(EstablishmentRole.DONO), [{ permission: Permission.EQUIPE_GERENCIAR, mode: PermissionMode.DENIED }]),
    ).toBe(false);
  });

  it('o dono só concede o que ele mesmo pode fazer', () => {
    expect(grantableStaffPermissions(legacySubject(EstablishmentRole.DONO), [])).toEqual([...STAFF_PERMISSIONS]);
    // Sem o andamento da agenda, nenhuma das três ações; as próprias
    // comissões dependem de o dono ver as comissões.
    expect(
      grantableStaffPermissions(legacySubject(EstablishmentRole.DONO), [
        { permission: Permission.AGENDA_GERENCIAR, mode: PermissionMode.DENIED },
      ]),
    ).toEqual(['COMISSOES_PROPRIAS_VISUALIZAR']);
    expect(
      grantableStaffPermissions(legacySubject(EstablishmentRole.DONO), [
        { permission: Permission.COMISSOES_VISUALIZAR, mode: PermissionMode.DENIED },
      ]),
    ).toEqual(['ATENDIMENTO_PROPRIO_INICIAR', 'ATENDIMENTO_PROPRIO_CONCLUIR', 'ATENDIMENTO_PROPRIO_FALTA']);
    expect(grantableStaffPermissions(legacySubject(EstablishmentRole.PROFISSIONAL), [])).toEqual([]);
  });
});

describe('vínculo ativo', () => {
  it('só ACTIVE opera; suspenso, ausente ou desconhecido não', () => {
    expect(isMembershipActive({ status: 'ACTIVE' })).toBe(true);
    expect(isMembershipActive({ status: 'SUSPENDED' })).toBe(false);
    expect(isMembershipActive({ status: undefined })).toBe(false);
    expect(isMembershipActive({ status: 'OUTRO' })).toBe(false);
  });
});
