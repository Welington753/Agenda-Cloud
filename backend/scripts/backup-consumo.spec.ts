// Orçamento de transferência do Neon, consumo acumulado, armazenamento e
// pausa do backup agendado (lote B1). Só funções puras, sem rede.
import { describe, expect, it } from 'vitest';
import { Parada } from './entrada-oculta.mjs';
import { parar } from './operacao-piloto.mjs';
import {
  ARMAZENAMENTO_LIMITE_BYTES,
  CONSULTAS_FIXAS_BYTES,
  ORCAMENTO_DIARIO_BYTES,
  ORCAMENTO_MENSAL_BYTES,
  avaliarArmazenamento,
  avaliarConsumo,
  chaveDeConsumo,
  diasRestantesNoMes,
  estimarTransferencia,
  lerChaveDeConsumo,
  pausaAtiva,
  prefixoDeConsumo,
  somarConsumo,
} from './backup-consumo.mjs';

const MB = 1_000_000;

function codigo(fn: () => unknown): string {
  try {
    fn();
  } catch (erro) {
    if (erro instanceof Parada) return erro.message;
    throw erro;
  }
  return 'sem erro';
}

describe('orçamento', () => {
  it('10% dos 5 GB do Neon: 500 MB por mês, cerca de 16 MB por dia', () => {
    expect(ORCAMENTO_MENSAL_BYTES).toBe(500 * MB);
    expect(ORCAMENTO_DIARIO_BYTES).toBe(16_129_032);
  });

  it('estimativa: SQL plano com 25% de margem e as consultas fixas (o dump de hoje dá cerca de 0,6 MB)', () => {
    expect(estimarTransferencia(468_000)).toBe(585_000 + CONSULTAS_FIXAS_BYTES);
    expect(estimarTransferencia(0)).toBe(CONSULTAS_FIXAS_BYTES);
  });
});

describe('registro de consumo (valor na chave)', () => {
  const agora = new Date('2026-12-16T06:17:05.123Z');
  it('chave por mês, com carimbo, execução, base e bytes', () => {
    expect(chaveDeConsumo(agora, '987-2', 'estimada', 635_000.4)).toBe('piloto/consumo/2026/12/20261216T061705Z-987-2-estimada-635000.json');
    expect(prefixoDeConsumo(agora)).toBe('piloto/consumo/2026/12/');
    expect(lerChaveDeConsumo('piloto/consumo/2026/12/20261216T061705Z-987-2-estimada-635000.json')).toEqual({
      carimbo: '20261216T061705Z',
      execucao: '987-2',
      base: 'estimada',
      bytes: 635_000,
    });
    expect(lerChaveDeConsumo('piloto/consumo/2026/12/qualquer.json')).toBeNull();
    expect(() => chaveDeConsumo(agora, '1', 'medida' as never, 1)).toThrow();
  });

  it('soma o mês inteiro, inclusive manuais, reexecuções, falhas e pausas; a última estimada é a mais recente', () => {
    const chaves = [
      'piloto/consumo/2026/12/20261201T061700Z-1-1-estimada-600000.json',
      'piloto/consumo/2026/12/20261201T070500Z-1-2-estimada-610000.json',
      'piloto/consumo/2026/12/20261202T061700Z-2-1-presumida-610000.json',
      'piloto/consumo/2026/12/20261203T061700Z-3-1-sem-neon-0.json',
      'piloto/consumo/2026/12/20261204T150000Z-a1b2c3d4-estimada-620000.json',
      'piloto/consumo/2026/12/lixo.txt',
    ];
    expect(somarConsumo(chaves)).toEqual({ total: 2_440_000, execucoes: 5, ultimaEstimada: 620_000 });
    expect(somarConsumo([])).toEqual({ total: 0, execucoes: 0, ultimaEstimada: null });
  });
});

describe('avaliarConsumo', () => {
  const agora = new Date('2026-12-10T06:17:00Z');
  const base = { agora, estimativaDestaExecucao: 635_000, porExecucao: 635_000, baseDeCrescimento: null };

  it('dias restantes no mês UTC', () => {
    expect(diasRestantesNoMes(agora)).toBe(21);
    expect(diasRestantesNoMes(new Date('2027-02-28T23:00:00Z'))).toBe(0);
    expect(diasRestantesNoMes(new Date('2028-02-01T00:00:00Z'))).toBe(28);
  });

  it('o tamanho de hoje fica bem abaixo de qualquer nível', () => {
    const r = avaliarConsumo({ ...base, acumuladoMes: 10 * 635_000 });
    expect(r.nivel).toBe('normal');
    expect(r.avisos).toEqual([]);
    expect(r.projetadoMes).toBe(31 * 635_000);
    expect(r.crescimento).toBe('sem base');
  });

  it.each([
    ['atenção pelo diário (8,1 MB)', { estimativaDestaExecucao: 8.1 * MB, porExecucao: 0.6 * MB, acumuladoMes: 9 * MB }, 'CONSUMO_ATENCAO'],
    ['alto pelo diário (13 MB)', { estimativaDestaExecucao: 13 * MB, porExecucao: 0.6 * MB, acumuladoMes: 14 * MB }, 'CONSUMO_ALTO'],
    ['acima pelo diário (16,2 MB)', { estimativaDestaExecucao: 16.2 * MB, porExecucao: 0.6 * MB, acumuladoMes: 17 * MB }, 'CONSUMO_ACIMA_DO_ORCAMENTO'],
    ['atenção pelo mês projetado (250 MB)', { estimativaDestaExecucao: 0.6 * MB, porExecucao: 0.6 * MB, acumuladoMes: 238 * MB }, 'CONSUMO_ATENCAO'],
    ['alto pelo acumulado (muitas reexecuções manuais)', { estimativaDestaExecucao: 0.6 * MB, porExecucao: 0.6 * MB, acumuladoMes: 401 * MB }, 'CONSUMO_ALTO'],
    ['acima pelo mês projetado', { estimativaDestaExecucao: 5 * MB, porExecucao: 5 * MB, acumuladoMes: 400 * MB }, 'CONSUMO_ACIMA_DO_ORCAMENTO'],
    ['execução sem estimativa projeta pela presumida', { estimativaDestaExecucao: null, porExecucao: 12 * MB, acumuladoMes: 0 }, 'CONSUMO_ATENCAO'],
  ])('%s', (_caso, ajuste, nivel) => {
    const r = avaliarConsumo({ ...base, ...ajuste });
    expect(r.nivel).toBe(nivel);
    expect(r.avisos).toEqual([nivel]);
  });

  it('crescimento acima de 50% contra o mensal anterior', () => {
    expect(avaliarConsumo({ ...base, acumuladoMes: 0, baseDeCrescimento: 400_000 }).avisos).toEqual(['CRESCIMENTO']);
    const r = avaliarConsumo({ ...base, acumuladoMes: 0, baseDeCrescimento: 600_000 });
    expect(r.avisos).toEqual([]);
    expect(r.crescimento).toBe(0.058);
  });
});

describe('avaliarArmazenamento (todas as versões)', () => {
  const agora = new Date('2026-12-16T06:17:00Z');
  const v = (chave: string, tamanho: number, diasAtras: number) => ({ chave, tamanho, ultimaModificacao: new Date(agora.getTime() - diasAtras * 86_400_000).toISOString() });

  it('soma versões atuais e escondidas; marcadores só contam', () => {
    const r = avaliarArmazenamento(
      { versoes: [v('piloto/diario/a', 100, 1), v('piloto/diario/a', 100, 37.5), v('piloto/mensal/b', 50, 300), v('piloto/consumo/c', 3, 30)], marcadores: 2 },
      agora,
    );
    expect(r).toMatchObject({ bytesTotais: 253, versoes: 4, marcadores: 2, avisos: [] });
    expect(r.maisAntigoDias).toEqual({ diario: 37.5, mensal: 300, consumo: 30 });
  });

  it.each([
    [[v('piloto/diario/a', ARMAZENAMENTO_LIMITE_BYTES + 1, 1)], 'ARMAZENAMENTO_ACIMA_DO_LIMITE'],
    [[v('piloto/diario/a', 1, 41)], 'ARMAZENAMENTO_CICLO_DE_VIDA_ATRASADO'],
    [[v('piloto/consumo/a', 1, 41)], 'ARMAZENAMENTO_CICLO_DE_VIDA_ATRASADO'],
    [[v('piloto/mensal/a', 1, 406)], 'ARMAZENAMENTO_CICLO_DE_VIDA_ATRASADO'],
  ])('aviso %#', (versoes, aviso) => {
    expect(avaliarArmazenamento({ versoes }, agora).avisos).toEqual([aviso]);
  });
});

describe('pausaAtiva (decisão do responsável, com prazo)', () => {
  const agora = new Date('2026-12-16T06:17:00Z');
  it('sem pausa, ou pausa vencida: o backup roda', () => {
    expect(pausaAtiva('', agora, parar)).toBeNull();
    expect(pausaAtiva(undefined, agora, parar)).toBeNull();
    expect(pausaAtiva('2026-12-15', agora, parar)).toBeNull();
  });
  it('vale até o fim do dia UTC informado, no máximo 7 dias à frente', () => {
    expect(pausaAtiva('2026-12-16', agora, parar)).toBe('2026-12-16');
    expect(pausaAtiva('2026-12-23', agora, parar)).toBe('2026-12-23');
  });
  it.each([
    ['2026-12-24', 'ERR_PAUSA_ACIMA_DE_7_DIAS'],
    ['2027-06-01', 'ERR_PAUSA_ACIMA_DE_7_DIAS'],
    ['16/12/2026', 'ERR_PAUSA_INVALIDA'],
    ['2026-02-30', 'ERR_PAUSA_INVALIDA'],
    ['sempre', 'ERR_PAUSA_INVALIDA'],
  ])('recusa %s', (valor, esperado) => {
    expect(codigo(() => pausaAtiva(valor, agora, parar))).toBe(esperado);
  });
});
