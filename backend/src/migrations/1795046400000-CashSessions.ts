// Caixas independentes, etapa 5, parte 2 de 2 (docs/plans/permissoes-individuais.md,
// seções 4.1 a 4.5 e 4.8). Exige a parte 1 (`CashEnumValues1794960000000`) JÁ
// CONFIRMADA.
//
// 1. Estado do estabelecimento: `tenants.cash_control_enabled_at`,
//    `cash_control_enabled_by_user_id` e `cash_control_request_key` (repetição
//    da ativação). Todas NULL: nenhum estabelecimento fica com o controle
//    ativo por esta migration.
// 2. `cash_sessions` (um turno por linha): abertura, fechamento e a fotografia
//    do fechamento (seção 4.4). Um caixa aberto por vínculo (índice único
//    parcial), número sequencial por estabelecimento (`cash_session_counters`)
//    e nada muda depois de fechado.
// 3. `cash_movements` (só inserção): recebimento e estorno (de venda ou de
//    atendimento), entrada e sangria, sempre no caixa ABERTO de quem lança.
// 4. `cash_session_totals` (só inserção): os totais do fechamento por origem
//    (venda ou atendimento) e forma de pagamento, gravados na transação do
//    fechamento.
// 5. Vínculos de caixa (seção 4.3): `sales.cash_session_id` (caixa em que a
//    venda foi registrada), `sale_payments.cash_session_id` e
//    `refund_cash_session_id`, e os mesmos em `appointment_payments` (seção
//    4.8). Mais `sale_payments.tendered_cents`, o valor entregue em dinheiro
//    (plano do PDV, seção 3.5): o troco é calculado na leitura e nunca é
//    movimento.
//
// Gatilhos (garantia final, inclusive contra código antigo):
// - abrir caixa só com o controle ativo no estabelecimento (o estabelecimento
//   é lido com FOR SHARE, a desativação o trava com FOR UPDATE);
// - caixa fechado não muda; caixa aberto só muda para fechado;
// - movimento só no caixa aberto do próprio autor, preso ao recebimento que o
//   gerou (mesmo caixa, valor e forma); recebimentos e estornos geram no
//   máximo um movimento cada;
// - os vínculos de caixa só são preenchidos junto com a operação (gravação do
//   recebimento ou da venda, transição do estorno), com um caixa aberto da
//   própria pessoa, e não mudam depois.
//
// Nenhum dado existente muda. A API anterior não conhece as colunas novas:
// grava NULL nelas, e os gatilhos aceitam. A obrigatoriedade do caixa no
// recebimento de um estabelecimento ativado é garantida pela API nesta
// etapa; o gatilho que a exige fica para depois da janela de retorno (etapa
// 8). O `down` só serve a bancos descartáveis e recusa se houver dado de
// caixa; no piloto nunca se usa `down`.
import type { MigrationInterface, QueryRunner } from 'typeorm';
import { CASH_AUDIT_ACTIONS, CASH_PERMISSIONS } from './1794960000000-CashEnumValues.js';
import { PAYMENT_METHODS } from './1793059200000-AppointmentPayments.js';
import { MAX_SALE_TOTAL_CENTS } from './1794614400000-SalesModule.js';

/** Teto de valor inicial, entrada, sangria e contagem (o mesmo do total de uma venda). */
export const MAX_CASH_AMOUNT_CENTS = MAX_SALE_TOTAL_CENTS;

export const CASH_MOVEMENT_KINDS = ['RECEBIMENTO', 'ESTORNO', 'ENTRADA', 'SANGRIA'] as const;
export const CASH_ORIGINS = ['VENDA', 'ATENDIMENTO'] as const;

/** SQLSTATEs próprios (a API traduz pelo `constraint` do erro). */
export const CASH_CONTROL_SQLSTATE = 'AC017';
export const CASH_SESSION_SQLSTATE = 'AC018';
export const CASH_MOVEMENT_SQLSTATE = 'AC019';
export const CASH_LINK_SQLSTATE = 'AC020';

/** Nomes que aparecem em `constraint` no erro do PostgreSQL. */
export const CASH_CONTROL_CONSTRAINT = 'ck_cash_control_enabled';
export const CASH_SESSION_CLOSED_CONSTRAINT = 'ck_cash_session_closed';
export const CASH_MOVEMENT_CONSTRAINT = 'ck_cash_movement_session';
export const CASH_LINK_CONSTRAINT = 'ck_cash_link';

export const CASH_TABLES = ['cash_session_totals', 'cash_movements', 'cash_sessions', 'cash_session_counters'] as const;
export const CASH_FUNCTIONS = [
  'cash_sessions_guard',
  'cash_movements_guard',
  'cash_append_only',
  'cash_session_totals_guard',
  'sales_cash_guard',
  'sale_payments_cash_guard',
  'appointment_payments_cash_guard',
] as const;

export const CASH_ENUMS_NOT_COMMITTED_MESSAGE =
  'A migration CashEnumValues1794960000000 precisa estar confirmada antes desta; ' +
  "use o modo de transação 'each' ou aplique uma migration por vez.";

const lista = (valores: readonly string[]) => valores.map((v) => `'${v}'`).join(', ');
const valor = (coluna: string) => `(${coluna} >= 0 AND ${coluna} <= ${MAX_CASH_AMOUNT_CENTS})`;

/** O caixa aberto pertence à pessoa (usuário) indicada: usado nos vínculos. */
const caixaAbertoDe = (sessao: string, usuario: string) => `
  SELECT 1 FROM cash_sessions cs JOIN memberships m ON m.tenant_id = cs.tenant_id AND m.id = cs.membership_id
   WHERE cs.tenant_id = NEW.tenant_id AND cs.id = ${sessao} AND cs.closed_at IS NULL AND m.user_id = ${usuario}`;

export class CashSessions1795046400000 implements MigrationInterface {
  name = 'CashSessions1795046400000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await conferirEnumsConfirmados(queryRunner);

    await queryRunner.query(`
      ALTER TABLE tenants
        ADD COLUMN cash_control_enabled_at timestamptz(3) NULL,
        ADD COLUMN cash_control_enabled_by_user_id varchar(30) NULL,
        ADD COLUMN cash_control_request_key varchar(80) NULL,
        ADD CONSTRAINT fk_tenants_cash_control_enabled_by FOREIGN KEY (cash_control_enabled_by_user_id)
          REFERENCES users (id) ON DELETE RESTRICT,
        ADD CONSTRAINT ck_tenants_cash_control CHECK (
          (cash_control_enabled_at IS NULL AND cash_control_enabled_by_user_id IS NULL AND cash_control_request_key IS NULL)
          OR (cash_control_enabled_at IS NOT NULL AND cash_control_enabled_by_user_id IS NOT NULL
              AND cash_control_request_key IS NOT NULL))
    `);

    await queryRunner.query(`
      CREATE TABLE cash_session_counters (
        tenant_id varchar(30) NOT NULL,
        last_number integer NOT NULL,
        CONSTRAINT pk_cash_session_counters PRIMARY KEY (tenant_id),
        CONSTRAINT fk_cash_session_counters_tenant FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON DELETE RESTRICT,
        CONSTRAINT ck_cash_session_counters_number CHECK (last_number >= 1)
      )
    `);

    await queryRunner.query(`
      CREATE TABLE cash_sessions (
        id varchar(30) NOT NULL,
        tenant_id varchar(30) NOT NULL,
        number integer NOT NULL,
        membership_id varchar(30) NOT NULL,
        opened_by_user_id varchar(30) NOT NULL,
        opened_at timestamptz(3) NOT NULL,
        opening_cents bigint NOT NULL,
        open_request_key varchar(80) NOT NULL,
        closed_at timestamptz(3) NULL,
        closed_by_membership_id varchar(30) NULL,
        closed_by_user_id varchar(30) NULL,
        close_request_key varchar(80) NULL,
        closed_without_count boolean NOT NULL DEFAULT false,
        counted_cents bigint NULL,
        expected_cash_cents bigint NULL,
        difference_cents bigint NULL,
        gross_cents bigint NULL,
        refunded_cents bigint NULL,
        net_cents bigint NULL,
        entries_cents bigint NULL,
        withdrawals_cents bigint NULL,
        cash_received_cents bigint NULL,
        cash_refunded_cents bigint NULL,
        sales_count integer NULL,
        sales_total_cents bigint NULL,
        receivable_count integer NULL,
        receivable_cents bigint NULL,
        movements_count integer NULL,
        last_movement_id varchar(30) NULL,
        closing_note varchar(160) NULL,
        CONSTRAINT pk_cash_sessions PRIMARY KEY (id),
        CONSTRAINT uq_cash_sessions_tenant_id UNIQUE (tenant_id, id),
        CONSTRAINT uq_cash_sessions_number UNIQUE (tenant_id, number),
        CONSTRAINT fk_cash_sessions_tenant FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON DELETE RESTRICT,
        CONSTRAINT fk_cash_sessions_membership FOREIGN KEY (tenant_id, membership_id)
          REFERENCES memberships (tenant_id, id) ON DELETE RESTRICT,
        CONSTRAINT fk_cash_sessions_closed_by FOREIGN KEY (tenant_id, closed_by_membership_id)
          REFERENCES memberships (tenant_id, id) ON DELETE RESTRICT,
        CONSTRAINT fk_cash_sessions_opened_by_user FOREIGN KEY (opened_by_user_id) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT fk_cash_sessions_closed_by_user FOREIGN KEY (closed_by_user_id) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT ck_cash_sessions_number CHECK (number >= 1),
        CONSTRAINT ck_cash_sessions_opening CHECK ${valor('opening_cents')},
        CONSTRAINT ck_cash_sessions_counted CHECK (counted_cents IS NULL OR ${valor('counted_cents')}),
        CONSTRAINT ck_cash_sessions_note CHECK (closing_note IS NULL OR length(btrim(closing_note)) >= 1),
        CONSTRAINT ck_cash_sessions_open CHECK (
          closed_at IS NOT NULL OR (
            closed_by_membership_id IS NULL AND closed_by_user_id IS NULL AND close_request_key IS NULL
            AND closed_without_count = false AND counted_cents IS NULL AND expected_cash_cents IS NULL
            AND difference_cents IS NULL AND gross_cents IS NULL AND refunded_cents IS NULL AND net_cents IS NULL
            AND entries_cents IS NULL AND withdrawals_cents IS NULL AND cash_received_cents IS NULL
            AND cash_refunded_cents IS NULL AND sales_count IS NULL AND sales_total_cents IS NULL
            AND receivable_count IS NULL AND receivable_cents IS NULL AND movements_count IS NULL
            AND last_movement_id IS NULL AND closing_note IS NULL)),
        CONSTRAINT ck_cash_sessions_closed CHECK (
          closed_at IS NULL OR (
            closed_at >= opened_at AND closed_by_membership_id IS NOT NULL AND closed_by_user_id IS NOT NULL
            AND close_request_key IS NOT NULL AND expected_cash_cents IS NOT NULL AND gross_cents IS NOT NULL
            AND refunded_cents IS NOT NULL AND net_cents = gross_cents - refunded_cents
            AND entries_cents IS NOT NULL AND withdrawals_cents IS NOT NULL
            AND cash_received_cents IS NOT NULL AND cash_refunded_cents IS NOT NULL
            AND expected_cash_cents = opening_cents + cash_received_cents - cash_refunded_cents + entries_cents - withdrawals_cents
            AND sales_count IS NOT NULL AND sales_total_cents IS NOT NULL
            AND receivable_count IS NOT NULL AND receivable_cents IS NOT NULL AND movements_count IS NOT NULL)),
        -- Sem contagem ("encerrado sem conferência"), a diferença é desconhecida,
        -- nunca zero por suposição (escolha 4).
        CONSTRAINT ck_cash_sessions_count CHECK (
          closed_at IS NULL
          OR (closed_without_count = false AND counted_cents IS NOT NULL AND difference_cents = counted_cents - expected_cash_cents)
          OR (closed_without_count = true AND counted_cents IS NULL AND difference_cents IS NULL))
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_cash_sessions_open ON cash_sessions (tenant_id, membership_id) WHERE closed_at IS NULL`,
    );
    await queryRunner.query(`CREATE UNIQUE INDEX uq_cash_sessions_open_request_key ON cash_sessions (membership_id, open_request_key)`);
    await queryRunner.query(`CREATE INDEX idx_cash_sessions_tenant_opened ON cash_sessions (tenant_id, opened_at DESC, id DESC)`);

    await queryRunner.query(`
      CREATE TABLE cash_movements (
        id varchar(30) NOT NULL,
        tenant_id varchar(30) NOT NULL,
        cash_session_id varchar(30) NOT NULL,
        kind varchar(12) NOT NULL,
        origin varchar(12) NULL,
        amount_cents bigint NOT NULL,
        method varchar(20) NOT NULL,
        sale_payment_id varchar(30) NULL,
        appointment_payment_id varchar(30) NULL,
        actor_membership_id varchar(30) NOT NULL,
        actor_user_id varchar(30) NOT NULL,
        approved_by_membership_id varchar(30) NULL,
        approved_by_user_id varchar(30) NULL,
        note varchar(120) NULL,
        request_key varchar(80) NULL,
        request_fingerprint char(64) NULL,
        created_at timestamptz(3) NOT NULL,
        CONSTRAINT pk_cash_movements PRIMARY KEY (id),
        CONSTRAINT uq_cash_movements_tenant_id UNIQUE (tenant_id, id),
        CONSTRAINT fk_cash_movements_session FOREIGN KEY (tenant_id, cash_session_id)
          REFERENCES cash_sessions (tenant_id, id) ON DELETE RESTRICT,
        CONSTRAINT fk_cash_movements_sale_payment FOREIGN KEY (tenant_id, sale_payment_id)
          REFERENCES sale_payments (tenant_id, id) ON DELETE RESTRICT,
        CONSTRAINT fk_cash_movements_appointment_payment FOREIGN KEY (tenant_id, appointment_payment_id)
          REFERENCES appointment_payments (tenant_id, id) ON DELETE RESTRICT,
        CONSTRAINT fk_cash_movements_actor FOREIGN KEY (tenant_id, actor_membership_id)
          REFERENCES memberships (tenant_id, id) ON DELETE RESTRICT,
        CONSTRAINT fk_cash_movements_approved_by FOREIGN KEY (tenant_id, approved_by_membership_id)
          REFERENCES memberships (tenant_id, id) ON DELETE RESTRICT,
        CONSTRAINT fk_cash_movements_actor_user FOREIGN KEY (actor_user_id) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT fk_cash_movements_approved_by_user FOREIGN KEY (approved_by_user_id) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT ck_cash_movements_kind CHECK (kind IN (${lista(CASH_MOVEMENT_KINDS)})),
        CONSTRAINT ck_cash_movements_amount CHECK (amount_cents > 0 AND amount_cents <= ${MAX_CASH_AMOUNT_CENTS}),
        CONSTRAINT ck_cash_movements_method CHECK (method IN (${lista(PAYMENT_METHODS)})),
        CONSTRAINT ck_cash_movements_note CHECK (note IS NULL OR length(btrim(note)) >= 1),
        CONSTRAINT ck_cash_movements_payment CHECK (
          (kind IN ('RECEBIMENTO', 'ESTORNO')
            AND ((origin = 'VENDA' AND sale_payment_id IS NOT NULL AND appointment_payment_id IS NULL)
              OR (origin = 'ATENDIMENTO' AND appointment_payment_id IS NOT NULL AND sale_payment_id IS NULL))
            AND approved_by_membership_id IS NULL AND approved_by_user_id IS NULL
            AND note IS NULL AND request_key IS NULL AND request_fingerprint IS NULL)
          OR (kind IN ('ENTRADA', 'SANGRIA')
            AND origin IS NULL AND sale_payment_id IS NULL AND appointment_payment_id IS NULL AND method = 'DINHEIRO'
            AND request_key IS NOT NULL AND request_fingerprint IS NOT NULL)),
        CONSTRAINT ck_cash_movements_approval CHECK (
          (approved_by_membership_id IS NULL AND approved_by_user_id IS NULL)
          OR (kind = 'SANGRIA' AND approved_by_membership_id IS NOT NULL AND approved_by_user_id IS NOT NULL
              AND approved_by_membership_id <> actor_membership_id AND approved_by_user_id <> actor_user_id))
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_cash_movements_sale_payment ON cash_movements (tenant_id, sale_payment_id, kind)
         WHERE sale_payment_id IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_cash_movements_appointment_payment ON cash_movements (tenant_id, appointment_payment_id, kind)
         WHERE appointment_payment_id IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_cash_movements_request_key ON cash_movements (actor_membership_id, request_key)
         WHERE request_key IS NOT NULL`,
    );
    await queryRunner.query(`CREATE INDEX idx_cash_movements_session ON cash_movements (tenant_id, cash_session_id, created_at, id)`);

    await queryRunner.query(`
      CREATE TABLE cash_session_totals (
        tenant_id varchar(30) NOT NULL,
        cash_session_id varchar(30) NOT NULL,
        origin varchar(12) NOT NULL,
        method varchar(20) NOT NULL,
        gross_cents bigint NOT NULL,
        gross_count integer NOT NULL,
        refunded_cents bigint NOT NULL,
        refunded_count integer NOT NULL,
        CONSTRAINT pk_cash_session_totals PRIMARY KEY (cash_session_id, origin, method),
        CONSTRAINT fk_cash_session_totals_session FOREIGN KEY (tenant_id, cash_session_id)
          REFERENCES cash_sessions (tenant_id, id) ON DELETE RESTRICT,
        CONSTRAINT ck_cash_session_totals_origin CHECK (origin IN (${lista(CASH_ORIGINS)})),
        CONSTRAINT ck_cash_session_totals_method CHECK (method IN (${lista(PAYMENT_METHODS)})),
        CONSTRAINT ck_cash_session_totals_values CHECK (
          gross_cents >= 0 AND refunded_cents >= 0 AND gross_count >= 0 AND refunded_count >= 0)
      )
    `);

    await queryRunner.query(`
      ALTER TABLE sales
        ADD COLUMN cash_session_id varchar(30) NULL,
        ADD CONSTRAINT fk_sales_cash_session FOREIGN KEY (tenant_id, cash_session_id)
          REFERENCES cash_sessions (tenant_id, id) ON DELETE RESTRICT
    `);
    await queryRunner.query(`CREATE INDEX idx_sales_cash_session ON sales (tenant_id, cash_session_id) WHERE cash_session_id IS NOT NULL`);
    await queryRunner.query(`
      ALTER TABLE sale_payments
        ADD COLUMN cash_session_id varchar(30) NULL,
        ADD COLUMN refund_cash_session_id varchar(30) NULL,
        ADD COLUMN tendered_cents bigint NULL,
        ADD CONSTRAINT fk_sale_payments_cash_session FOREIGN KEY (tenant_id, cash_session_id)
          REFERENCES cash_sessions (tenant_id, id) ON DELETE RESTRICT,
        ADD CONSTRAINT fk_sale_payments_refund_cash_session FOREIGN KEY (tenant_id, refund_cash_session_id)
          REFERENCES cash_sessions (tenant_id, id) ON DELETE RESTRICT,
        ADD CONSTRAINT ck_sale_payments_refund_cash_session CHECK (refund_cash_session_id IS NULL OR refunded_at IS NOT NULL),
        ADD CONSTRAINT ck_sale_payments_tendered CHECK (
          tendered_cents IS NULL
          OR (method = 'DINHEIRO' AND tendered_cents >= amount_cents AND tendered_cents <= ${MAX_CASH_AMOUNT_CENTS}))
    `);
    await queryRunner.query(`
      ALTER TABLE appointment_payments
        ADD COLUMN cash_session_id varchar(30) NULL,
        ADD COLUMN refund_cash_session_id varchar(30) NULL,
        ADD CONSTRAINT fk_appointment_payments_cash_session FOREIGN KEY (tenant_id, cash_session_id)
          REFERENCES cash_sessions (tenant_id, id) ON DELETE RESTRICT,
        ADD CONSTRAINT fk_appointment_payments_refund_cash_session FOREIGN KEY (tenant_id, refund_cash_session_id)
          REFERENCES cash_sessions (tenant_id, id) ON DELETE RESTRICT,
        ADD CONSTRAINT ck_appointment_payments_refund_cash_session CHECK (refund_cash_session_id IS NULL OR refunded_at IS NOT NULL)
    `);
    for (const tabela of ['sale_payments', 'appointment_payments']) {
      await queryRunner.query(
        `CREATE INDEX idx_${tabela}_cash_session ON ${tabela} (tenant_id, cash_session_id) WHERE cash_session_id IS NOT NULL`,
      );
      await queryRunner.query(
        `CREATE INDEX idx_${tabela}_refund_cash_session ON ${tabela} (tenant_id, refund_cash_session_id)
           WHERE refund_cash_session_id IS NOT NULL`,
      );
    }

    await criarGatilhos(queryRunner);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const [uso] = (await queryRunner.query(
      `SELECT
         (SELECT count(*)::int FROM cash_sessions) + (SELECT count(*)::int FROM cash_movements)
           + (SELECT count(*)::int FROM tenants WHERE cash_control_enabled_at IS NOT NULL)
           + (SELECT count(*)::int FROM sale_payments WHERE tendered_cents IS NOT NULL) AS dados,
         (SELECT count(*)::int FROM membership_permission_overrides WHERE permission::text IN (${lista(CASH_PERMISSIONS)})) AS permissoes,
         (SELECT count(*)::int FROM audit_logs WHERE action::text IN (${lista(CASH_AUDIT_ACTIONS)})) AS auditoria`,
    )) as Record<string, number>[];
    if (Object.values(uso).some((n) => Number(n) > 0)) {
      throw new Error('Há caixa, movimento, ativação, valor entregue, concessão ou histórico de caixa gravado; o down apagaria dados e foi recusado.');
    }
    for (const [tabela, funcao] of [
      ['appointment_payments', 'appointment_payments_cash_guard'],
      ['sale_payments', 'sale_payments_cash_guard'],
      ['sales', 'sales_cash_guard'],
    ] as const) {
      await queryRunner.query(`DROP TRIGGER trg_${funcao} ON ${tabela}`);
      await queryRunner.query(`DROP FUNCTION ${funcao}()`);
    }
    await queryRunner.query(`
      ALTER TABLE appointment_payments
        DROP CONSTRAINT ck_appointment_payments_refund_cash_session,
        DROP CONSTRAINT fk_appointment_payments_refund_cash_session,
        DROP CONSTRAINT fk_appointment_payments_cash_session,
        DROP COLUMN refund_cash_session_id,
        DROP COLUMN cash_session_id
    `);
    await queryRunner.query(`
      ALTER TABLE sale_payments
        DROP CONSTRAINT ck_sale_payments_tendered,
        DROP CONSTRAINT ck_sale_payments_refund_cash_session,
        DROP CONSTRAINT fk_sale_payments_refund_cash_session,
        DROP CONSTRAINT fk_sale_payments_cash_session,
        DROP COLUMN tendered_cents,
        DROP COLUMN refund_cash_session_id,
        DROP COLUMN cash_session_id
    `);
    await queryRunner.query(`DROP INDEX idx_sales_cash_session`);
    await queryRunner.query(`ALTER TABLE sales DROP CONSTRAINT fk_sales_cash_session, DROP COLUMN cash_session_id`);
    for (const tabela of CASH_TABLES) await queryRunner.query(`DROP TABLE ${tabela}`);
    for (const funcao of ['cash_session_totals_guard', 'cash_append_only', 'cash_movements_guard', 'cash_sessions_guard']) {
      await queryRunner.query(`DROP FUNCTION ${funcao}()`);
    }
    await queryRunner.query(`
      ALTER TABLE tenants
        DROP CONSTRAINT ck_tenants_cash_control,
        DROP CONSTRAINT fk_tenants_cash_control_enabled_by,
        DROP COLUMN cash_control_request_key,
        DROP COLUMN cash_control_enabled_by_user_id,
        DROP COLUMN cash_control_enabled_at
    `);
  }
}

async function criarGatilhos(queryRunner: QueryRunner): Promise<void> {
  // Abrir: só com o controle ativo (lido com FOR SHARE; a desativação trava o
  // estabelecimento com FOR UPDATE). Depois de aberto, o caixa só muda uma
  // vez, para fechado, sem tocar a identificação nem a abertura; fechado,
  // nada muda. Caixa nunca é apagado.
  await queryRunner.query(`
    CREATE FUNCTION cash_sessions_guard() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE
      ativo timestamptz;
    BEGIN
      IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Caixa não é apagado.'
          USING ERRCODE = '${CASH_SESSION_SQLSTATE}', CONSTRAINT = '${CASH_SESSION_CLOSED_CONSTRAINT}';
      END IF;
      IF TG_OP = 'INSERT' THEN
        SELECT cash_control_enabled_at INTO ativo FROM tenants WHERE id = NEW.tenant_id FOR SHARE;
        IF ativo IS NULL THEN
          RAISE EXCEPTION 'O controle de caixa não está ativo neste estabelecimento.'
            USING ERRCODE = '${CASH_CONTROL_SQLSTATE}', CONSTRAINT = '${CASH_CONTROL_CONSTRAINT}';
        END IF;
        IF NEW.closed_at IS NOT NULL THEN
          RAISE EXCEPTION 'Um caixa novo começa aberto.'
            USING ERRCODE = '${CASH_SESSION_SQLSTATE}', CONSTRAINT = '${CASH_SESSION_CLOSED_CONSTRAINT}';
        END IF;
        RETURN NEW;
      END IF;
      IF OLD.closed_at IS NOT NULL OR NEW.closed_at IS NULL
         OR NEW.id <> OLD.id OR NEW.tenant_id <> OLD.tenant_id OR NEW.number <> OLD.number
         OR NEW.membership_id <> OLD.membership_id OR NEW.opened_by_user_id <> OLD.opened_by_user_id
         OR NEW.opened_at <> OLD.opened_at OR NEW.opening_cents <> OLD.opening_cents
         OR NEW.open_request_key <> OLD.open_request_key THEN
        RAISE EXCEPTION 'Um caixa fechado não muda, e um caixa aberto só muda para fechado.'
          USING ERRCODE = '${CASH_SESSION_SQLSTATE}', CONSTRAINT = '${CASH_SESSION_CLOSED_CONSTRAINT}';
      END IF;
      RETURN NEW;
    END $$
  `);
  await queryRunner.query(`
    CREATE TRIGGER trg_cash_sessions_guard BEFORE INSERT OR UPDATE OR DELETE ON cash_sessions
      FOR EACH ROW EXECUTE FUNCTION cash_sessions_guard()
  `);

  // Movimento: no caixa aberto do próprio autor (o caixa é lido com FOR SHARE,
  // o fechamento o trava com FOR UPDATE e espera). Recebimento e estorno
  // presos ao registro que os gerou, no mesmo caixa, com o mesmo valor e forma.
  await queryRunner.query(`
    CREATE FUNCTION cash_movements_guard() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE
      caixa record;
      pagamento record;
    BEGIN
      SELECT membership_id, closed_at INTO caixa FROM cash_sessions
       WHERE tenant_id = NEW.tenant_id AND id = NEW.cash_session_id FOR SHARE;
      IF NOT FOUND OR caixa.closed_at IS NOT NULL OR caixa.membership_id <> NEW.actor_membership_id THEN
        RAISE EXCEPTION 'O movimento entra só no caixa aberto de quem o lança.'
          USING ERRCODE = '${CASH_MOVEMENT_SQLSTATE}', CONSTRAINT = '${CASH_MOVEMENT_CONSTRAINT}';
      END IF;
      IF NEW.kind IN ('RECEBIMENTO', 'ESTORNO') THEN
        IF NEW.origin = 'VENDA' THEN
          SELECT amount_cents, method, cash_session_id, refund_cash_session_id INTO pagamento
            FROM sale_payments WHERE tenant_id = NEW.tenant_id AND id = NEW.sale_payment_id;
        ELSE
          SELECT amount_cents, method, cash_session_id, refund_cash_session_id INTO pagamento
            FROM appointment_payments WHERE tenant_id = NEW.tenant_id AND id = NEW.appointment_payment_id;
        END IF;
        IF NOT FOUND OR pagamento.amount_cents <> NEW.amount_cents OR pagamento.method <> NEW.method
           OR (NEW.kind = 'RECEBIMENTO' AND pagamento.cash_session_id IS DISTINCT FROM NEW.cash_session_id)
           OR (NEW.kind = 'ESTORNO' AND pagamento.refund_cash_session_id IS DISTINCT FROM NEW.cash_session_id) THEN
          RAISE EXCEPTION 'O movimento repete o recebimento ou o estorno que o gerou, no mesmo caixa.'
            USING ERRCODE = '${CASH_MOVEMENT_SQLSTATE}', CONSTRAINT = '${CASH_MOVEMENT_CONSTRAINT}';
        END IF;
      END IF;
      RETURN NEW;
    END $$
  `);
  await queryRunner.query(`
    CREATE TRIGGER trg_cash_movements_guard BEFORE INSERT ON cash_movements
      FOR EACH ROW EXECUTE FUNCTION cash_movements_guard()
  `);
  await queryRunner.query(`
    CREATE FUNCTION cash_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      RAISE EXCEPTION 'Movimento e totais de caixa não são alterados nem apagados.'
        USING ERRCODE = '${CASH_MOVEMENT_SQLSTATE}', CONSTRAINT = '${CASH_MOVEMENT_CONSTRAINT}';
    END $$
  `);
  for (const tabela of ['cash_movements', 'cash_session_totals']) {
    await queryRunner.query(`
      CREATE TRIGGER trg_${tabela}_append_only BEFORE UPDATE OR DELETE ON ${tabela}
        FOR EACH ROW EXECUTE FUNCTION cash_append_only()
    `);
  }
  // Totais só de um caixa já fechado (o fechamento grava os dois na mesma
  // transação).
  await queryRunner.query(`
    CREATE FUNCTION cash_session_totals_guard() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM cash_sessions WHERE tenant_id = NEW.tenant_id AND id = NEW.cash_session_id AND closed_at IS NOT NULL) THEN
        RAISE EXCEPTION 'Os totais são do fechamento do caixa.'
          USING ERRCODE = '${CASH_SESSION_SQLSTATE}', CONSTRAINT = '${CASH_SESSION_CLOSED_CONSTRAINT}';
      END IF;
      RETURN NEW;
    END $$
  `);
  await queryRunner.query(`
    CREATE TRIGGER trg_cash_session_totals_guard BEFORE INSERT ON cash_session_totals
      FOR EACH ROW EXECUTE FUNCTION cash_session_totals_guard()
  `);

  // Vínculos: só na operação, com o caixa aberto da própria pessoa, e nunca
  // mudam depois.
  await queryRunner.query(`
    CREATE FUNCTION sales_cash_guard() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF TG_OP = 'INSERT' THEN
        IF NEW.cash_session_id IS NOT NULL AND NOT EXISTS (${caixaAbertoDe('NEW.cash_session_id', 'NEW.recorded_by_user_id')}) THEN
          RAISE EXCEPTION 'A venda só é ligada ao caixa aberto de quem a registra.'
            USING ERRCODE = '${CASH_LINK_SQLSTATE}', CONSTRAINT = '${CASH_LINK_CONSTRAINT}';
        END IF;
        RETURN NEW;
      END IF;
      IF NEW.cash_session_id IS DISTINCT FROM OLD.cash_session_id THEN
        RAISE EXCEPTION 'O caixa de uma venda não muda depois de gravado.'
          USING ERRCODE = '${CASH_LINK_SQLSTATE}', CONSTRAINT = '${CASH_LINK_CONSTRAINT}';
      END IF;
      RETURN NEW;
    END $$
  `);
  await queryRunner.query(`
    CREATE TRIGGER trg_sales_cash_guard BEFORE INSERT OR UPDATE ON sales
      FOR EACH ROW EXECUTE FUNCTION sales_cash_guard()
  `);
  for (const tabela of ['sale_payments', 'appointment_payments']) {
    const entregue =
      tabela === 'sale_payments'
        ? `IF NEW.tendered_cents IS DISTINCT FROM OLD.tendered_cents THEN
             RAISE EXCEPTION 'O valor entregue não muda depois de gravado.'
               USING ERRCODE = '${CASH_LINK_SQLSTATE}', CONSTRAINT = '${CASH_LINK_CONSTRAINT}';
           END IF;`
        : '';
    await queryRunner.query(`
      CREATE FUNCTION ${tabela}_cash_guard() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF TG_OP = 'INSERT' THEN
          IF NEW.refund_cash_session_id IS NOT NULL THEN
            RAISE EXCEPTION 'Um recebimento novo não tem caixa de estorno.'
              USING ERRCODE = '${CASH_LINK_SQLSTATE}', CONSTRAINT = '${CASH_LINK_CONSTRAINT}';
          END IF;
          IF NEW.cash_session_id IS NOT NULL AND NOT EXISTS (${caixaAbertoDe('NEW.cash_session_id', 'NEW.recorded_by_user_id')}) THEN
            RAISE EXCEPTION 'O recebimento entra só no caixa aberto de quem o registra.'
              USING ERRCODE = '${CASH_LINK_SQLSTATE}', CONSTRAINT = '${CASH_LINK_CONSTRAINT}';
          END IF;
          RETURN NEW;
        END IF;
        IF NEW.cash_session_id IS DISTINCT FROM OLD.cash_session_id THEN
          RAISE EXCEPTION 'O caixa de um recebimento não muda depois de gravado.'
            USING ERRCODE = '${CASH_LINK_SQLSTATE}', CONSTRAINT = '${CASH_LINK_CONSTRAINT}';
        END IF;
        ${entregue}
        IF NEW.refund_cash_session_id IS DISTINCT FROM OLD.refund_cash_session_id THEN
          IF NOT (OLD.refunded_at IS NULL AND NEW.refunded_at IS NOT NULL AND OLD.refund_cash_session_id IS NULL)
             OR NOT EXISTS (${caixaAbertoDe('NEW.refund_cash_session_id', 'NEW.refunded_by_user_id')}) THEN
            RAISE EXCEPTION 'O caixa do estorno é gravado junto com o estorno, no caixa aberto de quem estorna.'
              USING ERRCODE = '${CASH_LINK_SQLSTATE}', CONSTRAINT = '${CASH_LINK_CONSTRAINT}';
          END IF;
        END IF;
        RETURN NEW;
      END $$
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_${tabela}_cash_guard BEFORE INSERT OR UPDATE ON ${tabela}
        FOR EACH ROW EXECUTE FUNCTION ${tabela}_cash_guard()
    `);
  }
}

async function conferirEnumsConfirmados(queryRunner: QueryRunner): Promise<void> {
  try {
    await queryRunner.query(
      `SELECT ${CASH_PERMISSIONS.map((p, i) => `'${p}'::permission AS permissao_${i}`).join(', ')}, ${CASH_AUDIT_ACTIONS.map(
        (a, i) => `'${a}'::audit_action AS auditoria_${i}`,
      ).join(', ')}`,
    );
  } catch (error) {
    const codigo =
      (error as { driverError?: { code?: string }; code?: string }).driverError?.code ?? (error as { code?: string }).code;
    if (codigo === '55P04' || codigo === '22P02') {
      throw new Error(CASH_ENUMS_NOT_COMMITTED_MESSAGE, { cause: error });
    }
    throw error;
  }
}
