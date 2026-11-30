// Guarda da etapa 2 das permissões individuais (docs/plans/permissoes-individuais.md,
// seções 5.1 e 10): a estrutura existe no banco, mas nada a usa ainda.
//
// - Nenhum código de produção lê ou grava `memberships.access_model` nem
//   `memberships.job_title`: todos continuam no modelo LEGADO, ninguém passa
//   para INDIVIDUAL e a seleção do modelo não existe em rota nenhuma.
// - Nenhum código de produção usa `APPROVAL` nem os dez valores novos de
//   `permission`: nada é concedido, restringido ou autorizado por eles.
//
// As etapas 3 e 4 tiram desta lista o que passarem a usar, junto com a
// avaliação completa do modelo INDIVIDUAL e a autorização pontual.
import { globSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PERMISSION_MODEL_PERMISSIONS } from '../migrations/1794700800000-PermissionModelEnumValues.js';

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
/** Os únicos lugares que podem nomear a estrutura nova nesta etapa. */
const PERMITIDOS = new Set([
  'migrations/1794700800000-PermissionModelEnumValues.ts',
  'migrations/1794787200000-PermissionAccessModel.ts',
  'entities/enums/permission.enum.ts',
  'entities/enums/permission-mode.enum.ts',
]);

function fontesDeProducao(): { arquivo: string; texto: string }[] {
  return globSync(path.join(SRC, '**/*.ts'))
    .map((f) => path.relative(SRC, f).split(path.sep).join('/'))
    .filter((f) => !f.endsWith('.spec.ts') && !f.includes('/testing/') && !PERMITIDOS.has(f))
    .map((arquivo) => ({ arquivo, texto: readFileSync(path.join(SRC, arquivo), 'utf8') }));
}

describe('estrutura das permissões individuais ainda sem uso', () => {
  const fontes = fontesDeProducao();

  it('acha os fontes de produção (a guarda não passa por estar vazia)', () => {
    expect(fontes.length).toBeGreaterThan(100);
    expect(fontes.some((f) => f.arquivo === 'common/tenant-authorization.ts')).toBe(true);
  });

  it('ninguém lê nem grava access_model ou job_title', () => {
    const usos = fontes.filter((f) => /access_model|accessModel|job_title|jobTitle/.test(f.texto)).map((f) => f.arquivo);
    expect(usos).toEqual([]);
  });

  it("ninguém usa o modo APPROVAL nem o valor 'INDIVIDUAL'", () => {
    const usos = fontes.filter((f) => /\bAPPROVAL\b|'INDIVIDUAL'|"INDIVIDUAL"/.test(f.texto)).map((f) => f.arquivo);
    expect(usos).toEqual([]);
  });

  it('ninguém usa os dez valores novos de permission', () => {
    const padrao = new RegExp(`\\b(${PERMISSION_MODEL_PERMISSIONS.join('|')})\\b`);
    const usos = fontes.filter((f) => padrao.test(f.texto)).map((f) => f.arquivo);
    expect(usos).toEqual([]);
  });
});
