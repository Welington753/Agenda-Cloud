// Permissões individuais, etapa 2, parte 1 de 2 (docs/plans/permissoes-individuais.md,
// seção 5.1): só os valores novos dos enums que as etapas 3 e 4 vão usar.
//
// Por que separado: o PostgreSQL só deixa USAR um valor novo de enum depois
// que a transação que o criou foi confirmada (erro 55P04). A parte 2
// (`PermissionAccessModel1794787200000`) não usa estes valores, mas o padrão
// das migrations de enum é o mesmo de estoque e vendas: esta roda e é
// confirmada sozinha (`migrationsTransactionMode: 'each'` no CLI; no piloto,
// `aplicarSomenteAPendente` aplica uma pendente por execução).
//
// 1. `permission` ganha:
//    - os quatro códigos de estoque que substituem `ESTOQUE_GERENCIAR` no
//      modelo INDIVIDUAL (seção 5.3);
//    - `VENDAS_RECEBER_OUTRAS` (seção 2.5);
//    - os quatro `*_AUTORIZAR` de vendas e recebimentos (seção 2.4; os de
//      caixa entram com o caixa, etapa 5);
//    - `ATENDIMENTO_PROPRIO_VER`, a própria agenda concedível no modelo
//      INDIVIDUAL (escolha 7).
// 2. `permission_mode` ganha `APPROVAL` ("somente com autorização", seção 2.4).
//
// Nenhum valor é usado aqui, nenhuma linha muda e nada passa a ser concedido:
// as listas de concessão (`MANAGER_PERMISSIONS`, `STAFF_PERMISSIONS`) e de
// restrição do dono (`EFFECTIVE_TENANT_PERMISSIONS`) não incluem estes
// valores, e as políticas só leem `GRANTED` e `DENIED`. A API anterior nunca
// os grava; se lesse uma linha `APPROVAL`, trataria como não concedida, que é
// o lado seguro. `ADD VALUE` não pode ser desfeito no PostgreSQL: o `down`
// deixa os valores.
import type { MigrationInterface, QueryRunner } from 'typeorm';

export const PERMISSION_MODEL_PERMISSIONS = [
  'ESTOQUE_PRODUTOS',
  'ESTOQUE_MOVIMENTAR',
  'ESTOQUE_ESTORNAR',
  'ESTOQUE_CONFERIR',
  'VENDAS_RECEBER_OUTRAS',
  'VENDAS_ALTERAR_PRECO_AUTORIZAR',
  'VENDAS_CANCELAR_AUTORIZAR',
  'VENDAS_ESTORNAR_RECEBIMENTO_AUTORIZAR',
  'RECEBIMENTOS_ESTORNAR_AUTORIZAR',
  'ATENDIMENTO_PROPRIO_VER',
] as const;
export const APPROVAL_PERMISSION_MODE = 'APPROVAL';

export class PermissionModelEnumValues1794700800000 implements MigrationInterface {
  name = 'PermissionModelEnumValues1794700800000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const permission of PERMISSION_MODEL_PERMISSIONS) {
      await queryRunner.query(`ALTER TYPE permission ADD VALUE IF NOT EXISTS '${permission}'`);
    }
    await queryRunner.query(`ALTER TYPE permission_mode ADD VALUE IF NOT EXISTS '${APPROVAL_PERMISSION_MODE}'`);
  }

  public async down(): Promise<void> {
    // Nada a desfazer: os valores dos enums ficam (ver o cabeçalho).
  }
}
