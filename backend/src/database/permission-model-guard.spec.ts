// Guarda das permissões individuais (docs/plans/permissoes-individuais.md,
// seções 5.1 e 10) durante a etapa 3.
//
// - Só "Equipe e acessos" do dono grava `memberships.access_model` e
//   `memberships.job_title` (team/individual-access.service.ts: criação,
//   edição e conversão confirmada, com auditoria). A outra escrita do modelo
//   é a ativação do controle de caixa pelo dono (cash/cash-activation.service.ts,
//   seção 4.1): as pessoas LEGADO da lista passam a INDIVIDUAL com o conjunto
//   conferido, sem tocar o cargo. A entidade não escreve a coluna, e nenhuma
//   migration converte vínculo.
// - Quem lê `access_model` é uma lista fechada: leitor novo entra aqui com
//   revisão, para não nascer avaliação por papel que ignore o modelo.
// - Só as rotas de Equipe (controller e DTO) falam do modelo individual; o
//   corpo nunca escolhe o modelo nem o papel.
// - `job_title` (cargo) só é lido e gravado por Equipe: nenhuma política, a
//   sessão nem a autorização o leem, porque cargo nunca concede acesso.
// - `APPROVAL` e os quatro `*_AUTORIZAR` (etapa 4, autorização pontual) só
//   aparecem na regra dos três níveis (common/approval-access.ts), na
//   confirmação do dono e na tela individual de Equipe, a única que os grava.
//   As rotas das operações só recebem a autorização no corpo.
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
  'migrations/1794960000000-CashEnumValues.ts',
]);
/** Quem pode nomear o modelo de acesso. */
const LEITORES_DO_MODELO = [
  'accounts/accounts-directory.service.ts',
  // Autorização pontual (etapa 4): quem autoriza é avaliado pelo modelo dele.
  'approvals/approval-verification.ts',
  'approvals/approvals.service.ts',
  // A sessão devolve o modelo só para o rótulo da tela (quem tem permissões
  // individuais não aparece como "Gerente"); nenhuma regra decide por ele.
  'auth/auth.service.ts',
  'auth/session-areas.ts',
  'auth/session-context.ts',
  // Caixa (etapa 5): a política só vale no INDIVIDUAL e no dono; a ativação
  // converte as pessoas LEGADO da lista.
  'cash/cash-access.ts',
  'cash/cash-activation.service.ts',
  'common/access-evaluation.ts',
  'common/approval-access.ts',
  'common/tenant-authorization.ts',
  'entities/membership.entity.ts',
  'push/booking-alerts.repository.ts',
  'push/push-dispatcher.ts',
  'team/individual-access.service.ts',
  'team/individual-team-access.ts',
  'team/my-agenda.service.ts',
  'team/staff-membership.ts',
  'team/team.service.ts',
];
/** A única escrita do cargo e a escrita do modelo pela Equipe. */
const ESCRITA_DO_MODELO = 'team/individual-access.service.ts';
/** A ativação do controle de caixa também passa a INDIVIDUAL quem recebe. */
const ESCRITA_DO_MODELO_NA_ATIVACAO = 'cash/cash-activation.service.ts';
/** Quem pode nomear o cargo: só Equipe. */
const LEITORES_DO_CARGO = [
  ESCRITA_DO_MODELO,
  'team/individual-team-access.ts',
  'team/staff-membership.ts',
  'team/team.dto.ts',
  'team/team.service.ts',
];
/** As rotas que falam do modelo individual. */
const ROTAS_DO_MODELO = ['team/team.controller.ts', 'team/team.dto.ts'];
/** Quem nomeia `APPROVAL` (etapa 4). */
const USAM_APPROVAL = [
  'common/approval-access.ts',
  // Sem a confirmação do dono, `APPROVAL` cai junto com os `GRANTED`.
  'common/tenant-authorization.ts',
  'team/individual-access.service.ts',
  'team/individual-team-access.ts',
];
/** Quem nomeia os `*_AUTORIZAR` (etapa 4). */
const USAM_AUTORIZAR = ['common/approval-access.ts'];
const AUTORIZAR = [
  'VENDAS_ALTERAR_PRECO_AUTORIZAR',
  'VENDAS_CANCELAR_AUTORIZAR',
  'VENDAS_ESTORNAR_RECEBIMENTO_AUTORIZAR',
  'RECEBIMENTOS_ESTORNAR_AUTORIZAR',
  'CAIXA_SANGRIA_AUTORIZAR',
];

function fontesDeProducao(): { arquivo: string; texto: string }[] {
  return globSync(path.join(SRC, '**/*.ts'))
    .map((f) => path.relative(SRC, f).split(path.sep).join('/'))
    .filter((f) => !f.endsWith('.spec.ts') && !f.includes('/testing/') && !MIGRATIONS.has(f))
    .map((arquivo) => ({ arquivo, texto: readFileSync(path.join(SRC, arquivo), 'utf8') }));
}

const usam = (fontes: { arquivo: string; texto: string }[], padrao: RegExp) =>
  fontes.filter((f) => padrao.test(f.texto)).map((f) => f.arquivo);

describe('permissões individuais: escrita só por Equipe, avaliação pelo modelo', () => {
  const fontes = fontesDeProducao();

  it('acha os fontes de produção (a guarda não passa por estar vazia)', () => {
    expect(fontes.length).toBeGreaterThan(100);
    expect(fontes.some((f) => f.arquivo === 'common/tenant-authorization.ts')).toBe(true);
  });

  it('só Equipe do dono grava job_title; access_model, Equipe e a ativação do caixa', () => {
    const gravaModelo = /access_model\s*=(?!=)|SET\s[^;`]*\baccess_model\b|INSERT\s+INTO\s+memberships[^;`]*\baccess_model\b/i;
    const gravaCargo = /job_title\s*=(?!=)|SET\s[^;`]*\bjob_title\b|INSERT\s+INTO\s+memberships[^;`]*\bjob_title\b/i;
    expect(usam(fontes, gravaModelo).sort()).toEqual([ESCRITA_DO_MODELO_NA_ATIVACAO, ESCRITA_DO_MODELO].sort());
    expect(usam(fontes, gravaCargo)).toEqual([ESCRITA_DO_MODELO]);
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

  it('só as rotas de Equipe falam do modelo individual, e nenhum corpo escolhe modelo ou papel', () => {
    const rotas = fontes.filter((f) => /\.(controller|dto)\.ts$/.test(f.arquivo));
    expect(rotas.length).toBeGreaterThan(10);
    expect(usam(rotas, /access_?model|accessModel|INDIVIDUAL/i)).toEqual(ROTAS_DO_MODELO);
    expect(usam(rotas, /access_?model|accessModel/i)).toEqual([]);
  });

  it('só Equipe nomeia o cargo: política, sessão e autorização nunca o leem', () => {
    expect(usam(fontes, /job_title|jobTitle/).sort()).toEqual(LEITORES_DO_CARGO);
  });

  it('APPROVAL e os *_AUTORIZAR só na regra dos três níveis, na confirmação e em Equipe', () => {
    const approval = usam(fontes, /PermissionMode\.APPROVAL|'APPROVAL'|"APPROVAL"/).filter((f) => f !== 'entities/enums/permission-mode.enum.ts');
    expect(approval.sort()).toEqual(USAM_APPROVAL);
    const autorizar = new RegExp(`(Permission\\.|['"])(${AUTORIZAR.join('|')})\\b`);
    expect(usam(fontes, autorizar).filter((f) => f !== 'entities/enums/permission.enum.ts').sort()).toEqual(USAM_AUTORIZAR);
  });

  it('legacySubject só na tabela de referência do portal', () => {
    expect(usam(fontes, /\blegacySubject\(/).filter((f) => f !== 'common/access-evaluation.ts')).toEqual([
      'accounts/accounts-directory.service.ts',
    ]);
  });
});
