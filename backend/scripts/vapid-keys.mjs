// Par de chaves VAPID (P-256) para o Web Push, só com `node:crypto`. Usado
// por generate-vapid-keys.mjs; testado em vapid-keys.spec.ts.
//
// A chave privada é o escalar de 32 bytes (RFC 8292 e RFC 7518: `d` sempre
// com o tamanho cheio). `ECDH.getPrivateKey()` devolve o número SEM os zeros
// à esquerda: em cerca de 1 a cada 256 pares sai com 31 bytes (ou menos), e
// a API recusa a chave (`problemaNasChavesVapid` exige 32). Aqui os zeros
// voltam à esquerda; o valor da chave é o mesmo.
import { createECDH } from 'node:crypto';

export const TAMANHO_DA_CHAVE_PRIVADA = 32;

/** Escalar privado com os zeros à esquerda restaurados até 32 bytes. */
export function privadaCom32Bytes(privada) {
  if (privada.length > TAMANHO_DA_CHAVE_PRIVADA) throw new Error('Chave privada P-256 maior que 32 bytes.');
  return Buffer.concat([Buffer.alloc(TAMANHO_DA_CHAVE_PRIVADA - privada.length), privada]);
}

/** Chaves em base64url de um par ECDH P-256 já gerado. */
export function chavesVapidDoPar(ecdh) {
  return {
    publicKey: ecdh.getPublicKey().toString('base64url'),
    privateKey: privadaCom32Bytes(ecdh.getPrivateKey()).toString('base64url'),
  };
}

/** Um par novo. */
export function gerarChavesVapid() {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return chavesVapidDoPar(ecdh);
}
