// Download (egress) do B2 pelo backup e pela conferência mensal (lote B1),
// em meses simulados, contra a franquia gratuita de 3 vezes o armazenamento
// médio do ciclo. Modelo em estimativa-download-b2.ts; números no roteiro
// docs/runbooks/backup-piloto-automatico.md, seção 12.
//
// Prova que a conferência diária da integridade (que baixa o dump e o
// manifesto a cada execução) cabe na franquia no regime estável, mesmo com
// reexecuções, falhas e crescimento do banco, e mostra o único ponto de
// risco: o primeiro ciclo, quando a ativação é tardia e quase nada está
// guardado ainda. O arquivo de folga do roteiro (seção 3.2) resolve.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { RegraDeCicloDeVida } from './simulador-b2.js';
import { estimarDownloadDoB2, type CenarioDoDia, type OpcoesDaEstimativa } from './estimativa-download-b2.js';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { lifecycleRules: regras } = JSON.parse(readFileSync(path.join(raiz, 'docs/runbooks/backup-piloto/regras-ciclo-de-vida.json'), 'utf8')) as {
  lifecycleRules: RegraDeCicloDeVida[];
};

// Tamanhos cifrados de dezembro de 2026, arredondados para cima.
const TAMANHOS = { dump: 300_000, manifesto: 20_000, resumo: 2_000, consumo: 300 };
const FOLGA = 100_000_000;
/** Falhas no meio, reexecuções e pausas espalhadas, como em retencao-b2.spec.ts. */
const realista = (dia: number): CenarioDoDia => (dia % 41 === 10 ? 'pausa' : dia % 17 === 5 ? 'falha_no_meio' : dia % 23 === 7 ? 'reexecucao' : 'normal');
const estimar = (op: Partial<OpcoesDaEstimativa>) => estimarDownloadDoB2({ regras, tamanhos: TAMANHOS, diaDaAtivacao: 1, meses: 14, cenarioDo: realista, ...op });

describe('download do B2: regime estável', () => {
  const meses = estimar({});

  it('cabe na franquia todo mês, com folga larga depois do primeiro', () => {
    expect(meses[0].uso).toBeLessThan(1);
    for (const m of meses.slice(1)) expect(m.uso).toBeLessThan(0.4);
  });

  it('a conferência diária da integridade é a maior parte do download, não a conferência mensal', () => {
    for (const m of meses.slice(1)) {
      expect(m.baixado.conferenciaDiaria / m.baixado.total).toBeGreaterThan(0.65);
      expect(m.baixado.conferenciaMensal / m.baixado.total).toBeLessThan(0.05);
      expect(m.baixado.resumos).toBeGreaterThan(0);
      expect(m.baixado.listagens).toBeGreaterThan(0);
    }
  });

  it('cerca de 12 a 15 MB por mês e menos de 200 MB por ano: menos de US$ 0,01 mesmo se tudo fosse cobrado', () => {
    for (const m of meses.slice(1)) {
      expect(m.baixado.total).toBeGreaterThan(11_000_000);
      expect(m.baixado.total).toBeLessThan(15_000_000);
    }
    const ano = meses.slice(1, 13).reduce((s, m) => s + m.baixado.total, 0);
    expect(ano).toBeLessThan(200_000_000);
    expect((ano / 1e9) * 0.01).toBeLessThan(0.01);
  });
});

describe('download do B2: crescimento, falhas e reexecuções', () => {
  it.each([
    ['10% ao mês', 0.1, 14],
    ['50% ao mês (o limiar do aviso de crescimento, todo mês)', 0.5, 6],
  ])('crescimento de %s: a franquia cresce junto', (_nome, crescimentoMensal, meses) => {
    for (const m of estimar({ crescimentoMensal, meses }).slice(1)) expect(m.uso).toBeLessThan(0.45);
  });

  it('uma reexecução a cada dois dias ainda cabe', () => {
    const meses = estimar({ meses: 6, cenarioDo: (d) => (d % 2 ? 'reexecucao' : 'normal') });
    expect(meses[0].uso).toBeLessThan(1);
    for (const m of meses.slice(1)) expect(m.uso).toBeLessThan(0.45);
  });
});

describe('download do B2: primeiro ciclo', () => {
  it('ativação no começo do mês cabe; ativação tardia, sem folga, passa da franquia do primeiro ciclo', () => {
    expect(estimar({ diaDaAtivacao: 1, meses: 2 })[0].uso).toBeLessThan(1);
    for (const dia of [15, 20, 25, 31]) {
      const [primeiro, segundo] = estimar({ diaDaAtivacao: dia, meses: 2 });
      expect(primeiro.uso).toBeGreaterThan(1);
      // O excesso é pequeno em dinheiro, mas um teto de US$ 0 bloqueia o download
      // da conferência diária e o backup falha até o ciclo virar.
      expect(primeiro.baixado.total - primeiro.franquia).toBeLessThan(5_000_000);
      expect(segundo.uso).toBeLessThan(1);
    }
  });

  it.each([1, 5, 10, 15, 20, 25, 28, 31])('com o arquivo de folga de 100 MB, ativação no dia %i fica abaixo de 15%% da franquia', (diaDaAtivacao) => {
    for (const m of estimar({ diaDaAtivacao, meses: 3, folga: FOLGA })) expect(m.uso).toBeLessThan(0.15);
  });

  it('a folga ocupa 1% dos 10 GB gratuitos e o total guardado fica longe do aviso de 1 GB', () => {
    const meses = estimar({ meses: 14, folga: FOLGA, crescimentoMensal: 0.1 });
    for (const m of meses) expect(m.armazenamentoNoFim).toBeLessThan(200_000_000);
  });
});
