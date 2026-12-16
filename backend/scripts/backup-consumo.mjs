// Orçamento de transferência do Neon, consumo acumulado do mês, controle do
// armazenamento no B2 e pausa explícita do backup agendado (lote B1,
// docs/plans/backup-e-monitoramento.md). Só funções puras: quem lê o B2 e
// manda os sinais é backup-agendado-lib.mjs.
//
// Nada aqui decide pular, espaçar ou reduzir um backup. Os níveis viram AVISOS
// (log, resumo e o check `backup-avisos` do Healthchecks); a frequência só
// muda por decisão do responsável, registrada (roteiro, seção "Emergência").
//
// A transferência é sempre ESTIMADA. O Neon não informa ao backup quantos
// bytes saíram; o tamanho em disco do dump (comprimido) não é a transferência.
// A base é o tamanho do SQL plano que o `pg_restore -f` gera do próprio dump,
// sem nova leitura do Neon: ele acompanha o volume do COPY que o `pg_dump`
// recebeu. Em cima dela entram uma margem de protocolo e TLS e um valor fixo
// pelas consultas de conferência (papel, fotografia, migrations).

/** Transferência pública mensal do Neon Free por projeto (5 GB). */
export const TRANSFERENCIA_NEON_MENSAL_BYTES = 5_000_000_000;
/** Parte reservada ao backup: no máximo 10%. */
export const ORCAMENTO_MENSAL_BYTES = TRANSFERENCIA_NEON_MENSAL_BYTES / 10;
/** Média diária do orçamento, pelo mês mais longo (31 dias): cerca de 16 MB. */
export const ORCAMENTO_DIARIO_BYTES = Math.floor(ORCAMENTO_MENSAL_BYTES / 31);
export const MARGEM_DE_PROTOCOLO = 1.25;
export const CONSULTAS_FIXAS_BYTES = 50_000;
/**
 * Quando a execução tocou o Neon e falhou antes de medir o SQL plano, e não
 * há estimativa anterior: o teto histórico de 29/10/2026 ("menos de 2 MB por
 * dia"). Conservador de propósito.
 */
export const ESTIMATIVA_PRESUMIDA_PADRAO_BYTES = 2_000_000;
/** Frações do orçamento que disparam cada nível. */
export const NIVEIS = [
  { codigo: "CONSUMO_ACIMA_DO_ORCAMENTO", fracao: 1 },
  { codigo: "CONSUMO_ALTO", fracao: 0.8 },
  { codigo: "CONSUMO_ATENCAO", fracao: 0.5 },
];
/** Crescimento da estimativa contra a do mensal do mês anterior. */
export const CRESCIMENTO_MAXIMO = 0.5;

/** 10% dos 10 GB gratuitos do B2, somando todas as versões. */
export const ARMAZENAMENTO_LIMITE_BYTES = 1_000_000_000;
/**
 * Idade máxima de uma versão por prefixo. Passou disso, a regra de ciclo de
 * vida não está apagando (diário: 35 dias de retenção, escondido em 36,
 * apagado em 37; mensal: até 398 de retenção, escondido em 400).
 */
export const IDADE_MAXIMA_DIAS = { diario: 40, consumo: 40, mensal: 405 };
export const PAUSA_MAXIMA_DIAS = 7;

const DIA_MS = 86_400_000;

/** Estimativa da transferência de uma execução, a partir do SQL plano. */
export function estimarTransferencia(bytesDoSqlPlano) {
  return Math.ceil(bytesDoSqlPlano * MARGEM_DE_PROTOCOLO) + CONSULTAS_FIXAS_BYTES;
}

/**
 * Registro de consumo de uma execução, com o valor na própria chave, para
 * somar o mês só pela listagem. `base`:
 * - `estimada`: medida desta execução (SQL plano);
 * - `presumida`: tocou o Neon e falhou antes de medir (última estimada, ou o
 *   padrão conservador);
 * - `sem-neon`: não chegou ao Neon (falha antes, pausa).
 */
export function chaveDeConsumo(agora, execucao, base, bytes) {
  if (!["estimada", "presumida", "sem-neon"].includes(base)) throw new Error(`base de consumo inválida: ${base}`);
  const iso = agora.toISOString();
  const carimbo = `${iso.slice(0, 10).replaceAll("-", "")}T${iso.slice(11, 19).replaceAll(":", "")}Z`;
  return `${prefixoDeConsumo(agora)}${carimbo}-${execucao}-${base}-${Math.max(0, Math.round(bytes))}.json`;
}

export const prefixoDeConsumo = (agora) => `piloto/consumo/${agora.toISOString().slice(0, 7).replace("-", "/")}/`;

const REGISTRO = /\/(\d{8}T\d{6}Z)-([\w-]+?)-(estimada|presumida|sem-neon)-(\d+)\.json$/;

/** Lê uma chave de consumo; null se não for uma. */
export function lerChaveDeConsumo(chave) {
  const achado = REGISTRO.exec(chave);
  return achado ? { carimbo: achado[1], execucao: achado[2], base: achado[3], bytes: Number(achado[4]) } : null;
}

/** Soma do mês e a última estimativa medida, pelas chaves listadas. */
export function somarConsumo(chaves) {
  const registros = chaves.map(lerChaveDeConsumo).filter(Boolean);
  const total = registros.reduce((s, r) => s + r.bytes, 0);
  const estimadas = registros.filter((r) => r.base === "estimada").sort((a, b) => (a.carimbo < b.carimbo ? -1 : 1));
  return { total, execucoes: registros.length, ultimaEstimada: estimadas.at(-1)?.bytes ?? null };
}

/** Dias do mês UTC que ainda virão depois de `agora` (o de hoje já conta). */
export function diasRestantesNoMes(agora) {
  const ultimo = new Date(Date.UTC(agora.getUTCFullYear(), agora.getUTCMonth() + 1, 0)).getUTCDate();
  return ultimo - agora.getUTCDate();
}

/**
 * Nível do consumo pelo PIOR entre a estimativa desta execução contra a média
 * diária, o acumulado do mês e o mês projetado (acumulado + estimativa por
 * execução × dias restantes) contra o orçamento mensal.
 *
 * `acumuladoMes` já inclui esta execução. `porExecucao` é a estimativa usada
 * para projetar: a desta execução, a última medida ou a presumida.
 */
export function avaliarConsumo({ agora, estimativaDestaExecucao, porExecucao, acumuladoMes, baseDeCrescimento }) {
  const projetadoMes = acumuladoMes + porExecucao * diasRestantesNoMes(agora);
  const fracaoDiaria = (estimativaDestaExecucao ?? 0) / ORCAMENTO_DIARIO_BYTES;
  const fracaoMensal = Math.max(acumuladoMes, projetadoMes) / ORCAMENTO_MENSAL_BYTES;
  const pior = Math.max(fracaoDiaria, fracaoMensal);
  const nivel = NIVEIS.find((n) => pior >= n.fracao)?.codigo ?? null;
  const avisos = nivel ? [nivel] : [];
  let crescimento = "sem base";
  if (estimativaDestaExecucao !== null && estimativaDestaExecucao !== undefined && baseDeCrescimento) {
    const fracao = estimativaDestaExecucao / baseDeCrescimento - 1;
    crescimento = Number(fracao.toFixed(3));
    if (fracao > CRESCIMENTO_MAXIMO) avisos.push("CRESCIMENTO");
  }
  return {
    estimativaDestaExecucao: estimativaDestaExecucao ?? null,
    acumuladoMes,
    projetadoMes,
    orcamentoMensal: ORCAMENTO_MENSAL_BYTES,
    orcamentoDiario: ORCAMENTO_DIARIO_BYTES,
    nivel: nivel ?? "normal",
    crescimento,
    avisos,
  };
}

/** Classe do objeto pelo prefixo: diario, mensal, consumo ou outro. */
const classeDe = (chave) => /^piloto\/(diario|mensal|consumo)\//.exec(chave)?.[1] ?? "outro";

/**
 * Armazenamento pelas VERSÕES listadas (ListObjectVersions): atuais, antigas e
 * escondidas por regra de ciclo de vida, que continuam ocupando espaço até a
 * exclusão. Marcadores de exclusão (o "hide" do B2 visto pelo S3) não têm
 * tamanho e só entram na contagem.
 */
export function avaliarArmazenamento({ versoes, marcadores = 0 }, agora) {
  const bytesTotais = versoes.reduce((s, v) => s + v.tamanho, 0);
  const maisAntigoDias = {};
  for (const v of versoes) {
    const classe = classeDe(v.chave);
    const idade = (agora.getTime() - Date.parse(v.ultimaModificacao)) / DIA_MS;
    if (!(classe in maisAntigoDias) || idade > maisAntigoDias[classe]) maisAntigoDias[classe] = Number(idade.toFixed(2));
  }
  const avisos = [];
  if (bytesTotais > ARMAZENAMENTO_LIMITE_BYTES) avisos.push("ARMAZENAMENTO_ACIMA_DO_LIMITE");
  if (Object.entries(IDADE_MAXIMA_DIAS).some(([classe, max]) => (maisAntigoDias[classe] ?? 0) > max)) avisos.push("ARMAZENAMENTO_CICLO_DE_VIDA_ATRASADO");
  return { bytesTotais, versoes: versoes.length, marcadores, limite: ARMAZENAMENTO_LIMITE_BYTES, maisAntigoDias, avisos };
}

/**
 * Pausa explícita (`BACKUP_PAUSA_ATE=AAAA-MM-DD`, data UTC inclusive). Devolve
 * a data se a pausa vale hoje, ou null se não há pausa ou se ela já venceu (o
 * backup volta sozinho). Data inválida, ou mais de 7 dias à frente, para.
 */
export function pausaAtiva(valor, agora, parar) {
  const bruto = (valor ?? "").trim();
  if (!bruto) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(bruto) || Number.isNaN(Date.parse(`${bruto}T00:00:00Z`)) || new Date(`${bruto}T00:00:00Z`).toISOString().slice(0, 10) !== bruto) {
    parar("ERR_PAUSA_INVALIDA");
  }
  const hoje = Date.parse(`${agora.toISOString().slice(0, 10)}T00:00:00Z`);
  const ate = Date.parse(`${bruto}T00:00:00Z`);
  if (ate < hoje) return null;
  if ((ate - hoje) / DIA_MS > PAUSA_MAXIMA_DIAS) parar("ERR_PAUSA_ACIMA_DE_7_DIAS");
  return bruto;
}
