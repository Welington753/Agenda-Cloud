import { describe, expect, it } from 'vitest';
import { generateId } from '../entities/common/generate-id.js';
import { activationReleased } from './cash-control.js';

const A = 'aaaaaaaaaaaaaaaaaaaaaaa1';
const B = 'bbbbbbbbbbbbbbbbbbbbbbb2';
const GERAL = { CASH_CONTROL_ACTIVATION_ENABLED: 'true' };
const lista = (valor: string) => ({ CASH_CONTROL_ACTIVATION_TENANTS: valor });

describe('liberação da ativação do caixa por estabelecimento', () => {
  it('libera só quem está na lista', () => {
    expect(activationReleased(A, lista(A))).toBe(true);
    expect(activationReleased(B, lista(A))).toBe(false);
    for (const id of [A, B]) expect(activationReleased(id, lista(` ${A} , ${B} `))).toBe(true);
    const gerado = generateId();
    expect(activationReleased(gerado, lista(gerado))).toBe(true);
  });

  it('ausente ou vazia não libera ninguém', () => {
    for (const env of [{}, lista(''), lista('   '), lista(',')]) {
      expect(activationReleased(A, env)).toBe(false);
      expect(activationReleased('', env)).toBe(false);
    }
  });

  it('inválida não libera ninguém, nem os identificadores certos da mesma lista', () => {
    for (const ruim of ['*', 'true', 'all', 'barbearia-do-ze', A.toUpperCase(), `"${A}"`, A.slice(0, 12), `${A};${B}`, `${A} ${B}`]) {
      expect(activationReleased(A, lista(ruim)), ruim).toBe(false);
      expect(activationReleased(A, lista(`${A},${ruim}`)), `${A},${ruim}`).toBe(false);
    }
    expect(activationReleased(A, lista(`${A},`))).toBe(false);
  });

  it('um pedaço do identificador não libera', () => {
    expect(activationReleased(A, lista(A.slice(0, 22)))).toBe(false);
    expect(activationReleased(A.slice(0, 22), lista(A))).toBe(false);
  });

  it('a variável geral antiga não amplia a lista nem libera sem ela', () => {
    expect(activationReleased(A, { ...GERAL, ...lista(A) })).toBe(true);
    expect(activationReleased(B, { ...GERAL, ...lista(A) })).toBe(false);
    for (const env of [GERAL, { ...GERAL, ...lista('') }, { ...GERAL, ...lista('*') }]) expect(activationReleased(A, env)).toBe(false);
  });
});
