// Central de mensagens: quem vê a agenda e o telefone do cliente nela.
import { describe, expect, it } from 'vitest';
import { EstablishmentRole } from '../entities/enums/establishment-role.enum.js';
import { Permission } from '../entities/enums/permission.enum.js';
import { PermissionMode } from '../entities/enums/permission-mode.enum.js';
import { accessSubject, legacySubject } from '../common/access-evaluation.js';
import { canUseManualWhatsapp } from './manual-whatsapp-access.js';

const com = (...lista: [Permission, PermissionMode][]) => lista.map(([permission, mode]) => ({ permission, mode }));

describe('canUseManualWhatsapp', () => {
  it('DONO usa', () => {
    expect(canUseManualWhatsapp(legacySubject(EstablishmentRole.DONO))).toBe(true);
  });

  it('DONO sem a agenda (DENIED) não usa', () => {
    expect(
      canUseManualWhatsapp(legacySubject(EstablishmentRole.DONO), com([Permission.AGENDA_VISUALIZAR, PermissionMode.DENIED])),
    ).toBe(false);
  });

  it('GERENTE com a agenda, mas sem a consulta de clientes (sem telefone), não usa', () => {
    expect(
      canUseManualWhatsapp(accessSubject(EstablishmentRole.GERENTE, 'INDIVIDUAL'), com([Permission.AGENDA_VISUALIZAR, PermissionMode.GRANTED], [Permission.PROFISSIONAIS_VISUALIZAR, PermissionMode.GRANTED])),
    ).toBe(false);
  });

  it('GERENTE com a agenda e a consulta de clientes usa', () => {
    expect(
      canUseManualWhatsapp(
        accessSubject(EstablishmentRole.GERENTE, 'INDIVIDUAL'),
        com(
          [Permission.AGENDA_VISUALIZAR, PermissionMode.GRANTED],
          [Permission.PROFISSIONAIS_VISUALIZAR, PermissionMode.GRANTED],
          [Permission.CONSUMIDORES_VISUALIZAR, PermissionMode.GRANTED],
        ),
      ),
    ).toBe(true);
  });

  it.each([EstablishmentRole.PROFISSIONAL, EstablishmentRole.RECEPCIONISTA])(
    '%s só com a própria agenda (sem telefone) não usa',
    (role) => {
      expect(canUseManualWhatsapp(legacySubject(role))).toBe(false);
      expect(canUseManualWhatsapp(accessSubject(role, 'INDIVIDUAL'))).toBe(false);
    },
  );
});
