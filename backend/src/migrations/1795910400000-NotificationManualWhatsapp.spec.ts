// A migration 43 só acrescenta (QueryRunner falso; contra PostgreSQL real:
// test/whatsapp-manual-postgres.db-e2e-spec.ts).
import { describe, expect, it, vi } from 'vitest';
import type { QueryRunner } from 'typeorm';
import {
  MANUAL_ATTEMPT_OUTCOMES,
  MANUAL_JOB_STATUSES,
  MANUAL_REFUSE_DOWN_MESSAGE,
  NotificationManualWhatsapp1795910400000,
} from './1795910400000-NotificationManualWhatsapp.js';

function criarQueryRunnerFalso(contagens = { tentativas: 0, tarefas: 0 }) {
  return {
    query: vi.fn().mockImplementation(async (sql: string) => (sql.trimStart().startsWith('SELECT') ? [contagens] : undefined)),
  } as unknown as QueryRunner & { query: ReturnType<typeof vi.fn> };
}

const sqls = (qr: { query: ReturnType<typeof vi.fn> }) => qr.query.mock.calls.map((c) => String(c[0]).replace(/\s+/g, ' ').trim());

describe('NotificationManualWhatsapp1795910400000', () => {
  it('up() só acrescenta: nenhuma linha é regravada e nada é apagado', async () => {
    const qr = criarQueryRunnerFalso();
    await new NotificationManualWhatsapp1795910400000().up(qr);
    const todos = sqls(qr);
    expect(todos.some((s) => /^(UPDATE|DELETE|INSERT)\b/.test(s))).toBe(false);
    expect(todos.some((s) => /DROP (TABLE|COLUMN)/.test(s))).toBe(false);
    // O único DROP é o do CHECK de status, recriado com os estados anteriores e os novos.
    const status = todos.find((s) => s.includes('ADD CONSTRAINT ck_notification_jobs_status'))!;
    for (const anterior of ['SCHEDULED', 'PROCESSING', 'SENDING', 'SENT', 'DELIVERED', 'UNCERTAIN', 'FAILED', 'SKIPPED', 'CANCELED']) {
      expect(status).toContain(`'${anterior}'`);
    }
    expect(status).toContain(`'MANUAL_CLAIMED'`);
    expect(status).toContain(`'MANUAL_SENT'`);
    expect(todos.some((s) => s.includes('ADD COLUMN manual_attempt_id varchar(30) NULL'))).toBe(true);
    expect(todos.some((s) => s.includes('CREATE TABLE notification_manual_attempts'))).toBe(true);
  });

  it('tentativa ligada à tarefa do MESMO estabelecimento (FK composta)', async () => {
    const qr = criarQueryRunnerFalso();
    await new NotificationManualWhatsapp1795910400000().up(qr);
    const tabela = sqls(qr).find((s) => s.includes('CREATE TABLE notification_manual_attempts'))!;
    expect(tabela).toContain('FOREIGN KEY (tenant_id, job_id) REFERENCES notification_jobs (tenant_id, id)');
    expect(sqls(qr).some((s) => s.includes('FOREIGN KEY (tenant_id, manual_attempt_id) REFERENCES notification_manual_attempts (tenant_id, id)'))).toBe(true);
  });

  it('estados e desfechos esperados', () => {
    expect(MANUAL_JOB_STATUSES).toEqual(['MANUAL_CLAIMED', 'MANUAL_SENT']);
    expect(MANUAL_ATTEMPT_OUTCOMES).toEqual(['DECLARED_SENT', 'RELEASED', 'LATE_DECLARED_SENT', 'SENT_TO_PREVIOUS_PHONE']);
  });

  it('down() recusa quando há registro manual, sem tocar no schema', async () => {
    const qr = criarQueryRunnerFalso({ tentativas: 1, tarefas: 0 });
    await expect(new NotificationManualWhatsapp1795910400000().down(qr)).rejects.toThrow(MANUAL_REFUSE_DOWN_MESSAGE);
    expect(sqls(qr).every((s) => s.startsWith('SELECT'))).toBe(true);
  });

  it('down() sem registro manual desfaz tudo e restaura o CHECK anterior', async () => {
    const qr = criarQueryRunnerFalso();
    await new NotificationManualWhatsapp1795910400000().down(qr);
    const todos = sqls(qr);
    expect(todos).toContain('DROP TABLE notification_manual_attempts');
    const status = todos.find((s) => s.includes('ADD CONSTRAINT ck_notification_jobs_status'))!;
    expect(status).not.toContain('MANUAL');
  });
});
