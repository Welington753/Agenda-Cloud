// Regras puras do envio manual pelo WhatsApp do funcionário (etapa 3;
// docs/plans/whatsapp-semiautomatico-etapa-3.md). Sem banco e sem relógio
// implícito: `agora` é sempre parâmetro.
//
// Cada abertura do link `wa.me` é uma TENTATIVA, com id próprio. A tarefa
// aponta a tentativa VIGENTE (`manual_attempt_id`). Só a vigente muda a
// tarefa; uma resposta de outra tentativa (aba antiga, outra pessoa, reserva
// mudada) fica registrada nela mesma e nunca sobrescreve a vigente.
//
// Limite que a tela explica: o WhatsApp não informa ao TimVix se a mensagem
// saiu. "Enviada" é sempre uma DECLARAÇÃO do funcionário.

/** Quanto tempo uma abertura segura a tarefa para quem abriu. */
export const DURACAO_DA_TENTATIVA_MS = 5 * 60_000;
/** Janela das abas Próximas, Enviadas e Vencidas. */
export const JANELA_DA_CENTRAL_MS = 7 * 24 * 60 * 60_000;
/** Limite de itens por aba. */
export const LIMITE_POR_GRUPO = 50;
/** Até quando as aberturas sem resposta de quem pede voltam a ser perguntadas. */
export const JANELA_DAS_MINHAS_ABERTURAS_MS = 24 * 60 * 60_000;

export type DesfechoDaTentativa =
  | 'DECLARED_SENT'
  | 'RELEASED'
  | 'LATE_DECLARED_SENT'
  | 'SENT_TO_PREVIOUS_PHONE';

export interface Tentativa {
  id: string;
  userId: string;
  userName: string;
  openedAt: Date;
  expiresAt: Date;
  outcome: DesfechoDaTentativa | null;
  outcomeAt: Date | null;
}

export interface TarefaManual {
  status: string;
  manualAttemptId: string | null;
}

/** Tentativa sem resposta cujo prazo passou. Calculado na leitura, sem timer. */
export function expirada(t: Pick<Tentativa, 'outcome' | 'expiresAt'>, agora: Date): boolean {
  return t.outcome === null && t.expiresAt.getTime() <= agora.getTime();
}

/** A tentativa que ainda segura a tarefa (vigente e não expirada), ou `null`. */
export function reservaAtiva(
  tarefa: TarefaManual,
  tentativas: readonly Tentativa[],
  agora: Date,
): Tentativa | null {
  if (tarefa.status !== 'MANUAL_CLAIMED' || !tarefa.manualAttemptId) return null;
  const vigente = tentativas.find((t) => t.id === tarefa.manualAttemptId);
  if (!vigente || vigente.outcome !== null || expirada(vigente, agora)) return null;
  return vigente;
}

export type TipoDoAlerta = 'SEM_CONFIRMACAO' | 'DECLARADA_FORA_DA_RESERVA' | 'NUMERO_ANTERIOR';

export interface AlertaDaTarefa {
  tipo: TipoDoAlerta;
  por: string;
  em: Date;
}

/**
 * Alerta para quem vai abrir: houve abertura anterior sem confirmação
 * (expirada, ou tirada de vigente por outra abertura ou por mudança na
 * reserva), declaração de envio fora da reserva, ou envio para o número
 * anterior. Uma liberação ("Ainda não") não alerta: a pessoa disse que não
 * enviou. A reserva ativa e a tentativa que está sendo substituída não
 * contam. Devolve o mais recente.
 */
export function alertaDaTarefa(
  tentativas: readonly Tentativa[],
  ignorar: ReadonlySet<string> = new Set(),
  ativa: Tentativa | null = null,
): AlertaDaTarefa | null {
  let alerta: AlertaDaTarefa | null = null;
  for (const t of tentativas) {
    if (ignorar.has(t.id) || (ativa && t.id === ativa.id)) continue;
    let tipo: TipoDoAlerta | null = null;
    let em = t.openedAt;
    if (t.outcome === null) {
      // Sem resposta e não é a reserva ativa: expirou ou foi tirada de vigente.
      tipo = 'SEM_CONFIRMACAO';
    } else if (t.outcome === 'LATE_DECLARED_SENT') {
      tipo = 'DECLARADA_FORA_DA_RESERVA';
      em = t.outcomeAt ?? t.openedAt;
    } else if (t.outcome === 'SENT_TO_PREVIOUS_PHONE') {
      tipo = 'NUMERO_ANTERIOR';
      em = t.outcomeAt ?? t.openedAt;
    }
    if (tipo && (!alerta || em.getTime() > alerta.em.getTime())) alerta = { tipo, por: t.userName, em };
  }
  return alerta;
}

export type DecisaoDaAbertura =
  | { tipo: 'ABRIR'; substituida: string | null }
  | { tipo: 'EM_ENVIO_POR_OUTRA_PESSOA'; ativa: Tentativa }
  | { tipo: 'EM_ENVIO_POR_VOCE'; ativa: Tentativa }
  | { tipo: 'ABERTA_ANTES_SEM_CONFIRMACAO'; alerta: AlertaDaTarefa };

/**
 * Pode abrir? Chamado depois da conferência da reserva e da autorização.
 * - reserva ativa de outra pessoa: espera ela responder ou expirar;
 * - reserva ativa da mesma pessoa (outra aba, ou abriu antes): só abre de
 *   novo se pedir explicitamente para substituir ESSA tentativa;
 * - abertura anterior problemática: só abre ciente do alerta.
 */
export function decidirAbertura(entrada: {
  tarefa: TarefaManual;
  tentativas: readonly Tentativa[];
  userId: string;
  agora: Date;
  substituirTentativa?: string;
  cienteDaAberturaAnterior?: boolean;
}): DecisaoDaAbertura {
  const { tarefa, tentativas, userId, agora } = entrada;
  const ativa = reservaAtiva(tarefa, tentativas, agora);
  let substituida: string | null = null;
  if (ativa) {
    if (ativa.userId !== userId) return { tipo: 'EM_ENVIO_POR_OUTRA_PESSOA', ativa };
    if (entrada.substituirTentativa !== ativa.id) return { tipo: 'EM_ENVIO_POR_VOCE', ativa };
    substituida = ativa.id;
  }
  if (!entrada.cienteDaAberturaAnterior) {
    const alerta = alertaDaTarefa(tentativas, new Set(substituida ? [substituida] : []));
    if (alerta) return { tipo: 'ABERTA_ANTES_SEM_CONFIRMACAO', alerta };
  }
  return { tipo: 'ABRIR', substituida };
}

export type DecisaoDaReabertura =
  /** Tudo confere: o mesmo link, pela MESMA tentativa e no mesmo prazo. */
  | { tipo: 'REABRIR' }
  /** Recusa com o `code` que a tela distingue. */
  | { tipo: 'RECUSADA'; code: string }
  /** A reserva ou a autorização não permite mais: motivo do executor. */
  | { tipo: 'MOTIVO'; motivo: string };

/** Desfechos que registram um possível envio. */
const DECLARACOES: ReadonlySet<DesfechoDaTentativa> = new Set([
  'DECLARED_SENT',
  'LATE_DECLARED_SENT',
  'SENT_TO_PREVIOUS_PHONE',
]);

/**
 * "Reabrir WhatsApp" de uma tentativa da própria pessoa: o link só sai de
 * novo depois de conferir TUDO outra vez, e pela mesma tentativa (o prazo de
 * 5 minutos não é renovado). Chamado com a tarefa, a tentativa e a reserva
 * travadas e com a permissão relida.
 * - `motivo`: conferência da reserva e da autorização feita AGORA (o link é
 *   uma entrega nova do telefone);
 * - `horarioMudou`: o horário da reserva não é mais o citado na abertura;
 * - `mesmoTelefone`: o número atual é o da abertura, pela equivalência.
 * Ordem: estado da tarefa, horário, tentativa vigente, outra declaração,
 * reserva e autorização, telefone.
 */
export function decidirReabertura(entrada: {
  tarefa: TarefaManual;
  tentativa: Pick<Tentativa, 'id' | 'outcome' | 'openedAt' | 'expiresAt'>;
  tentativas: readonly Tentativa[];
  agora: Date;
  horarioMudou: boolean;
  motivo: string | null;
  mesmoTelefone: boolean;
}): DecisaoDaReabertura {
  const { tarefa, tentativa, agora } = entrada;
  if (tarefa.status === 'MANUAL_SENT') return { tipo: 'RECUSADA', code: 'JA_ENVIADA' };
  if (tarefa.status !== 'SCHEDULED' && tarefa.status !== 'MANUAL_CLAIMED') {
    return { tipo: 'RECUSADA', code: 'TAREFA_INVALIDADA' };
  }
  if (entrada.horarioMudou) return { tipo: 'RECUSADA', code: 'TAREFA_INVALIDADA' };
  const vigente =
    tentativa.outcome === null &&
    tarefa.status === 'MANUAL_CLAIMED' &&
    tarefa.manualAttemptId === tentativa.id &&
    !expirada(tentativa, agora);
  if (!vigente) return { tipo: 'RECUSADA', code: 'ABERTURA_ENCERRADA' };
  const outraDeclaracao = entrada.tentativas.some(
    (t) =>
      t.id !== tentativa.id &&
      t.outcome !== null &&
      DECLARACOES.has(t.outcome) &&
      (t.outcomeAt ?? t.openedAt).getTime() >= tentativa.openedAt.getTime(),
  );
  if (outraDeclaracao) return { tipo: 'RECUSADA', code: 'OUTRA_DECLARACAO_DE_ENVIO' };
  if (entrada.motivo) return { tipo: 'MOTIVO', motivo: entrada.motivo };
  if (!entrada.mesmoTelefone) return { tipo: 'RECUSADA', code: 'TELEFONE_ALTERADO' };
  return { tipo: 'REABRIR' };
}

export type DecisaoDaDeclaracao =
  /** Já respondida antes: devolve o mesmo, sem gravar. */
  | { tipo: 'JA_RESPONDIDA'; outcome: DesfechoDaTentativa }
  /** Tentativa vigente, reserva e número conferem: envio declarado. */
  | { tipo: 'ENVIADA' }
  /** A tentativa não é mais a vigente: fica registrada só nela. */
  | { tipo: 'FORA_DA_RESERVA' }
  /** Vigente, mas a reserva ou a autorização mudou depois da abertura. */
  | { tipo: 'RECUSADA'; motivo: string }
  /** Vigente, mas o cliente agora tem outro número. */
  | { tipo: 'TELEFONE_ALTERADO' };

/**
 * "Sim, enviei". `motivo` é a conferência da reserva e da autorização feita
 * agora (com os prazos medidos na abertura: o envio aconteceu entre a
 * abertura e agora). `mesmoTelefone`: o número atual é o da abertura, pela
 * equivalência.
 */
export function decidirDeclaracao(entrada: {
  tarefa: TarefaManual;
  tentativa: Pick<Tentativa, 'id' | 'outcome'>;
  motivo: string | null;
  mesmoTelefone: boolean;
}): DecisaoDaDeclaracao {
  const { tarefa, tentativa } = entrada;
  // RELEASED pode virar declaração fora da reserva ("Ainda não" numa aba,
  // "Sim" na outra): a informação do possível envio não se perde.
  if (tentativa.outcome !== null && tentativa.outcome !== 'RELEASED') {
    return { tipo: 'JA_RESPONDIDA', outcome: tentativa.outcome };
  }
  const vigente =
    tentativa.outcome === null && tarefa.status === 'MANUAL_CLAIMED' && tarefa.manualAttemptId === tentativa.id;
  if (!vigente) return { tipo: 'FORA_DA_RESERVA' };
  if (!entrada.mesmoTelefone) return { tipo: 'TELEFONE_ALTERADO' };
  if (entrada.motivo) return { tipo: 'RECUSADA', motivo: entrada.motivo };
  return { tipo: 'ENVIADA' };
}

export type DecisaoDaLiberacao =
  /** Vigente e da pessoa: a tarefa volta a ficar livre. */
  | { tipo: 'LIBERAR_TAREFA' }
  /** Tentativa antiga em aberto da pessoa: registra a resposta, sem tocar a tarefa. */
  | { tipo: 'SO_A_TENTATIVA' }
  /** Já respondida: nada muda. */
  | { tipo: 'NADA' };

export function decidirLiberacao(entrada: {
  tarefa: TarefaManual;
  tentativa: Pick<Tentativa, 'id' | 'outcome'>;
}): DecisaoDaLiberacao {
  const { tarefa, tentativa } = entrada;
  if (tentativa.outcome !== null) return { tipo: 'NADA' };
  if (tarefa.status === 'MANUAL_CLAIMED' && tarefa.manualAttemptId === tentativa.id) {
    return { tipo: 'LIBERAR_TAREFA' };
  }
  return { tipo: 'SO_A_TENTATIVA' };
}

export type Grupo = 'PENDENTES' | 'PROXIMAS' | 'ENVIADAS' | 'VENCIDAS';

/**
 * Aba de uma tarefa pela HORA DE ENVIO, nunca pelo dia aberto na Agenda.
 * `elegivel`: reserva confirmada, horário vigente, autorização do número e
 * telefone válido (a mesma conferência do executor). `null`: fora da central.
 */
export function grupoDaTarefa(entrada: {
  status: string;
  scheduledFor: Date;
  notAfter: Date;
  agora: Date;
  elegivel: boolean;
  teveTentativa: boolean;
  declaradaEm: Date | null;
}): Grupo | null {
  const { status, scheduledFor, notAfter, agora } = entrada;
  const t = agora.getTime();
  if (status === 'MANUAL_SENT') {
    return entrada.declaradaEm && t - entrada.declaradaEm.getTime() <= JANELA_DA_CENTRAL_MS ? 'ENVIADAS' : null;
  }
  if (status !== 'SCHEDULED' && status !== 'MANUAL_CLAIMED') return null;
  if (notAfter.getTime() <= t) {
    if (t - notAfter.getTime() > JANELA_DA_CENTRAL_MS) return null;
    return entrada.elegivel || entrada.teveTentativa ? 'VENCIDAS' : null;
  }
  if (!entrada.elegivel) return null;
  if (scheduledFor.getTime() <= t) return 'PENDENTES';
  return scheduledFor.getTime() - t <= JANELA_DA_CENTRAL_MS ? 'PROXIMAS' : null;
}
