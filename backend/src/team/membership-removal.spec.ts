import { describe, expect, it } from 'vitest';
import { removalRefusal, type HeldSaleOfMembership, type RemovalRequester } from './membership-removal.js';

const espera = (number: number): HeldSaleOfMembership => ({ number, kind: 'PRODUTOS', createdByMembershipId: 'm1' });
const dono = (extra: Partial<{ suspended: boolean; canResolve: boolean }> = {}): RemovalRequester => ({ by: 'DONO', suspended: false, canResolve: true, ...extra });
const corpo = (heldSales: HeldSaleOfMembership[], cashHistory: boolean, quem: RemovalRequester) =>
  removalRefusal({ heldSales, cashHistory }, quem)?.getResponse() as { code: string; message: string; heldSales: unknown } | undefined;

describe('recusa da remoção de acesso', () => {
  it('sem esperas e sem caixa, nada impede', () => {
    expect(corpo([], false, dono())).toBeUndefined();
  });

  it('só esperas: diz quais e como resolver, e oferece a suspensão', () => {
    expect(corpo([espera(3)], false, dono())).toEqual({
      code: 'ACESSO_COM_ESPERAS',
      message:
        'Este acesso não pode ser removido agora: há 1 venda em espera guardada ou alterada por esta pessoa (nº 3). Conclua ou descarte essa espera e tente remover de novo. Para impedir a entrada, suspenda o acesso: vale já na próxima ação da pessoa e nada é apagado.',
      heldSales: { count: 1, numbers: [3], canResolve: true },
    });
    expect(corpo([espera(3), espera(5), espera(8)], false, dono())!.message).toContain('há 3 vendas em espera guardadas ou alteradas por esta pessoa (nº 3, 5 e 8)');
  });

  it('muitas esperas: a mensagem e a lista param em dez, a contagem não', () => {
    const r = corpo(Array.from({ length: 12 }, (_, i) => espera(i + 1)), false, dono())!;
    expect(r.message).toContain('(nº 1, 2, 3, 4, 5, 6, 7, 8, 9, 10 e mais 2)');
    expect(r.heldSales).toEqual({ count: 12, numbers: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], canResolve: true });
  });

  it('esperas fora do alcance do dono: não manda concluir nem descartar', () => {
    const r = corpo([espera(3)], false, dono({ canResolve: false }))!;
    expect(r.code).toBe('ACESSO_COM_ESPERAS');
    expect(r.message).not.toContain('tente remover de novo');
    expect(r.message).toContain('Sua conta não alcança essa espera agora');
  });

  it('histórico de caixa vence as esperas e nunca promete a remoção', () => {
    const r = corpo([espera(3)], true, dono())!;
    expect(r.code).toBe('ACESSO_COM_HISTORICO');
    expect(r.message).toContain('Concluir ou descartar as vendas em espera não muda isso.');
    expect(r.message).not.toContain('tente remover de novo');
    expect(corpo([], true, dono())!.message).not.toContain('espera');
  });

  it('acesso já suspenso: não manda suspender de novo', () => {
    const r = corpo([], true, dono({ suspended: true }))!;
    expect(r.message).toContain('já está suspenso');
    expect(r.message).not.toContain('suspenda o acesso');
  });

  it('pelo portal: a suspensão é do dono; para o próprio dono, bloquear a conta', () => {
    const equipe = corpo([espera(3)], false, { by: 'PORTAL', suspended: false, targetIsOwner: false })!;
    expect(equipe.message).toContain('Ela precisa ser concluída ou descartada no próprio estabelecimento antes da remoção.');
    expect(equipe.message).toContain('o dono suspende o acesso em Equipe e acessos');
    expect(corpo([], true, { by: 'PORTAL', suspended: false, targetIsOwner: true })!.message).toContain('bloqueie a conta');
  });
});
