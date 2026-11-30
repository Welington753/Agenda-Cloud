// A parte 2 da etapa 2 das permissões individuais só acrescenta duas colunas
// em `memberships`, sem reescrever nenhuma linha (QueryRunner falso; contra
// PostgreSQL real: test/permission-model-migrations.db-e2e-spec.ts).
import { describe, expect, it, vi } from 'vitest';
import type { QueryRunner } from 'typeorm';
import {
  JOB_TITLE_MAX_LENGTH,
  MEMBERSHIP_ACCESS_MODELS,
  PermissionAccessModel1794787200000,
} from './1794787200000-PermissionAccessModel.js';

function criarQueryRunnerFalso() {
  return { query: vi.fn().mockResolvedValue(undefined) } as unknown as QueryRunner & { query: ReturnType<typeof vi.fn> };
}
const sqlsDe = (qr: ReturnType<typeof criarQueryRunnerFalso>) =>
  qr.query.mock.calls.map((c) => String(c[0]).replace(/\s+/g, ' ').trim());

describe('PermissionAccessModel1794787200000', () => {
  it('up(): access_model LEGADO por padrão, job_title opcional até 40, e os dois CHECKs', async () => {
    const qr = criarQueryRunnerFalso();
    await new PermissionAccessModel1794787200000().up(qr);
    expect(sqlsDe(qr)).toEqual([
      `ALTER TABLE memberships ADD COLUMN access_model varchar(20) NOT NULL DEFAULT 'LEGADO', ADD COLUMN job_title varchar(40) NULL`,
      `ALTER TABLE memberships ADD CONSTRAINT ck_memberships_access_model CHECK (access_model IN ('LEGADO', 'INDIVIDUAL'))`,
      `ALTER TABLE memberships ADD CONSTRAINT ck_memberships_job_title CHECK (job_title IS NULL OR btrim(job_title) <> '')`,
    ]);
    expect([...MEMBERSHIP_ACCESS_MODELS]).toEqual(['LEGADO', 'INDIVIDUAL']);
    expect(JOB_TITLE_MAX_LENGTH).toBe(40);
  });

  it('up() não grava, apaga nem atualiza linha nenhuma, e não toca nos ajustes de permissão', async () => {
    const qr = criarQueryRunnerFalso();
    await new PermissionAccessModel1794787200000().up(qr);
    for (const sql of sqlsDe(qr)) {
      expect(sql).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b/i);
      expect(sql).not.toMatch(/membership_permission_overrides|permissions_confirmed_at|\brole\b/);
    }
  });

  it('down() apaga só o que a up criou', async () => {
    const qr = criarQueryRunnerFalso();
    await new PermissionAccessModel1794787200000().down(qr);
    expect(sqlsDe(qr)).toEqual([
      'ALTER TABLE memberships DROP CONSTRAINT ck_memberships_job_title, DROP CONSTRAINT ck_memberships_access_model, DROP COLUMN job_title, DROP COLUMN access_model',
    ]);
  });
});
