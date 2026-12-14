// Impressão do pedido público (`payloadHash`). Sem a caixa do WhatsApp, ela
// tem de ser IDÊNTICA à de antes da etapa 2: chaves enviadas antes da
// publicação continuam reconhecidas. A referência abaixo é a fórmula anterior,
// escrita por extenso.
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { impressaoDoPedidoPublico } from './public-booking.service.js';

const startAt = new Date('2027-03-07T13:00:00.000Z');
const telefone = '+5511987654321';

function formulaAnterior(servicos: string | string[]): string {
  return createHash('sha256')
    .update(JSON.stringify([servicos, 'prof1', startAt.toISOString(), 'Joana', telefone]))
    .digest('hex');
}

describe('impressaoDoPedidoPublico', () => {
  it('sem o campo ou com false: igual à fórmula anterior (um e vários serviços)', () => {
    const um = { serviceId: 'serv1', professionalId: 'prof1', name: 'Joana' };
    const varios = { serviceIds: ['serv1', 'serv2'], professionalId: 'prof1', name: 'Joana' };
    expect(impressaoDoPedidoPublico(um, telefone, startAt)).toBe(formulaAnterior('serv1'));
    expect(impressaoDoPedidoPublico({ ...um, aceitaWhatsapp: false }, telefone, startAt)).toBe(formulaAnterior('serv1'));
    expect(impressaoDoPedidoPublico(varios, telefone, startAt)).toBe(formulaAnterior(['serv1', 'serv2']));
  });

  it('com a caixa marcada: outra impressão (mesma chave com escolha diferente dá 409)', () => {
    const um = { serviceId: 'serv1', professionalId: 'prof1', name: 'Joana' };
    expect(impressaoDoPedidoPublico({ ...um, aceitaWhatsapp: true }, telefone, startAt)).not.toBe(formulaAnterior('serv1'));
  });
});
