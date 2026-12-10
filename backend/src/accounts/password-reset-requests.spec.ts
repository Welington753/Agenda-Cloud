// Regras puras de "Esqueci minha senha": quem recebe o link, quando um link
// pendente é preservado, o limite por conta e a nova tentativa do envio; e a
// orquestração do executor (temporizador pelo próximo vencimento, sem
// consulta periódica). O fluxo contra PostgreSQL:
// test/password-recovery-postgres.db-e2e-spec.ts.
import type { DataSource } from 'typeorm';
import { passwordResetRequestSchema } from './accounts.dto.js';
import type { AccountDelivery } from './account-delivery.js';
import {
  MAX_DELIVERY_ATTEMPTS,
  MAX_TIMER_DELAY_MS,
  MIN_TIMER_DELAY_MS,
  PasswordResetRequests,
  SELF_SERVICE_HOURLY_LIMIT,
  atrasoAteProximo,
  contaElegivel,
  decidirPedido,
  esperaAposFalha,
  proximoEnvio,
  type ContaDoPedido,
  type TemporizadorDaFila,
} from './password-reset-requests.js';

const ELEGIVEL: ContaDoPedido = { status: 'ACTIVE', has_credential: true, email: 'ana@example.test', email_verified: true };
const decidir = (contas: ContaDoPedido[], linkPendenteValido = false, emitidosNaUltimaHora = 0) =>
  decidirPedido({ contas, linkPendenteValido, emitidosNaUltimaHora });

describe('contaElegivel', () => {
  it('só conta ativa, com senha e com e-mail CONFIRMADO', () => {
    expect(contaElegivel(ELEGIVEL)).toBe(true);
    expect(contaElegivel({ ...ELEGIVEL, email_verified: false })).toBe(false);
    expect(contaElegivel({ ...ELEGIVEL, email: null })).toBe(false);
    expect(contaElegivel({ ...ELEGIVEL, has_credential: false })).toBe(false);
    expect(contaElegivel({ ...ELEGIVEL, status: 'SUSPENDED' })).toBe(false);
    expect(contaElegivel({ ...ELEGIVEL, status: 'INVITED' })).toBe(false);
  });
});

describe('decidirPedido', () => {
  it('sem conta: NO_MATCH; mais de uma: ninguém recebe', () => {
    expect(decidir([])).toBe('NO_MATCH');
    expect(decidir([ELEGIVEL, ELEGIVEL])).toBe('NOT_ELIGIBLE');
  });

  it('login de equipe (sem e-mail), e-mail não confirmado, bloqueada ou sem senha: NOT_ELIGIBLE', () => {
    expect(decidir([{ ...ELEGIVEL, email: null }])).toBe('NOT_ELIGIBLE');
    expect(decidir([{ ...ELEGIVEL, email_verified: false }])).toBe('NOT_ELIGIBLE');
    expect(decidir([{ ...ELEGIVEL, status: 'SUSPENDED' }])).toBe('NOT_ELIGIBLE');
    expect(decidir([{ ...ELEGIVEL, has_credential: false }])).toBe('NOT_ELIGIBLE');
  });

  it('link pendente válido (de qualquer origem) é preservado: nada novo', () => {
    expect(decidir([ELEGIVEL], true)).toBe('ACTIVE_LINK_KEPT');
    // Preservar vem antes do limite.
    expect(decidir([ELEGIVEL], true, SELF_SERVICE_HOURLY_LIMIT)).toBe('ACTIVE_LINK_KEPT');
  });

  it('limite por conta: a partir do terceiro link na hora, nada é emitido', () => {
    expect(SELF_SERVICE_HOURLY_LIMIT).toBe(3);
    expect(decidir([ELEGIVEL], false, SELF_SERVICE_HOURLY_LIMIT - 1)).toBe('ISSUED');
    expect(decidir([ELEGIVEL], false, SELF_SERVICE_HOURLY_LIMIT)).toBe('ACCOUNT_LIMIT');
  });
});

describe('proximoEnvio', () => {
  const agora = new Date('2026-11-24T12:00:00Z');
  const expira = new Date('2026-11-24T13:00:00Z');

  it('aceito pelo provedor ou sem provedor configurado: termina', () => {
    expect(proximoEnvio({ status: 'SENT' }, 1, agora, expira)).toBeNull();
    expect(proximoEnvio({ status: 'NOT_CONFIGURED' }, 0, agora, expira)).toBeNull();
  });

  it('recusa: volta à fila com espera de 1 e depois 5 minutos, até 3 tentativas', () => {
    const falha = { status: 'FAILED', failure: 'HTTP_5XX' } as const;
    expect(proximoEnvio(falha, 1, agora, expira)).toEqual(new Date('2026-11-24T12:01:00Z'));
    expect(proximoEnvio(falha, 2, agora, expira)).toEqual(new Date('2026-11-24T12:05:00Z'));
    expect(proximoEnvio(falha, MAX_DELIVERY_ATTEMPTS, agora, expira)).toBeNull();
  });

  it('nunca reagenda para depois de o link expirar', () => {
    const falha = { status: 'FAILED', failure: 'SEM_RESPOSTA' } as const;
    expect(proximoEnvio(falha, 1, agora, new Date('2026-11-24T12:00:30Z'))).toBeNull();
  });
});

describe('atrasoAteProximo', () => {
  const agora = new Date('2026-12-10T12:00:00Z');

  it('nada pendente: nenhum temporizador', () => {
    expect(atrasoAteProximo(null, agora)).toBeNull();
  });

  it('vencimento futuro: a espera exata', () => {
    expect(atrasoAteProximo(new Date('2026-12-10T12:01:00Z'), agora)).toBe(60_000);
  });

  it('já vencido ou agora: o mínimo, sem laço quente', () => {
    expect(MIN_TIMER_DELAY_MS).toBe(1000);
    expect(atrasoAteProximo(new Date('2026-12-10T11:00:00Z'), agora)).toBe(MIN_TIMER_DELAY_MS);
    expect(atrasoAteProximo(agora, agora)).toBe(MIN_TIMER_DELAY_MS);
  });

  it('distante demais: o máximo aceito pelo setTimeout, com folga', () => {
    expect(MAX_TIMER_DELAY_MS).toBeLessThan(2 ** 31 - 1);
    expect(atrasoAteProximo(new Date('2027-01-30T12:00:00Z'), agora)).toBe(MAX_TIMER_DELAY_MS);
  });
});

describe('esperaAposFalha', () => {
  it('1, 2, 4, 8 e depois 15 minutos, repetidos', () => {
    expect([1, 2, 3, 4, 5, 6, 20].map(esperaAposFalha)).toEqual(
      [1, 2, 4, 8, 15, 15, 15].map((minutos) => minutos * 60_000),
    );
  });
});

/** Executor sem banco: a rodada e a leitura do vencimento são trocadas por
 * dublês; o relógio e o temporizador são falsos. */
function executorComDubles() {
  let agora = new Date('2026-12-10T12:00:00Z');
  const timers: { acao: () => void; ms: number; ativo: boolean }[] = [];
  const temporizador: TemporizadorDaFila & { ganchoAoDefinir?: () => void } = {
    definir(acao, ms) {
      const timer = { acao, ms, ativo: true };
      timers.push(timer);
      temporizador.ganchoAoDefinir?.();
      return timer;
    },
    limpar(alca) {
      (alca as { ativo: boolean }).ativo = false;
    },
  };
  const fila = new PasswordResetRequests({ isInitialized: true } as unknown as DataSource, {} as AccountDelivery, {
    agora: () => agora,
    temporizador,
  });
  const runOnce = vi.spyOn(fila, 'runOnce').mockResolvedValue({ requests: 0, deliveries: 0 });
  const proximo = vi.spyOn(fila, 'proximoVencimento').mockResolvedValue(null);
  const ativos = () => timers.filter((t) => t.ativo);
  /** Avança o relógio até o temporizador e o dispara (sem nenhuma requisição). */
  const disparar = async (timer: { acao: () => void; ms: number; ativo: boolean }) => {
    agora = new Date(agora.getTime() + timer.ms);
    timer.ativo = false;
    timer.acao();
    await fila.idle();
  };
  const daqui = (ms: number) => new Date(agora.getTime() + ms);
  return { fila, runOnce, proximo, timers, ativos, disparar, daqui, temporizador };
}

describe('PasswordResetRequests: temporizador pelo próximo vencimento', () => {
  it('repouso: sem nada pendente, uma rodada na subida e nenhum temporizador', async () => {
    const t = executorComDubles();
    t.fila.onApplicationBootstrap();
    await t.fila.idle();
    expect(t.runOnce).toHaveBeenCalledTimes(1);
    expect(t.timers).toEqual([]);
    expect(t.fila.proximoDisparo).toBeNull();
  });

  it('pendência: arma para o vencimento; o disparo roda de novo e, sem mais nada, para', async () => {
    const t = executorComDubles();
    t.proximo.mockResolvedValueOnce(t.daqui(60_000));
    t.fila.kick();
    await t.fila.idle();
    expect(t.ativos().map((x) => x.ms)).toEqual([60_000]);
    expect(t.fila.proximoDisparo).toEqual(t.daqui(60_000));

    await t.disparar(t.ativos()[0]);
    expect(t.runOnce).toHaveBeenCalledTimes(2);
    expect(t.fila.proximoDisparo).toBeNull();
    expect(t.timers).toHaveLength(1);
  });

  it('rodada interrompida: tenta de novo em 1 min, depois 2; o sucesso zera a contagem', async () => {
    const t = executorComDubles();
    const queda = Object.assign(new Error('banco fora'), { code: 'ECONNREFUSED' });
    t.runOnce.mockRejectedValueOnce(queda).mockRejectedValueOnce(queda);
    t.fila.kick();
    await t.fila.idle();
    expect(t.ativos().map((x) => x.ms)).toEqual([60_000]);
    await t.disparar(t.ativos()[0]);
    expect(t.ativos().map((x) => x.ms)).toEqual([120_000]);
    await t.disparar(t.ativos()[0]);
    expect(t.runOnce).toHaveBeenCalledTimes(3);
    expect(t.ativos()).toEqual([]);

    t.runOnce.mockRejectedValueOnce(queda);
    t.fila.kick();
    await t.fila.idle();
    expect(t.ativos().map((x) => x.ms)).toEqual([60_000]);
  });

  it('chute durante a rodada: mais uma rodada depois dela', async () => {
    const t = executorComDubles();
    let liberar!: () => void;
    t.runOnce.mockImplementationOnce(
      () => new Promise((resolve) => (liberar = () => resolve({ requests: 1, deliveries: 0 }))),
    );
    t.fila.kick();
    await new Promise((resolve) => setImmediate(resolve));
    t.fila.kick();
    t.fila.kick();
    liberar();
    await t.fila.idle();
    expect(t.runOnce).toHaveBeenCalledTimes(2);
  });

  it('chute que chega no instante de armar (depois do laço) não se perde', async () => {
    const t = executorComDubles();
    t.proximo.mockResolvedValueOnce(t.daqui(60_000));
    t.temporizador.ganchoAoDefinir = () => {
      t.temporizador.ganchoAoDefinir = undefined;
      t.fila.kick();
    };
    t.fila.kick();
    await t.fila.idle();
    expect(t.runOnce).toHaveBeenCalledTimes(2);
  });

  it('pedido novo antecipa um temporizador distante', async () => {
    const t = executorComDubles();
    t.proximo.mockResolvedValueOnce(t.daqui(20 * 24 * 60 * 60_000));
    t.fila.kick();
    await t.fila.idle();
    const distante = t.ativos()[0];
    expect(distante.ms).toBe(20 * 24 * 60 * 60_000);

    // O pedido chama kick(); a rodada relê a tabela e acha um envio em 1 min.
    t.proximo.mockResolvedValueOnce(t.daqui(60_000));
    t.fila.kick();
    await t.fila.idle();
    expect(distante.ativo).toBe(false);
    expect(t.ativos().map((x) => x.ms)).toEqual([60_000]);
  });

  it('rodada que devolve vencimento mais tardio não adia o temporizador mais próximo', async () => {
    const t = executorComDubles();
    t.proximo.mockResolvedValueOnce(t.daqui(60_000));
    t.fila.kick();
    await t.fila.idle();
    const proximo = t.ativos()[0];

    t.proximo.mockResolvedValueOnce(t.daqui(10 * 60_000));
    t.fila.kick();
    await t.fila.idle();
    expect(proximo.ativo).toBe(true);
    expect(t.ativos()).toEqual([proximo]);
    expect(t.fila.proximoDisparo).toEqual(t.daqui(60_000));
  });

  it('desligamento: limpa o temporizador e nada mais roda ou é armado', async () => {
    const t = executorComDubles();
    t.proximo.mockResolvedValueOnce(t.daqui(60_000));
    t.fila.kick();
    await t.fila.idle();
    const armado = t.ativos()[0];

    // Uma rodada em curso quando o processo começa a encerrar.
    let liberar!: () => void;
    t.runOnce.mockImplementationOnce(
      () => new Promise((resolve) => (liberar = () => resolve({ requests: 0, deliveries: 0 }))),
    );
    t.proximo.mockResolvedValue(t.daqui(30_000));
    t.fila.kick();
    await new Promise((resolve) => setImmediate(resolve));
    t.fila.onApplicationShutdown();
    expect(armado.ativo).toBe(false);
    liberar();
    await t.fila.idle();
    expect(t.ativos()).toEqual([]);
    expect(t.fila.proximoDisparo).toBeNull();

    t.fila.kick();
    await t.fila.idle();
    expect(t.runOnce).toHaveBeenCalledTimes(2);
  });
});

describe('passwordResetRequestSchema', () => {
  it('aceita e-mail ou login, com a normalização do login', () => {
    expect(passwordResetRequestSchema.parse({ identifier: '  Ana@Example.TEST ' })).toEqual({ identifier: 'ana@example.test' });
    expect(passwordResetRequestSchema.parse({ identifier: 'Maria@Salao' })).toEqual({ identifier: 'maria@salao' });
    expect(passwordResetRequestSchema.parse({ identifier: 'joao.silva' })).toEqual({ identifier: 'joao.silva' });
  });

  it('recusa forma inválida, campo extra e destinatário alternativo', () => {
    expect(passwordResetRequestSchema.safeParse({ identifier: '' }).success).toBe(false);
    expect(passwordResetRequestSchema.safeParse({ identifier: 'a b' }).success).toBe(false);
    expect(passwordResetRequestSchema.safeParse({ identifier: 'x'.repeat(255) }).success).toBe(false);
    expect(
      passwordResetRequestSchema.safeParse({ identifier: 'ana@example.test', email: 'outra@example.test' }).success,
    ).toBe(false);
    expect(passwordResetRequestSchema.safeParse({ identifier: 'ana@example.test', to: 'x@example.test' }).success).toBe(false);
  });
});
