// Venda em espera, parte 1 de 2 (docs/plans/pdv-balcao.md, seções 3.4 e 6):
// só os valores novos dos enums que a parte 2 (`SaleDrafts1795478400000`) e a
// API da espera usam.
//
// Separada pelo mesmo motivo das migrations 27, 29, 32 e 35: o PostgreSQL só
// deixa usar um valor novo de enum depois que a transação que o criou foi
// confirmada (55P04). Esta roda e é confirmada sozinha.
//
// 1. `permission` ganha `VENDAS_ESPERA_OUTRAS` (ver e retomar a espera de
//    outra pessoa). Não entra em nenhuma lista de concessão do modelo LEGADO:
//    lá, só o dono vê as esperas de todos. No INDIVIDUAL, só por concessão
//    explícita na matriz, com a dependência técnica em `VENDAS_REGISTRAR`.
// 2. `audit_action` ganha `SALE_DRAFT_DISCARDED` (quem descartou a espera de
//    quem).
//
// Nenhuma linha é gravada aqui e a API anterior nunca grava esses valores.
// `ADD VALUE` não pode ser desfeito no PostgreSQL: o `down` deixa os valores.
import type { MigrationInterface, QueryRunner } from 'typeorm';

export const SALE_DRAFT_PERMISSIONS = ['VENDAS_ESPERA_OUTRAS'] as const;
export const SALE_DRAFT_AUDIT_ACTIONS = ['SALE_DRAFT_DISCARDED'] as const;

export class SaleDraftEnumValues1795392000000 implements MigrationInterface {
  name = 'SaleDraftEnumValues1795392000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const permission of SALE_DRAFT_PERMISSIONS) {
      await queryRunner.query(`ALTER TYPE permission ADD VALUE IF NOT EXISTS '${permission}'`);
    }
    for (const action of SALE_DRAFT_AUDIT_ACTIONS) {
      await queryRunner.query(`ALTER TYPE audit_action ADD VALUE IF NOT EXISTS '${action}'`);
    }
  }

  public async down(): Promise<void> {
    // Nada a desfazer: os valores dos enums ficam (ver o cabeçalho).
  }
}
