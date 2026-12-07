// "Disponível no PDV" (docs/plans/pdv-balcao.md, seção 3.2): retirar um
// produto do Balcão sem arquivá-lo no Estoque.
//
// `stock_products.pdv_available boolean NOT NULL DEFAULT true`: nenhum produto
// some do Balcão na migração, e o produto novo nasce disponível. Só acréscimo;
// nenhuma linha, venda ou movimentação muda.
//
// A marcação só fecha o Balcão (catálogo, busca, categorias, contagens e nova
// confirmação). O produto continua no Estoque, nas movimentações e nas
// conferências, e o preço de venda maior que zero continua exigido à parte.
//
// Compatibilidade: a API anterior não conhece a coluna e grava o padrão
// (disponível). Ela NÃO respeita a marcação: voltaria a mostrar e vender um
// produto retirado. Retorno ao par anterior só com zero produtos com
// `pdv_available = false` (seção 6). O `down` só serve a bancos descartáveis e
// recusa nesse caso; no piloto nunca se usa `down`.
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class ProductPdvAvailability1795564800000 implements MigrationInterface {
  name = 'ProductPdvAvailability1795564800000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE stock_products ADD COLUMN pdv_available boolean NOT NULL DEFAULT true`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const [uso] = (await queryRunner.query(`SELECT count(*)::int AS retirados FROM stock_products WHERE NOT pdv_available`)) as { retirados: number }[];
    if (Number(uso.retirados) > 0) {
      throw new Error('ProductPdvAvailability: já há produto retirado do PDV; o retorno é só para frente.');
    }
    await queryRunner.query(`ALTER TABLE stock_products DROP COLUMN pdv_available`);
  }
}
