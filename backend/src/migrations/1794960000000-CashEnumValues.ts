// Caixas independentes, etapa 5, parte 1 de 2 (docs/plans/permissoes-individuais.md,
// seções 2.2, 2.4 e 4): só os valores novos dos enums que a parte 2
// (`CashSessions1795046400000`) e a API do caixa usam.
//
// Separada pelo mesmo motivo das migrations 27 e 29: o PostgreSQL só deixa
// usar um valor novo de enum depois que a transação que o criou foi
// confirmada (55P04). Esta roda e é confirmada sozinha.
//
// 1. `permission` ganha as cinco permissões de caixa. Nenhuma lista de
//    concessão de hoje as inclui: no modelo LEGADO elas nunca valem, e no
//    INDIVIDUAL só podem ser gravadas depois que o dono ativar o controle de
//    caixa no estabelecimento (seção 4.1), o que nesta versão continua
//    indisponível por configuração da plataforma.
// 2. `audit_action` ganha as ações do caixa e da ativação.
//
// Nenhum valor é usado aqui e nenhuma linha muda. A API anterior nunca os
// grava. `ADD VALUE` não pode ser desfeito no PostgreSQL: o `down` deixa os
// valores.
import type { MigrationInterface, QueryRunner } from 'typeorm';

export const CASH_PERMISSIONS = ['CAIXA_ABRIR', 'CAIXA_FECHAR', 'CAIXA_ENTRADA', 'CAIXA_SANGRIA', 'CAIXA_SANGRIA_AUTORIZAR'] as const;
export const CASH_AUDIT_ACTIONS = [
  'CASH_SESSION_OPENED',
  'CASH_SESSION_CLOSED',
  'CASH_MOVEMENT_RECORDED',
  'CASH_CONTROL_ENABLED',
  'CASH_CONTROL_DISABLED',
] as const;

export class CashEnumValues1794960000000 implements MigrationInterface {
  name = 'CashEnumValues1794960000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const permission of CASH_PERMISSIONS) {
      await queryRunner.query(`ALTER TYPE permission ADD VALUE IF NOT EXISTS '${permission}'`);
    }
    for (const action of CASH_AUDIT_ACTIONS) {
      await queryRunner.query(`ALTER TYPE audit_action ADD VALUE IF NOT EXISTS '${action}'`);
    }
  }

  public async down(): Promise<void> {
    // Nada a desfazer: os valores dos enums ficam (ver o cabeçalho).
  }
}
