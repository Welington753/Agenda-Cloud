// Tipos de backup-consumo.mjs, para os specs em TypeScript.
import type { Armazenamento, Consumo, VersaoListada } from './backup-agendado-lib.mjs';

export const TRANSFERENCIA_NEON_MENSAL_BYTES: number;
export const ORCAMENTO_MENSAL_BYTES: number;
export const ORCAMENTO_DIARIO_BYTES: number;
export const MARGEM_DE_PROTOCOLO: number;
export const CONSULTAS_FIXAS_BYTES: number;
export const ESTIMATIVA_PRESUMIDA_PADRAO_BYTES: number;
export const NIVEIS: { codigo: string; fracao: number }[];
export const CRESCIMENTO_MAXIMO: number;
export const ARMAZENAMENTO_LIMITE_BYTES: number;
export const IDADE_MAXIMA_DIAS: { diario: number; consumo: number; mensal: number };
export const PAUSA_MAXIMA_DIAS: number;

export function estimarTransferencia(bytesDoSqlPlano: number): number;
export function chaveDeConsumo(agora: Date, execucao: string, base: 'estimada' | 'presumida' | 'sem-neon', bytes: number): string;
export function prefixoDeConsumo(agora: Date): string;
export function lerChaveDeConsumo(chave: string): { carimbo: string; execucao: string; base: string; bytes: number } | null;
export function somarConsumo(chaves: string[]): { total: number; execucoes: number; ultimaEstimada: number | null };
export function diasRestantesNoMes(agora: Date): number;
export function avaliarConsumo(args: {
  agora: Date;
  estimativaDestaExecucao: number | null;
  porExecucao: number;
  acumuladoMes: number;
  baseDeCrescimento: number | null;
}): Consumo;
export function avaliarArmazenamento(listagem: { versoes: Pick<VersaoListada, 'chave' | 'tamanho' | 'ultimaModificacao'>[]; marcadores?: number }, agora: Date): Armazenamento;
export function pausaAtiva(valor: string | undefined, agora: Date, parar: (codigo: string) => never): string | null;
