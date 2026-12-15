// Regressão da falha intermitente do gerador de chaves VAPID: em cerca de 1
// a cada 256 pares, `ECDH.getPrivateKey()` devolvia 31 bytes (zero à
// esquerda omitido) e a API recusava a chave. Nenhuma chave real aqui: os
// pares são sorteados ou montados no próprio teste.
import { createECDH } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { problemaNasChavesVapid } from '../src/push/web-push-crypto.js';
import { chavesVapidDoPar, gerarChavesVapid, privadaCom32Bytes } from './vapid-keys.mjs';

const CONTATO = 'mailto:suporte@exemplo.test';

/** Sorteia até achar um par cuja chave privada começa com o byte zero. */
function parComZeroAEsquerda() {
  for (let i = 0; i < 100_000; i++) {
    const ecdh = createECDH('prime256v1');
    ecdh.generateKeys();
    if (ecdh.getPrivateKey().length < 32) return ecdh;
  }
  throw new Error('Nenhum par com zero à esquerda sorteado.');
}

describe('chaves VAPID com 32 bytes', () => {
  it('par com zero à esquerda: a chave privada sai com 32 bytes e a API aceita', () => {
    const ecdh = parComZeroAEsquerda();
    // Sem a correção, este par era recusado.
    const semCorrecao = { publicKey: ecdh.getPublicKey().toString('base64url'), privateKey: ecdh.getPrivateKey().toString('base64url') };
    expect(problemaNasChavesVapid({ ...semCorrecao, subject: CONTATO })).toBe('WEB_PUSH_VAPID_PRIVATE_KEY');

    const chaves = chavesVapidDoPar(ecdh);
    expect(Buffer.from(chaves.privateKey, 'base64url')).toHaveLength(32);
    expect(problemaNasChavesVapid({ ...chaves, subject: CONTATO })).toBeNull();
  });

  it('o valor da chave não muda: só os zeros à esquerda voltam', () => {
    const curta = Buffer.from([0x01, 0x02]);
    const cheia = privadaCom32Bytes(curta);
    expect(cheia).toHaveLength(32);
    expect(cheia.subarray(30)).toEqual(curta);
    expect(cheia.subarray(0, 30).every((b) => b === 0)).toBe(true);
    const ja32 = Buffer.alloc(32, 9);
    expect(privadaCom32Bytes(ja32)).toEqual(ja32);
    expect(() => privadaCom32Bytes(Buffer.alloc(33, 1))).toThrow();
  });

  it('muitos pares novos: todos com 32 bytes e aceitos pela API', () => {
    for (let i = 0; i < 2_000; i++) {
      const chaves = gerarChavesVapid();
      expect(problemaNasChavesVapid({ ...chaves, subject: CONTATO })).toBeNull();
    }
  });

  it('chave existente de 32 bytes continua igual (nada é trocado)', () => {
    const ecdh = createECDH('prime256v1');
    ecdh.setPrivateKey(Buffer.alloc(32, 0x42));
    expect(chavesVapidDoPar(ecdh).privateKey).toBe(Buffer.alloc(32, 0x42).toString('base64url'));
  });
});
