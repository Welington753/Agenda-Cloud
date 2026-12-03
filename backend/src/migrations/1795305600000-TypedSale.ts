// Venda digitada, parte 2 de 2 (docs/plans/pdv-balcao.md, seções 3.3 e 6).
// Uma venda por valor informado, com descrição e cliente opcionais, sem
// produto e sem estoque, nunca misturada com produtos. Só acréscimos e
// afrouxamentos; nenhuma linha existente muda.
//
// 1. `sales.kind` (`PRODUTOS` ou `DIGITADA`, padrão `PRODUTOS`): toda venda
//    existente e toda venda gravada pela API anterior é de produtos.
// 2. `sale_items.kind`, com o mesmo domínio e o mesmo padrão. Na linha
//    DIGITADA, `product_id`, `stock_movement_id` e `suggested_price_cents`
//    ficam NULL; a descrição vai em `product_name` ("Venda digitada" quando
//    não informada), com quantidade 1 (1000 milésimos), unidade UN e posição
//    1, para manter as constraints de linha de antes (preço, total da linha e
//    nome). `ck_sale_items_kind_columns` amarra cada tipo às colunas dele.
// 3. Gatilhos reescritos (garantia final, inclusive contra código antigo):
//    - `sale_items_movement`: o tipo da linha é o da venda; só a linha de
//      PRODUTOS precisa da baixa de estoque da mesma venda, produto,
//      quantidade e unidade;
//    - `sales_consistency`: a venda de PRODUTOS segue as regras de antes; a
//      DIGITADA tem exatamente uma linha, soma igual ao total e nenhum
//      movimento de estoque, ativa ou cancelada (cancelar não devolve nada
//      ao estoque);
//    - `sales_guard_update`: o tipo de uma venda registrada não muda.
//
// Recebimento, estorno, caixa, cancelamento, autorização e unificação de
// clientes não mudam: valem para os dois tipos, pelos gatilhos de antes.
//
// Compatibilidade: a API anterior continua funcionando sobre este schema
// (grava sem `kind`, e o padrão é PRODUTOS). Depois da primeira venda
// digitada, o par anterior não lê mais essa venda (o web anterior valida
// `productId` como texto): o retorno ao par anterior só com zero vendas
// DIGITADA e zero linhas com `VENDAS_DIGITAR` (seção 6). O `down` só serve a
// bancos descartáveis e recusa nesses casos; no piloto nunca se usa `down`.
import type { MigrationInterface, QueryRunner } from 'typeorm';
import { TYPED_SALE_PERMISSIONS } from './1795219200000-TypedSaleEnumValues.js';
import {
  SALE_CONSISTENCY_CONSTRAINT,
  SALE_CONSISTENCY_SQLSTATE,
  SALE_ITEM_MOVEMENT_CONSTRAINT,
  SALE_ITEM_MOVEMENT_SQLSTATE,
  SALE_STATE_CONSTRAINT,
  SALE_STATE_SQLSTATE,
  SALE_ACTIVE_PAYMENT_CONSTRAINT,
  SALE_ACTIVE_PAYMENT_SQLSTATE,
} from './1794614400000-SalesModule.js';

export const SALE_KINDS = ['PRODUTOS', 'DIGITADA'] as const;
export type SaleKind = (typeof SALE_KINDS)[number];

/** Descrição gravada quando a venda digitada vem sem descrição. */
export const TYPED_SALE_DEFAULT_DESCRIPTION = 'Venda digitada';
/** Limite da descrição: o mesmo `varchar(80)` de `sale_items.product_name`. */
export const TYPED_SALE_DESCRIPTION_MAX = 80;

/** O tipo da linha difere do tipo da venda (mesmo SQLSTATE do item). */
export const SALE_ITEM_KIND_CONSTRAINT = 'ck_sale_items_kind_match';

const lista = (valores: readonly string[]) => valores.map((v) => `'${v}'`).join(', ');

export class TypedSale1795305600000 implements MigrationInterface {
  name = 'TypedSale1795305600000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE sales
        ADD COLUMN kind varchar(10) NOT NULL DEFAULT 'PRODUTOS',
        ADD CONSTRAINT ck_sales_kind CHECK (kind IN (${lista(SALE_KINDS)}))
    `);
    await queryRunner.query(`
      ALTER TABLE sale_items
        ADD COLUMN kind varchar(10) NOT NULL DEFAULT 'PRODUTOS',
        ALTER COLUMN product_id DROP NOT NULL,
        ALTER COLUMN stock_movement_id DROP NOT NULL,
        ADD CONSTRAINT ck_sale_items_kind CHECK (kind IN (${lista(SALE_KINDS)})),
        ADD CONSTRAINT ck_sale_items_kind_columns CHECK (
          (kind = 'PRODUTOS' AND product_id IS NOT NULL AND stock_movement_id IS NOT NULL)
          OR (kind = 'DIGITADA' AND product_id IS NULL AND stock_movement_id IS NULL AND suggested_price_cents IS NULL
              AND quantity_milli = 1000 AND unit = 'UN' AND position = 1)
        )
    `);
    await criarFuncoes(queryRunner, 'nova');
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const [uso] = (await queryRunner.query(
      `SELECT (SELECT count(*)::int FROM sales WHERE kind = 'DIGITADA') AS digitadas,
              (SELECT count(*)::int FROM membership_permission_overrides
                WHERE permission::text IN (${lista(TYPED_SALE_PERMISSIONS)})) AS permissoes`,
    )) as { digitadas: number; permissoes: number }[];
    if (Number(uso.digitadas) > 0 || Number(uso.permissoes) > 0) {
      throw new Error('TypedSale: já há venda digitada ou permissão VENDAS_DIGITAR gravada; o retorno é só para frente.');
    }
    await criarFuncoes(queryRunner, 'anterior');
    await queryRunner.query(`
      ALTER TABLE sale_items
        DROP CONSTRAINT ck_sale_items_kind_columns,
        DROP CONSTRAINT ck_sale_items_kind,
        ALTER COLUMN stock_movement_id SET NOT NULL,
        ALTER COLUMN product_id SET NOT NULL,
        DROP COLUMN kind
    `);
    await queryRunner.query(`ALTER TABLE sales DROP CONSTRAINT ck_sales_kind, DROP COLUMN kind`);
  }
}

/** As três funções de gatilho, na versão desta migration (`nova`) ou na da
 * SalesModule (`anterior`, só para o `down`). `CREATE OR REPLACE` mantém os
 * gatilhos ligados a elas. */
async function criarFuncoes(queryRunner: QueryRunner, versao: 'nova' | 'anterior'): Promise<void> {
  const nova = versao === 'nova';

  // O item aponta para a baixa da própria venda, do mesmo produto, na mesma
  // quantidade e unidade. Na versão nova, o tipo da linha é o da venda, e a
  // linha digitada não tem baixa.
  await queryRunner.query(`
    CREATE OR REPLACE FUNCTION sale_items_movement() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE
      m record;
      ${nova ? 'tipo varchar(10);' : ''}
    BEGIN
      ${
        nova
          ? `SELECT kind INTO tipo FROM sales WHERE tenant_id = NEW.tenant_id AND id = NEW.sale_id;
      IF tipo IS DISTINCT FROM NEW.kind THEN
        RAISE EXCEPTION 'O tipo da linha precisa ser o tipo da venda.'
          USING ERRCODE = '${SALE_ITEM_MOVEMENT_SQLSTATE}', CONSTRAINT = '${SALE_ITEM_KIND_CONSTRAINT}';
      END IF;
      IF NEW.kind = 'DIGITADA' THEN
        RETURN NEW;
      END IF;`
          : ''
      }
      SELECT kind, product_id, quantity_milli, unit, sale_id INTO m FROM stock_movements
       WHERE tenant_id = NEW.tenant_id AND id = NEW.stock_movement_id;
      IF NOT FOUND OR m.kind <> 'SAIDA_VENDA' OR m.product_id <> NEW.product_id
         OR m.quantity_milli <> NEW.quantity_milli OR m.unit <> NEW.unit OR m.sale_id IS DISTINCT FROM NEW.sale_id THEN
        RAISE EXCEPTION 'O item da venda precisa da baixa de estoque do mesmo produto, quantidade e unidade.'
          USING ERRCODE = '${SALE_ITEM_MOVEMENT_SQLSTATE}', CONSTRAINT = '${SALE_ITEM_MOVEMENT_CONSTRAINT}';
      END IF;
      RETURN NEW;
    END $$
  `);

  // A venda só muda de ATIVA para CANCELADA (uma vez, sem recebimento ativo)
  // ou de cliente para o principal da unificação do cliente atual. Na versão
  // nova, o tipo também nunca muda.
  await queryRunner.query(`
    CREATE OR REPLACE FUNCTION sales_guard_update() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE
      destino varchar(30);
    BEGIN
      IF NEW.id <> OLD.id OR NEW.tenant_id <> OLD.tenant_id OR NEW.total_cents <> OLD.total_cents
         OR NEW.recorded_by_user_id <> OLD.recorded_by_user_id OR NEW.recorded_at <> OLD.recorded_at
         OR NEW.request_key <> OLD.request_key OR NEW.request_fingerprint <> OLD.request_fingerprint
         ${nova ? 'OR NEW.kind <> OLD.kind' : ''} THEN
        RAISE EXCEPTION 'Os dados de uma venda registrada não mudam.'
          USING ERRCODE = '${SALE_STATE_SQLSTATE}', CONSTRAINT = '${SALE_STATE_CONSTRAINT}';
      END IF;
      IF NEW.consumer_id IS DISTINCT FROM OLD.consumer_id THEN
        IF OLD.consumer_id IS NOT NULL THEN
          SELECT merged_into_consumer_id INTO destino FROM consumers
           WHERE tenant_id = OLD.tenant_id AND id = OLD.consumer_id;
        END IF;
        IF destino IS NULL OR NEW.consumer_id IS DISTINCT FROM destino OR NEW.status <> OLD.status
           OR NEW.cancelled_at IS DISTINCT FROM OLD.cancelled_at
           OR NEW.cancelled_by_user_id IS DISTINCT FROM OLD.cancelled_by_user_id
           OR NEW.cancel_reason IS DISTINCT FROM OLD.cancel_reason THEN
          RAISE EXCEPTION 'O cliente de uma venda só muda pela unificação de cadastros.'
            USING ERRCODE = '${SALE_STATE_SQLSTATE}', CONSTRAINT = '${SALE_STATE_CONSTRAINT}';
        END IF;
        RETURN NEW;
      END IF;
      IF NEW.status = OLD.status THEN
        IF NEW.cancelled_at IS DISTINCT FROM OLD.cancelled_at
           OR NEW.cancelled_by_user_id IS DISTINCT FROM OLD.cancelled_by_user_id
           OR NEW.cancel_reason IS DISTINCT FROM OLD.cancel_reason THEN
          RAISE EXCEPTION 'O cancelamento de uma venda não muda depois de gravado.'
            USING ERRCODE = '${SALE_STATE_SQLSTATE}', CONSTRAINT = '${SALE_STATE_CONSTRAINT}';
        END IF;
        RETURN NEW;
      END IF;
      IF OLD.status <> 'ATIVA' OR NEW.status <> 'CANCELADA' THEN
        RAISE EXCEPTION 'Uma venda só passa de ativa para cancelada.'
          USING ERRCODE = '${SALE_STATE_SQLSTATE}', CONSTRAINT = '${SALE_STATE_CONSTRAINT}';
      END IF;
      IF EXISTS (SELECT 1 FROM sale_payments
                  WHERE tenant_id = OLD.tenant_id AND sale_id = OLD.id AND refunded_at IS NULL) THEN
        RAISE EXCEPTION 'Estorne o recebimento antes de cancelar a venda.'
          USING ERRCODE = '${SALE_ACTIVE_PAYMENT_SQLSTATE}', CONSTRAINT = '${SALE_ACTIVE_PAYMENT_CONSTRAINT}';
      END IF;
      RETURN NEW;
    END $$
  `);

  // Consistência entre tabelas, conferida no commit (diferida). PRODUTOS: soma
  // dos itens = total, pelo menos um item, uma baixa por item e, na venda
  // cancelada, um estorno por item. DIGITADA (versão nova): uma linha, soma =
  // total e nenhum movimento de estoque.
  await queryRunner.query(`
    CREATE OR REPLACE FUNCTION sales_consistency() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE
      venda_id varchar(30);
      venda record;
      itens integer;
      soma bigint;
      saidas integer;
      estornos integer;
    BEGIN
      IF TG_TABLE_NAME = 'sales' THEN
        venda_id := NEW.id;
      ELSE
        venda_id := NEW.sale_id;
      END IF;
      SELECT status, total_cents${nova ? ', kind' : ''} INTO venda FROM sales WHERE tenant_id = NEW.tenant_id AND id = venda_id;
      IF NOT FOUND THEN
        RETURN NULL;
      END IF;
      SELECT count(*)::int, COALESCE(sum(line_total_cents), 0) INTO itens, soma
        FROM sale_items WHERE tenant_id = NEW.tenant_id AND sale_id = venda_id;
      SELECT count(*) FILTER (WHERE kind = 'SAIDA_VENDA')::int, count(*) FILTER (WHERE kind = 'ESTORNO')::int
        INTO saidas, estornos
        FROM stock_movements WHERE tenant_id = NEW.tenant_id AND sale_id = venda_id;
      ${
        nova
          ? `IF venda.kind = 'DIGITADA' THEN
        IF itens <> 1 OR soma <> venda.total_cents OR saidas <> 0 OR estornos <> 0 THEN
          RAISE EXCEPTION 'Venda digitada inconsistente: itens %, soma %, total %, baixas %, estornos %.',
            itens, soma, venda.total_cents, saidas, estornos
            USING ERRCODE = '${SALE_CONSISTENCY_SQLSTATE}', CONSTRAINT = '${SALE_CONSISTENCY_CONSTRAINT}';
        END IF;
        RETURN NULL;
      END IF;`
          : ''
      }
      IF itens < 1 OR soma <> venda.total_cents OR saidas <> itens
         OR (venda.status = 'ATIVA' AND estornos <> 0)
         OR (venda.status = 'CANCELADA' AND estornos <> itens) THEN
        RAISE EXCEPTION 'Venda inconsistente: itens %, soma %, total %, baixas %, estornos %, situação %.',
          itens, soma, venda.total_cents, saidas, estornos, venda.status
          USING ERRCODE = '${SALE_CONSISTENCY_SQLSTATE}', CONSTRAINT = '${SALE_CONSISTENCY_CONSTRAINT}';
      END IF;
      RETURN NULL;
    END $$
  `);
}
