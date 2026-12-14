// Corpo do registro de preferência do WhatsApp na ficha: estrito, canal
// obrigatório no aceite (D4), declaração marcada em toda operação (D3, D6).
import { describe, expect, it } from 'vitest';
import { whatsappConsentSchema } from './consumer-whatsapp-consent.dto.js';

const versao = '2026-12-14T12:00:00.000Z';
const aceite = { tipo: 'OPT_IN', canal: 'PRESENCIAL', declaracao: true, expectedUpdatedAt: versao };
const retirada = { tipo: 'OPT_OUT', declaracao: true, expectedUpdatedAt: versao };
const valido = (corpo: unknown) => whatsappConsentSchema.safeParse(corpo).success;

describe('whatsappConsentSchema', () => {
  it('aceite: os três canais; sem canal, canal desconhecido ou sem declaração, recusa', () => {
    for (const canal of ['PRESENCIAL', 'TELEFONE', 'MENSAGEM']) expect(valido({ ...aceite, canal })).toBe(true);
    const { canal: _semCanal, ...semCanal } = aceite;
    expect(valido(semCanal)).toBe(false);
    expect(valido({ ...aceite, canal: 'EMAIL' })).toBe(false);
    expect(valido({ ...aceite, declaracao: false })).toBe(false);
    const { declaracao: _semDeclaracao, ...semDeclaracao } = aceite;
    expect(valido(semDeclaracao)).toBe(false);
  });

  it('nova autorização: id da retirada numérico e declaração própria', () => {
    expect(valido({ ...aceite, retomada: { idDaRetirada: '42', declaracao: true } })).toBe(true);
    expect(valido({ ...aceite, retomada: { idDaRetirada: '42', declaracao: false } })).toBe(false);
    expect(valido({ ...aceite, retomada: { idDaRetirada: '0' , declaracao: true } })).toBe(false);
    expect(valido({ ...aceite, retomada: { idDaRetirada: 'abc', declaracao: true } })).toBe(false);
    expect(valido({ ...aceite, retomada: { idDaRetirada: '42', declaracao: true, extra: 1 } })).toBe(false);
  });

  it('retirada: só declaração e versão; sem canal nem retomada', () => {
    expect(valido(retirada)).toBe(true);
    expect(valido({ ...retirada, declaracao: false })).toBe(false);
    expect(valido({ ...retirada, canal: 'PRESENCIAL' })).toBe(false);
    expect(valido({ ...retirada, retomada: { idDaRetirada: '1', declaracao: true } })).toBe(false);
  });

  it('corpo estrito: versão obrigatória, tipo conhecido, nada de data ou origem escolhida pela tela', () => {
    const { expectedUpdatedAt: _semVersao, ...semVersao } = retirada;
    expect(valido(semVersao)).toBe(false);
    expect(valido({ ...retirada, tipo: 'BLOQUEIO' })).toBe(false);
    for (const extra of ['occurredAt', 'source', 'telefone', 'consumerId', 'recordedByUserId']) {
      expect(valido({ ...aceite, [extra]: 'x' })).toBe(false);
      expect(valido({ ...retirada, [extra]: 'x' })).toBe(false);
    }
  });
});
