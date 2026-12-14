// Decisão de NÃO enviar, na hora do envio (função pura). A consulta da
// preferência pela equivalência de número e o executor inteiro contra
// PostgreSQL real: test/whatsapp-consent-postgres.db-e2e-spec.ts e
// test/notifications-postgres.db-e2e-spec.ts.
import { describe, expect, it } from 'vitest';
import { AppointmentStatus } from '../entities/enums/appointment-status.enum.js';
import { TenantStatus } from '../entities/enums/tenant-status.enum.js';
import { motivoParaNaoEnviar } from './notification-dispatcher.js';

const inicio = new Date('2027-03-07T13:00:00.000Z');
const tarefa = { appointment_start_at: inicio, not_after: new Date('2027-03-07T12:00:00.000Z') };
const agora = new Date('2027-03-07T10:00:00.000Z');

function situacao(consentimento: 'OPT_IN' | 'OPT_OUT' | null, whatsapp: string | null = '+5511912345678') {
  return {
    status: AppointmentStatus.CONFIRMED,
    start_at: inicio,
    consumer_name: 'Cliente Fictício',
    whatsapp_normalized: whatsapp,
    consentimento,
    timezone: 'America/Sao_Paulo',
    tenant_status: TenantStatus.ACTIVE,
    unit_name: 'Unidade Fictícia',
  };
}

describe('motivoParaNaoEnviar: preferência do número (D7)', () => {
  it('autorizado: envia', () => {
    expect(motivoParaNaoEnviar(tarefa, situacao('OPT_IN'), agora)).toBeNull();
  });

  it('retirada: AUTORIZACAO_RETIRADA', () => {
    expect(motivoParaNaoEnviar(tarefa, situacao('OPT_OUT'), agora)).toBe('AUTORIZACAO_RETIRADA');
  });

  it('sem registro (ou sem telefone): SEM_AUTORIZACAO', () => {
    expect(motivoParaNaoEnviar(tarefa, situacao(null), agora)).toBe('SEM_AUTORIZACAO');
    expect(motivoParaNaoEnviar(tarefa, situacao(null, null), agora)).toBe('SEM_AUTORIZACAO');
  });

  it('as conferências da reserva continuam antes da preferência', () => {
    expect(motivoParaNaoEnviar(tarefa, null, agora)).toBe('RESERVA_INEXISTENTE');
    expect(
      motivoParaNaoEnviar(tarefa, { ...situacao('OPT_OUT'), status: AppointmentStatus.PENDING }, agora),
    ).toBe('RESERVA_NAO_CONFIRMADA');
    expect(motivoParaNaoEnviar(tarefa, situacao('OPT_OUT'), new Date('2027-03-07T12:30:00.000Z'))).toBe('FORA_DO_PRAZO');
  });
});
