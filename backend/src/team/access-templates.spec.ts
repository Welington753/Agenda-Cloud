// Modelos de acesso: sugestões fechadas pelas dependências, sem nada que a
// tela não ofereça, e o acesso efetivo que cada modelo dá depois de salvo
// (pelas mesmas políticas das rotas). Os esperados vêm da tabela aprovada em
// docs/plans/modelos-de-acesso.md, escritos à mão.
import { describe, expect, it } from 'vitest';
import { ConflictException } from '@nestjs/common';
import { FeatureKey } from '../entities/enums/feature-key.enum.js';
import { EstablishmentRole } from '../entities/enums/establishment-role.enum.js';
import type { PermissionOverrideLike } from '../common/tenant-authorization.js';
import { accessCan, accessCanOwn, accessHasOwnAgenda, effectiveAccess, type AccessSubject } from '../common/access-evaluation.js';
import { APPROVABLE_ACTIONS, AUTHORIZE_PERMISSIONS, actionMode, canAuthorize, type ApprovableAction } from '../common/approval-access.js';
import { REGRAS_DAS_ACOES } from '../approvals/approval-rules.js';
import { canViewDashboard } from '../dashboard/dashboard-access.js';
import { canManageCommissionRules, canViewCommissions } from '../commissions/commission-access.js';
import { canManageStock, canOperateStock, canViewStock } from '../stock/stock-access.js';
import { canReceiveOthersSales, canReceiveSales, canRegisterSales, canTypeSales, canViewAllSales } from '../sales/sales-access.js';
import { canCash } from '../cash/cash-access.js';
import { canRecordPayments } from '../payments/payment-access.js';
import { canManageAppointmentStatus, canViewAppointments } from '../appointments/appointment-access.js';
import { ACCESS_TEMPLATES, accessTemplatesView, type AccessTemplateKey } from './access-templates.js';
import {
  INDIVIDUAL_OFFER,
  NEEDS_PROFESSIONAL,
  OFFER_REQUIRES,
  individualAvailability,
  isCashOffer,
  storedGrantsFor,
  validarConcessoesIndividuais,
  type OfferedPermission,
} from './individual-team-access.js';

const DONO: AccessSubject = { role: EstablishmentRole.DONO, accessModel: 'LEGADO' };
/** Um vínculo INDIVIDUAL: o papel interno é sempre GERENTE e não decide nada. */
const INDIVIDUAL: AccessSubject = { role: EstablishmentRole.GERENTE, accessModel: 'INDIVIDUAL' };
const TODOS = new Set([FeatureKey.ESTOQUE, FeatureKey.VENDAS, FeatureKey.COMISSOES]);

const modelo = (key: AccessTemplateKey, caixa = true) => accessTemplatesView(caixa).find((m) => m.key === key)!;

/** As linhas que a gravação deixaria para o modelo aplicado sem ajustes. */
function linhasDoModelo(key: AccessTemplateKey, caixa = true): PermissionOverrideLike[] {
  const m = modelo(key, caixa);
  return [
    ...storedGrantsFor(m.granted).map((permission) => ({ permission, mode: 'GRANTED' }) as PermissionOverrideLike),
    ...m.approval.map((permission) => ({ permission, mode: 'APPROVAL' }) as PermissionOverrideLike),
  ];
}

const nivel = (linhas: PermissionOverrideLike[], acao: ApprovableAction) => actionMode(INDIVIDUAL, linhas, acao, REGRAS_DAS_ACOES[acao].executor);
const autoriza = (linhas: PermissionOverrideLike[], acao: ApprovableAction) =>
  canAuthorize(INDIVIDUAL, linhas, acao, REGRAS_DAS_ACOES[acao].autorizador);

describe('modelos de acesso: forma', () => {
  it('três modelos, nesta ordem; Personalizado não é modelo', () => {
    expect(ACCESS_TEMPLATES.map((m) => m.key)).toEqual(['GERENTE', 'PROFISSIONAL', 'RECEPCIONISTA']);
    expect(ACCESS_TEMPLATES.map((m) => m.label)).toEqual(['Gerente', 'Profissional', 'Recepcionista']);
  });

  it('só sugerem o que a tela oferece, sem repetir, e cada ação num nível só', () => {
    for (const m of ACCESS_TEMPLATES) {
      expect(m.granted.every((p) => (INDIVIDUAL_OFFER as readonly string[]).includes(p))).toBe(true);
      expect(new Set(m.granted).size).toBe(m.granted.length);
      expect(m.approval.every((a) => (APPROVABLE_ACTIONS as readonly string[]).includes(a))).toBe(true);
      expect(m.approval.filter((a) => (m.granted as readonly string[]).includes(a))).toEqual([]);
      for (const fora of ['ESTOQUE_GERENCIAR', 'EQUIPE_GERENCIAR', 'CONFIGURACOES_GERENCIAR']) {
        expect(m.granted as readonly string[]).not.toContain(fora);
      }
    }
  });

  it('as permissões de autorizar só aparecem no Gerente, e lá as cinco', () => {
    expect(modelo('GERENTE').granted.filter((p) => (AUTHORIZE_PERMISSIONS as readonly string[]).includes(p))).toEqual([...AUTHORIZE_PERMISSIONS]);
    for (const key of ['PROFISSIONAL', 'RECEPCIONISTA'] as const) {
      expect(modelo(key).granted.filter((p) => (AUTHORIZE_PERMISSIONS as readonly string[]).includes(p))).toEqual([]);
    }
  });

  it('decisões da tabela aprovada', () => {
    const gerente = modelo('GERENTE');
    expect(gerente.granted).toContain('COMISSOES_VISUALIZAR');
    expect(gerente.granted).not.toContain('COMISSOES_GERENCIAR');
    expect(gerente.approval).toEqual([]);
    expect(modelo('PROFISSIONAL').granted).toEqual([
      'ATENDIMENTO_PROPRIO_VER',
      'ATENDIMENTO_PROPRIO_INICIAR',
      'ATENDIMENTO_PROPRIO_CONCLUIR',
      'ATENDIMENTO_PROPRIO_FALTA',
      'COMISSOES_PROPRIAS_VISUALIZAR',
      'VENDAS_REGISTRAR',
    ]);
    expect(modelo('PROFISSIONAL').approval).toEqual(['VENDAS_CANCELAR']);
    const recepcao = modelo('RECEPCIONISTA');
    expect(recepcao.granted.filter((p) => p.startsWith('ESTOQUE_'))).toEqual(['ESTOQUE_VISUALIZAR']);
    expect(recepcao.granted).not.toContain('DASHBOARD_VISUALIZAR');
    expect(recepcao.granted.filter((p) => NEEDS_PROFESSIONAL.includes(p))).toEqual([]);
    expect(recepcao.approval).toEqual(['VENDAS_ALTERAR_PRECO', 'VENDAS_CANCELAR', 'RECEBIMENTOS_ESTORNAR', 'CAIXA_SANGRIA']);
  });
});

describe('modelos de acesso: o servidor aceita cada sugestão como está', () => {
  for (const caixa of [true, false]) {
    for (const comProfissional of [true, false]) {
      it(`caixa ${caixa ? 'ativo' : 'desligado'}, ${comProfissional ? 'com' : 'sem'} profissional ligado`, () => {
        const disponibilidade = individualAvailability(DONO, [], TODOS, caixa);
        for (const m of accessTemplatesView(caixa)) {
          const granted = m.granted.filter((p) => comProfissional || !NEEDS_PROFESSIONAL.includes(p));
          expect(() =>
            validarConcessoesIndividuais(disponibilidade, { withProfessional: comProfissional, cashControl: caixa }, granted, granted, {
              lista: m.approval,
              entram: m.approval,
            }),
          ).not.toThrow();
        }
      });
    }
  }

  it('sem o controle de caixa, os itens do caixa saem e voltam explicados', () => {
    for (const m of accessTemplatesView(false)) {
      expect([...m.granted, ...m.approval].filter(isCashOffer)).toEqual([]);
    }
    expect(modelo('GERENTE', false).omitted.map((o) => o.label)).toEqual(['Abrir, operar e fechar caixa, e fazer sangria']);
    expect(modelo('RECEPCIONISTA', false).omitted).toHaveLength(1);
    expect(modelo('PROFISSIONAL', false).omitted).toEqual([]);
    expect(modelo('GERENTE', true).omitted).toEqual([]);
  });
});

// Caixa obrigatório no PDV (docs/plans/caixa-obrigatorio-no-pdv.md, seção 3.4):
// com a chave ligada e o adicional Vendas, receber e estornar venda ficam
// bloqueados (`CAIXA_DESATIVADO`) enquanto o controle de caixa estiver
// desligado. O modelo continua o mesmo; a tela deixa de fora o que o catálogo
// bloqueia e o que depende disso, e o servidor recusa se chegar mesmo assim.
describe('modelos de acesso com o caixa obrigatório no PDV', () => {
  /** O que a tela marca: tira os bloqueados e, em cadeia, quem depende deles. */
  function semOsBloqueados(granted: readonly OfferedPermission[], disponibilidade: ReadonlyMap<OfferedPermission, unknown>) {
    let restam = granted.filter((p) => disponibilidade.get(p) === null);
    for (;;) {
      const proximas = restam.filter((p) => OFFER_REQUIRES[p].every((r) => restam.includes(r)));
      if (proximas.length === restam.length) return restam;
      restam = proximas;
    }
  }

  const saem: Record<AccessTemplateKey, string[]> = {
    GERENTE: ['VENDAS_RECEBER', 'VENDAS_RECEBER_OUTRAS', 'VENDAS_ESTORNAR_RECEBIMENTO', 'VENDAS_ESTORNAR_RECEBIMENTO_AUTORIZAR'],
    PROFISSIONAL: [],
    RECEPCIONISTA: ['VENDAS_RECEBER', 'VENDAS_RECEBER_OUTRAS'],
  };

  it('controle desligado: receber e estornar venda ficam de fora, com quem depende deles, e o resto é aceito', () => {
    const disponibilidade = individualAvailability(DONO, [], TODOS, false, true);
    for (const m of accessTemplatesView(false)) {
      const marcadas = semOsBloqueados(m.granted, disponibilidade);
      expect(m.granted.filter((p) => !marcadas.includes(p)).sort()).toEqual([...saem[m.key]].sort());
      expect(m.granted.filter((p) => disponibilidade.get(p) === 'CAIXA_DESATIVADO').sort()).toEqual(
        saem[m.key].filter((p) => !p.endsWith('_AUTORIZAR')).sort(),
      );
      expect(m.approval.filter((a) => disponibilidade.get(a) !== null)).toEqual([]);
      expect(() =>
        validarConcessoesIndividuais(disponibilidade, { withProfessional: true, cashControl: false }, marcadas, marcadas, {
          lista: m.approval,
          entram: m.approval,
        }),
      ).not.toThrow();
    }
  });

  it('controle desligado: a sugestão inteira, sem o filtro da tela, é recusada com CAIXA_EXIGE_CONTROLE', () => {
    const disponibilidade = individualAvailability(DONO, [], TODOS, false, true);
    for (const key of ['GERENTE', 'RECEPCIONISTA'] as const) {
      const m = modelo(key, false);
      let code: string | undefined;
      try {
        validarConcessoesIndividuais(disponibilidade, { withProfessional: true, cashControl: false }, m.granted, m.granted, {
          lista: m.approval,
          entram: m.approval,
        });
      } catch (e) {
        if (!(e instanceof ConflictException)) throw e;
        code = (e.getResponse() as { code: string }).code;
      }
      expect(code).toBe('CAIXA_EXIGE_CONTROLE');
    }
  });

  it('controle ativo: nada fica bloqueado e cada sugestão é aceita como está, com o caixa junto', () => {
    const disponibilidade = individualAvailability(DONO, [], TODOS, true, true);
    for (const m of accessTemplatesView(true)) {
      expect([...m.granted, ...m.approval].filter((p) => disponibilidade.get(p) !== null)).toEqual([]);
      if (m.granted.includes('VENDAS_RECEBER')) expect(m.granted).toContain('CAIXA_ABRIR');
      expect(() =>
        validarConcessoesIndividuais(disponibilidade, { withProfessional: true, cashControl: true }, m.granted, m.granted, {
          lista: m.approval,
          entram: m.approval,
        }),
      ).not.toThrow();
    }
  });
});

describe('modelos de acesso: acesso efetivo depois de salvo, pelas políticas das rotas', () => {
  it('Gerente: opera tudo diretamente, autoriza as cinco ações, não configura comissões', () => {
    const linhas = linhasDoModelo('GERENTE');
    for (const acao of APPROVABLE_ACTIONS) {
      expect(nivel(linhas, acao)).toBe('DIRETO');
      expect(autoriza(linhas, acao)).toBe(true);
    }
    expect(canViewDashboard(INDIVIDUAL, linhas)).toBe(true);
    expect(canViewCommissions(INDIVIDUAL, linhas)).toBe(true);
    expect(canManageCommissionRules(INDIVIDUAL, linhas)).toBe(false);
    expect(canManageStock(INDIVIDUAL, linhas)).toBe(true);
    expect(canTypeSales(INDIVIDUAL, linhas)).toBe(true);
    expect(canViewAllSales(INDIVIDUAL, linhas)).toBe(true);
  });

  it('Profissional: só a própria agenda; registra vendas e cancela somente com autorização; não recebe', () => {
    const linhas = linhasDoModelo('PROFISSIONAL');
    const acesso = effectiveAccess(INDIVIDUAL, linhas, { permissionsConfirmed: true });
    expect(accessHasOwnAgenda(acesso)).toBe(true);
    expect(accessCanOwn(acesso, 'ATENDIMENTO_PROPRIO_CONCLUIR')).toBe(true);
    expect(accessCan(acesso, 'AGENDA_VISUALIZAR')).toBe(false);
    expect(canViewAppointments(INDIVIDUAL, linhas)).toBe(false);
    expect(canManageAppointmentStatus(INDIVIDUAL, linhas)).toBe(false);
    expect(canRegisterSales(INDIVIDUAL, linhas)).toBe(true);
    expect(canReceiveSales(INDIVIDUAL, linhas)).toBe(false);
    expect(canRecordPayments(INDIVIDUAL, linhas)).toBe(false);
    expect(nivel(linhas, 'VENDAS_CANCELAR')).toBe('COM_AUTORIZACAO');
    expect(nivel(linhas, 'VENDAS_ALTERAR_PRECO')).toBe('BLOQUEADO');
    expect(nivel(linhas, 'VENDAS_ESTORNAR_RECEBIMENTO')).toBe('BLOQUEADO');
    expect(APPROVABLE_ACTIONS.filter((a) => autoriza(linhas, a))).toEqual([]);
    expect(canViewDashboard(INDIVIDUAL, linhas)).toBe(false);
  });

  it('Recepcionista: balcão e próprio caixa; estoque só consulta; quatro ações somente com autorização; sem Visão geral', () => {
    const linhas = linhasDoModelo('RECEPCIONISTA');
    expect(canViewAppointments(INDIVIDUAL, linhas)).toBe(true);
    expect(canManageAppointmentStatus(INDIVIDUAL, linhas)).toBe(true);
    expect(canRecordPayments(INDIVIDUAL, linhas)).toBe(true);
    expect(canViewStock(INDIVIDUAL, linhas)).toBe(true);
    for (const op of ['ESTOQUE_PRODUTOS', 'ESTOQUE_MOVIMENTAR', 'ESTOQUE_ESTORNAR', 'ESTOQUE_CONFERIR'] as const) {
      expect(canOperateStock(INDIVIDUAL, linhas, op)).toBe(false);
    }
    expect(canReceiveOthersSales(INDIVIDUAL, linhas)).toBe(true);
    expect(canViewAllSales(INDIVIDUAL, linhas)).toBe(false);
    expect(canCash(INDIVIDUAL, linhas, 'CAIXA_ABRIR')).toBe(true);
    expect(canCash(INDIVIDUAL, linhas, 'CAIXA_FECHAR')).toBe(true);
    expect(nivel(linhas, 'RECEBIMENTOS_ESTORNAR')).toBe('COM_AUTORIZACAO');
    expect(nivel(linhas, 'VENDAS_ALTERAR_PRECO')).toBe('COM_AUTORIZACAO');
    expect(nivel(linhas, 'VENDAS_CANCELAR')).toBe('COM_AUTORIZACAO');
    expect(nivel(linhas, 'CAIXA_SANGRIA')).toBe('COM_AUTORIZACAO');
    expect(nivel(linhas, 'VENDAS_ESTORNAR_RECEBIMENTO')).toBe('BLOQUEADO');
    expect(APPROVABLE_ACTIONS.filter((a) => autoriza(linhas, a))).toEqual([]);
    expect(canViewDashboard(INDIVIDUAL, linhas)).toBe(false);
    expect(canViewCommissions(INDIVIDUAL, linhas)).toBe(false);
  });

  it('o papel interno não muda nada: o mesmo conjunto com outro papel dá o mesmo acesso', () => {
    const linhas = linhasDoModelo('RECEPCIONISTA');
    const comoRecepcionista: AccessSubject = { role: EstablishmentRole.RECEPCIONISTA, accessModel: 'INDIVIDUAL' };
    for (const acao of APPROVABLE_ACTIONS) {
      expect(actionMode(comoRecepcionista, linhas, acao, REGRAS_DAS_ACOES[acao].executor)).toBe(nivel(linhas, acao));
    }
    expect(canViewDashboard(comoRecepcionista, linhas)).toBe(canViewDashboard(INDIVIDUAL, linhas));
  });
});
