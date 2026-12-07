// Pedidos de "Guardar em espera" (docs/plans/pdv-balcao.md, seções 3.4 e 6).
//
// A espera é apagada quando vira venda ou é descartada, e a chave do pedido
// que a criou ia junto: um reenvio atrasado (resposta perdida) não era
// reconhecido e criava outra espera. `sale_draft_requests` guarda o pedido por
// conta própria: uma linha por espera criada, com a chave, a impressão do
// conteúdo, o número e, depois de encerrada, o que houve com ela (`outcome`).
//
// - A chave primária (vínculo e chave) é a garantia final: o mesmo pedido nunca
//   cria duas esperas, nem depois de a primeira ser apagada.
// - Sem cliente, produto, preço ou valor: só o necessário para reconhecer o
//   pedido. A linha sai com o vínculo (`ON DELETE CASCADE`), para o histórico
//   de pedidos nunca impedir a remoção de um acesso.
// - As esperas já guardadas ganham a linha aqui. As encerradas antes desta
//   migration não têm mais a chave: para elas nada muda.
//
// Compatibilidade: só acréscimo. Uma API anterior não lê nem grava a tabela e
// continua com o comportamento de antes; a espera que ela criar ganha a linha
// quando esta versão a encerrar. A tabela não acrescenta condição de retorno.
import type { MigrationInterface, QueryRunner } from 'typeorm';
import { SALE_KINDS } from './1795305600000-TypedSale.js';

export const SALE_DRAFT_OUTCOMES = ['CONCLUIDA', 'DESCARTADA'] as const;
export type SaleDraftOutcome = (typeof SALE_DRAFT_OUTCOMES)[number];
export const SALE_DRAFT_REQUEST_KEY_CONSTRAINT = 'pk_sale_draft_requests';

const lista = (valores: readonly string[]) => valores.map((v) => `'${v}'`).join(', ');

export class SaleDraftRequests1795651200000 implements MigrationInterface {
  name = 'SaleDraftRequests1795651200000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE sale_draft_requests (
        created_by_membership_id varchar(30) NOT NULL,
        request_key varchar(80) NOT NULL,
        tenant_id varchar(30) NOT NULL,
        request_fingerprint char(64) NOT NULL,
        draft_id varchar(30) NOT NULL,
        number integer NOT NULL,
        kind varchar(10) NOT NULL,
        outcome varchar(10) NULL,
        closed_at timestamptz(3) NULL,
        CONSTRAINT ${SALE_DRAFT_REQUEST_KEY_CONSTRAINT} PRIMARY KEY (created_by_membership_id, request_key),
        CONSTRAINT uq_sale_draft_requests_draft UNIQUE (tenant_id, draft_id),
        CONSTRAINT fk_sale_draft_requests_created_by FOREIGN KEY (tenant_id, created_by_membership_id)
          REFERENCES memberships (tenant_id, id) ON DELETE CASCADE,
        CONSTRAINT ck_sale_draft_requests_kind CHECK (kind IN (${lista(SALE_KINDS)})),
        CONSTRAINT ck_sale_draft_requests_outcome CHECK (outcome IS NULL OR outcome IN (${lista(SALE_DRAFT_OUTCOMES)})),
        CONSTRAINT ck_sale_draft_requests_closed CHECK ((outcome IS NULL) = (closed_at IS NULL))
      )
    `);
    await queryRunner.query(`
      INSERT INTO sale_draft_requests (created_by_membership_id, request_key, tenant_id, request_fingerprint, draft_id, number, kind)
      SELECT created_by_membership_id, request_key, tenant_id, request_fingerprint, id, number, kind FROM sale_drafts
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE sale_draft_requests`);
  }
}
