// Tipos de chave.mjs, para os specs em TypeScript do backend
// (backend/scripts/chave-caixa-manifesto.spec.ts e
// backend/test/chave-caixa-contrato.db-e2e-spec.ts).
export class Recusa extends Error {}
export const PASSOS: string[];
export const RAMO_REVISADO: string;
export const MANIFESTO: string;
export const MIGRACAO_DA_CHAVE: string;
export const PASTA_DA_FERRAMENTA: string;
export type Contrato = { desde: string; pgMaior: number; md5: string };
export function lerManifesto(texto: string): string[];
export function conferirSha(texto: string): string;
export function modoDeExecucao(modo: string | undefined, host: string): 'piloto' | 'ensaio';
export function conferirVersoes(opcoes: {
  git: (args: string[]) => { status: number; stdout: string };
  sha: string;
  modo: 'piloto' | 'ensaio';
}): { ferramenta: string; aplicacao: string; manifesto: string[] };
export function lerContratos(texto: string): Contrato[];
export function contratosAplicaveis(versoes: Contrato[], manifesto: readonly string[]): { pgMaior: number; md5: string }[];
export function gitEm(pasta: string): (args: string[]) => { status: number; stdout: string };
