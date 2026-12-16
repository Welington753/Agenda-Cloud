// Retenção e ciclo de vida do backup em dias simulados (lote B1), sem rede:
// o plano de cada execução vem do script de verdade (planoDoObjeto,
// chaveDeConsumo, avaliarArmazenamento) e o bucket é o modelo de
// simulador-b2.ts, com as regras de docs/runbooks/backup-piloto/
// regras-ciclo-de-vida.json. Prova que nada some antes da data de retenção,
// que diários e mensais saem quando devem e que o armazenamento tem teto.
// O B2 real só é provado na ativação (roteiro, seção 4).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ARQUIVOS, planoDoObjeto, prefixoMensal, RETENCAO_DIARIA_DIAS } from '../scripts/backup-agendado-lib.mjs';
import { avaliarArmazenamento, chaveDeConsumo } from '../scripts/backup-consumo.mjs';
import { BucketSimulado, DIA_MS, type RegraDeCicloDeVida } from './simulador-b2.js';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { lifecycleRules: REGRAS } = JSON.parse(readFileSync(path.join(raiz, 'docs/runbooks/backup-piloto/regras-ciclo-de-vida.json'), 'utf8')) as {
  lifecycleRules: RegraDeCicloDeVida[];
};

const TAMANHOS = { dump: 420_000, manifesto: 30_000, resumo: 2_000, consumo: 300 };
const INICIO = Date.parse('2026-12-20T00:00:00Z');

type Cenario = 'normal' | 'falha_no_meio' | 'reexecucao' | 'pausa';
/** Um dia de calendário: falhas, reexecuções e pausas espalhadas. */
const cenarioDo = (dia: number): Cenario => (dia % 41 === 10 ? 'pausa' : dia % 17 === 5 ? 'falha_no_meio' : dia % 23 === 7 ? 'reexecucao' : 'normal');

/** Uma execução do backup no bucket simulado, com o plano real do script. */
function executar(bucket: BucketSimulado, agora: number, execucao: string, cenario: Cenario) {
  const quando = new Date(agora);
  const retencaoConsumo = agora + RETENCAO_DIARIA_DIAS * DIA_MS;
  if (cenario === 'pausa') {
    bucket.enviar(chaveDeConsumo(quando, execucao, 'sem-neon', 0), TAMANHOS.consumo, agora, retencaoConsumo);
    return;
  }
  const mensalDoMesExiste = bucket.listarAtuais(prefixoMensal(quando)).some((k) => k.endsWith(`/${ARQUIVOS.resumo}`));
  const plano = planoDoObjeto(quando, execucao, { mensalDoMesExiste });
  const ate = plano.retencaoAte.getTime();
  bucket.enviar(`${plano.prefixo}${ARQUIVOS.dump}`, TAMANHOS.dump, agora, ate);
  if (cenario !== 'falha_no_meio') {
    bucket.enviar(`${plano.prefixo}${ARQUIVOS.manifesto}`, TAMANHOS.manifesto, agora, ate);
    bucket.enviar(`${plano.prefixo}${ARQUIVOS.resumo}`, TAMANHOS.resumo, agora, ate);
  }
  bucket.enviar(chaveDeConsumo(quando, execucao, cenario === 'falha_no_meio' ? 'presumida' : 'estimada', 600_000), TAMANHOS.consumo, agora, retencaoConsumo);
}

/** `dias` dias: regras às 00:00 UTC, backup às 06:17, reexecução às 07:05. */
function simular(bucket: BucketSimulado, dias: number, regras: RegraDeCicloDeVida[], aoFimDoDia?: (dia: number, agora: number) => void) {
  for (let dia = 0; dia < dias; dia++) {
    const meiaNoite = INICIO + dia * DIA_MS;
    bucket.aplicarCicloDeVida(regras, meiaNoite);
    const cenario = cenarioDo(dia);
    executar(bucket, meiaNoite + (6 * 60 + 17) * 60_000, `${dia}-1`, cenario);
    if (cenario === 'reexecucao') executar(bucket, meiaNoite + (7 * 60 + 5) * 60_000, `${dia}-2`, 'normal');
    aoFimDoDia?.(dia, meiaNoite + DIA_MS - 1);
  }
}

const classe = (chave: string) => /^piloto\/(diario|mensal|consumo)\//.exec(chave)![1];
const idadeDias = (e: { enviadaEm: number; apagadaEm: number }) => (e.apagadaEm - e.enviadaEm) / DIA_MS;

describe.each([
  ['o B2 aceita esconder versão travada', true],
  ['o B2 só esconde depois do fim da trava', false],
])('retenção com as regras do roteiro, 450 dias (%s)', (_caso, esconderTravado) => {
  const bucket = new BucketSimulado({ retencaoPadraoDias: RETENCAO_DIARIA_DIAS, esconderTravado });
  const armazenamentoPorDia: number[] = [];
  const avisosPorDia: string[][] = [];
  simular(bucket, 450, REGRAS, (_dia, agora) => {
    const a = avaliarArmazenamento(bucket.listarVersoes('piloto/'), new Date(agora));
    armazenamentoPorDia.push(a.bytesTotais);
    avisosPorDia.push(a.avisos);
  });

  it('nenhuma versão é apagada antes da data de retenção', () => {
    expect(bucket.exclusoes.length).toBeGreaterThan(0);
    for (const e of bucket.exclusoes) expect(e.apagadaEm).toBeGreaterThanOrEqual(e.retencaoAte ?? 0);
  });

  it('diários e registros de consumo saem entre 37 e 39 dias; mensais entre 400 e 403', () => {
    const por = (c: string) => bucket.exclusoes.filter((e) => classe(e.chave) === c).map(idadeDias);
    for (const c of ['diario', 'consumo']) {
      expect(por(c).length).toBeGreaterThan(100);
      expect(Math.min(...por(c))).toBeGreaterThanOrEqual(37);
      expect(Math.max(...por(c))).toBeLessThan(39);
    }
    expect(por('mensal').length).toBeGreaterThan(0);
    expect(Math.min(...por('mensal'))).toBeGreaterThanOrEqual(400);
    expect(Math.max(...por('mensal'))).toBeLessThan(403);
  });

  it('regime estável: cerca de 37 dias de diários e 13 a 15 mensais completos', () => {
    const completos = (prefixo: string) => bucket.listarAtuais(prefixo).filter((k) => k.endsWith(`/${ARQUIVOS.resumo}`)).length;
    expect(completos('piloto/mensal/')).toBeGreaterThanOrEqual(13);
    expect(completos('piloto/mensal/')).toBeLessThanOrEqual(15);
    // Diários completos: os dias normais dos últimos ~37, menos os mensais e
    // as falhas, mais as reexecuções.
    expect(completos('piloto/diario/')).toBeGreaterThanOrEqual(30);
    expect(completos('piloto/diario/')).toBeLessThanOrEqual(40);
  });

  it('o armazenamento (todas as versões, inclusive escondidas) tem teto e nunca passa do limite', () => {
    const fim = armazenamentoPorDia.slice(-60);
    expect(Math.max(...fim) - Math.min(...fim)).toBeLessThan(2 * (TAMANHOS.dump + TAMANHOS.manifesto + TAMANHOS.resumo) * 2);
    expect(Math.max(...armazenamentoPorDia)).toBeLessThan(25_000_000);
    expect(avisosPorDia.flat()).toEqual([]);
  });
});

describe('sem as regras de ciclo de vida', () => {
  it('nada é apagado, o armazenamento cresce e o aviso de idade dispara', () => {
    const bucket = new BucketSimulado({ retencaoPadraoDias: RETENCAO_DIARIA_DIAS });
    const avisos: string[][] = [];
    const bytes: number[] = [];
    simular(bucket, 120, [], (_dia, agora) => {
      const a = avaliarArmazenamento(bucket.listarVersoes('piloto/'), new Date(agora));
      avisos.push(a.avisos);
      bytes.push(a.bytesTotais);
    });
    expect(bucket.exclusoes).toEqual([]);
    expect(bytes[119]).toBeGreaterThan(bytes[59] * 1.8);
    expect(avisos[39]).toEqual([]);
    expect(avisos[45]).toContain('ARMAZENAMENTO_CICLO_DE_VIDA_ATRASADO');
  });
});

describe('regra errada', () => {
  it.each([true, false])('esconder antes do fim da trava (10 dias) não apaga nada antes da data (esconderTravado=%s)', (esconderTravado) => {
    const bucket = new BucketSimulado({ retencaoPadraoDias: RETENCAO_DIARIA_DIAS, esconderTravado });
    const cedo = REGRAS.map((r) => (r.fileNamePrefix === 'piloto/diario/' ? { ...r, daysFromUploadingToHiding: 10 } : r));
    simular(bucket, 120, cedo);
    const diarios = bucket.exclusoes.filter((e) => classe(e.chave) === 'diario');
    expect(diarios.length).toBeGreaterThan(0);
    for (const e of diarios) {
      expect(e.apagadaEm).toBeGreaterThanOrEqual(e.retencaoAte!);
      expect(idadeDias(e)).toBeGreaterThanOrEqual(RETENCAO_DIARIA_DIAS);
    }
  });

  it('esconder tarde demais (100 dias): o aviso de idade dispara antes do armazenamento crescer muito', () => {
    const bucket = new BucketSimulado({ retencaoPadraoDias: RETENCAO_DIARIA_DIAS });
    const tarde = REGRAS.map((r) => (r.fileNamePrefix === 'piloto/diario/' ? { ...r, daysFromUploadingToHiding: 100 } : r));
    let primeiroAviso = -1;
    simular(bucket, 60, tarde, (dia, agora) => {
      if (primeiroAviso < 0 && avaliarArmazenamento(bucket.listarVersoes('piloto/'), new Date(agora)).avisos.includes('ARMAZENAMENTO_CICLO_DE_VIDA_ATRASADO')) primeiroAviso = dia;
    });
    expect(primeiroAviso).toBeGreaterThanOrEqual(40);
    expect(primeiroAviso).toBeLessThanOrEqual(41);
  });
});

describe('a chave do backup não apaga nem encurta a retenção', () => {
  const bucket = new BucketSimulado({ retencaoPadraoDias: RETENCAO_DIARIA_DIAS });
  const agora = INICIO;
  const v = bucket.enviar('piloto/diario/2026/12/20/061700Z-1-1/piloto-neondb.dump.age', 10, agora, agora + 35 * DIA_MS);

  it('sem deleteFiles, nenhuma exclusão', () => {
    expect(bucket.apagarVersao(v.chave, v.versao, agora + 400 * DIA_MS, { podeApagar: false })).toBe('sem_permissao');
  });
  it('com permissão, compliance ainda recusa antes da data', () => {
    expect(bucket.apagarVersao(v.chave, v.versao, agora + 34 * DIA_MS, { podeApagar: true })).toBe('travada');
  });
  it('a data só pode ser estendida', () => {
    expect(bucket.mudarRetencao(v.chave, v.versao, agora + DIA_MS)).toBe('recusada');
    expect(bucket.mudarRetencao(v.chave, v.versao, agora + 40 * DIA_MS)).toBe('estendida');
  });
});
