// Venda digitada, parte 1 de 2 (docs/plans/pdv-balcao.md, seções 3.3 e 6):
// só o valor novo do enum `permission` que a parte 2 (`TypedSale1795305600000`)
// e a API da venda digitada usam.
//
// Separada pelo mesmo motivo das migrations 27, 29 e 32: o PostgreSQL só deixa
// usar um valor novo de enum depois que a transação que o criou foi
// confirmada (55P04). Esta roda e é confirmada sozinha.
//
// `VENDAS_DIGITAR` não entra em nenhuma lista de concessão do modelo LEGADO:
// lá, só o dono a tem (salvo `DENIED`). No INDIVIDUAL, só por concessão
// explícita na matriz, com a dependência técnica em `VENDAS_REGISTRAR`.
// Nenhuma linha é gravada aqui e a API anterior nunca grava o valor.
//
// `VENDAS_ESPERA_OUTRAS` (venda em espera, seção 3.4) fica para a migration da
// etapa da espera: nada nesta entrega a usa.
//
// `ADD VALUE` não pode ser desfeito no PostgreSQL: o `down` deixa o valor.
import type { MigrationInterface, QueryRunner } from 'typeorm';

export const TYPED_SALE_PERMISSIONS = ['VENDAS_DIGITAR'] as const;

export class TypedSaleEnumValues1795219200000 implements MigrationInterface {
  name = 'TypedSaleEnumValues1795219200000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const permission of TYPED_SALE_PERMISSIONS) {
      await queryRunner.query(`ALTER TYPE permission ADD VALUE IF NOT EXISTS '${permission}'`);
    }
  }

  public async down(): Promise<void> {
    // Nada a desfazer: o valor do enum fica (ver o cabeçalho).
  }
}
