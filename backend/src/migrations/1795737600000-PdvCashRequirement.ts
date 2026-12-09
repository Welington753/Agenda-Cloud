// Caixa obrigatório para receber pelo PDV (docs/plans/caixa-obrigatorio-no-pdv.md,
// seções 3 e 5).
//
// 1. `pdv_cash_requirement`: a chave da transição, uma linha só, que nasce
//    DESLIGADA (`enabled_at` nulo). Nenhuma rota a altera: ligar e desligar
//    são passos de roteiro, com a aprovação do responsável. Desligada, nada
//    muda para ninguém.
// 2. `pdv_cash_required(tenant)`: com a chave ligada, o estabelecimento tem o
//    recurso VENDAS liberado (a mesma regra de commercial/commercial-gate.ts,
//    FEATURE_ENABLED_SQL). Lê a chave com FOR SHARE: quem liga ou desliga a
//    trava com FOR UPDATE, então uma operação que começou antes termina pela
//    regra antiga e uma que começa depois segue a nova.
// 3. Gatilhos, a garantia final (seção 3.6), só com `pdv_cash_required`:
//    - recebimento de venda novo sem `cash_session_id` é recusado;
//    - estorno (refunded_at de nulo para preenchido) sem
//      `refund_cash_session_id` é recusado;
//    - desligar o controle de caixa do estabelecimento é recusado.
//
// Histórico: os gatilhos olham só a linha nova ou a mudança feita agora;
// linhas antigas sem caixa não são relidas nem alteradas, e as atualizações
// que não estornam passam. O caixa gravado é conferido pelos gatilhos de
// CashSessions1795046400000 (aberto, do mesmo estabelecimento e de quem
// executa).
//
// Compatibilidade: só acréscimo. Com a chave desligada, a API anterior
// continua com o comportamento de antes, e o retorno ao par anterior não
// ganha condição. Com a chave ligada, a API anterior passa a ser recusada
// pelo banco ao receber sem caixa: por isso ligar a chave só acontece depois
// de API e web desta versão no ar. O `down` recusa com a chave ligada.
import type { MigrationInterface, QueryRunner } from 'typeorm';

/** SQLSTATE próprio (a API traduz pelo `constraint` do erro). */
export const PDV_CASH_SQLSTATE = 'AC022';
export const PDV_CASH_CONSTRAINT = 'ck_pdv_cash_required';
export const PDV_CASH_SWITCH_CONSTRAINT = 'ck_pdv_cash_requirement_row';

export const PDV_CASH_FUNCTIONS = ['sale_payments_pdv_cash_guard', 'tenants_pdv_cash_guard', 'pdv_cash_requirement_guard'] as const;

export class PdvCashRequirement1795737600000 implements MigrationInterface {
  name = 'PdvCashRequirement1795737600000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE pdv_cash_requirement (
        id boolean NOT NULL DEFAULT true,
        enabled_at timestamptz(3) NULL,
        changed_at timestamptz(3) NOT NULL DEFAULT now(),
        change_note varchar(300) NULL,
        CONSTRAINT pk_pdv_cash_requirement PRIMARY KEY (id),
        CONSTRAINT ${PDV_CASH_SWITCH_CONSTRAINT} CHECK (id)
      )
    `);
    await queryRunner.query(`INSERT INTO pdv_cash_requirement (id, enabled_at) VALUES (true, NULL)`);

    // A linha da chave não é apagada nem duplicada: só muda.
    await queryRunner.query(`
      CREATE FUNCTION pdv_cash_requirement_guard() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF TG_OP = 'DELETE' THEN
          RAISE EXCEPTION 'A chave do caixa obrigatório não é apagada; desligue-a.'
            USING ERRCODE = '${PDV_CASH_SQLSTATE}', CONSTRAINT = '${PDV_CASH_SWITCH_CONSTRAINT}';
        END IF;
        NEW.changed_at := now();
        RETURN NEW;
      END $$
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_pdv_cash_requirement_guard BEFORE UPDATE OR DELETE ON pdv_cash_requirement
        FOR EACH ROW EXECUTE FUNCTION pdv_cash_requirement_guard()
    `);

    await queryRunner.query(`
      CREATE FUNCTION pdv_cash_required(alvo varchar) RETURNS boolean LANGUAGE plpgsql AS $$
      DECLARE
        ligada timestamptz;
      BEGIN
        SELECT enabled_at INTO ligada FROM pdv_cash_requirement WHERE id FOR SHARE;
        IF ligada IS NULL THEN
          RETURN false;
        END IF;
        RETURN COALESCE(
          (SELECT o.enabled FROM tenant_feature_overrides o JOIN features f ON f.id = o.feature_id
            WHERE o.tenant_id = alvo AND f.key::text = 'VENDAS'),
          EXISTS (SELECT 1 FROM tenants t JOIN plan_features pf ON pf.plan_id = t.plan_id
            JOIN features f ON f.id = pf.feature_id WHERE t.id = alvo AND f.key::text = 'VENDAS')
        );
      END $$
    `);

    await queryRunner.query(`
      CREATE FUNCTION sale_payments_pdv_cash_guard() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF TG_OP = 'INSERT' THEN
          IF NEW.cash_session_id IS NULL AND pdv_cash_required(NEW.tenant_id) THEN
            RAISE EXCEPTION 'Receber pelo PDV exige o caixa aberto de quem recebe.'
              USING ERRCODE = '${PDV_CASH_SQLSTATE}', CONSTRAINT = '${PDV_CASH_CONSTRAINT}';
          END IF;
          RETURN NEW;
        END IF;
        IF OLD.refunded_at IS NULL AND NEW.refunded_at IS NOT NULL AND NEW.refund_cash_session_id IS NULL
           AND pdv_cash_required(NEW.tenant_id) THEN
          RAISE EXCEPTION 'Estornar recebimento do PDV exige o caixa aberto de quem estorna.'
            USING ERRCODE = '${PDV_CASH_SQLSTATE}', CONSTRAINT = '${PDV_CASH_CONSTRAINT}';
        END IF;
        RETURN NEW;
      END $$
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_sale_payments_pdv_cash_guard BEFORE INSERT OR UPDATE ON sale_payments
        FOR EACH ROW EXECUTE FUNCTION sale_payments_pdv_cash_guard()
    `);

    await queryRunner.query(`
      CREATE FUNCTION tenants_pdv_cash_guard() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF OLD.cash_control_enabled_at IS NOT NULL AND NEW.cash_control_enabled_at IS NULL AND pdv_cash_required(NEW.id) THEN
          RAISE EXCEPTION 'Com o PDV contratado, o controle de caixa não pode ser desligado.'
            USING ERRCODE = '${PDV_CASH_SQLSTATE}', CONSTRAINT = '${PDV_CASH_CONSTRAINT}';
        END IF;
        RETURN NEW;
      END $$
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_tenants_pdv_cash_guard BEFORE UPDATE OF cash_control_enabled_at ON tenants
        FOR EACH ROW EXECUTE FUNCTION tenants_pdv_cash_guard()
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const [linha] = (await queryRunner.query(`SELECT enabled_at FROM pdv_cash_requirement WHERE id`)) as { enabled_at: Date | null }[];
    if (linha?.enabled_at) {
      throw new Error('A chave do caixa obrigatório está ligada; desligue-a pelo roteiro antes do down.');
    }
    await queryRunner.query(`DROP TRIGGER trg_tenants_pdv_cash_guard ON tenants`);
    await queryRunner.query(`DROP FUNCTION tenants_pdv_cash_guard()`);
    await queryRunner.query(`DROP TRIGGER trg_sale_payments_pdv_cash_guard ON sale_payments`);
    await queryRunner.query(`DROP FUNCTION sale_payments_pdv_cash_guard()`);
    await queryRunner.query(`DROP FUNCTION pdv_cash_required(varchar)`);
    await queryRunner.query(`DROP TABLE pdv_cash_requirement`);
    await queryRunner.query(`DROP FUNCTION pdv_cash_requirement_guard()`);
  }
}
