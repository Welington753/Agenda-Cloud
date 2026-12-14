// WhatsApp, etapa 2 (consentimento e retirada; ver
// docs/plans/whatsapp-oficial-etapa-2-consentimento.md): só o valor novo de
// `audit_action` que o registro do aceite, da nova autorização e da retirada
// pela ficha do cliente grava.
//
// Por que sozinha: o PostgreSQL só deixa USAR um valor novo de enum depois
// que a transação que o criou foi confirmada (erro 55P04). Mesmo molde de
// `ConsumerAuditActions1794182400000`.
//
// Nenhum valor é usado aqui, e nenhuma linha ou tabela muda. `ADD VALUE` não
// pode ser desfeito no PostgreSQL: o `down` deixa o valor (inofensivo para a
// API anterior, que nunca o grava).
import type { MigrationInterface, QueryRunner } from 'typeorm';

export const WHATSAPP_CONSENT_AUDIT_ACTIONS = ['CONSUMER_WHATSAPP_CONSENT'] as const;

export class WhatsappConsentAuditAction1795824000000 implements MigrationInterface {
  name = 'WhatsappConsentAuditAction1795824000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const action of WHATSAPP_CONSENT_AUDIT_ACTIONS) {
      await queryRunner.query(`ALTER TYPE audit_action ADD VALUE IF NOT EXISTS '${action}'`);
    }
  }

  public async down(): Promise<void> {
    // Nada a desfazer: o valor do enum fica (ver o cabeçalho).
  }
}
