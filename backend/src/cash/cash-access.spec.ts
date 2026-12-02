// Política e contas do caixa (docs/plans/permissoes-individuais.md, seções 2.3,
// 2.4, 4.4 e 4.6). Esperados escritos à mão a partir do plano.
import { describe, expect, it } from 'vitest';
import { EstablishmentRole } from '../entities/enums/establishment-role.enum.js';
import type { AccessSubject } from '../common/access-evaluation.js';
import type { PermissionOverrideLike } from '../common/tenant-authorization.js';
import { actionMode, canAuthorize } from '../common/approval-access.js';
import { canAddCash, canCash, canCloseCash, canOpenCash, canWithdrawCash, isCashOwner } from './cash-access.js';
import { diferencaDoFechamento, resumoDoCaixa, ticketMedio, trocoDe, versaoDaConferencia, type MovimentoParaConta } from './cash-math.js';

const linhas = (mode: string, ...ps: string[]): PermissionOverrideLike[] => ps.map((permission) => ({ permission, mode }) as PermissionOverrideLike);
const g = (...ps: string[]) => linhas('GRANTED', ...ps);
const a = (...ps: string[]) => linhas('APPROVAL', ...ps);
const d = (...ps: string[]) => linhas('DENIED', ...ps);

const DONO: AccessSubject = { role: EstablishmentRole.DONO, accessModel: 'LEGADO' };
const INDIVIDUAL: AccessSubject = { role: EstablishmentRole.GERENTE, accessModel: 'INDIVIDUAL' };
const GERENTE_LEGADO: AccessSubject = { role: EstablishmentRole.GERENTE, accessModel: 'LEGADO' };

describe('operar o próprio caixa', () => {
  it('dono: pode tudo, salvo DENIED na operação ou em abrir', () => {
    expect(canOpenCash(DONO, [])).toBe(true);
    expect(canWithdrawCash(DONO, [])).toBe(true);
    expect(canWithdrawCash(DONO, d('CAIXA_SANGRIA'))).toBe(false);
    expect(canCloseCash(DONO, d('CAIXA_ABRIR'))).toBe(false);
    expect(canAddCash(DONO, d('CAIXA_FECHAR'))).toBe(true);
  });

  it('INDIVIDUAL: a operação e abrir em GRANTED', () => {
    expect(canOpenCash(INDIVIDUAL, [])).toBe(false);
    expect(canOpenCash(INDIVIDUAL, g('CAIXA_ABRIR'))).toBe(true);
    expect(canCloseCash(INDIVIDUAL, g('CAIXA_FECHAR'))).toBe(false);
    expect(canCloseCash(INDIVIDUAL, g('CAIXA_ABRIR', 'CAIXA_FECHAR'))).toBe(true);
    expect(canAddCash(INDIVIDUAL, g('CAIXA_ABRIR', 'CAIXA_ENTRADA'))).toBe(true);
    expect(canWithdrawCash(INDIVIDUAL, [...g('CAIXA_ABRIR', 'CAIXA_SANGRIA'), ...d('CAIXA_SANGRIA')])).toBe(false);
  });

  it('LEGADO além do dono nunca opera caixa, nem com as linhas gravadas', () => {
    const tudo = g('CAIXA_ABRIR', 'CAIXA_FECHAR', 'CAIXA_ENTRADA', 'CAIXA_SANGRIA');
    for (const op of ['CAIXA_ABRIR', 'CAIXA_FECHAR', 'CAIXA_ENTRADA', 'CAIXA_SANGRIA'] as const) {
      expect(canCash(GERENTE_LEGADO, tudo, op)).toBe(false);
    }
  });

  it('consultar caixas de outras pessoas e fechados: só o dono, sem permissão que conceda', () => {
    expect(isCashOwner(DONO)).toBe(true);
    expect(isCashOwner(INDIVIDUAL)).toBe(false);
    expect(isCashOwner(GERENTE_LEGADO)).toBe(false);
  });
});

describe('sangria com três níveis', () => {
  it('GRANTED é direta, APPROVAL é com autorização, sem linha é bloqueada', () => {
    expect(actionMode(INDIVIDUAL, g('CAIXA_ABRIR', 'CAIXA_SANGRIA'), 'CAIXA_SANGRIA', canWithdrawCash)).toBe('DIRETO');
    expect(actionMode(INDIVIDUAL, [...g('CAIXA_ABRIR'), ...a('CAIXA_SANGRIA')], 'CAIXA_SANGRIA', canWithdrawCash)).toBe('COM_AUTORIZACAO');
    expect(actionMode(INDIVIDUAL, g('CAIXA_ABRIR'), 'CAIXA_SANGRIA', canWithdrawCash)).toBe('BLOQUEADO');
    // A dependência continua exigindo GRANTED próprio.
    expect(actionMode(INDIVIDUAL, a('CAIXA_ABRIR', 'CAIXA_SANGRIA'), 'CAIXA_SANGRIA', canWithdrawCash)).toBe('BLOQUEADO');
  });

  it('quem autoriza: o dono sem restrição; os demais com autorizar e a sangria em GRANTED', () => {
    expect(canAuthorize(DONO, [], 'CAIXA_SANGRIA', canWithdrawCash)).toBe(true);
    expect(canAuthorize(DONO, d('CAIXA_SANGRIA_AUTORIZAR'), 'CAIXA_SANGRIA', canWithdrawCash)).toBe(false);
    expect(canAuthorize(INDIVIDUAL, g('CAIXA_ABRIR', 'CAIXA_SANGRIA'), 'CAIXA_SANGRIA', canWithdrawCash)).toBe(false);
    expect(canAuthorize(INDIVIDUAL, g('CAIXA_ABRIR', 'CAIXA_SANGRIA', 'CAIXA_SANGRIA_AUTORIZAR'), 'CAIXA_SANGRIA', canWithdrawCash)).toBe(true);
    // A própria sangria só com autorização não basta para autorizar.
    expect(
      canAuthorize(INDIVIDUAL, [...g('CAIXA_ABRIR', 'CAIXA_SANGRIA_AUTORIZAR'), ...a('CAIXA_SANGRIA')], 'CAIXA_SANGRIA', canWithdrawCash),
    ).toBe(false);
    expect(canAuthorize(GERENTE_LEGADO, g('CAIXA_ABRIR', 'CAIXA_SANGRIA', 'CAIXA_SANGRIA_AUTORIZAR'), 'CAIXA_SANGRIA', canWithdrawCash)).toBe(false);
  });
});

describe('contas do caixa', () => {
  const m = (kind: MovimentoParaConta['kind'], amountCents: number, method = 'DINHEIRO', origin: MovimentoParaConta['origin'] = null) => ({
    kind,
    origin: kind === 'RECEBIMENTO' || kind === 'ESTORNO' ? (origin ?? 'VENDA') : null,
    method,
    amountCents,
  });

  it('separa bruto, estornado, líquido e gaveta; entrada e sangria não são venda', () => {
    // Abertura 100,00; recebe 30,00 em dinheiro e 50,00 no Pix; estorna os
    // 30,00 em dinheiro; entrada 20,00; sangria 40,00; atendimento 70,00 em
    // dinheiro.
    const r = resumoDoCaixa(
      10_000,
      [
        m('RECEBIMENTO', 3_000),
        m('RECEBIMENTO', 5_000, 'PIX'),
        m('ESTORNO', 3_000),
        m('ENTRADA', 2_000),
        m('SANGRIA', 4_000),
        m('RECEBIMENTO', 7_000, 'DINHEIRO', 'ATENDIMENTO'),
      ],
      { count: 2, totalCents: 8_000, receivableCount: 0, receivableCents: 0 },
    );
    expect(r.grossCents).toBe(15_000);
    expect(r.refundedCents).toBe(3_000);
    expect(r.netCents).toBe(12_000);
    expect(r.cashReceivedCents).toBe(10_000);
    expect(r.cashRefundedCents).toBe(3_000);
    // 100 + 30 + 70 − 30 + 20 − 40 = 150,00
    expect(r.expectedCashCents).toBe(15_000);
    expect(r.entriesCents).toBe(2_000);
    expect(r.withdrawalsCents).toBe(4_000);
    // Ticket médio só de vendas: 80,00 / 2.
    expect(r.sales.averageTicketCents).toBe(4_000);
    expect(r.appointments).toEqual({ grossCents: 7_000, refundedCents: 0, count: 1 });
    expect(r.byMethod).toEqual([
      { origin: 'ATENDIMENTO', method: 'DINHEIRO', grossCents: 7_000, grossCount: 1, refundedCents: 0, refundedCount: 0 },
      { origin: 'VENDA', method: 'DINHEIRO', grossCents: 3_000, grossCount: 1, refundedCents: 3_000, refundedCount: 1 },
      { origin: 'VENDA', method: 'PIX', grossCents: 5_000, grossCount: 1, refundedCents: 0, refundedCount: 0 },
    ]);
  });

  it('ticket médio sem venda não existe; arredonda ao centavo', () => {
    expect(ticketMedio({ count: 0, totalCents: 0 })).toBeNull();
    expect(ticketMedio({ count: 3, totalCents: 1_000 })).toBe(333);
    expect(ticketMedio({ count: 2, totalCents: 1_001 })).toBe(501);
  });

  it('diferença: contado − esperado; sem contagem, desconhecida', () => {
    expect(diferencaDoFechamento(15_000, 15_000)).toBe(0);
    expect(diferencaDoFechamento(14_500, 15_000)).toBe(-500);
    expect(diferencaDoFechamento(null, 15_000)).toBeNull();
  });

  it('troco = entregue − valor, e a versão muda a cada movimento', () => {
    expect(trocoDe(5_000, 3_250)).toBe(1_750);
    expect(trocoDe(null, 3_250)).toBeNull();
    expect(versaoDaConferencia('c1', 0, null)).toBe('c1:0:-');
    expect(versaoDaConferencia('c1', 2, 'abc')).not.toBe(versaoDaConferencia('c1', 3, 'abc'));
    // Dois caixas sem movimento nunca têm a mesma versão.
    expect(versaoDaConferencia('c1', 0, null)).not.toBe(versaoDaConferencia('c2', 0, null));
  });
});
