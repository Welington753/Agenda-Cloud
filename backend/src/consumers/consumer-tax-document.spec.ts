import { describe, expect, it } from 'vitest';
import { documentoValido, normalizarDocumento } from './consumer-tax-document.js';

describe('CPF/CNPJ do cliente', () => {
  it('normaliza pontuação, espaços e minúsculas', () => {
    expect(normalizarDocumento(' 529.982.247-25 ')).toBe('52998224725');
    expect(normalizarDocumento('11.222.333/0001-81')).toBe('11222333000181');
    expect(normalizarDocumento('12.abc.345/01de-35')).toBe('12ABC34501DE35');
  });

  it('aceita CPF, CNPJ numérico e CNPJ alfanumérico com dígitos corretos', () => {
    expect(documentoValido('52998224725')).toBe(true);
    expect(documentoValido('11222333000181')).toBe(true);
    expect(documentoValido('12ABC34501DE35')).toBe(true);
  });

  it('recusa dígito verificador errado, sequência repetida e formato fora do padrão', () => {
    expect(documentoValido('52998224724')).toBe(false);
    expect(documentoValido('11222333000182')).toBe(false);
    expect(documentoValido('12ABC34501DE36')).toBe(false);
    expect(documentoValido('11111111111')).toBe(false);
    expect(documentoValido('00000000000000')).toBe(false);
    expect(documentoValido('5299822472')).toBe(false);
    expect(documentoValido('5299822472A')).toBe(false);
    expect(documentoValido('12ABC34501DEAB')).toBe(false);
    expect(documentoValido('')).toBe(false);
  });
});
