// Tipos de vapid-keys.mjs, para o spec em TypeScript.
import type { ECDH } from 'node:crypto';

export const TAMANHO_DA_CHAVE_PRIVADA: number;
export function privadaCom32Bytes(privada: Buffer): Buffer;
export function chavesVapidDoPar(ecdh: ECDH): { publicKey: string; privateKey: string };
export function gerarChavesVapid(): { publicKey: string; privateKey: string };
