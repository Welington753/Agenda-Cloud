// Cadastro rápido de cliente no Balcão (docs/plans/pdv-balcao.md, seção 3.5):
// o cliente pode ser cadastrado só com o nome. Só acréscimos e afrouxamentos:
//
// 1. `consumers.whatsapp` e `consumers.whatsapp_normalized` deixam de ser
//    obrigatórios, sempre juntos (`ck_consumers_phone_pair`). Sem telefone,
//    `phone_match_key` é NULL (a função é STRICT) e o cadastro nunca agrupa
//    por telefone; a agenda continua exigindo telefone para agendar.
// 2. `consumers.tax_document`: CPF (11 dígitos) ou CNPJ (14 posições, as 12
//    primeiras de 0-9 ou A-Z, o CNPJ alfanumérico), opcional, normalizado sem
//    pontuação. O CHECK confere o formato; os dígitos verificadores são
//    conferidos pela API (consumers/consumer-tax-document.ts).
// 3. `uq_consumers_tenant_tax_document_active`: o mesmo documento não tem dois
//    cadastros ATIVOS no estabelecimento (a lápide da unificação fica fora).
//    A API confere antes, sob trava, e responde 409 `DOCUMENTO_EM_USO`; o
//    índice é a garantia final.
//
// Ordem de publicação: migration, API, web. A API anterior continua
// funcionando sobre este schema (sempre grava telefone e não conhece o
// documento). Depois que a API nova gravar cliente sem telefone, voltar à
// API anterior deixa esses cadastros com telefone nulo para ela: o retorno é
// só para frente.
import type { MigrationInterface, QueryRunner } from 'typeorm';

export const TAX_DOCUMENT_UNIQUE_INDEX = 'uq_consumers_tenant_tax_document_active';

export class ConsumerOptionalContact1795132800000 implements MigrationInterface {
  name = 'ConsumerOptionalContact1795132800000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE consumers
        ALTER COLUMN whatsapp DROP NOT NULL,
        ALTER COLUMN whatsapp_normalized DROP NOT NULL,
        ADD COLUMN tax_document varchar(14) NULL,
        ADD CONSTRAINT ck_consumers_phone_pair CHECK ((whatsapp IS NULL) = (whatsapp_normalized IS NULL)),
        ADD CONSTRAINT ck_consumers_tax_document CHECK (tax_document ~ '^([0-9]{11}|[0-9A-Z]{12}[0-9]{2})$')
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX ${TAX_DOCUMENT_UNIQUE_INDEX} ON consumers (tenant_id, tax_document)
        WHERE tax_document IS NOT NULL AND merged_into_consumer_id IS NULL
    `);
  }

  /** Só para ensaio. Recusa voltar com cliente sem telefone (seria preciso
   * inventar um telefone) ou com documento gravado (seria apagado). */
  public async down(queryRunner: QueryRunner): Promise<void> {
    const [linha] = (await queryRunner.query(`
      SELECT count(*) FILTER (WHERE whatsapp IS NULL)::int AS sem_telefone,
             count(*) FILTER (WHERE tax_document IS NOT NULL)::int AS com_documento
        FROM consumers
    `)) as { sem_telefone: number; com_documento: number }[];
    if (linha.sem_telefone > 0 || linha.com_documento > 0) {
      throw new Error('ConsumerOptionalContact: já há cliente sem telefone ou com CPF/CNPJ; o retorno é só para frente.');
    }
    await queryRunner.query(`DROP INDEX ${TAX_DOCUMENT_UNIQUE_INDEX}`);
    await queryRunner.query(`
      ALTER TABLE consumers
        DROP CONSTRAINT ck_consumers_tax_document,
        DROP CONSTRAINT ck_consumers_phone_pair,
        DROP COLUMN tax_document,
        ALTER COLUMN whatsapp_normalized SET NOT NULL,
        ALTER COLUMN whatsapp SET NOT NULL
    `);
  }
}
