// Permissões individuais, etapa 2, parte 2 de 2 (docs/plans/permissoes-individuais.md,
// seções 2.1 e 5.1): o marcador do modelo de acesso e o cargo, em cada vínculo.
//
// 1. `memberships.access_model` (`LEGADO` | `INDIVIDUAL`), varchar com CHECK,
//    como `memberships.status`. Todas as linhas existentes ficam `LEGADO`
//    pelo DEFAULT, e linhas novas também, enquanto ninguém gravar outro
//    valor. Nesta etapa nada lê nem grava a coluna: o cálculo de acesso
//    continua o de hoje para todos (seção 5.2). A passagem para `INDIVIDUAL`
//    só existirá na etapa 3, quando o dono salvar a pessoa na tela nova;
//    nunca por migration.
// 2. `memberships.job_title` (cargo): texto livre opcional, até 40
//    caracteres, que não concede nada. Vazio ou só espaços é recusado: sem
//    cargo, a coluna fica NULL.
//
// Nenhuma permissão é gravada, removida ou reescrita; nenhum papel muda.
// A API anterior não conhece as colunas e continua lendo os vínculos como
// hoje (o padrão `LEGADO` é exatamente o que ela calcula).
//
// O `down` só serve a bancos descartáveis (no piloto nunca se usa `down`):
// apaga as duas colunas, que nesta etapa só podem ter o padrão.
import type { MigrationInterface, QueryRunner } from 'typeorm';

export const MEMBERSHIP_ACCESS_MODELS = ['LEGADO', 'INDIVIDUAL'] as const;
export const JOB_TITLE_MAX_LENGTH = 40;

export class PermissionAccessModel1794787200000 implements MigrationInterface {
  name = 'PermissionAccessModel1794787200000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE memberships
        ADD COLUMN access_model varchar(20) NOT NULL DEFAULT 'LEGADO',
        ADD COLUMN job_title varchar(${JOB_TITLE_MAX_LENGTH}) NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE memberships ADD CONSTRAINT ck_memberships_access_model
        CHECK (access_model IN (${MEMBERSHIP_ACCESS_MODELS.map((m) => `'${m}'`).join(', ')}))`,
    );
    await queryRunner.query(
      `ALTER TABLE memberships ADD CONSTRAINT ck_memberships_job_title
        CHECK (job_title IS NULL OR btrim(job_title) <> '')`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE memberships
        DROP CONSTRAINT ck_memberships_job_title,
        DROP CONSTRAINT ck_memberships_access_model,
        DROP COLUMN job_title,
        DROP COLUMN access_model`,
    );
  }
}
