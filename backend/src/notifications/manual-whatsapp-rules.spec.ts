import { describe, expect, it } from 'vitest';
import {
  DURACAO_DA_TENTATIVA_MS,
  JANELA_DA_CENTRAL_MS,
  alertaDaTarefa,
  decidirAbertura,
  decidirDeclaracao,
  decidirLiberacao,
  decidirReabertura,
  expirada,
  grupoDaTarefa,
  reservaAtiva,
  type Tentativa,
} from './manual-whatsapp-rules.js';

const T0 = new Date('2026-12-15T12:00:00.000Z');
const min = (n: number) => new Date(T0.getTime() + n * 60_000);

function tentativa(id: string, userId: string, aberta: Date, extra: Partial<Tentativa> = {}): Tentativa {
  return {
    id,
    userId,
    userName: userId === 'ana' ? 'Ana' : 'Bruno',
    openedAt: aberta,
    expiresAt: new Date(aberta.getTime() + DURACAO_DA_TENTATIVA_MS),
    outcome: null,
    outcomeAt: null,
    ...extra,
  };
}

describe('expiração derivada, sem timer', () => {
  it('sem resposta e com o prazo vencido', () => {
    const t = tentativa('t1', 'ana', T0);
    expect(expirada(t, min(4))).toBe(false);
    expect(expirada(t, min(5))).toBe(true);
    expect(expirada({ expiresAt: t.expiresAt, outcome: 'RELEASED' }, min(10))).toBe(false);
  });

  it('reserva ativa só com a tentativa vigente, sem resposta e no prazo', () => {
    const t = tentativa('t1', 'ana', T0);
    const tarefa = { status: 'MANUAL_CLAIMED', manualAttemptId: 't1' };
    expect(reservaAtiva(tarefa, [t], min(1))?.id).toBe('t1');
    expect(reservaAtiva(tarefa, [t], min(6))).toBeNull();
    expect(reservaAtiva({ status: 'SCHEDULED', manualAttemptId: null }, [t], min(1))).toBeNull();
    expect(reservaAtiva({ status: 'MANUAL_CLAIMED', manualAttemptId: 'outra' }, [t], min(1))).toBeNull();
  });
});

describe('abertura', () => {
  const livre = { status: 'SCHEDULED', manualAttemptId: null };

  it('livre e sem histórico: abre', () => {
    expect(decidirAbertura({ tarefa: livre, tentativas: [], userId: 'ana', agora: T0 })).toEqual({ tipo: 'ABRIR', substituida: null });
  });

  it('reservada por outra pessoa: espera, com o nome dela', () => {
    const t = tentativa('t1', 'bruno', T0);
    const d = decidirAbertura({ tarefa: { status: 'MANUAL_CLAIMED', manualAttemptId: 't1' }, tentativas: [t], userId: 'ana', agora: min(1) });
    expect(d).toMatchObject({ tipo: 'EM_ENVIO_POR_OUTRA_PESSOA', ativa: { userName: 'Bruno' } });
  });

  it('outra pessoa não "assume" a reserva ativa nem com o id dela', () => {
    const t = tentativa('t1', 'bruno', T0);
    const d = decidirAbertura({
      tarefa: { status: 'MANUAL_CLAIMED', manualAttemptId: 't1' },
      tentativas: [t],
      userId: 'ana',
      agora: min(1),
      substituirTentativa: 't1',
      cienteDaAberturaAnterior: true,
    });
    expect(d.tipo).toBe('EM_ENVIO_POR_OUTRA_PESSOA');
  });

  it('mesma pessoa, outra aba: pergunta antes; só substitui com o id da tentativa ativa', () => {
    const t = tentativa('t1', 'ana', T0);
    const tarefa = { status: 'MANUAL_CLAIMED', manualAttemptId: 't1' };
    expect(decidirAbertura({ tarefa, tentativas: [t], userId: 'ana', agora: min(1) }).tipo).toBe('EM_ENVIO_POR_VOCE');
    expect(decidirAbertura({ tarefa, tentativas: [t], userId: 'ana', agora: min(1), substituirTentativa: 't0' }).tipo).toBe(
      'EM_ENVIO_POR_VOCE',
    );
    // A tentativa substituída não gera o alerta para quem está substituindo.
    expect(decidirAbertura({ tarefa, tentativas: [t], userId: 'ana', agora: min(1), substituirTentativa: 't1' })).toEqual({
      tipo: 'ABRIR',
      substituida: 't1',
    });
  });

  it('reserva expirada sem resposta: alerta antes de outra pessoa abrir; abre só ciente', () => {
    const t = tentativa('t1', 'bruno', T0);
    const tarefa = { status: 'MANUAL_CLAIMED', manualAttemptId: 't1' };
    const d = decidirAbertura({ tarefa, tentativas: [t], userId: 'ana', agora: min(6) });
    expect(d).toMatchObject({ tipo: 'ABERTA_ANTES_SEM_CONFIRMACAO', alerta: { tipo: 'SEM_CONFIRMACAO', por: 'Bruno' } });
    expect(
      decidirAbertura({ tarefa, tentativas: [t], userId: 'ana', agora: min(6), cienteDaAberturaAnterior: true }),
    ).toEqual({ tipo: 'ABRIR', substituida: null });
  });

  it('a mesma pessoa, depois de expirar a própria reserva, também vê o alerta', () => {
    const t = tentativa('t1', 'ana', T0);
    const d = decidirAbertura({ tarefa: { status: 'MANUAL_CLAIMED', manualAttemptId: 't1' }, tentativas: [t], userId: 'ana', agora: min(6) });
    expect(d.tipo).toBe('ABERTA_ANTES_SEM_CONFIRMACAO');
  });

  it('"Ainda não" não alerta; declaração fora da reserva e número anterior alertam', () => {
    const liberada = tentativa('t1', 'bruno', T0, { outcome: 'RELEASED', outcomeAt: min(1) });
    expect(decidirAbertura({ tarefa: livre, tentativas: [liberada], userId: 'ana', agora: min(2) }).tipo).toBe('ABRIR');
    const tardia = tentativa('t2', 'bruno', T0, { outcome: 'LATE_DECLARED_SENT', outcomeAt: min(3) });
    expect(decidirAbertura({ tarefa: livre, tentativas: [tardia], userId: 'ana', agora: min(4) })).toMatchObject({
      alerta: { tipo: 'DECLARADA_FORA_DA_RESERVA', por: 'Bruno' },
    });
    const anterior = tentativa('t3', 'bruno', T0, { outcome: 'SENT_TO_PREVIOUS_PHONE', outcomeAt: min(3) });
    expect(decidirAbertura({ tarefa: livre, tentativas: [anterior], userId: 'ana', agora: min(4) })).toMatchObject({
      alerta: { tipo: 'NUMERO_ANTERIOR' },
    });
  });

  it('o alerta mostra o evento mais recente', () => {
    const velha = tentativa('t1', 'ana', T0);
    const nova = tentativa('t2', 'bruno', min(20), { outcome: 'LATE_DECLARED_SENT', outcomeAt: min(22) });
    expect(alertaDaTarefa([velha, nova])).toMatchObject({ tipo: 'DECLARADA_FORA_DA_RESERVA', por: 'Bruno' });
  });

  it('a reserva ativa não conta como alerta', () => {
    const ativa = tentativa('t1', 'ana', T0);
    expect(alertaDaTarefa([ativa], new Set(), ativa)).toBeNull();
  });
});

describe('declaração "Sim, enviei"', () => {
  const vigente = { status: 'MANUAL_CLAIMED', manualAttemptId: 't2' };

  it('vigente, mesmo número e reserva em ordem: enviada', () => {
    expect(decidirDeclaracao({ tarefa: vigente, tentativa: { id: 't2', outcome: null }, motivo: null, mesmoTelefone: true })).toEqual({
      tipo: 'ENVIADA',
    });
  });

  it('aba antiga (outra tentativa é a vigente): fica só na tentativa antiga', () => {
    expect(decidirDeclaracao({ tarefa: vigente, tentativa: { id: 't1', outcome: null }, motivo: null, mesmoTelefone: true })).toEqual({
      tipo: 'FORA_DA_RESERVA',
    });
  });

  it('a tarefa já foi declarada por outra tentativa: fora da reserva', () => {
    expect(
      decidirDeclaracao({
        tarefa: { status: 'MANUAL_SENT', manualAttemptId: 't2' },
        tentativa: { id: 't1', outcome: null },
        motivo: null,
        mesmoTelefone: true,
      }).tipo,
    ).toBe('FORA_DA_RESERVA');
  });

  it('"Ainda não" numa aba e "Sim" na outra: a informação do envio não se perde', () => {
    expect(
      decidirDeclaracao({
        tarefa: { status: 'SCHEDULED', manualAttemptId: null },
        tentativa: { id: 't2', outcome: 'RELEASED' },
        motivo: null,
        mesmoTelefone: true,
      }).tipo,
    ).toBe('FORA_DA_RESERVA');
  });

  it('repetida: devolve o mesmo, sem gravar', () => {
    expect(
      decidirDeclaracao({
        tarefa: { status: 'MANUAL_SENT', manualAttemptId: 't2' },
        tentativa: { id: 't2', outcome: 'DECLARED_SENT' },
        motivo: null,
        mesmoTelefone: true,
      }),
    ).toEqual({ tipo: 'JA_RESPONDIDA', outcome: 'DECLARED_SENT' });
  });

  it('número trocado depois da abertura, mesmo autorizado: nunca vale para o número novo', () => {
    expect(decidirDeclaracao({ tarefa: vigente, tentativa: { id: 't2', outcome: null }, motivo: null, mesmoTelefone: false })).toEqual({
      tipo: 'TELEFONE_ALTERADO',
    });
  });

  it('autorização retirada ou reserva mudada depois da abertura: recusa com o motivo', () => {
    expect(
      decidirDeclaracao({ tarefa: vigente, tentativa: { id: 't2', outcome: null }, motivo: 'AUTORIZACAO_RETIRADA', mesmoTelefone: true }),
    ).toEqual({ tipo: 'RECUSADA', motivo: 'AUTORIZACAO_RETIRADA' });
  });
});

describe('reabertura "Reabrir WhatsApp"', () => {
  const minha = tentativa('t1', 'ana', T0);
  const vigente = { status: 'MANUAL_CLAIMED', manualAttemptId: 't1' };
  const base = {
    tarefa: vigente,
    tentativa: minha,
    tentativas: [minha],
    agora: min(2),
    horarioMudou: false,
    motivo: null,
    mesmoTelefone: true,
  };

  it('tudo confere: reabre pela mesma tentativa', () => {
    expect(decidirReabertura(base)).toEqual({ tipo: 'REABRIR' });
  });

  it('declarada, cancelada ou com o horário mudado: recusa', () => {
    expect(decidirReabertura({ ...base, tarefa: { status: 'MANUAL_SENT', manualAttemptId: 't1' } })).toEqual({
      tipo: 'RECUSADA',
      code: 'JA_ENVIADA',
    });
    expect(decidirReabertura({ ...base, tarefa: { status: 'CANCELED', manualAttemptId: null } })).toEqual({
      tipo: 'RECUSADA',
      code: 'TAREFA_INVALIDADA',
    });
    // Remarcação: a tarefa voltou a SCHEDULED sem vigente, mas o horário vem antes.
    expect(
      decidirReabertura({ ...base, tarefa: { status: 'SCHEDULED', manualAttemptId: null }, horarioMudou: true }),
    ).toEqual({ tipo: 'RECUSADA', code: 'TAREFA_INVALIDADA' });
  });

  it('tentativa que não segura mais a tarefa: expirada, respondida, substituída ou solta', () => {
    const encerrada = { tipo: 'RECUSADA', code: 'ABERTURA_ENCERRADA' };
    expect(decidirReabertura({ ...base, agora: min(5) })).toEqual(encerrada);
    expect(decidirReabertura({ ...base, tentativa: { ...minha, outcome: 'RELEASED' } })).toEqual(encerrada);
    expect(decidirReabertura({ ...base, tarefa: { status: 'MANUAL_CLAIMED', manualAttemptId: 't2' } })).toEqual(encerrada);
    expect(decidirReabertura({ ...base, tarefa: { status: 'SCHEDULED', manualAttemptId: null } })).toEqual(encerrada);
  });

  it('outra declaração de envio depois da abertura: recusa; anterior a ela, não', () => {
    const tardia = tentativa('t0', 'bruno', min(-10), { outcome: 'LATE_DECLARED_SENT', outcomeAt: min(1) });
    expect(decidirReabertura({ ...base, tentativas: [tardia, minha] })).toEqual({
      tipo: 'RECUSADA',
      code: 'OUTRA_DECLARACAO_DE_ENVIO',
    });
    const antiga = { ...tardia, outcomeAt: min(-1) };
    expect(decidirReabertura({ ...base, tentativas: [antiga, minha] })).toEqual({ tipo: 'REABRIR' });
    const solta = tentativa('t0', 'bruno', min(-10), { outcome: 'RELEASED', outcomeAt: min(1) });
    expect(decidirReabertura({ ...base, tentativas: [solta, minha] })).toEqual({ tipo: 'REABRIR' });
  });

  it('autorização retirada, prazo ou telefone trocado: recusa', () => {
    expect(decidirReabertura({ ...base, motivo: 'AUTORIZACAO_RETIRADA' })).toEqual({
      tipo: 'MOTIVO',
      motivo: 'AUTORIZACAO_RETIRADA',
    });
    expect(decidirReabertura({ ...base, mesmoTelefone: false })).toEqual({ tipo: 'RECUSADA', code: 'TELEFONE_ALTERADO' });
  });
});

describe('liberação "Ainda não"', () => {
  it('só a vigente solta a tarefa; tentativa antiga registra só a si; respondida não muda', () => {
    const tarefa = { status: 'MANUAL_CLAIMED', manualAttemptId: 't2' };
    expect(decidirLiberacao({ tarefa, tentativa: { id: 't2', outcome: null } })).toEqual({ tipo: 'LIBERAR_TAREFA' });
    expect(decidirLiberacao({ tarefa, tentativa: { id: 't1', outcome: null } })).toEqual({ tipo: 'SO_A_TENTATIVA' });
    expect(decidirLiberacao({ tarefa, tentativa: { id: 't2', outcome: 'DECLARED_SENT' } })).toEqual({ tipo: 'NADA' });
  });
});

describe('grupos pela hora de envio', () => {
  const base = { status: 'SCHEDULED', elegivel: true, teveTentativa: false, declaradaEm: null, agora: T0 };

  it('pendente do horário de envio até o prazo; próxima antes; vencida depois', () => {
    expect(grupoDaTarefa({ ...base, scheduledFor: T0, notAfter: min(60) })).toBe('PENDENTES');
    expect(grupoDaTarefa({ ...base, scheduledFor: min(1), notAfter: min(60) })).toBe('PROXIMAS');
    expect(grupoDaTarefa({ ...base, scheduledFor: min(-60), notAfter: T0 })).toBe('VENCIDAS');
  });

  it('o atendimento daqui a 10 dias tem a véspera pendente quando chega a hora, não pelo dia da agenda', () => {
    // A véspera de um atendimento distante só aparece em Próximas dentro de 7 dias.
    expect(grupoDaTarefa({ ...base, scheduledFor: new Date(T0.getTime() + 9 * 86_400_000), notAfter: new Date(T0.getTime() + 9.3 * 86_400_000) })).toBeNull();
    expect(grupoDaTarefa({ ...base, scheduledFor: min(-1), notAfter: min(300) })).toBe('PENDENTES');
  });

  it('sem autorização ou reserva fora de ordem: fora da central; vencida só se elegível ou com abertura', () => {
    expect(grupoDaTarefa({ ...base, elegivel: false, scheduledFor: T0, notAfter: min(60) })).toBeNull();
    expect(grupoDaTarefa({ ...base, elegivel: false, scheduledFor: min(-60), notAfter: T0 })).toBeNull();
    expect(grupoDaTarefa({ ...base, elegivel: false, teveTentativa: true, scheduledFor: min(-60), notAfter: T0 })).toBe('VENCIDAS');
  });

  it('enviadas nos últimos 7 dias; tarefas canceladas ou do executor oficial ficam de fora', () => {
    expect(grupoDaTarefa({ ...base, status: 'MANUAL_SENT', declaradaEm: min(-10), scheduledFor: min(-20), notAfter: min(60) })).toBe('ENVIADAS');
    expect(
      grupoDaTarefa({
        ...base,
        status: 'MANUAL_SENT',
        declaradaEm: new Date(T0.getTime() - JANELA_DA_CENTRAL_MS - 1),
        scheduledFor: min(-20),
        notAfter: min(60),
      }),
    ).toBeNull();
    for (const status of ['CANCELED', 'SENT', 'SKIPPED', 'PROCESSING']) {
      expect(grupoDaTarefa({ ...base, status, scheduledFor: T0, notAfter: min(60) })).toBeNull();
    }
  });

  it('reservada continua pendente (com quem está enviando)', () => {
    expect(grupoDaTarefa({ ...base, status: 'MANUAL_CLAIMED', scheduledFor: T0, notAfter: min(60) })).toBe('PENDENTES');
  });
});
