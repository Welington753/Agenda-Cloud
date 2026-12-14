// A migration 42 só acrescenta o valor de enum da auditoria do consentimento
// do WhatsApp, sem usá-lo (QueryRunner falso; contra PostgreSQL real:
// test/whatsapp-consent-postgres.db-e2e-spec.ts).
import { describe, expect, it, vi } from 'vitest';
import type { QueryRunner } from 'typeorm';
import {
  WHATSAPP_CONSENT_AUDIT_ACTIONS,
  WhatsappConsentAuditAction1795824000000,
} from './1795824000000-WhatsappConsentAuditAction.js';

function criarQueryRunnerFalso() {
  return { query: vi.fn().mockResolvedValue(undefined) } as unknown as QueryRunner & { query: ReturnType<typeof vi.fn> };
}

describe('WhatsappConsentAuditAction1795824000000', () => {
  it('up() só faz ADD VALUE IF NOT EXISTS da ação do consentimento', async () => {
    const qr = criarQueryRunnerFalso();
    await new WhatsappConsentAuditAction1795824000000().up(qr);
    expect(qr.query.mock.calls.map((c) => String(c[0]))).toEqual([
      `ALTER TYPE audit_action ADD VALUE IF NOT EXISTS 'CONSUMER_WHATSAPP_CONSENT'`,
    ]);
    expect(WHATSAPP_CONSENT_AUDIT_ACTIONS).toEqual(['CONSUMER_WHATSAPP_CONSENT']);
  });

  it('não declara transaction (o modo vem do runner) e o down não faz nada', async () => {
    const migration = new WhatsappConsentAuditAction1795824000000() as WhatsappConsentAuditAction1795824000000 & {
      transaction?: boolean;
    };
    expect(migration.transaction).toBeUndefined();
    const qr = criarQueryRunnerFalso();
    await migration.down();
    expect(qr.query).not.toHaveBeenCalled();
  });
});
