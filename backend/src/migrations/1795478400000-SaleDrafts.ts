// Venda em espera, parte 2 de 2 (docs/plans/pdv-balcao.md, seções 3.4 e 6).
// Um carrinho do Balcão ou uma venda digitada guardados no servidor para
// retomar depois. Só acréscimos; nenhuma tabela ou linha existente muda.
//
// A espera NÃO é venda: sem movimento de estoque, sem reserva, sem
// recebimento, fora do caixa, dos relatórios e das comissões. Nenhuma tabela
// de venda, estoque ou caixa aponta para ela.
//
// 1. `sale_draft_counters`: o número da espera por estabelecimento ("Espera
//    3"), como o do caixa. Nunca reaproveitado depois do descarte.
// 2. `sale_drafts`: tipo (`PRODUTOS` ou `DIGITADA`), quem guardou, quem mudou
//    por último, cliente opcional (só a referência), descrição e valor da
//    espera digitada, `version` (cada gravação soma 1; a tela manda a versão
//    que leu e uma gravação sobre versão antiga é recusada), a chave do
//    pedido que criou (`uq_sale_drafts_request_key`, por vínculo) e a do
//    último pedido de atualização (reenvio da mesma atualização).
// 3. `sale_draft_lines` (espera de produtos): produto, unidade e quantidade
//    vistas, o preço sugerido visto no momento da espera (para avisar a mudança na retomada) e o
//    preço digitado, quando diferente do sugerido. Nunca a autorização: uma
//    autorização dada antes da espera não é reaproveitada.
// 4. Gatilhos (garantia final, inclusive contra código antigo):
//    - `sale_draft_lines_kind`: só a espera de produtos tem linhas;
//    - `sale_drafts_consistency` (diferido, no commit): a espera de produtos
//      tem de 1 a 50 linhas; a digitada, nenhuma;
//    - `sale_drafts_guard_update`: estabelecimento, número, tipo, autor,
//      criação e chave de criação não mudam;
//    - `trg_sale_drafts_consumer_active`: a mesma função das vendas
//      (`sales_consumer_active`), que recusa cadastro unificado;
//    - `consumers_move_sale_drafts`: a unificação de clientes (de qualquer
//      versão da API) leva as esperas do secundário para o principal, na
//      mesma transação, como faz com as vendas. Não muda a versão: o
//      conteúdo da espera é o mesmo.
//
// Compatibilidade: a API anterior não lê nem grava estas tabelas e funciona
// sobre o schema novo; a unificação dela também leva as esperas (gatilho).
// Retorno ao par anterior só com zero esperas e zero linhas com
// `VENDAS_ESPERA_OUTRAS` (seção 6): o par anterior não mostra as esperas e os
// carrinhos guardados se perderiam. O `down` só serve a bancos descartáveis e
// recusa nesses casos; no piloto nunca se usa `down`.
import type { MigrationInterface, QueryRunner } from 'typeorm';
import { SALE_DRAFT_PERMISSIONS } from './1795392000000-SaleDraftEnumValues.js';
import { MAX_MOVEMENT_MILLI, STOCK_UNITS } from './1794096000000-StockModule.js';
import { MAX_UNIT_PRICE_CENTS } from './1794614400000-SalesModule.js';
import { SALE_KINDS, TYPED_SALE_DESCRIPTION_MAX } from './1795305600000-TypedSale.js';

/** Linhas por espera de produtos: o mesmo teto de itens da venda. */
export const MAX_SALE_DRAFT_LINES = 50;
/** Valor da espera digitada: o mesmo teto da venda digitada (a linha única). */
export const MAX_SALE_DRAFT_AMOUNT_CENTS = MAX_UNIT_PRICE_CENTS;

/** SQLSTATE próprio das regras da espera (a API traduz pelo `constraint`). */
export const SALE_DRAFT_SQLSTATE = 'AC021';
export const SALE_DRAFT_LINES_CONSTRAINT = 'ck_sale_draft_lines_kind';
export const SALE_DRAFT_CONSISTENCY_CONSTRAINT = 'ck_sale_drafts_consistency';
export const SALE_DRAFT_GUARD_CONSTRAINT = 'ck_sale_drafts_immutable';

export const SALE_DRAFT_TABLES = ['sale_draft_lines', 'sale_drafts', 'sale_draft_counters'] as const;
export const SALE_DRAFT_FUNCTIONS = ['sale_draft_lines_kind', 'sale_drafts_consistency', 'sale_drafts_guard_update', 'consumers_move_sale_drafts'] as const;

const lista = (valores: readonly string[]) => valores.map((v) => `'${v}'`).join(', ');

export class SaleDrafts1795478400000 implements MigrationInterface {
  name = 'SaleDrafts1795478400000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE sale_draft_counters (
        tenant_id varchar(30) NOT NULL,
        last_number integer NOT NULL,
        CONSTRAINT pk_sale_draft_counters PRIMARY KEY (tenant_id),
        CONSTRAINT fk_sale_draft_counters_tenant FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON DELETE RESTRICT,
        CONSTRAINT ck_sale_draft_counters_number CHECK (last_number >= 1)
      )
    `);

    await queryRunner.query(`
      CREATE TABLE sale_drafts (
        id varchar(30) NOT NULL,
        tenant_id varchar(30) NOT NULL,
        number integer NOT NULL,
        kind varchar(10) NOT NULL,
        created_by_membership_id varchar(30) NOT NULL,
        updated_by_membership_id varchar(30) NOT NULL,
        consumer_id varchar(30) NULL,
        description varchar(${TYPED_SALE_DESCRIPTION_MAX}) NULL,
        amount_cents bigint NULL,
        version integer NOT NULL DEFAULT 1,
        request_key varchar(80) NOT NULL,
        request_fingerprint char(64) NOT NULL,
        update_request_key varchar(80) NULL,
        update_request_fingerprint char(64) NULL,
        created_at timestamptz(3) NOT NULL,
        updated_at timestamptz(3) NOT NULL,
        CONSTRAINT pk_sale_drafts PRIMARY KEY (id),
        CONSTRAINT uq_sale_drafts_tenant_id UNIQUE (tenant_id, id),
        CONSTRAINT uq_sale_drafts_number UNIQUE (tenant_id, number),
        CONSTRAINT uq_sale_drafts_request_key UNIQUE (created_by_membership_id, request_key),
        CONSTRAINT fk_sale_drafts_tenant FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON DELETE RESTRICT,
        CONSTRAINT fk_sale_drafts_created_by FOREIGN KEY (tenant_id, created_by_membership_id)
          REFERENCES memberships (tenant_id, id) ON DELETE RESTRICT,
        CONSTRAINT fk_sale_drafts_updated_by FOREIGN KEY (tenant_id, updated_by_membership_id)
          REFERENCES memberships (tenant_id, id) ON DELETE RESTRICT,
        CONSTRAINT fk_sale_drafts_consumer FOREIGN KEY (tenant_id, consumer_id)
          REFERENCES consumers (tenant_id, id) ON DELETE RESTRICT,
        CONSTRAINT ck_sale_drafts_kind CHECK (kind IN (${lista(SALE_KINDS)})),
        CONSTRAINT ck_sale_drafts_number CHECK (number >= 1),
        CONSTRAINT ck_sale_drafts_version CHECK (version >= 1),
        CONSTRAINT ck_sale_drafts_dates CHECK (updated_at >= created_at),
        CONSTRAINT ck_sale_drafts_description CHECK (description IS NULL OR length(btrim(description)) >= 1),
        CONSTRAINT ck_sale_drafts_kind_columns CHECK (
          (kind = 'PRODUTOS' AND description IS NULL AND amount_cents IS NULL)
          OR (kind = 'DIGITADA' AND amount_cents IS NOT NULL AND amount_cents BETWEEN 1 AND ${MAX_SALE_DRAFT_AMOUNT_CENTS})
        ),
        CONSTRAINT ck_sale_drafts_update_request CHECK ((update_request_key IS NULL) = (update_request_fingerprint IS NULL))
      )
    `);
    await queryRunner.query(`CREATE INDEX ix_sale_drafts_tenant_created ON sale_drafts (tenant_id, created_at, id)`);
    await queryRunner.query(`CREATE INDEX ix_sale_drafts_tenant_consumer ON sale_drafts (tenant_id, consumer_id) WHERE consumer_id IS NOT NULL`);

    await queryRunner.query(`
      CREATE TABLE sale_draft_lines (
        id varchar(30) NOT NULL,
        tenant_id varchar(30) NOT NULL,
        draft_id varchar(30) NOT NULL,
        position integer NOT NULL,
        product_id varchar(30) NOT NULL,
        unit varchar(4) NOT NULL,
        quantity_milli bigint NOT NULL,
        suggested_price_cents bigint NULL,
        manual_price_cents bigint NULL,
        CONSTRAINT pk_sale_draft_lines PRIMARY KEY (id),
        CONSTRAINT uq_sale_draft_lines_product UNIQUE (draft_id, product_id),
        CONSTRAINT uq_sale_draft_lines_position UNIQUE (draft_id, position),
        CONSTRAINT fk_sale_draft_lines_draft FOREIGN KEY (tenant_id, draft_id)
          REFERENCES sale_drafts (tenant_id, id) ON DELETE CASCADE,
        CONSTRAINT fk_sale_draft_lines_product FOREIGN KEY (tenant_id, product_id)
          REFERENCES stock_products (tenant_id, id) ON DELETE RESTRICT,
        CONSTRAINT ck_sale_draft_lines_position CHECK (position BETWEEN 1 AND ${MAX_SALE_DRAFT_LINES}),
        CONSTRAINT ck_sale_draft_lines_unit CHECK (unit IN (${lista(STOCK_UNITS)})),
        CONSTRAINT ck_sale_draft_lines_quantity CHECK (quantity_milli BETWEEN 1 AND ${MAX_MOVEMENT_MILLI}),
        CONSTRAINT ck_sale_draft_lines_suggested CHECK (suggested_price_cents IS NULL OR suggested_price_cents BETWEEN 1 AND ${MAX_UNIT_PRICE_CENTS}),
        CONSTRAINT ck_sale_draft_lines_manual CHECK (manual_price_cents IS NULL OR manual_price_cents BETWEEN 1 AND ${MAX_UNIT_PRICE_CENTS})
      )
    `);
    await queryRunner.query(`CREATE INDEX ix_sale_draft_lines_product ON sale_draft_lines (tenant_id, product_id)`);

    // Só a espera de produtos tem linhas.
    await queryRunner.query(`
      CREATE FUNCTION sale_draft_lines_kind() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE
        tipo varchar(10);
      BEGIN
        SELECT kind INTO tipo FROM sale_drafts WHERE tenant_id = NEW.tenant_id AND id = NEW.draft_id;
        IF tipo IS DISTINCT FROM 'PRODUTOS' THEN
          RAISE EXCEPTION 'Só a espera de produtos tem linhas.'
            USING ERRCODE = '${SALE_DRAFT_SQLSTATE}', CONSTRAINT = '${SALE_DRAFT_LINES_CONSTRAINT}';
        END IF;
        RETURN NEW;
      END $$
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_sale_draft_lines_kind BEFORE INSERT OR UPDATE ON sale_draft_lines
        FOR EACH ROW EXECUTE FUNCTION sale_draft_lines_kind()
    `);

    // Conferida no commit: a espera de produtos tem de 1 a 50 linhas, a
    // digitada nenhuma. Espera apagada (descarte ou confirmação): nada a
    // conferir.
    await queryRunner.query(`
      CREATE FUNCTION sale_drafts_consistency() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE
        alvo varchar(30);
        inquilino varchar(30);
        tipo varchar(10);
        linhas integer;
      BEGIN
        IF TG_TABLE_NAME = 'sale_drafts' THEN
          alvo := NEW.id;
          inquilino := NEW.tenant_id;
        ELSIF TG_OP = 'DELETE' THEN
          alvo := OLD.draft_id;
          inquilino := OLD.tenant_id;
        ELSE
          alvo := NEW.draft_id;
          inquilino := NEW.tenant_id;
        END IF;
        SELECT kind INTO tipo FROM sale_drafts WHERE tenant_id = inquilino AND id = alvo;
        IF NOT FOUND THEN
          RETURN NULL;
        END IF;
        SELECT count(*)::int INTO linhas FROM sale_draft_lines WHERE tenant_id = inquilino AND draft_id = alvo;
        IF (tipo = 'PRODUTOS' AND (linhas < 1 OR linhas > ${MAX_SALE_DRAFT_LINES})) OR (tipo = 'DIGITADA' AND linhas <> 0) THEN
          RAISE EXCEPTION 'Espera inconsistente: tipo %, linhas %.', tipo, linhas
            USING ERRCODE = '${SALE_DRAFT_SQLSTATE}', CONSTRAINT = '${SALE_DRAFT_CONSISTENCY_CONSTRAINT}';
        END IF;
        RETURN NULL;
      END $$
    `);
    await queryRunner.query(`
      CREATE CONSTRAINT TRIGGER trg_sale_drafts_consistency AFTER INSERT OR UPDATE ON sale_drafts
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sale_drafts_consistency()
    `);
    await queryRunner.query(`
      CREATE CONSTRAINT TRIGGER trg_sale_draft_lines_consistency AFTER INSERT OR UPDATE OR DELETE ON sale_draft_lines
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sale_drafts_consistency()
    `);

    // O que identifica a espera não muda depois de gravado.
    await queryRunner.query(`
      CREATE FUNCTION sale_drafts_guard_update() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.id <> OLD.id OR NEW.tenant_id <> OLD.tenant_id OR NEW.number <> OLD.number OR NEW.kind <> OLD.kind
           OR NEW.created_by_membership_id <> OLD.created_by_membership_id OR NEW.created_at <> OLD.created_at
           OR NEW.request_key <> OLD.request_key OR NEW.request_fingerprint <> OLD.request_fingerprint
           OR NEW.version < OLD.version THEN
          RAISE EXCEPTION 'Os dados que identificam uma espera não mudam.'
            USING ERRCODE = '${SALE_DRAFT_SQLSTATE}', CONSTRAINT = '${SALE_DRAFT_GUARD_CONSTRAINT}';
        END IF;
        RETURN NEW;
      END $$
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_sale_drafts_guard_update BEFORE UPDATE ON sale_drafts
        FOR EACH ROW EXECUTE FUNCTION sale_drafts_guard_update()
    `);

    // Cadastro unificado nunca entra numa espera (a mesma função das vendas,
    // que trava o cadastro com FOR SHARE contra a unificação em curso).
    await queryRunner.query(`
      CREATE TRIGGER trg_sale_drafts_consumer_active BEFORE INSERT OR UPDATE OF consumer_id ON sale_drafts
        FOR EACH ROW EXECUTE FUNCTION sales_consumer_active()
    `);

    // A unificação leva as esperas do secundário para o principal.
    await queryRunner.query(`
      CREATE FUNCTION consumers_move_sale_drafts() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.merged_into_consumer_id IS NOT NULL
           AND NEW.merged_into_consumer_id IS DISTINCT FROM OLD.merged_into_consumer_id THEN
          UPDATE sale_drafts SET consumer_id = NEW.merged_into_consumer_id
           WHERE tenant_id = NEW.tenant_id AND consumer_id = NEW.id;
        END IF;
        RETURN NULL;
      END $$
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_consumers_move_sale_drafts AFTER UPDATE OF merged_into_consumer_id ON consumers
        FOR EACH ROW EXECUTE FUNCTION consumers_move_sale_drafts()
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const [uso] = (await queryRunner.query(
      `SELECT (SELECT count(*)::int FROM sale_drafts) AS esperas,
              (SELECT count(*)::int FROM membership_permission_overrides
                WHERE permission::text IN (${lista(SALE_DRAFT_PERMISSIONS)})) AS permissoes`,
    )) as { esperas: number; permissoes: number }[];
    if (Number(uso.esperas) > 0 || Number(uso.permissoes) > 0) {
      throw new Error('SaleDrafts: já há espera ou permissão VENDAS_ESPERA_OUTRAS gravada; o retorno é só para frente.');
    }
    await queryRunner.query(`DROP TRIGGER trg_consumers_move_sale_drafts ON consumers`);
    await queryRunner.query(`DROP TABLE sale_draft_lines`);
    await queryRunner.query(`DROP TABLE sale_drafts`);
    await queryRunner.query(`DROP TABLE sale_draft_counters`);
    for (const f of SALE_DRAFT_FUNCTIONS) await queryRunner.query(`DROP FUNCTION ${f}()`);
  }
}
