// Política de acesso aos agendamentos (Lote 6D.5).
import { describe, expect, it } from 'vitest';
import { EstablishmentRole } from '../entities/enums/establishment-role.enum.js';
import { Permission } from '../entities/enums/permission.enum.js';
import { PermissionMode } from '../entities/enums/permission-mode.enum.js';
import {
  canCancelAppointments,
  canCreateAppointments,
  canManageAppointmentStatus,
  canRescheduleAppointments,
  canViewAppointments,
} from './appointment-access.js';
import { legacySubject } from '../common/access-evaluation.js';

const negado = (permission: Permission) => [{ permission, mode: PermissionMode.DENIED }];
const concedido = (permission: Permission) => [{ permission, mode: PermissionMode.GRANTED }];

const OUTROS_PAPEIS = [
  EstablishmentRole.GERENTE,
  EstablishmentRole.RECEPCIONISTA,
  EstablishmentRole.PROFISSIONAL,
];

describe('canViewAppointments', () => {
  it('DONO vê a agenda', () => {
    expect(canViewAppointments(legacySubject(EstablishmentRole.DONO))).toBe(true);
  });

  it.each(OUTROS_PAPEIS)('%s não vê neste lote', (role) => {
    expect(canViewAppointments(legacySubject(role))).toBe(false);
  });

  it('DENIED em AGENDA_VISUALIZAR tira o acesso do próprio DONO', () => {
    expect(canViewAppointments(legacySubject(EstablishmentRole.DONO), negado(Permission.AGENDA_VISUALIZAR))).toBe(
      false,
    );
  });

  it('ver não exige AGENDAMENTO_CRIAR — quem só consulta continua consultando', () => {
    expect(canViewAppointments(legacySubject(EstablishmentRole.DONO), negado(Permission.AGENDAMENTO_CRIAR))).toBe(
      true,
    );
  });

  it('DENIED em permissão de outra área não interfere', () => {
    expect(
      canViewAppointments(legacySubject(EstablishmentRole.DONO), negado(Permission.COMISSOES_VISUALIZAR)),
    ).toBe(true);
  });
});

describe('canCreateAppointments', () => {
  it('DONO cria', () => {
    expect(canCreateAppointments(legacySubject(EstablishmentRole.DONO))).toBe(true);
  });

  it.each(OUTROS_PAPEIS)('%s não cria neste lote', (role) => {
    expect(canCreateAppointments(legacySubject(role))).toBe(false);
  });

  it.each([
    Permission.AGENDA_VISUALIZAR,
    Permission.AGENDAMENTO_CRIAR,
    Permission.PROFISSIONAIS_VISUALIZAR,
    Permission.SERVICOS_VISUALIZAR,
    Permission.CONSUMIDORES_VISUALIZAR,
  ])('DENIED em %s impede a criação', (permission) => {
    expect(canCreateAppointments(legacySubject(EstablishmentRole.DONO), negado(permission))).toBe(false);
  });

  it('DENIED só em AGENDAMENTO_CRIAR bloqueia criar mas não bloqueia ver', () => {
    const overrides = negado(Permission.AGENDAMENTO_CRIAR);
    expect(canCreateAppointments(legacySubject(EstablishmentRole.DONO), overrides)).toBe(false);
    expect(canViewAppointments(legacySubject(EstablishmentRole.DONO), overrides)).toBe(true);
  });

  it('GRANTED nunca amplia: continua sem criar quem não é DONO', () => {
    expect(
      canCreateAppointments(legacySubject(EstablishmentRole.RECEPCIONISTA), concedido(Permission.AGENDAMENTO_CRIAR)),
    ).toBe(false);
  });
});

// --------------------------------------------------------------------------
// Lote 6D.6 — cancelar e remarcar.
describe('canCancelAppointments', () => {
  it('DONO sem override pode cancelar', () => {
    expect(canCancelAppointments(legacySubject(EstablishmentRole.DONO))).toBe(true);
  });

  it.each([
    EstablishmentRole.GERENTE,
    EstablishmentRole.RECEPCIONISTA,
    EstablishmentRole.PROFISSIONAL,
  ])('%s não pode cancelar — ampliar é decisão de um lote de papéis', (role) => {
    expect(canCancelAppointments(legacySubject(role))).toBe(false);
  });

  it.each([Permission.AGENDA_VISUALIZAR, Permission.AGENDAMENTO_CANCELAR])(
    'DENIED em %s impede cancelar',
    (permission) => {
      expect(canCancelAppointments(legacySubject(EstablishmentRole.DONO), negado(permission))).toBe(false);
    },
  );

  it.each([
    Permission.SERVICOS_VISUALIZAR,
    Permission.PROFISSIONAIS_VISUALIZAR,
    Permission.CONSUMIDORES_VISUALIZAR,
    Permission.AGENDAMENTO_CRIAR,
  ])('DENIED em %s NÃO impede cancelar', (permission) => {
    // Cancelar não escolhe serviço, profissional nem cliente — e precisa
    // funcionar mesmo com o serviço/profissional já desativado.
    expect(canCancelAppointments(legacySubject(EstablishmentRole.DONO), negado(permission))).toBe(true);
  });

  it('GRANTED nunca amplia: continua sem cancelar quem não é DONO', () => {
    expect(
      canCancelAppointments(legacySubject(EstablishmentRole.RECEPCIONISTA),
        concedido(Permission.AGENDAMENTO_CANCELAR),
      ),
    ).toBe(false);
  });
});

describe('canRescheduleAppointments', () => {
  it('DONO sem override pode remarcar', () => {
    expect(canRescheduleAppointments(legacySubject(EstablishmentRole.DONO))).toBe(true);
  });

  it.each([
    EstablishmentRole.GERENTE,
    EstablishmentRole.RECEPCIONISTA,
    EstablishmentRole.PROFISSIONAL,
  ])('%s não pode remarcar', (role) => {
    expect(canRescheduleAppointments(legacySubject(role))).toBe(false);
  });

  it.each([
    Permission.AGENDA_VISUALIZAR,
    Permission.AGENDAMENTO_EDITAR,
    Permission.PROFISSIONAIS_VISUALIZAR,
    Permission.SERVICOS_VISUALIZAR,
  ])('DENIED em %s impede remarcar', (permission) => {
    expect(canRescheduleAppointments(legacySubject(EstablishmentRole.DONO), negado(permission))).toBe(false);
  });

  it('DENIED em CONSUMIDORES_VISUALIZAR NÃO impede remarcar', () => {
    // O cliente da reserva é preservado, nunca reescolhido.
    expect(
      canRescheduleAppointments(legacySubject(EstablishmentRole.DONO),
        negado(Permission.CONSUMIDORES_VISUALIZAR),
      ),
    ).toBe(true);
  });

  it('cancelar e remarcar são independentes entre si', () => {
    const semEditar = negado(Permission.AGENDAMENTO_EDITAR);
    expect(canRescheduleAppointments(legacySubject(EstablishmentRole.DONO), semEditar)).toBe(false);
    expect(canCancelAppointments(legacySubject(EstablishmentRole.DONO), semEditar)).toBe(true);

    const semCancelar = negado(Permission.AGENDAMENTO_CANCELAR);
    expect(canCancelAppointments(legacySubject(EstablishmentRole.DONO), semCancelar)).toBe(false);
    expect(canRescheduleAppointments(legacySubject(EstablishmentRole.DONO), semCancelar)).toBe(true);
  });
});

describe('canManageAppointmentStatus (Lote 6D.7)', () => {
  it('DONO sem override pode confirmar, iniciar, concluir e registrar falta', () => {
    expect(canManageAppointmentStatus(legacySubject(EstablishmentRole.DONO))).toBe(true);
  });

  it.each(OUTROS_PAPEIS)('%s não pode — ampliar é decisão de um lote de papéis', (role) => {
    expect(canManageAppointmentStatus(legacySubject(role))).toBe(false);
  });

  it.each([Permission.AGENDA_VISUALIZAR, Permission.AGENDA_GERENCIAR])(
    'DENIED em %s impede',
    (permission) => {
      expect(canManageAppointmentStatus(legacySubject(EstablishmentRole.DONO), negado(permission))).toBe(false);
    },
  );

  it.each([
    Permission.SERVICOS_VISUALIZAR,
    Permission.PROFISSIONAIS_VISUALIZAR,
    Permission.CONSUMIDORES_VISUALIZAR,
    Permission.AGENDAMENTO_CANCELAR,
    Permission.AGENDAMENTO_EDITAR,
  ])('DENIED em %s NÃO impede', (permission) => {
    expect(canManageAppointmentStatus(legacySubject(EstablishmentRole.DONO), negado(permission))).toBe(true);
  });

  it('GRANTED nunca amplia: quem não é DONO continua sem acesso', () => {
    expect(
      canManageAppointmentStatus(legacySubject(EstablishmentRole.RECEPCIONISTA),
        concedido(Permission.AGENDA_GERENCIAR),
      ),
    ).toBe(false);
  });
});
