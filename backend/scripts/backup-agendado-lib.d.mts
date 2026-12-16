// Tipos de backup-agendado-lib.mjs, para os specs em TypeScript.
import type { Destino, Fotografia } from './operacao-piloto.mjs';

export const REPOSITORIO_DE_OPERACAO: string;
export const REPOSITORIO_PUBLICO: string;
export const PAPEL_DE_BACKUP: string;
export const RETENCAO_DIARIA_DIAS: number;
export const RETENCAO_MENSAL_MESES: number;
export const ARQUIVOS: { dump: string; manifesto: string; resumo: string };
export const HASH_VAZIO: string;

export type DestinoLocal = Destino & { ca?: string; caArquivo?: string };
export interface Configuracao {
  modo: 'piloto' | 'ensaio';
  repositorio: string;
  apiDoGitHub: string;
  tokenDoGitHub: string;
  execucao: string;
  origem: DestinoLocal;
  restauracao: DestinoLocal;
  armazenamento: { endpoint: string; regiao: string; bucket: string; chaveId: string; chaveSecreta: string };
  monitores: { backup: string; avisos: string };
  pausaAte: string;
  teste: '' | 'falha';
  destinatario: string;
  commit: string;
  pastaTemporaria: string;
  binarios: { pgDump: string; pgRestore: string; age: string };
}
export interface ResultadoDoProcesso {
  codigo: number | null;
  stdout: string;
  stderr: string;
}
export type Executar = (executavel: string, args: string[], env?: Record<string, string>) => Promise<ResultadoDoProcesso>;
export type Buscar = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: Buffer; signal?: AbortSignal }) => Promise<Response>;
export interface Resumo {
  formato: string;
  completo: true;
  tipo: 'diario' | 'mensal';
  pontoDeRecuperacao: string;
  retencaoAte: string;
  commit: string;
  execucao: string;
  pgDump: number;
  servidor: string;
  tabelas: number;
  dumpClaroBytes: number;
  consumo: (Consumo & { execucoesNoMes: number; base: string }) | null;
  armazenamento: Armazenamento | null;
  avisos: string[];
  objetos: Record<'dump' | 'manifesto', { chave: string; versao: string; bytes: number; sha256: string }>;
  duracoesMs: Record<string, number>;
}

export interface Consumo {
  estimativaDestaExecucao: number | null;
  acumuladoMes: number;
  projetadoMes: number;
  orcamentoMensal: number;
  orcamentoDiario: number;
  nivel: string;
  crescimento: number | 'sem base';
  avisos: string[];
}
export interface Armazenamento {
  bytesTotais: number;
  versoes: number;
  marcadores: number;
  limite: number;
  maisAntigoDias: Record<string, number>;
  avisos: string[];
}
export interface VersaoListada {
  chave: string;
  versao: string;
  tamanho: number;
  ultimaModificacao: string;
  atual: boolean;
}

export function conferirMonitor(bruta: string, modo: 'piloto' | 'ensaio', nome?: string): string;
export function conferirLoopback(bruta: string, caArquivo: string | undefined, codigo: string): DestinoLocal;
export function destinoDaRecuperacao(bruta: string, caArquivo?: string): DestinoLocal;
export function lerConfiguracao(env: Record<string, string | undefined>): Configuracao;
export function segredosDa(config: Configuracao): string[];
export function limparDetalhe(texto: unknown, segredos: string[], limite?: number): string;
export function conferirRepositorioPrivado(config: Configuracao, buscar?: Buscar): Promise<void>;
export function avaliarPapelSomenteLeitura(estado: Record<string, boolean | number> | undefined): string[];
export function prefixoMensal(agora: Date): string;
export function planoDoObjeto(
  agora: Date,
  execucao: string,
  opcoes?: { mensalDoMesExiste?: boolean },
): { tipo: 'diario' | 'mensal'; prefixo: string; retencaoAte: Date };
export function assinarS3(args: {
  metodo: string;
  url: string;
  cabecalhos?: Record<string, string>;
  hashDoCorpo: string;
  chaveId: string;
  chaveSecreta: string;
  regiao: string;
  servico?: string;
  agora: Date;
}): Record<string, string>;
export function clienteS3(
  armazenamento: Configuracao['armazenamento'],
  deps?: { buscar?: Buscar; agora?: () => Date },
): {
  enviar(chave: string, corpo: Buffer, opcoes: { retencaoAte: Date; tipo?: string }): Promise<{ status: number; ok: boolean; versao: string | null }>;
  conferir(chave: string, versao?: string): Promise<{ status: number; cabecalhos: Record<string, string> }>;
  baixar(chave: string, versao?: string): Promise<{ status: number; corpo: Buffer | null }>;
  listar(prefixo: string): Promise<{ status: number; chaves: string[] | null }>;
  listarVersoes(prefixo: string): Promise<{ status: number | string; versoes: VersaoListada[] | null; marcadores: number }>;
};
export function conferirObjetoEnviado(
  head: { status: number | string; cabecalhos: Record<string, string> },
  esperado: { bytes: number; sha256: string; retencaoAte: Date; versao?: string },
): string[];
export const executar: Executar;
export function versaoMaior(saida: string | undefined): number | null;
export function sinalizarMonitor(url: string, sinal: 'start' | 'ok' | 'fail', opcoes?: { buscar?: Buscar; codigos?: string[] }): Promise<boolean>;
export function restaurarEConferir(args: {
  dump: string;
  servidor: DestinoLocal;
  nomeDoBanco: string;
  esperado: Fotografia;
  pgRestore: string;
  criarBanco: boolean;
  executarProcesso?: Executar;
  log: (linha: string) => void;
  segredos?: string[];
  aposRestaurar?: (destino: DestinoLocal) => Promise<void>;
}): Promise<{ tabelas: number }>;
export function executarBackup(
  config: Configuracao,
  deps?: {
    executarProcesso?: Executar;
    buscar?: Buscar;
    agora?: () => Date;
    log?: (linha: string) => void;
    aoExportarSnapshot?: () => Promise<void>;
    aposRestaurar?: (destino: DestinoLocal) => Promise<void>;
    esperar?: (ms: number) => Promise<void>;
  },
): Promise<Resumo & { monitoramento: 'ok' | 'falhou' }>;
