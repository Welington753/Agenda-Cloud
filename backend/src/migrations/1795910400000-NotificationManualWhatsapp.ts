// WhatsApp semiautomático, etapa 3 (docs/plans/whatsapp-semiautomatico-etapa-3.md).
//
// A mensagem programada em `notification_jobs` pode ser enviada à mão pelo
// funcionário, no próprio WhatsApp, por um link oficial `wa.me`. Esta
// migration só ACRESCENTA:
//
// 1. `notification_manual_attempts`: cada abertura do link é uma tentativa,
//    com identificador próprio. O id da tentativa é a reserva temporária da
//    tarefa: só quem tem a tentativa VIGENTE declara ou libera. Uma resposta
//    de aba antiga (tentativa que não é mais a vigente) fica registrada na
//    própria tentativa e nunca sobrescreve a vigente. `phone_normalized`
//    guarda o número para o qual o link foi gerado: o envio para um número
//    nunca é atribuído a outro. `appointment_start_at` guarda o horário que
//    o texto citou.
//
//    A expiração não tem timer: `outcome IS NULL AND expires_at < agora` é
//    "aberta, sem confirmação", calculado em cada leitura.
//
// 2. Em `notification_jobs`: os estados `MANUAL_CLAIMED` (tentativa vigente
//    em aberto) e `MANUAL_SENT` (envio declarado pelo funcionário — o
//    WhatsApp não confirma nada), e `manual_attempt_id`, a tentativa vigente.
//
// Compatível com a API anterior: ela só lê e escreve `SCHEDULED`,
// `PROCESSING`, `SENDING`, `SENT` e `CANCELED` (o reaproveitamento de linha
// só revive `CANCELED`), então nunca toca uma linha `MANUAL_*`; as colunas
// novas são nulas.
//
// O `down` recusa quando já existe registro manual: desfazer apagaria a
// informação de quem declarou envio.
import type { MigrationInterface, QueryRunner } from 'typeorm';

const STATUS_ANTERIORES = [
  'SCHEDULED',
  'PROCESSING',
  'SENDING',
  'SENT',
  'DELIVERED',
  'UNCERTAIN',
  'FAILED',
  'SKIPPED',
  'CANCELED',
] as const;

export const MANUAL_JOB_STATUSES = ['MANUAL_CLAIMED', 'MANUAL_SENT'] as const;

export const MANUAL_ATTEMPT_OUTCOMES = [
  'DECLARED_SENT',
  'RELEASED',
  'LATE_DECLARED_SENT',
  'SENT_TO_PREVIOUS_PHONE',
] as const;

const lista = (valores: readonly string[]) => valores.map((v) => `'${v}'`).join(', ');

export const MANUAL_REFUSE_DOWN_MESSAGE =
  'Há envios manuais registrados: desfazer esta migration apagaria quem declarou cada envio.';

export class NotificationManualWhatsapp1795910400000 implements MigrationInterface {
  name = 'NotificationManualWhatsapp1795910400000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Alvo da FK composta das tentativas: uma tentativa nunca aponta para
    // tarefa de outro estabelecimento.
    await queryRunner.query(
      `ALTER TABLE notification_jobs ADD CONSTRAINT uq_notification_jobs_tenant_id UNIQUE (tenant_id, id)`,
    );

    await queryRunner.query(`
      CREATE TABLE notification_manual_attempts (
        id varchar(30) NOT NULL,
        tenant_id varchar(30) NOT NULL,
        job_id varchar(30) NOT NULL,
        user_id varchar(30) NOT NULL,
        phone_normalized varchar NOT NULL,
        appointment_start_at timestamptz(3) NOT NULL,
        opened_at timestamptz(3) NOT NULL,
        expires_at timestamptz(3) NOT NULL,
        outcome varchar(30) NULL,
        outcome_at timestamptz(3) NULL,
        CONSTRAINT pk_notification_manual_attempts PRIMARY KEY (id),
        CONSTRAINT uq_notification_manual_attempts_tenant_id UNIQUE (tenant_id, id),
        CONSTRAINT fk_notification_manual_attempts_job FOREIGN KEY (tenant_id, job_id)
          REFERENCES notification_jobs (tenant_id, id) ON DELETE CASCADE,
        CONSTRAINT fk_notification_manual_attempts_user FOREIGN KEY (user_id)
          REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT ck_notification_manual_attempts_outcome
          CHECK (outcome IS NULL OR outcome IN (${lista(MANUAL_ATTEMPT_OUTCOMES)})),
        CONSTRAINT ck_notification_manual_attempts_outcome_at
          CHECK ((outcome IS NULL) = (outcome_at IS NULL)),
        CONSTRAINT ck_notification_manual_attempts_window CHECK (expires_at > opened_at)
      )
    `);
    // Histórico de uma tarefa, em ordem (alertas de abertura anterior).
    await queryRunner.query(
      `CREATE INDEX idx_notification_manual_attempts_job ON notification_manual_attempts (tenant_id, job_id, opened_at)`,
    );

    await queryRunner.query(`ALTER TABLE notification_jobs ADD COLUMN manual_attempt_id varchar(30) NULL`);
    await queryRunner.query(`
      ALTER TABLE notification_jobs
        ADD CONSTRAINT fk_notification_jobs_manual_attempt FOREIGN KEY (tenant_id, manual_attempt_id)
          REFERENCES notification_manual_attempts (tenant_id, id) ON DELETE RESTRICT
    `);
    await queryRunner.query(`ALTER TABLE notification_jobs DROP CONSTRAINT ck_notification_jobs_status`);
    await queryRunner.query(`
      ALTER TABLE notification_jobs ADD CONSTRAINT ck_notification_jobs_status
        CHECK (status IN (${lista([...STATUS_ANTERIORES, ...MANUAL_JOB_STATUSES])}))
    `);
    await queryRunner.query(`
      ALTER TABLE notification_jobs ADD CONSTRAINT ck_notification_jobs_manual
        CHECK (status NOT IN (${lista(MANUAL_JOB_STATUSES)}) OR manual_attempt_id IS NOT NULL)
    `);
    // Central de mensagens: o que ainda pode sair ou já foi declarado, por
    // estabelecimento e prazo (a central lê o que vence dos últimos 7 dias em
    // diante; a confirmação vale até o início do atendimento).
    await queryRunner.query(`
      CREATE INDEX idx_notification_jobs_manual_center ON notification_jobs (tenant_id, not_after)
        WHERE status IN ('SCHEDULED', ${lista(MANUAL_JOB_STATUSES)})
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const [linha] = (await queryRunner.query(
      `SELECT (SELECT count(*) FROM notification_manual_attempts)::int AS tentativas,
              (SELECT count(*) FROM notification_jobs
                WHERE status IN (${lista(MANUAL_JOB_STATUSES)}) OR manual_attempt_id IS NOT NULL)::int AS tarefas`,
    )) as { tentativas: number; tarefas: number }[];
    if ((linha?.tentativas ?? 0) > 0 || (linha?.tarefas ?? 0) > 0) {
      throw new Error(MANUAL_REFUSE_DOWN_MESSAGE);
    }
    await queryRunner.query(`DROP INDEX idx_notification_jobs_manual_center`);
    await queryRunner.query(`ALTER TABLE notification_jobs DROP CONSTRAINT ck_notification_jobs_manual`);
    await queryRunner.query(`ALTER TABLE notification_jobs DROP CONSTRAINT ck_notification_jobs_status`);
    await queryRunner.query(`
      ALTER TABLE notification_jobs ADD CONSTRAINT ck_notification_jobs_status
        CHECK (status IN (${lista(STATUS_ANTERIORES)}))
    `);
    await queryRunner.query(`ALTER TABLE notification_jobs DROP CONSTRAINT fk_notification_jobs_manual_attempt`);
    await queryRunner.query(`ALTER TABLE notification_jobs DROP COLUMN manual_attempt_id`);
    await queryRunner.query(`DROP TABLE notification_manual_attempts`);
    await queryRunner.query(`ALTER TABLE notification_jobs DROP CONSTRAINT uq_notification_jobs_tenant_id`);
  }
}
