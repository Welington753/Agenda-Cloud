// Tipos de conferencia-mensal-lib.mjs, para os specs em TypeScript.
import type { Buscar } from './backup-agendado-lib.mjs';

export const FORMATO_DO_REGISTRO: string;

export interface ServidorDescartavel {
  pasta: string;
  porta: number;
  usuario: string;
  senha: string;
  ca: string;
}
export interface SaidaDaRecuperacao {
  codigo: number | null;
  texto: string;
}
export interface Processo {
  on(sinal: string, f: () => void): unknown;
  off(sinal: string, f: () => void): unknown;
  exit(codigo: number): unknown;
  exitCode?: number | string | null;
}
export interface DependenciasDaConferencia {
  log?: (linha: string) => void;
  criarServidor?: (pasta: string, pgBin: string) => Promise<ServidorDescartavel>;
  descartarServidor?: (servidor: { pasta: string }, pgBin: string) => boolean;
  criarBanco?: (servidor: ServidorDescartavel) => Promise<void>;
  recuperar?: (variaveis: Record<string, string>) => Promise<SaidaDaRecuperacao>;
  sinalizar?: (url: string, sinal: 'start' | 'ok' | 'fail', opcoes?: { buscar?: Buscar; codigos?: string[] }) => Promise<boolean>;
  gravarRegistro?: (pasta: string, registro: Record<string, unknown>) => void;
  apagarPasta?: (pasta: string) => void;
  pastaTemporaria?: string;
  agora?: () => Date;
  processo?: Processo | null;
}
export interface ResultadoDaConferencia {
  aprovada: boolean;
  codigo: string | null;
  outrosCodigos: string[];
  pastaRegistro: string | null;
}

export function rodarRecuperacao(variaveis: Record<string, string>, opcoes?: { systemRoot?: string }): Promise<SaidaDaRecuperacao>;
export function criarBancoDeConferencia(servidor: ServidorDescartavel): Promise<void>;
export function executarConferencia(env: Record<string, string | undefined>, dependencias?: DependenciasDaConferencia): Promise<ResultadoDaConferencia>;
