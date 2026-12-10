// Tipos de lote.mjs para o spec (o módulo continua .mjs).
export interface TabelaFotografada {
  linhas: number;
  md5: string;
  colunas: string[];
}
export interface Chave {
  linhas: number;
  ligada: boolean | null;
}
export interface Estrutura {
  tabelas: Record<string, TabelaFotografada>;
  enums: Record<string, string[]>;
  funcoes: string[];
  gatilhos: string[];
  chave: Chave | null;
}
export const CANDIDATA: string;
export const ANTERIOR_API: string;
export const ANTERIOR_WEB: string;
export const CAMINHOS_PUBLICADOS: string[];
export const CAMINHOS_DA_API: string[];
export const MIGRATIONS_ANTES: number;
export const PENDENTE: string;
export const MIGRATIONS_DEPOIS: number;
export const TABELA_NOVA: string;
export const FUNCOES_NOVAS: string[];
export const GATILHOS_NOVOS: string[];
export function esquemaDoBanco(aplicadas: string[], compiladas: string[]): number | null;
export function divergenciasDaMigracao(antes: Estrutura, depois: Estrutura): string[];
export function avaliarRetorno(chave: Chave | null, ensaioAprovado: boolean): { permitido: boolean; impedem: string[] };
