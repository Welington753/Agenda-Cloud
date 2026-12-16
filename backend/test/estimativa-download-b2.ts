// Estimativa do download (egress) do B2 pelo backup (lote B1), dia a dia,
// contra a franquia gratuita: 3 vezes o armazenamento médio do ciclo de
// cobrança, calculado em byte-horas (página de preços da Backblaze,
// consultada em 16/12/2026: "free egress up to 3x their average monthly
// storage ... calculated based on byte hours over the billing cycle";
// acima disso, US$ 0,01/GB).
//
// Conta o que o job e a rotina mensal BAIXAM, com o tamanho que cada passo
// devolve:
// - conferência diária da integridade: o dump e o manifesto cifrados, por
//   versão, a cada execução que enviou o dump (inclusive as que falham
//   depois, o que é conservador);
// - o `resumo.json` do mensal anterior (base do aviso de crescimento);
// - as listagens (mensais do mês, mensais do mês anterior, consumo do mês e
//   ListObjectVersions de `piloto/`). Não está documentado se a resposta de
//   uma listagem conta como download; aqui conta, pelo tamanho estimado do
//   XML;
// - a conferência mensal (dump, manifesto e resumo do mais recente) no dia 1
//   de cada mês e no dia da ativação;
// - na ativação, uma execução a mais (o teste de recuperação do roteiro).
//
// Suposições, por não estarem documentadas: o ciclo de cobrança é o mês de
// calendário (UTC) e o armazenamento de cada dia muda uma vez, às 06:17 UTC.
// O armazenamento conta todas as versões do bucket, também as escondidas e
// o arquivo de folga, se houver.
import { ARQUIVOS, planoDoObjeto, prefixoMensal, RETENCAO_DIARIA_DIAS } from '../scripts/backup-agendado-lib.mjs';
import { chaveDeConsumo, prefixoDeConsumo } from '../scripts/backup-consumo.mjs';
import { BucketSimulado, DIA_MS, type RegraDeCicloDeVida } from './simulador-b2.js';

/** Tamanho estimado de cada entrada no XML das listagens S3. */
export const BYTES_POR_VERSAO_LISTADA = 500;
export const BYTES_POR_CHAVE_LISTADA = 300;
const HORA_DO_BACKUP = 6 + 17 / 60;
const HORA_DA_REEXECUCAO = 7 + 5 / 60;

export type CenarioDoDia = 'normal' | 'falha_no_meio' | 'reexecucao' | 'pausa';

export interface OpcoesDaEstimativa {
  regras: RegraDeCicloDeVida[];
  /** Dia do mês (UTC) da ativação, no primeiro mês simulado. */
  diaDaAtivacao: number;
  /** Meses de calendário simulados, a contar do mês da ativação. */
  meses: number;
  tamanhos: { dump: number; manifesto: number; resumo: number; consumo: number };
  /** Crescimento do dump e do manifesto por mês (0,1 = 10%). */
  crescimentoMensal?: number;
  /** Arquivo sem dados enviado na ativação, fora de `piloto/`, que só aumenta a franquia. */
  folga?: number;
  cenarioDo?: (dia: number) => CenarioDoDia;
  /** Ano e mês (0 a 11) do mês da ativação. */
  inicio?: { ano: number; mes: number };
}

export interface MesEstimado {
  mes: string;
  diasComBackup: number;
  execucoes: number;
  conferenciasMensais: number;
  baixado: { conferenciaDiaria: number; resumos: number; listagens: number; conferenciaMensal: number; total: number };
  armazenamentoMedio: number;
  armazenamentoNoFim: number;
  franquia: number;
  /** Download do mês dividido pela franquia do mês. */
  uso: number;
}

const total = (bucket: BucketSimulado) => bucket.versoes.reduce((s, v) => s + v.tamanho, 0);

export function estimarDownloadDoB2(op: OpcoesDaEstimativa): MesEstimado[] {
  const { ano, mes } = op.inicio ?? { ano: 2027, mes: 0 };
  const cenarioDo = op.cenarioDo ?? (() => 'normal' as const);
  const g = op.crescimentoMensal ?? 0;
  const bucket = new BucketSimulado({ retencaoPadraoDias: RETENCAO_DIARIA_DIAS });
  const ativacao = Date.UTC(ano, mes, op.diaDaAtivacao);
  const meses: MesEstimado[] = [];
  let contador = 0;

  for (let m = 0; m < op.meses; m++) {
    const inicioDoMes = Date.UTC(ano, mes + m, 1);
    const diasNoMes = Math.round((Date.UTC(ano, mes + m + 1, 1) - inicioDoMes) / DIA_MS);
    const atual: MesEstimado = {
      mes: new Date(inicioDoMes).toISOString().slice(0, 7),
      diasComBackup: 0,
      execucoes: 0,
      conferenciasMensais: 0,
      baixado: { conferenciaDiaria: 0, resumos: 0, listagens: 0, conferenciaMensal: 0, total: 0 },
      armazenamentoMedio: 0,
      armazenamentoNoFim: 0,
      franquia: 0,
      uso: 0,
    };
    let byteHoras = 0;

    for (let d = 0; d < diasNoMes; d++) {
      const meiaNoite = inicioDoMes + d * DIA_MS;
      if (meiaNoite < ativacao) continue; // sem nada guardado antes da ativação
      const diaDesdeAtivacao = Math.round((meiaNoite - ativacao) / DIA_MS);
      bucket.aplicarCicloDeVida(op.regras, meiaNoite);
      if (diaDesdeAtivacao === 0 && op.folga) bucket.enviar('reserva/folga-sem-dados.bin', op.folga, meiaNoite, meiaNoite + RETENCAO_DIARIA_DIAS * DIA_MS);
      const antes = total(bucket);
      const fator = (1 + g) ** (diaDesdeAtivacao / 30);
      const tam = { ...op.tamanhos, dump: Math.round(op.tamanhos.dump * fator), manifesto: Math.round(op.tamanhos.manifesto * fator) };

      const executar = (agora: number, cenario: CenarioDoDia) => {
        const quando = new Date(agora);
        const execucao = `${++contador}-1`;
        atual.execucoes += 1;
        // Listagens: mensais do mês, mensal do mês anterior, consumo do mês e versões.
        const anterior = new Date(Date.UTC(quando.getUTCFullYear(), quando.getUTCMonth() - 1, 1));
        const mensaisDoMes = bucket.listarAtuais(prefixoMensal(quando));
        const mensaisAnteriores = bucket.listarAtuais(prefixoMensal(anterior));
        const consumo = bucket.listarAtuais(prefixoDeConsumo(quando));
        const versoes = bucket.listarVersoes('piloto/');
        atual.baixado.listagens +=
          (mensaisDoMes.length + mensaisAnteriores.length + consumo.length) * BYTES_POR_CHAVE_LISTADA + (versoes.versoes.length + versoes.marcadores) * BYTES_POR_VERSAO_LISTADA;
        if (mensaisAnteriores.some((k) => k.endsWith(`/${ARQUIVOS.resumo}`))) atual.baixado.resumos += tam.resumo;
        const retencaoConsumo = agora + RETENCAO_DIARIA_DIAS * DIA_MS;
        if (cenario === 'pausa') {
          bucket.enviar(chaveDeConsumo(quando, execucao, 'sem-neon', 0), tam.consumo, agora, retencaoConsumo);
          return;
        }
        const plano = planoDoObjeto(quando, execucao, { mensalDoMesExiste: mensaisDoMes.some((k) => k.endsWith(`/${ARQUIVOS.resumo}`)) });
        const ate = plano.retencaoAte.getTime();
        bucket.enviar(`${plano.prefixo}${ARQUIVOS.dump}`, tam.dump, agora, ate);
        bucket.enviar(`${plano.prefixo}${ARQUIVOS.manifesto}`, tam.manifesto, agora, ate);
        if (cenario !== 'falha_no_meio') bucket.enviar(`${plano.prefixo}${ARQUIVOS.resumo}`, tam.resumo, agora, ate);
        // Conferência da integridade: baixa o dump e o manifesto enviados.
        atual.baixado.conferenciaDiaria += tam.dump + tam.manifesto;
        bucket.enviar(chaveDeConsumo(quando, execucao, cenario === 'falha_no_meio' ? 'presumida' : 'estimada', 600_000), tam.consumo, agora, retencaoConsumo);
      };

      const cenario = cenarioDo(diaDesdeAtivacao);
      atual.diasComBackup += 1;
      executar(meiaNoite + HORA_DO_BACKUP * 3_600_000, cenario);
      if (cenario === 'reexecucao' || diaDesdeAtivacao === 0) executar(meiaNoite + HORA_DA_REEXECUCAO * 3_600_000, 'normal');
      // Conferência mensal: no dia da ativação e no dia 1 de cada mês.
      if (diaDesdeAtivacao === 0 || d === 0) {
        atual.conferenciasMensais += 1;
        atual.baixado.conferenciaMensal += tam.dump + tam.manifesto + tam.resumo;
      }
      const depois = total(bucket);
      byteHoras += antes * HORA_DO_BACKUP + depois * (24 - HORA_DO_BACKUP);
    }

    const b = atual.baixado;
    b.total = b.conferenciaDiaria + b.resumos + b.listagens + b.conferenciaMensal;
    atual.armazenamentoMedio = byteHoras / (diasNoMes * 24);
    atual.armazenamentoNoFim = total(bucket);
    atual.franquia = 3 * atual.armazenamentoMedio;
    atual.uso = atual.franquia > 0 ? b.total / atual.franquia : Number.POSITIVE_INFINITY;
    meses.push(atual);
  }
  return meses;
}
