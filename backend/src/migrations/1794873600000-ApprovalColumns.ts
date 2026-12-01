// Autorização pontual, etapa 4 (docs/plans/permissoes-individuais.md, seções
// 3.3 e 5.1): quem autorizou cada operação feita "somente com autorização".
//
// 1. Colunas novas, todas opcionais (NULL = a operação não precisou de
//    autorização, como todas as de hoje):
//    - `sales.cancel_approved_by_user_id` (cancelamento);
//    - `sales.price_approved_by_user_id` (venda com preço diferente do
//      sugerido, gravada junto com a venda);
//    - `sale_payments.refund_approved_by_user_id` (estorno de recebimento de
//      venda);
//    - `appointment_payments.refund_approved_by_user_id` (estorno de
//      recebimento de atendimento).
//    Cada uma aponta para `users` e nunca é quem executou (CHECK).
// 2. Gatilhos próprios, sem tocar os gatilhos de hoje: cada coluna só é
//    preenchida junto com a transição correspondente (o cancelamento, o
//    estorno ou a gravação da venda) e não muda depois. Um estorno ou
//    cancelamento sem autorização continua igual ao de hoje.
//
// Nenhum dado existente muda. A API anterior não conhece as colunas: ela
// grava NULL nelas (o padrão) e os gatilhos aceitam. O `down` só serve a
// bancos descartáveis; no piloto nunca se usa `down`.
import type { MigrationInterface, QueryRunner } from 'typeorm';

/** SQLSTATE próprio (a API traduz pelo `constraint` do erro). */
export const APPROVAL_IMMUTABLE_SQLSTATE = 'AC016';
export const APPROVAL_IMMUTABLE_CONSTRAINT = 'ck_approval_immutable';

const erro = (mensagem: string) =>
  `RAISE EXCEPTION '${mensagem}' USING ERRCODE = '${APPROVAL_IMMUTABLE_SQLSTATE}', CONSTRAINT = '${APPROVAL_IMMUTABLE_CONSTRAINT}';`;

export class ApprovalColumns1794873600000 implements MigrationInterface {
  name = 'ApprovalColumns1794873600000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE sales
        ADD COLUMN cancel_approved_by_user_id varchar(30) NULL,
        ADD COLUMN price_approved_by_user_id varchar(30) NULL,
        ADD CONSTRAINT fk_sales_cancel_approved_by FOREIGN KEY (cancel_approved_by_user_id) REFERENCES users (id) ON DELETE RESTRICT,
        ADD CONSTRAINT fk_sales_price_approved_by FOREIGN KEY (price_approved_by_user_id) REFERENCES users (id) ON DELETE RESTRICT,
        ADD CONSTRAINT ck_sales_cancel_approval CHECK (
          cancel_approved_by_user_id IS NULL
          OR (status = 'CANCELADA' AND cancel_approved_by_user_id <> cancelled_by_user_id)),
        ADD CONSTRAINT ck_sales_price_approval CHECK (
          price_approved_by_user_id IS NULL OR price_approved_by_user_id <> recorded_by_user_id)
    `);
    await queryRunner.query(`
      ALTER TABLE sale_payments
        ADD COLUMN refund_approved_by_user_id varchar(30) NULL,
        ADD CONSTRAINT fk_sale_payments_refund_approved_by FOREIGN KEY (refund_approved_by_user_id) REFERENCES users (id) ON DELETE RESTRICT,
        ADD CONSTRAINT ck_sale_payments_refund_approval CHECK (
          refund_approved_by_user_id IS NULL
          OR (refunded_at IS NOT NULL AND refund_approved_by_user_id <> refunded_by_user_id))
    `);
    await queryRunner.query(`
      ALTER TABLE appointment_payments
        ADD COLUMN refund_approved_by_user_id varchar(30) NULL,
        ADD CONSTRAINT fk_appointment_payments_refund_approved_by FOREIGN KEY (refund_approved_by_user_id) REFERENCES users (id) ON DELETE RESTRICT,
        ADD CONSTRAINT ck_appointment_payments_refund_approval CHECK (
          refund_approved_by_user_id IS NULL
          OR (refunded_at IS NOT NULL AND refund_approved_by_user_id <> refunded_by_user_id))
    `);

    await queryRunner.query(`
      CREATE FUNCTION sales_approval_guard() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF TG_OP = 'INSERT' THEN
          IF NEW.cancel_approved_by_user_id IS NOT NULL THEN
            ${erro('Uma venda nova não tem cancelamento autorizado.')}
          END IF;
          RETURN NEW;
        END IF;
        IF NEW.price_approved_by_user_id IS DISTINCT FROM OLD.price_approved_by_user_id THEN
          ${erro('Quem autorizou o preço de uma venda não muda depois de gravado.')}
        END IF;
        IF NEW.cancel_approved_by_user_id IS DISTINCT FROM OLD.cancel_approved_by_user_id
           AND NOT (OLD.status = 'ATIVA' AND NEW.status = 'CANCELADA') THEN
          ${erro('Quem autorizou o cancelamento só é gravado junto com o cancelamento.')}
        END IF;
        RETURN NEW;
      END $$
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_sales_approval_guard BEFORE INSERT OR UPDATE ON sales
        FOR EACH ROW EXECUTE FUNCTION sales_approval_guard()
    `);
    for (const tabela of ['sale_payments', 'appointment_payments']) {
      await queryRunner.query(`
        CREATE FUNCTION ${tabela}_approval_guard() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          IF TG_OP = 'INSERT' THEN
            IF NEW.refund_approved_by_user_id IS NOT NULL THEN
              ${erro('Um recebimento novo não tem estorno autorizado.')}
            END IF;
            RETURN NEW;
          END IF;
          IF NEW.refund_approved_by_user_id IS DISTINCT FROM OLD.refund_approved_by_user_id
             AND NOT (OLD.refunded_at IS NULL AND NEW.refunded_at IS NOT NULL) THEN
            ${erro('Quem autorizou o estorno só é gravado junto com o estorno.')}
          END IF;
          RETURN NEW;
        END $$
      `);
      await queryRunner.query(`
        CREATE TRIGGER trg_${tabela}_approval_guard BEFORE INSERT OR UPDATE ON ${tabela}
          FOR EACH ROW EXECUTE FUNCTION ${tabela}_approval_guard()
      `);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const tabela of ['appointment_payments', 'sale_payments', 'sales']) {
      await queryRunner.query(`DROP TRIGGER trg_${tabela}_approval_guard ON ${tabela}`);
      await queryRunner.query(`DROP FUNCTION ${tabela}_approval_guard()`);
    }
    await queryRunner.query(`
      ALTER TABLE appointment_payments
        DROP CONSTRAINT ck_appointment_payments_refund_approval,
        DROP CONSTRAINT fk_appointment_payments_refund_approved_by,
        DROP COLUMN refund_approved_by_user_id
    `);
    await queryRunner.query(`
      ALTER TABLE sale_payments
        DROP CONSTRAINT ck_sale_payments_refund_approval,
        DROP CONSTRAINT fk_sale_payments_refund_approved_by,
        DROP COLUMN refund_approved_by_user_id
    `);
    await queryRunner.query(`
      ALTER TABLE sales
        DROP CONSTRAINT ck_sales_price_approval,
        DROP CONSTRAINT ck_sales_cancel_approval,
        DROP CONSTRAINT fk_sales_price_approved_by,
        DROP CONSTRAINT fk_sales_cancel_approved_by,
        DROP COLUMN price_approved_by_user_id,
        DROP COLUMN cancel_approved_by_user_id
    `);
  }
}
