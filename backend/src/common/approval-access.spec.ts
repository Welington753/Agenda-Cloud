// Três níveis e quem autoriza (docs/plans/permissoes-individuais.md, seções
// 2.4 e 3.2). Esperados escritos à mão a partir do plano.
import { describe, expect, it } from 'vitest';
import { EstablishmentRole } from '../entities/enums/establishment-role.enum.js';
import type { PermissionOverrideLike } from './tenant-authorization.js';
import type { AccessSubject } from './access-evaluation.js';
import { actionMode, asIfApproved, canAuthorize, needsApproval } from './approval-access.js';
import { canCancelSale, canCancelSales, canOverrideSalePrice, canRefundSalePayments } from '../sales/sales-access.js';
import { canRefundPayments } from '../payments/payment-access.js';
import { ApprovalAttempts } from '../approvals/approval-attempts.js';

const linhas = (mode: string, ...ps: string[]): PermissionOverrideLike[] =>
  ps.map((permission) => ({ permission, mode }) as PermissionOverrideLike);
const g = (...ps: string[]) => linhas('GRANTED', ...ps);
const a = (...ps: string[]) => linhas('APPROVAL', ...ps);
const d = (...ps: string[]) => linhas('DENIED', ...ps);

const DONO: AccessSubject = { role: EstablishmentRole.DONO, accessModel: 'LEGADO' };
const INDIVIDUAL: AccessSubject = { role: EstablishmentRole.GERENTE, accessModel: 'INDIVIDUAL' };
const GERENTE_LEGADO: AccessSubject = { role: EstablishmentRole.GERENTE, accessModel: 'LEGADO' };
const RECEPCIONISTA: AccessSubject = { role: EstablishmentRole.RECEPCIONISTA, accessModel: 'LEGADO' };

const cancelarPropria = (s: AccessSubject, o: readonly PermissionOverrideLike[]) => canCancelSale(s, o, { ownSale: true });
const cancelarDeOutra = (s: AccessSubject, o: readonly PermissionOverrideLike[]) => canCancelSale(s, o, { ownSale: false });

describe('nível de quem executa', () => {
  it('INDIVIDUAL: GRANTED é direto, APPROVAL é com autorização, sem linha é bloqueado', () => {
    expect(actionMode(INDIVIDUAL, g('VENDAS_CANCELAR'), 'VENDAS_CANCELAR', cancelarPropria)).toBe('DIRETO');
    expect(actionMode(INDIVIDUAL, a('VENDAS_CANCELAR'), 'VENDAS_CANCELAR', cancelarPropria)).toBe('COM_AUTORIZACAO');
    expect(actionMode(INDIVIDUAL, [], 'VENDAS_CANCELAR', cancelarPropria)).toBe('BLOQUEADO');
  });

  it('com autorização, as dependências continuam exigindo GRANTED próprio', () => {
    expect(actionMode(INDIVIDUAL, a('VENDAS_ESTORNAR_RECEBIMENTO'), 'VENDAS_ESTORNAR_RECEBIMENTO', canRefundSalePayments)).toBe('BLOQUEADO');
    expect(
      actionMode(INDIVIDUAL, [...a('VENDAS_ESTORNAR_RECEBIMENTO'), ...a('VENDAS_VISUALIZAR')], 'VENDAS_ESTORNAR_RECEBIMENTO', canRefundSalePayments),
    ).toBe('BLOQUEADO');
    expect(
      actionMode(INDIVIDUAL, [...a('VENDAS_ESTORNAR_RECEBIMENTO'), ...g('VENDAS_VISUALIZAR')], 'VENDAS_ESTORNAR_RECEBIMENTO', canRefundSalePayments),
    ).toBe('COM_AUTORIZACAO');
    // A venda de outra pessoa, com autorização, ainda exige a consulta geral.
    expect(actionMode(INDIVIDUAL, a('VENDAS_CANCELAR'), 'VENDAS_CANCELAR', cancelarDeOutra)).toBe('BLOQUEADO');
    expect(actionMode(INDIVIDUAL, [...a('VENDAS_CANCELAR'), ...g('VENDAS_VISUALIZAR')], 'VENDAS_CANCELAR', cancelarDeOutra)).toBe(
      'COM_AUTORIZACAO',
    );
  });

  it('a linha APPROVAL de uma ação não serve para outra ação', () => {
    const linhasDoCaixa = [...a('VENDAS_CANCELAR'), ...g('VENDAS_VISUALIZAR')];
    expect(actionMode(INDIVIDUAL, linhasDoCaixa, 'VENDAS_ESTORNAR_RECEBIMENTO', canRefundSalePayments)).toBe('BLOQUEADO');
    expect(asIfApproved(linhasDoCaixa, 'VENDAS_ESTORNAR_RECEBIMENTO')).toEqual(linhasDoCaixa);
  });

  it('DENIED junto do APPROVAL bloqueia', () => {
    expect(actionMode(INDIVIDUAL, [...a('VENDAS_CANCELAR'), ...d('VENDAS_CANCELAR')], 'VENDAS_CANCELAR', cancelarPropria)).toBe('BLOQUEADO');
  });

  it('dono e LEGADO não mudam: APPROVAL nunca é lido, a política decide sozinha', () => {
    expect(actionMode(DONO, [], 'VENDAS_CANCELAR', cancelarPropria)).toBe('DIRETO');
    expect(actionMode(DONO, d('VENDAS_CANCELAR'), 'VENDAS_CANCELAR', cancelarPropria)).toBe('BLOQUEADO');
    expect(actionMode(GERENTE_LEGADO, a('VENDAS_CANCELAR', 'VENDAS_VISUALIZAR'), 'VENDAS_CANCELAR', canCancelSales)).toBe('BLOQUEADO');
    expect(actionMode(RECEPCIONISTA, a('VENDAS_ALTERAR_PRECO'), 'VENDAS_ALTERAR_PRECO', canOverrideSalePrice)).toBe('BLOQUEADO');
    expect(needsApproval(GERENTE_LEGADO, a('RECEBIMENTOS_ESTORNAR'), 'RECEBIMENTOS_ESTORNAR', canRefundPayments)).toBe(false);
  });
});

describe('quem autoriza', () => {
  it('dono: pode a ação e não tem restrição no autorizar', () => {
    expect(canAuthorize(DONO, [], 'VENDAS_CANCELAR', cancelarDeOutra)).toBe(true);
    expect(canAuthorize(DONO, d('VENDAS_CANCELAR'), 'VENDAS_CANCELAR', cancelarDeOutra)).toBe(false);
    expect(canAuthorize(DONO, d('VENDAS_VISUALIZAR'), 'VENDAS_CANCELAR', cancelarDeOutra)).toBe(false);
    expect(canAuthorize(DONO, d('VENDAS_CANCELAR_AUTORIZAR'), 'VENDAS_CANCELAR', cancelarDeOutra)).toBe(false);
    expect(canAuthorize(DONO, d('VENDAS_CANCELAR_AUTORIZAR'), 'VENDAS_ESTORNAR_RECEBIMENTO', canRefundSalePayments)).toBe(true);
  });

  it('INDIVIDUAL: *_AUTORIZAR e a ação em GRANTED (com as dependências)', () => {
    const pode = g('VENDAS_CANCELAR', 'VENDAS_VISUALIZAR', 'VENDAS_CANCELAR_AUTORIZAR');
    expect(canAuthorize(INDIVIDUAL, pode, 'VENDAS_CANCELAR', cancelarDeOutra)).toBe(true);
    expect(canAuthorize(INDIVIDUAL, g('VENDAS_CANCELAR', 'VENDAS_VISUALIZAR'), 'VENDAS_CANCELAR', cancelarDeOutra)).toBe(false);
    expect(canAuthorize(INDIVIDUAL, g('VENDAS_CANCELAR', 'VENDAS_CANCELAR_AUTORIZAR'), 'VENDAS_CANCELAR', cancelarDeOutra)).toBe(false);
    // A ação só em autorização não basta para autorizar.
    expect(
      canAuthorize(INDIVIDUAL, [...a('VENDAS_CANCELAR'), ...g('VENDAS_VISUALIZAR', 'VENDAS_CANCELAR_AUTORIZAR')], 'VENDAS_CANCELAR', cancelarDeOutra),
    ).toBe(false);
    // Autorizar uma ação não autoriza outra.
    expect(canAuthorize(INDIVIDUAL, pode, 'VENDAS_ESTORNAR_RECEBIMENTO', canRefundSalePayments)).toBe(false);
    expect(canAuthorize(INDIVIDUAL, [...pode, ...d('VENDAS_CANCELAR_AUTORIZAR')], 'VENDAS_CANCELAR', cancelarDeOutra)).toBe(false);
  });

  it('LEGADO além do dono nunca autoriza, nem com as linhas gravadas', () => {
    const tudo = g('VENDAS_CANCELAR', 'VENDAS_VISUALIZAR', 'VENDAS_CANCELAR_AUTORIZAR');
    expect(canAuthorize(GERENTE_LEGADO, tudo, 'VENDAS_CANCELAR', cancelarDeOutra)).toBe(false);
    expect(canAuthorize(RECEPCIONISTA, g('VENDAS_ALTERAR_PRECO', 'VENDAS_ALTERAR_PRECO_AUTORIZAR'), 'VENDAS_ALTERAR_PRECO', canOverrideSalePrice)).toBe(
      false,
    );
  });
});

describe('limite de tentativas', () => {
  it('bloqueia na quinta recusa dentro da janela e libera depois dela', () => {
    const t = new ApprovalAttempts(5, 1000);
    const chaves = ['executor:t:m1', 'autorizador:t:m2'];
    for (let i = 0; i < 4; i++) t.registrarFalha(chaves, i);
    expect(t.bloqueado(chaves, 10)).toBe(false);
    t.registrarFalha(chaves, 10);
    expect(t.bloqueado(chaves, 11)).toBe(true);
    // Outro autorizador pelo mesmo executor também fica bloqueado.
    expect(t.bloqueado(['executor:t:m1', 'autorizador:t:m3'], 12)).toBe(true);
    expect(t.bloqueado(['executor:t:m9', 'autorizador:t:m3'], 12)).toBe(false);
    expect(t.bloqueado(chaves, 1011)).toBe(false);
  });

  it('a reserva conta antes da senha: pedidos em paralelo não passam do limite, e só a aceita sai da conta', () => {
    const t = new ApprovalAttempts(5, 1000);
    const chaves = ['executor:t:m1', 'autorizador:t:m2'];
    // Cinco conferências em andamento ao mesmo tempo, nenhuma concluída.
    const emAndamento = [0, 1, 2, 3, 4].map((i) => t.reservar(chaves, i));
    expect(emAndamento.every((l) => typeof l === 'function')).toBe(true);
    expect(t.reservar(chaves, 5)).toBeNull();
    // Uma delas é aceita: libera uma vaga; as outras continuam contando.
    emAndamento[2]!();
    const outra = t.reservar(chaves, 6);
    expect(outra).not.toBeNull();
    expect(t.reservar(chaves, 7)).toBeNull();
    // Desfazer duas vezes não apaga a reserva de outra tentativa.
    emAndamento[2]!();
    expect(t.bloqueado(chaves, 8)).toBe(true);
  });
});
