// Tipos de lote.mjs para o spec (o módulo continua .mjs).
export interface TabelaFotografada {
  linhas: number;
  md5: string;
  colunas: string[];
  foraDoPadrao?: number;
}
export interface Fotografia {
  tabelas: Record<string, TabelaFotografada>;
  enums: Record<string, string[]>;
}
export interface RespostaColetada {
  ok: boolean;
  status?: number | null;
  code?: string | null;
  sha256?: string;
  resumo?: unknown;
  campos?: Record<string, string>;
}
export interface ColetaDeAcessos {
  opcoes: unknown;
  tabelasAlteradas: string[];
  vinculos: { membershipId: string; role: string; status: string; respostas: Record<string, RespostaColetada> }[];
}
export const CANDIDATA: string;
export const ANTERIOR: string;
export const CAMINHOS_PUBLICADOS: string[];
export const MIGRATIONS_ANTES: number;
export const PENDENTES: string[];
export const MIGRATIONS_DEPOIS: number;
export function esquemaDoBackup(aplicadas: string[], compiladas: string[]): number | null;
export const COLUNAS_NOVAS: Record<string, Record<string, string | null>>;
export const TABELAS_NOVAS: string[];
export const ENUMS_NOVOS: Record<string, string[]>;
export const CAMPOS_NOVOS: Record<string, string[]>;
export function divergenciasDaMigracao(antes: Fotografia, depois: Fotografia): string[];
export function avaliarRetorno(contagens: { condicao: string; total: number }[], ensaioAprovado: boolean): { permitido: boolean; impedem: string[] };
export function compararAcessos(antes: ColetaDeAcessos, depois: ColetaDeAcessos, afetadosServicos: string[]): { intencionais: Record<string, number>; inexplicadas: string[] };
