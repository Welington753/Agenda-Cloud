import { describe, expect, it } from 'vitest';
import { EstablishmentRole } from '../entities/enums/establishment-role.enum.js';
import { Permission } from '../entities/enums/permission.enum.js';
import { PermissionMode } from '../entities/enums/permission-mode.enum.js';
import { MANAGER_PERMISSIONS } from '../common/manager-permissions.js';
import { STAFF_PERMISSIONS, staffPermissionGranted } from '../team/staff-access.js';
import { canManageCommissionRules, canViewCommissions, canViewOwnCommissions } from './commission-access.js';
import { accessSubject, legacySubject } from '../common/access-evaluation.js';

const negada = (permission: Permission) => [{ permission, mode: PermissionMode.DENIED }];
const tudoConcedido = [...Object.values(Permission), ...MANAGER_PERMISSIONS, ...STAFF_PERMISSIONS].map((permission) => ({
  permission: permission as Permission,
  mode: PermissionMode.GRANTED,
}));

describe('comissões: quem vê e quem configura', () => {
  it('DONO vê e configura; cada restrição tira o que deve', () => {
    expect(canViewCommissions(legacySubject(EstablishmentRole.DONO))).toBe(true);
    expect(canManageCommissionRules(legacySubject(EstablishmentRole.DONO))).toBe(true);
    expect(canViewCommissions(legacySubject(EstablishmentRole.DONO), negada(Permission.COMISSOES_VISUALIZAR))).toBe(false);
    expect(canManageCommissionRules(legacySubject(EstablishmentRole.DONO), negada(Permission.COMISSOES_VISUALIZAR))).toBe(false);
    expect(canViewCommissions(legacySubject(EstablishmentRole.DONO), negada(Permission.COMISSOES_GERENCIAR))).toBe(true);
    expect(canManageCommissionRules(legacySubject(EstablishmentRole.DONO), negada(Permission.COMISSOES_GERENCIAR))).toBe(false);
    // O relatório mostra atendimentos e dinheiro: segue a agenda e os recebimentos.
    expect(canViewCommissions(legacySubject(EstablishmentRole.DONO), negada(Permission.AGENDA_VISUALIZAR))).toBe(false);
    expect(canManageCommissionRules(legacySubject(EstablishmentRole.DONO), negada(Permission.SERVICOS_VISUALIZAR))).toBe(false);
    expect(canManageCommissionRules(legacySubject(EstablishmentRole.DONO), negada(Permission.PROFISSIONAIS_VISUALIZAR))).toBe(false);
  });

  it('no modelo anterior, gerente, recepcionista e funcionário não veem nem configuram, nem com tudo concedido', () => {
    for (const role of [EstablishmentRole.GERENTE, EstablishmentRole.RECEPCIONISTA, EstablishmentRole.PROFISSIONAL]) {
      expect(canViewCommissions(legacySubject(role), tudoConcedido), role).toBe(false);
      expect(canManageCommissionRules(legacySubject(role), tudoConcedido), role).toBe(false);
    }
  });

  it('permissões individuais: consultar e configurar em separado; as próprias não dão a consulta de todas', () => {
    const pessoa = accessSubject(EstablishmentRole.GERENTE, 'INDIVIDUAL');
    const concedidas = (...ps: string[]) => ps.map((p) => ({ permission: p as Permission, mode: PermissionMode.GRANTED }));
    const consulta = ['AGENDA_VISUALIZAR', 'PROFISSIONAIS_VISUALIZAR', 'RECEBIMENTOS_VISUALIZAR', 'COMISSOES_VISUALIZAR'];
    expect([canViewCommissions(pessoa, concedidas(...consulta)), canManageCommissionRules(pessoa, concedidas(...consulta, 'SERVICOS_VISUALIZAR'))]).toEqual([true, false]);
    expect(canManageCommissionRules(pessoa, concedidas(...consulta, 'SERVICOS_VISUALIZAR', 'COMISSOES_GERENCIAR'))).toBe(true);
    // Configurar sem consultar não vale, nem abre a consulta.
    const semConsultar = concedidas(...consulta.slice(0, 3), 'SERVICOS_VISUALIZAR', 'COMISSOES_GERENCIAR');
    expect([canViewCommissions(pessoa, semConsultar), canManageCommissionRules(pessoa, semConsultar)]).toEqual([false, false]);
    // Só as próprias, mesmo com a agenda e os recebimentos de todos.
    const proprias = concedidas('ATENDIMENTO_PROPRIO_VER', 'COMISSOES_PROPRIAS_VISUALIZAR', ...consulta.slice(0, 3));
    expect([canViewOwnCommissions(pessoa, proprias), canViewCommissions(pessoa, proprias), canManageCommissionRules(pessoa, proprias)]).toEqual([true, false, false]);
    // A consulta de todas não dá a das próprias (que pede a concessão dela).
    expect(canViewOwnCommissions(pessoa, concedidas(...consulta))).toBe(false);
  });

  it('as próprias comissões só com a concessão própria; a permissão do dono não libera', () => {
    const r = EstablishmentRole.PROFISSIONAL;
    expect(staffPermissionGranted(legacySubject(r), [], 'COMISSOES_PROPRIAS_VISUALIZAR')).toBe(false);
    expect(
      staffPermissionGranted(legacySubject(r), [{ permission: 'COMISSOES_VISUALIZAR', mode: 'GRANTED' }], 'COMISSOES_PROPRIAS_VISUALIZAR'),
    ).toBe(false);
    expect(
      staffPermissionGranted(legacySubject(r), [{ permission: 'COMISSOES_PROPRIAS_VISUALIZAR', mode: 'GRANTED' }], 'COMISSOES_PROPRIAS_VISUALIZAR'),
    ).toBe(true);
    expect(
      staffPermissionGranted(legacySubject(EstablishmentRole.DONO), [{ permission: 'COMISSOES_PROPRIAS_VISUALIZAR', mode: 'GRANTED' }], 'COMISSOES_PROPRIAS_VISUALIZAR'),
    ).toBe(false);
  });
});
