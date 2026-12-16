// Tipos de lote.mjs para o spec (o módulo continua .mjs).
export interface TabelaFotografada {
  linhas: number;
  md5: string;
  colunas: string[];
}
export interface Estrutura {
  tabelas: Record<string, TabelaFotografada>;
  enums: Record<string, string[]>;
  funcoes: string[];
  gatilhos: string[];
  restricoes: Record<string, string>;
  indices: Record<string, string>;
  colunaNovaPreenchida: number | null;
}
export interface EstadoManual {
  tentativas: number;
  abertasAgora: number;
  reservadas: number;
  tarefasManuais: number;
}
export interface PapelDeBackup {
  existe: boolean;
  padraoDoMigrador: boolean;
  leTabelaNova: boolean | null;
}
export const CANDIDATA: string;
export const ANTERIOR_API: string;
export const ANTERIOR_WEB: string;
export const CAMINHOS_PUBLICADOS: string[];
export const FORA_DO_CODIGO_PUBLICADO: string[];
export const CAMINHOS_DO_WEB: string[];
export const MIGRATIONS_ANTES: number;
export const PENDENTES: string[];
export const MIGRATIONS_DEPOIS: number;
export const ULTIMA_ANTES: string;
export const ENUM_ALTERADO: string;
export const VALOR_NOVO_DO_ENUM: string;
export const TABELA_NOVA: string;
export const COLUNAS_DA_TABELA_NOVA: string[];
export const TABELA_ALTERADA: string;
export const COLUNA_NOVA: string;
export const RESTRICOES_NOVAS: string[];
export const RESTRICAO_ALTERADA: string;
export const ESTADOS_MANUAIS: string[];
export const INDICES_NOVOS: string[];
export function esquemaDoBanco(aplicadas: string[], compiladas: string[]): number | null;
export function divergenciasDaMigracao(antes: Estrutura, depois: Estrutura): string[];
export function avaliarRetorno(
  manual: EstadoManual | null,
  ensaioAprovado: boolean,
): { permitido: boolean; impedem: string[]; avisos: string[] };
export function problemaDoBackupAutomatico(papel: PapelDeBackup | null, migrado: boolean): string | null;
export function estadoDoBackupAutomatico(
  papel: PapelDeBackup | null,
  migrado: boolean,
): 'nao_verificado' | 'nao_configurado' | 'configurado' | `com_erro:${string}`;
