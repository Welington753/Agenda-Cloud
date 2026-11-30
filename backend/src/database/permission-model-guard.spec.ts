// Guarda das permissões individuais (docs/plans/permissoes-individuais.md,
// seções 5.1 e 10) durante a etapa 3: a API já AVALIA o modelo INDIVIDUAL,
// mas nada ainda COLOCA um vínculo nele.
//
// - Ninguém grava `memberships.access_model`: a coluna só tem o padrão
//   LEGADO da migration 30 e a entidade não a escreve. A conversão (rota,
//   tela, auditoria) é de um bloco seguinte; até lá, nenhum vínculo real
//   passa para INDIVIDUAL.
// - Quem lê `access_model` é uma lista fechada: leitor novo entra aqui com
//   revisão, para não nascer avaliação por papel que ignore o modelo.
// - Nenhuma rota recebe nem devolve o modelo (controllers e DTOs).
// - `job_title` (cargo) continua sem uso: cargo nunca concede acesso.
// - `APPROVAL` e os quatro `*_AUTORIZAR` continuam sem uso: a autorização
//   pontual é da etapa 4 e, até lá, `APPROVAL` vale como não concedida.
// - `legacySubject` (papel sem modelo) não serve para decidir acesso de um
//   vínculo real: só a tabela de referência do portal o usa.
import { globSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getMetadataArgsStorage } from 'typeorm';
import { describe, expect, it } from 'vitest';
import { Membership } from '../entities/membership.entity.js';

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIGRATIONS = new Set([
  'migrations/1794700800000-PermissionModelEnumValues.ts',
  'migrations/1794787200000-PermissionAccessModel.ts',
]);
/** Quem pode nomear o modelo de acesso (ler, nunca gravar). */
const LEITORES_DO_MODELO = [
  'accounts/accounts-directory.service.ts',
  'auth/session-areas.ts',
  'common/access-evaluation.ts',
  'common/tenant-authorization.ts',
  'entities/membership.entity.ts',
  'push/booking-alerts.repository.ts',
  'push/push-dispatcher.ts',
  'team/my-agenda.service.ts',
  'team/team.service.ts',
];
const AUTORIZAR = [
  'VENDAS_ALTERAR_PRECO_AUTORIZAR',
  'VENDAS_CANCELAR_AUTORIZAR',
  'VENDAS_ESTORNAR_RECEBIMENTO_AUTORIZAR',
  'RECEBIMENTOS_ESTORNAR_AUTORIZAR',
];

function fontesDeProducao(): { arquivo: string; texto: string }[] {
  return globSync(path.join(SRC, '**/*.ts'))
    .map((f) => path.relative(SRC, f).split(path.sep).join('/'))
    .filter((f) => !f.endsWith('.spec.ts') && !f.includes('/testing/') && !MIGRATIONS.has(f))
    .map((arquivo) => ({ arquivo, texto: readFileSync(path.join(SRC, arquivo), 'utf8') }));
}

const usam = (fontes: { arquivo: string; texto: string }[], padrao: RegExp) =>
  fontes.filter((f) => padrao.test(f.texto)).map((f) => f.arquivo);

describe('permissões individuais: avaliação sem conversão', () => {
  const fontes = fontesDeProducao();

  it('acha os fontes de produção (a guarda não passa por estar vazia)', () => {
    expect(fontes.length).toBeGreaterThan(100);
    expect(fontes.some((f) => f.arquivo === 'common/tenant-authorization.ts')).toBe(true);
  });

  it('ninguém grava access_model', () => {
    expect(usam(fontes, /access_model\s*=|SET\s[^;`]*\baccess_model\b|INSERT\s+INTO\s+memberships[^;`]*\baccess_model\b/i)).toEqual([]);
    expect(usam(fontes, /\baccessModel\s*=(?!=)/).filter((f) => f !== 'entities/membership.entity.ts')).toEqual([]);
  });

  it('a entidade lê access_model sem nunca inserir nem atualizar', () => {
    const coluna = getMetadataArgsStorage().columns.find(
      (c) => c.target === Membership && c.propertyName === 'accessModel',
    );
    expect(coluna?.options).toMatchObject({ insert: false, update: false });
  });

  it('só os leitores registrados nomeiam o modelo de acesso', () => {
    expect(usam(fontes, /access_model|accessModel/).sort()).toEqual(LEITORES_DO_MODELO);
  });

  it('nenhuma rota recebe nem devolve o modelo de acesso', () => {
    const rotas = fontes.filter((f) => /\.(controller|dto)\.ts$/.test(f.arquivo));
    expect(rotas.length).toBeGreaterThan(10);
    expect(usam(rotas, /access_?model|accessModel|INDIVIDUAL/i)).toEqual([]);
  });

  it('ninguém usa job_title (cargo não concede acesso)', () => {
    expect(usam(fontes, /job_title|jobTitle/)).toEqual([]);
  });

  it('ninguém usa APPROVAL nem os *_AUTORIZAR (autorização pontual é da etapa 4)', () => {
    expect(usam(fontes, /PermissionMode\.APPROVAL|'APPROVAL'|"APPROVAL"/).filter((f) => f !== 'entities/enums/permission-mode.enum.ts')).toEqual([]);
    const autorizar = new RegExp(`(Permission\\.|['"])(${AUTORIZAR.join('|')})\\b`);
    expect(usam(fontes, autorizar).filter((f) => f !== 'entities/enums/permission.enum.ts')).toEqual([]);
  });

  it('legacySubject só na tabela de referência do portal', () => {
    expect(usam(fontes, /\blegacySubject\(/).filter((f) => f !== 'common/access-evaluation.ts')).toEqual([
      'accounts/accounts-directory.service.ts',
    ]);
  });
});
