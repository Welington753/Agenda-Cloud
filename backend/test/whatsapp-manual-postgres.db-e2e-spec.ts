// Central de mensagens: envio MANUAL pelo WhatsApp do funcionário (etapa 3;
// docs/plans/whatsapp-semiautomatico-etapa-3.md) contra PostgreSQL
// DESCARTÁVEL — nunca Neon, nunca banco existente. Só roda com
// `DB_E2E_DIRECT_URL`. Nada sai daqui: o link `wa.me` é montado pela tela, e
// o executor oficial só roda com o provedor SIMULADO.
//
// - Lista pela hora de envio, sem telefone; só números autorizados.
// - Reserva por tentativa: concorrência entre pessoas e entre abas da mesma
//   pessoa, abandono (expiração sem timer), alerta antes de abrir de novo,
//   respostas tardias que nunca sobrescrevem a vigente.
// - Validação no servidor: retirada e troca de telefone entre listar, abrir e
//   declarar; remarcação, cancelamento e prazo.
// - "Reabrir WhatsApp": a mesma tentativa, sem renovar o prazo nem gravar
//   nada, só depois de conferir tudo de novo (permissão, tentativa, outra
//   declaração, reserva, autorização e telefone).
// - Permissões, isolamento, executor oficial e compatibilidade com a API
//   anterior (linhas MANUAL_* com o SQL dela) e o down da migration 43.
//
// Sem GERENTE (banco compartilhado no CI). Nomes e telefones fictícios.
import { globSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { HttpException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppointmentsService } from '../src/appointments/appointments.service.js';
import { AvailabilityService } from '../src/availability/availability.service.js';
import { ConsumersService } from '../src/consumers/consumers.service.js';
import { buildRuntimeDataSourceOptions } from '../src/database/runtime-data-source.js';
import { linhasDe } from '../src/common/linhas-de.js';
import { generateId } from '../src/entities/common/generate-id.js';
import { BusinessCategory } from '../src/entities/enums/business-category.enum.js';
import { EstablishmentRole } from '../src/entities/enums/establishment-role.enum.js';
import { ServiceModality } from '../src/entities/enums/service-modality.enum.js';
import { TenantStatus } from '../src/entities/enums/tenant-status.enum.js';
import { UserStatus } from '../src/entities/enums/user-status.enum.js';
import { Membership } from '../src/entities/membership.entity.js';
import { Plan } from '../src/entities/plan.entity.js';
import { Tenant } from '../src/entities/tenant.entity.js';
import { Unit } from '../src/entities/unit.entity.js';
import { User } from '../src/entities/user.entity.js';
import {
  MANUAL_REFUSE_DOWN_MESSAGE,
  NotificationManualWhatsapp1795910400000,
} from '../src/migrations/1795910400000-NotificationManualWhatsapp.js';
import { ManualWhatsappService } from '../src/notifications/manual-whatsapp.service.js';
import { ExecutorDeNotificacoes } from '../src/notifications/notification-dispatcher.js';
import { ProvedorWhatsappSimulado } from '../src/notifications/testing/whatsapp-provider-simulado.js';
import { ProfessionalsService } from '../src/professionals/professionals.service.js';
import { ProfessionalWorkingHoursService } from '../src/professionals/working-hours.service.js';
import { ServicesService } from '../src/services/services.service.js';

const DIRECT_URL = process.env.DB_E2E_DIRECT_URL;
const testDir = path.dirname(fileURLToPath(import.meta.url));

async function carregarEntidades(): Promise<(new () => object)[]> {
  const arquivos = globSync(path.join(testDir, '../src/entities/**/*.entity.ts').replaceAll('\\', '/'));
  const classes: (new () => object)[] = [];
  for (const arquivo of arquivos) {
    const modulo = (await import(pathToFileURL(arquivo).href)) as Record<string, unknown>;
    for (const exportado of Object.values(modulo)) {
      if (typeof exportado === 'function') classes.push(exportado as new () => object);
    }
  }
  return classes;
}

/** Domingo 2027-03-07 (weekday 0), bem no futuro. */
const WEEKDAY = 0;
const SP = 'America/Sao_Paulo';
/** Horários de 30 em 30 min a partir das 09:00 locais (12:00 UTC). */
const horario = (n: number) => new Date(Date.UTC(2027, 2, 7, 12, 0) + n * 30 * 60_000).toISOString();
const ANTECEDENCIA = new Date('2027-03-01T12:00:00.000Z');
const MINUTO = 60_000;

/** SQL da API anterior (877ce64), para provar que ela nunca toca linha MANUAL_*. */
const SQL_ANTERIOR = {
  cancelar: `UPDATE notification_jobs
        SET status = 'CANCELED', outcome_reason = $3, finished_at = $4, updated_at = $4,
            locked_by = NULL, locked_until = NULL
      WHERE tenant_id = $1 AND appointment_id = $2 AND status IN ('SCHEDULED', 'PROCESSING')
      RETURNING id`,
  reapontar: `UPDATE notification_jobs
        SET appointment_start_at = $3, not_after = GREATEST($3, scheduled_for), updated_at = $4
      WHERE tenant_id = $1 AND appointment_id = $2 AND kind = 'CONFIRMATION'
        AND status IN ('SCHEDULED', 'PROCESSING')
      RETURNING id`,
  reviver: `UPDATE notification_jobs SET status = 'SCHEDULED', updated_at = $2
      WHERE id = $1 AND status = 'CANCELED' RETURNING id`,
  entregue: `UPDATE notification_jobs SET status = 'DELIVERED', delivered_at = $2, updated_at = $2
      WHERE provider_message_id = $1 AND status = 'SENT' RETURNING id`,
};

interface Cenario {
  tenantId: string;
  ownerUserId: string;
  professionalId: string;
  serviceId: string;
}

describe.skipIf(!DIRECT_URL)('central de mensagens (envio manual) contra PostgreSQL descartável', () => {
  let ds: DataSource;
  let clientes: ConsumersService;
  let agendamentos: AppointmentsService;
  let profissionais: ProfessionalsService;
  let servicos: ServicesService;
  let horarios: ProfessionalWorkingHoursService;
  let central: ManualWhatsappService;
  let planId: string;
  let relogio = ANTECEDENCIA;
  const agora = () => relogio;
  const passar = (ms = 1000) => (relogio = new Date(relogio.getTime() + ms));
  const sufixo = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  let contador = 0;
  let numero = 1_000_000 + Math.floor(Math.random() * 8_000_000);

  function celular(ddd = '11') {
    const sete = String((numero += 1)).padStart(7, '0').slice(-7);
    return {
      nove: `(${ddd}) 98${sete.slice(0, 3)}-${sete.slice(3)}`,
      oito: `(${ddd}) 8${sete.slice(0, 3)}-${sete.slice(3)}`,
      n9: `+55${ddd}98${sete}`,
      n8: `+55${ddd}8${sete}`,
    };
  }

  async function recusa(promessa: Promise<unknown>): Promise<{ status: number; code?: string; corpo: Record<string, unknown> }> {
    try {
      await promessa;
    } catch (e) {
      if (!(e instanceof HttpException)) throw e;
      const corpo = e.getResponse() as Record<string, unknown>;
      return { status: e.getStatus(), code: corpo.code as string | undefined, corpo };
    }
    throw new Error('era esperada uma recusa');
  }

  async function pessoa(c: Cenario, role: EstablishmentRole, nome: string, negadas: string[] = []): Promise<string> {
    contador += 1;
    const user = await ds.manager.save(
      ds.manager.create(User, {
        name: nome,
        email: `wman-${contador}-${sufixo}@example.test`,
        phone: '+5511900000000',
        status: UserStatus.ACTIVE,
      }),
    );
    const m = await ds.manager.save(ds.manager.create(Membership, { userId: user.id, tenantId: c.tenantId, role }));
    for (const permission of negadas) {
      await ds.query(
        `INSERT INTO membership_permission_overrides (id, tenant_id, membership_id, permission, mode) VALUES ($1, $2, $3, $4, 'DENIED')`,
        [generateId(), c.tenantId, m.id, permission],
      );
    }
    return user.id;
  }

  async function criarCenario(): Promise<Cenario> {
    contador += 1;
    const nome = `m${contador}`;
    const tenant = await ds.manager.save(
      ds.manager.create(Tenant, {
        slug: `e2e-wman-${nome}-${sufixo}`,
        category: BusinessCategory.OTHER,
        timezone: SP,
        planId,
        status: TenantStatus.ACTIVE,
      }),
    );
    await ds.query('UPDATE tenants SET access_legacy_since = now() WHERE id = $1', [tenant.id]);
    await ds.manager.save(ds.manager.create(Unit, { tenantId: tenant.id, name: `Estúdio ${nome}`, address: 'Rua X', timezone: SP, isPrimary: true }));
    const user = await ds.manager.save(
      ds.manager.create(User, {
        name: `Dono ${nome}`,
        email: `dono-wman-${nome}-${sufixo}@example.test`,
        phone: '+5511900000000',
        status: UserStatus.ACTIVE,
      }),
    );
    await ds.manager.save(ds.manager.create(Membership, { userId: user.id, tenantId: tenant.id, role: EstablishmentRole.DONO }));
    const servico = await servicos.create(user.id, tenant.id, {
      name: 'Corte',
      shortDescription: '',
      priceCents: 5000,
      priceVisible: true,
      durationMinutes: 30,
      bufferAfterMinutes: 0,
      modality: ServiceModality.IN_PERSON,
      activeInPublicBooking: true,
      requiresManualConfirmation: false,
    });
    const profissional = await profissionais.create(user.id, tenant.id, { name: `Profissional ${nome}`, serviceIds: [servico.id] });
    await horarios.replace(user.id, tenant.id, profissional.id, {
      days: [{ weekday: WEEKDAY, intervals: [{ start: '09:00', end: '20:00' }] }],
    });
    return { tenantId: tenant.id, ownerUserId: user.id, professionalId: profissional.id, serviceId: servico.id };
  }

  async function autorizar(c: Cenario, normalizado: string, kind: 'OPT_IN' | 'OPT_OUT' = 'OPT_IN') {
    passar();
    await ds.query(
      `INSERT INTO whatsapp_consent_events (tenant_id, whatsapp_normalized, kind, source, occurred_at) VALUES ($1, $2, $3, 'TESTE', $4)`,
      [c.tenantId, normalizado, kind, relogio],
    );
  }

  /** Cliente autorizado, com uma reserva confirmada; devolve as tarefas dela. */
  async function reservaAutorizada(c: Cenario, n: number, nome = 'Maria Souza') {
    const tel = celular();
    const cliente = await clientes.create(c.ownerUserId, c.tenantId, { name: nome, whatsapp: tel.nove });
    await autorizar(c, tel.n9);
    const reserva = await agendamentos.create(c.ownerUserId, c.tenantId, {
      professionalId: c.professionalId,
      serviceId: c.serviceId,
      startAt: horario(n),
      consumer: { mode: 'existing', consumerId: cliente.id },
    });
    const tarefas = linhasDe<{ id: string; kind: string }>(
      await ds.query(`SELECT id, kind FROM notification_jobs WHERE appointment_id = $1`, [reserva.id]),
    );
    const de = (kind: string) => tarefas.find((t) => t.kind === kind)!.id;
    return {
      tel,
      clienteId: cliente.id,
      reservaId: reserva.id,
      confirmacao: de('CONFIRMATION'),
      vespera: de('REMINDER_DAY_BEFORE'),
      duasHoras: de('REMINDER_2H'),
    };
  }

  const tarefa = async (id: string) =>
    linhasDe<{ status: string; manual_attempt_id: string | null }>(
      await ds.query(`SELECT status, manual_attempt_id FROM notification_jobs WHERE id = $1`, [id]),
    )[0];

  const tentativa = async (id: string) =>
    linhasDe<{ outcome: string | null; phone_normalized: string }>(
      await ds.query(`SELECT outcome, phone_normalized FROM notification_manual_attempts WHERE id = $1`, [id]),
    )[0];

  async function trocarTelefone(c: Cenario, clienteId: string, whatsapp: string, outraPessoa = false) {
    const [{ updated_at }] = linhasDe<{ updated_at: Date }>(await ds.query(`SELECT updated_at FROM consumers WHERE id = $1`, [clienteId]));
    passar();
    await clientes.update(c.ownerUserId, c.tenantId, clienteId, {
      whatsapp,
      expectedUpdatedAt: new Date(updated_at).toISOString(),
      ...(outraPessoa ? { outraPessoa: true } : {}),
    });
  }

  beforeAll(async () => {
    const entidades = await carregarEntidades();
    ds = new DataSource({ ...buildRuntimeDataSourceOptions(DIRECT_URL as string), entities: entidades, logging: ['error'] });
    await ds.initialize();
    const disponibilidade = new AvailabilityService(ds, agora);
    clientes = new ConsumersService(ds);
    agendamentos = new AppointmentsService(ds, disponibilidade, clientes, agora);
    profissionais = new ProfessionalsService(ds);
    servicos = new ServicesService(ds);
    horarios = new ProfessionalWorkingHoursService(ds);
    central = new ManualWhatsappService(ds, agora);
    const plan = await ds.manager.findOne(Plan, { where: { code: 'equipe' } });
    if (!plan) throw new Error('Catálogo de planos ausente — migrations não foram aplicadas.');
    planId = plan.id;
  }, 30_000);

  beforeEach(() => {
    relogio = ANTECEDENCIA;
  });

  afterAll(async () => {
    if (ds?.isInitialized) await ds.destroy();
  });

  // ------------------------------------------------------------ lista

  it('lista pela hora de envio, só números autorizados e sem telefone', async () => {
    const c = await criarCenario();
    const r = await reservaAutorizada(c, 0, 'Joana Lima');
    // Cliente sem autorização: nada dele aparece.
    const sem = celular();
    const semAutorizacao = await clientes.create(c.ownerUserId, c.tenantId, { name: 'Sem Registro', whatsapp: sem.nove });
    await agendamentos.create(c.ownerUserId, c.tenantId, {
      professionalId: c.professionalId,
      serviceId: c.serviceId,
      startAt: horario(2),
      consumer: { mode: 'existing', consumerId: semAutorizacao.id },
    });
    passar();
    const lista = await central.listar(c.ownerUserId, c.tenantId);
    expect(lista.pendentes.map((m) => m.id)).toEqual([r.confirmacao]);
    // Véspera (06/03 09:00) e 2 h (07/03 07:00) já estão dentro dos 7 dias.
    expect(lista.proximas.map((m) => m.id).sort()).toEqual([r.vespera, r.duasHoras].sort());
    expect(lista.enviadas).toEqual([]);
    expect(lista.vencidas).toEqual([]);
    expect(lista.pendentes[0]).toMatchObject({ tipo: 'CONFIRMATION', cliente: 'Joana Lima', reserva: null, alerta: null });
    expect(lista.fusoHorario).toBe(SP);
    const texto = JSON.stringify(lista);
    expect(texto).not.toContain(r.tel.n9.slice(-8));
    expect(texto).not.toContain(sem.n9.slice(-8));

    // A véspera vira pendente às 09:00 locais do dia anterior, qualquer que seja o dia aberto na agenda.
    relogio = new Date('2027-03-06T12:00:00.000Z');
    const naVespera = await central.listar(c.ownerUserId, c.tenantId);
    expect(naVespera.pendentes.map((m) => m.id).sort()).toEqual([r.confirmacao, r.vespera].sort());
  });

  // ------------------------------------------------------------ abrir e concorrência

  it('abrir devolve o telefone atual e reserva; outra pessoa espera; abertura simultânea: só uma', async () => {
    const c = await criarCenario();
    const ana = await pessoa(c, EstablishmentRole.DONO, 'Ana');
    const bruno = await pessoa(c, EstablishmentRole.DONO, 'Bruno');
    const r = await reservaAutorizada(c, 0);
    passar();

    const [x, y] = await Promise.allSettled([central.abrir(ana, c.tenantId, r.confirmacao, {}), central.abrir(bruno, c.tenantId, r.confirmacao, {})]);
    const abertas = [x, y].filter((p) => p.status === 'fulfilled');
    expect(abertas).toHaveLength(1);
    const recusada = [x, y].find((p) => p.status === 'rejected') as PromiseRejectedResult;
    expect((recusada.reason as HttpException).getResponse()).toMatchObject({ code: 'EM_ENVIO_POR_OUTRA_PESSOA' });

    const aberta = (abertas[0] as PromiseFulfilledResult<Awaited<ReturnType<typeof central.abrir>>>).value;
    expect(aberta).toMatchObject({ telefone: r.tel.n9, tipo: 'CONFIRMATION', cliente: 'Maria Souza', fusoHorario: SP, substituida: null });
    expect(await tarefa(r.confirmacao)).toEqual({ status: 'MANUAL_CLAIMED', manual_attempt_id: aberta.tentativaId });

    const quemAbriu = aberta.tentativaId && (await ds.query(`SELECT user_id FROM notification_manual_attempts WHERE id = $1`, [aberta.tentativaId]))[0].user_id;
    const outra = quemAbriu === ana ? bruno : ana;
    const espera = await recusa(central.abrir(outra, c.tenantId, r.confirmacao, { cienteDaAberturaAnterior: true }));
    expect(espera).toMatchObject({ status: 409, code: 'EM_ENVIO_POR_OUTRA_PESSOA', corpo: { por: quemAbriu === ana ? 'Ana' : 'Bruno' } });

    // Na lista de quem espera: "em envio por", sem o id da tentativa alheia.
    const vistaDaOutra = (await central.listar(outra, c.tenantId)).pendentes[0];
    expect(vistaDaOutra.reserva).toMatchObject({ minha: false, tentativaId: null });

    await central.declararEnvio(quemAbriu, c.tenantId, r.confirmacao, aberta.tentativaId);
    expect(await tarefa(r.confirmacao)).toEqual({ status: 'MANUAL_SENT', manual_attempt_id: aberta.tentativaId });
    expect((await recusa(central.abrir(outra, c.tenantId, r.confirmacao, {}))).code).toBe('JA_ENVIADA');
    const lista = await central.listar(c.ownerUserId, c.tenantId);
    expect(lista.pendentes).toEqual([]);
    expect(lista.enviadas[0]).toMatchObject({ id: r.confirmacao, declarada: { por: quemAbriu === ana ? 'Ana' : 'Bruno' } });
  });

  it('duas abas da mesma pessoa: pergunta antes; substitui só com o id vigente; a aba antiga nunca muda a vigente', async () => {
    const c = await criarCenario();
    const r = await reservaAutorizada(c, 0);
    passar();
    const aba1 = await central.abrir(c.ownerUserId, c.tenantId, r.confirmacao, {});
    passar();
    const segunda = await recusa(central.abrir(c.ownerUserId, c.tenantId, r.confirmacao, {}));
    expect(segunda).toMatchObject({ code: 'EM_ENVIO_POR_VOCE', corpo: { tentativaId: aba1.tentativaId } });
    expect((await recusa(central.abrir(c.ownerUserId, c.tenantId, r.confirmacao, { substituirTentativa: 'outra_tentativa' }))).code).toBe(
      'EM_ENVIO_POR_VOCE',
    );

    const aba2 = await central.abrir(c.ownerUserId, c.tenantId, r.confirmacao, { substituirTentativa: aba1.tentativaId });
    expect(aba2.substituida).toBe(aba1.tentativaId);
    // O id antigo não substitui mais nada.
    expect((await recusa(central.abrir(c.ownerUserId, c.tenantId, r.confirmacao, { substituirTentativa: aba1.tentativaId }))).code).toBe(
      'EM_ENVIO_POR_VOCE',
    );

    // "Ainda não" da aba antiga: registra só nela; a vigente continua.
    passar();
    expect(await central.liberar(c.ownerUserId, c.tenantId, r.confirmacao, aba1.tentativaId)).toEqual({ liberada: false });
    expect(await tarefa(r.confirmacao)).toEqual({ status: 'MANUAL_CLAIMED', manual_attempt_id: aba2.tentativaId });
    // "Sim" da aba antiga depois disso: a informação do possível envio fica na tentativa antiga.
    passar();
    expect(await central.declararEnvio(c.ownerUserId, c.tenantId, r.confirmacao, aba1.tentativaId)).toEqual({
      situacao: 'FORA_DA_RESERVA',
      desfecho: 'LATE_DECLARED_SENT',
    });
    expect(await tarefa(r.confirmacao)).toEqual({ status: 'MANUAL_CLAIMED', manual_attempt_id: aba2.tentativaId });
    // A lista mostra o alerta para quem está com a vigente.
    const item = (await central.listar(c.ownerUserId, c.tenantId)).pendentes[0];
    expect(item.reserva).toMatchObject({ minha: true, tentativaId: aba2.tentativaId });
    expect(item.alerta).toMatchObject({ tipo: 'DECLARADA_FORA_DA_RESERVA' });

    // Repetir a mesma declaração é idempotente.
    expect((await central.declararEnvio(c.ownerUserId, c.tenantId, r.confirmacao, aba1.tentativaId)).situacao).toBe('JA_RESPONDIDA');
    await central.declararEnvio(c.ownerUserId, c.tenantId, r.confirmacao, aba2.tentativaId);
    expect((await tarefa(r.confirmacao)).status).toBe('MANUAL_SENT');
  });

  it('abandono: a reserva expira sem timer; outra pessoa vê o alerta e só abre ciente; nada vira enviado sozinho', async () => {
    const c = await criarCenario();
    const bruno = await pessoa(c, EstablishmentRole.DONO, 'Bruno');
    const r = await reservaAutorizada(c, 0);
    passar();
    const abandonada = await central.abrir(c.ownerUserId, c.tenantId, r.confirmacao, {});
    passar(5 * MINUTO);

    // Expirada: a lista não mostra mais a reserva, mas avisa.
    const item = (await central.listar(bruno, c.tenantId)).pendentes[0];
    expect(item.reserva).toBeNull();
    expect(item.alerta).toMatchObject({ tipo: 'SEM_CONFIRMACAO' });
    const alerta = await recusa(central.abrir(bruno, c.tenantId, r.confirmacao, {}));
    expect(alerta).toMatchObject({
      code: 'ABERTA_ANTES_SEM_CONFIRMACAO',
      corpo: {
        message: 'Esta mensagem foi aberta anteriormente, mas o envio não foi confirmado. Verifique antes de enviar novamente.',
      },
    });
    expect(await tentativa(abandonada.tentativaId)).toMatchObject({ outcome: null });
    expect((await tarefa(r.confirmacao)).status).toBe('MANUAL_CLAIMED');

    const nova = await central.abrir(bruno, c.tenantId, r.confirmacao, { cienteDaAberturaAnterior: true });
    expect(await tarefa(r.confirmacao)).toEqual({ status: 'MANUAL_CLAIMED', manual_attempt_id: nova.tentativaId });
    // O "Sim" atrasado de quem abandonou não toma o lugar da reserva do Bruno.
    expect((await central.declararEnvio(c.ownerUserId, c.tenantId, r.confirmacao, abandonada.tentativaId)).situacao).toBe('FORA_DA_RESERVA');
    expect(await tarefa(r.confirmacao)).toEqual({ status: 'MANUAL_CLAIMED', manual_attempt_id: nova.tentativaId });
  });

  it('reserva expirada sem ninguém depois: o "Sim" de quem abriu ainda vale', async () => {
    const c = await criarCenario();
    const r = await reservaAutorizada(c, 0);
    passar();
    const aberta = await central.abrir(c.ownerUserId, c.tenantId, r.confirmacao, {});
    passar(30 * MINUTO);
    // Celular: a página recarregou ao voltar do WhatsApp; a abertura sem resposta volta a ser perguntada.
    const lista = await central.listar(c.ownerUserId, c.tenantId);
    expect(lista.minhasAberturas).toEqual([expect.objectContaining({ tentativaId: aberta.tentativaId, vigente: true })]);
    expect(await central.declararEnvio(c.ownerUserId, c.tenantId, r.confirmacao, aberta.tentativaId)).toEqual({
      situacao: 'ENVIADA',
      desfecho: 'DECLARED_SENT',
    });
    expect((await central.listar(c.ownerUserId, c.tenantId)).minhasAberturas).toEqual([]);
  });

  it('"Ainda não" solta a tarefa sem alerta; tentativa de outra pessoa é 404', async () => {
    const c = await criarCenario();
    const bruno = await pessoa(c, EstablishmentRole.DONO, 'Bruno');
    const r = await reservaAutorizada(c, 0);
    passar();
    const aberta = await central.abrir(c.ownerUserId, c.tenantId, r.confirmacao, {});
    expect((await recusa(central.liberar(bruno, c.tenantId, r.confirmacao, aberta.tentativaId))).status).toBe(404);
    expect((await recusa(central.declararEnvio(bruno, c.tenantId, r.confirmacao, aberta.tentativaId))).status).toBe(404);
    expect(await central.liberar(c.ownerUserId, c.tenantId, r.confirmacao, aberta.tentativaId)).toEqual({ liberada: true });
    expect(await tarefa(r.confirmacao)).toEqual({ status: 'SCHEDULED', manual_attempt_id: null });
    expect(await tentativa(aberta.tentativaId)).toMatchObject({ outcome: 'RELEASED' });
    // Sem alerta: quem liberou disse que não enviou.
    const outra = await central.abrir(bruno, c.tenantId, r.confirmacao, {});
    expect(outra.tentativaId).not.toBe(aberta.tentativaId);
  });

  // ------------------------------------------------------------ validação no servidor

  it('retirada entre listar e abrir: recusa; entre abrir e declarar: registra na tentativa e solta a tarefa', async () => {
    const c = await criarCenario();
    const r1 = await reservaAutorizada(c, 0, 'Ana Cliente');
    const r2 = await reservaAutorizada(c, 2, 'Beto Cliente');
    passar();
    expect((await central.listar(c.ownerUserId, c.tenantId)).pendentes).toHaveLength(2);

    // Entre listar e abrir (pela outra forma do número).
    await autorizar(c, r1.tel.n8, 'OPT_OUT');
    expect((await recusa(central.abrir(c.ownerUserId, c.tenantId, r1.confirmacao, {}))).code).toBe('AUTORIZACAO_RETIRADA');
    expect(await tarefa(r1.confirmacao)).toEqual({ status: 'SCHEDULED', manual_attempt_id: null });

    // Entre abrir e declarar.
    const aberta = await central.abrir(c.ownerUserId, c.tenantId, r2.confirmacao, {});
    await autorizar(c, r2.tel.n9, 'OPT_OUT');
    const resposta = await recusa(central.declararEnvio(c.ownerUserId, c.tenantId, r2.confirmacao, aberta.tentativaId));
    expect(resposta).toMatchObject({ status: 409, code: 'AUTORIZACAO_RETIRADA', corpo: { registrada: true } });
    expect(await tentativa(aberta.tentativaId)).toMatchObject({ outcome: 'LATE_DECLARED_SENT' });
    expect(await tarefa(r2.confirmacao)).toEqual({ status: 'SCHEDULED', manual_attempt_id: null });
    const lista = await central.listar(c.ownerUserId, c.tenantId);
    expect(lista.pendentes).toEqual([]);
  });

  it('troca de telefone entre abrir e declarar: o envio nunca vale para o número novo, mesmo autorizado', async () => {
    const c = await criarCenario();
    const r = await reservaAutorizada(c, 0);
    passar();
    const aberta = await central.abrir(c.ownerUserId, c.tenantId, r.confirmacao, {});
    const novo = celular();
    await trocarTelefone(c, r.clienteId, novo.nove);
    await autorizar(c, novo.n9);
    const resposta = await recusa(central.declararEnvio(c.ownerUserId, c.tenantId, r.confirmacao, aberta.tentativaId));
    expect(resposta).toMatchObject({ code: 'TELEFONE_ALTERADO', corpo: { registrada: true } });
    expect(await tentativa(aberta.tentativaId)).toEqual({ outcome: 'SENT_TO_PREVIOUS_PHONE', phone_normalized: r.tel.n9 });
    expect(await tarefa(r.confirmacao)).toEqual({ status: 'SCHEDULED', manual_attempt_id: null });

    // A próxima abertura avisa e entrega o número NOVO.
    const item = (await central.listar(c.ownerUserId, c.tenantId)).pendentes[0];
    expect(item.alerta).toMatchObject({ tipo: 'NUMERO_ANTERIOR' });
    expect((await recusa(central.abrir(c.ownerUserId, c.tenantId, r.confirmacao, {}))).code).toBe('ABERTA_ANTES_SEM_CONFIRMACAO');
    const reaberta = await central.abrir(c.ownerUserId, c.tenantId, r.confirmacao, { cienteDaAberturaAnterior: true });
    expect(reaberta.telefone).toBe(novo.n9);
  });

  it('troca para um número sem autorização: registra e a tarefa sai das pendentes; a outra forma do MESMO número vale', async () => {
    const c = await criarCenario();
    const r1 = await reservaAutorizada(c, 0);
    const r2 = await reservaAutorizada(c, 2);
    passar();
    const a1 = await central.abrir(c.ownerUserId, c.tenantId, r1.confirmacao, {});
    await trocarTelefone(c, r1.clienteId, celular().nove);
    expect((await recusa(central.declararEnvio(c.ownerUserId, c.tenantId, r1.confirmacao, a1.tentativaId))).code).toBe('TELEFONE_ALTERADO');
    expect((await central.listar(c.ownerUserId, c.tenantId)).pendentes.map((m) => m.id)).toEqual([r2.confirmacao]);

    // Forma de 8 dígitos do mesmo celular: equivalente, o envio vale.
    const a2 = await central.abrir(c.ownerUserId, c.tenantId, r2.confirmacao, {});
    await trocarTelefone(c, r2.clienteId, r2.tel.oito, true);
    expect((await central.declararEnvio(c.ownerUserId, c.tenantId, r2.confirmacao, a2.tentativaId)).situacao).toBe('ENVIADA');
  });

  it('remarcação e cancelamento com a tarefa reservada; prazo e horário de envio', async () => {
    const c = await criarCenario();
    const r1 = await reservaAutorizada(c, 0);
    const r2 = await reservaAutorizada(c, 2);
    const r3 = await reservaAutorizada(c, 4);
    passar();
    // Remarcada: a confirmação passa a citar o horário novo e perde a tentativa vigente.
    const a1 = await central.abrir(c.ownerUserId, c.tenantId, r1.confirmacao, {});
    await agendamentos.reschedule(c.ownerUserId, c.tenantId, r1.reservaId, { startAt: horario(6), expectedStartAt: horario(0) });
    expect(await tarefa(r1.confirmacao)).toEqual({ status: 'SCHEDULED', manual_attempt_id: null });
    expect((await central.declararEnvio(c.ownerUserId, c.tenantId, r1.confirmacao, a1.tentativaId)).situacao).toBe('FORA_DA_RESERVA');
    expect((await recusa(central.abrir(c.ownerUserId, c.tenantId, r1.confirmacao, {}))).code).toBe('ABERTA_ANTES_SEM_CONFIRMACAO');
    const a1b = await central.abrir(c.ownerUserId, c.tenantId, r1.confirmacao, { cienteDaAberturaAnterior: true });
    expect(a1b.inicio).toBe(horario(6));

    // Cancelada: a tarefa morre; declarar fica só na tentativa; abrir recusa.
    const a2 = await central.abrir(c.ownerUserId, c.tenantId, r2.confirmacao, {});
    await agendamentos.cancel(c.ownerUserId, c.tenantId, r2.reservaId, { expectedStartAt: horario(2) });
    expect((await tarefa(r2.confirmacao)).status).toBe('CANCELED');
    expect((await central.declararEnvio(c.ownerUserId, c.tenantId, r2.confirmacao, a2.tentativaId)).situacao).toBe('FORA_DA_RESERVA');
    expect((await recusa(central.abrir(c.ownerUserId, c.tenantId, r2.confirmacao, {}))).code).toBe('TAREFA_INVALIDADA');

    // Antes do horário de envio: recusa; depois do início: fora do prazo, e a lista a mostra em vencidas.
    expect((await recusa(central.abrir(c.ownerUserId, c.tenantId, r3.vespera, {}))).code).toBe('AINDA_NAO_E_HORA');
    relogio = new Date(new Date(horario(6)).getTime() + MINUTO);
    expect((await recusa(central.abrir(c.ownerUserId, c.tenantId, r1.confirmacao, { cienteDaAberturaAnterior: true }))).code).toBe(
      'FORA_DO_PRAZO',
    );
    const vencidas = (await central.listar(c.ownerUserId, c.tenantId)).vencidas.map((m) => m.id);
    expect(vencidas).toContain(r1.confirmacao);
  });

  // ------------------------------------------------------------ reabrir

  /** Fotografia do que o reabrir não pode mudar. */
  const estado = async (jobId: string) =>
    linhasDe<Record<string, unknown>>(
      await ds.query(
        `SELECT j.status, j.manual_attempt_id, j.updated_at, m.id, m.opened_at, m.expires_at, m.outcome
           FROM notification_jobs j LEFT JOIN notification_manual_attempts m ON m.job_id = j.id
          WHERE j.id = $1 ORDER BY m.opened_at, m.id`,
        [jobId],
      ),
    );

  it('reabrir: a mesma tentativa e o mesmo prazo, sem gravar nada; expirada, respondida ou alheia, não', async () => {
    const c = await criarCenario();
    const bruno = await pessoa(c, EstablishmentRole.DONO, 'Bruno');
    const r = await reservaAutorizada(c, 0);
    passar();
    const aberta = await central.abrir(c.ownerUserId, c.tenantId, r.confirmacao, {});
    const antes = await estado(r.confirmacao);
    passar(2 * MINUTO);
    const reaberta = await central.reabrir(c.ownerUserId, c.tenantId, r.confirmacao, aberta.tentativaId);
    expect(reaberta).toMatchObject({
      tentativaId: aberta.tentativaId,
      expiraEm: aberta.expiraEm,
      telefone: r.tel.n9,
      tipo: 'CONFIRMATION',
      inicio: aberta.inicio,
      substituida: null,
      reaberta: true,
    });
    // "Hoje"/"amanhã" do texto saem do relógio da REABERTURA, não da abertura.
    expect(new Date(reaberta.conferidoEm).getTime() - new Date(aberta.conferidoEm).getTime()).toBe(2 * MINUTO);
    expect(await estado(r.confirmacao)).toEqual(antes);

    // De outra pessoa: 404, como inexistente; outra aba da mesma pessoa reaproveita a mesma.
    expect((await recusa(central.reabrir(bruno, c.tenantId, r.confirmacao, aberta.tentativaId))).status).toBe(404);
    expect((await central.reabrir(c.ownerUserId, c.tenantId, r.confirmacao, aberta.tentativaId)).tentativaId).toBe(aberta.tentativaId);

    // Passados os 5 minutos: encerrada; abrir de novo segue o caminho do alerta.
    passar(3 * MINUTO);
    expect((await recusa(central.reabrir(c.ownerUserId, c.tenantId, r.confirmacao, aberta.tentativaId))).code).toBe('ABERTURA_ENCERRADA');
    expect(await estado(r.confirmacao)).toEqual(antes);
    const nova = await central.abrir(c.ownerUserId, c.tenantId, r.confirmacao, { cienteDaAberturaAnterior: true });
    // A antiga, já substituída, também não reabre.
    expect((await recusa(central.reabrir(c.ownerUserId, c.tenantId, r.confirmacao, aberta.tentativaId))).code).toBe('ABERTURA_ENCERRADA');

    // Respondida ("Ainda não"): encerrada. Declarada: já enviada.
    await central.liberar(c.ownerUserId, c.tenantId, r.confirmacao, nova.tentativaId);
    expect((await recusa(central.reabrir(c.ownerUserId, c.tenantId, r.confirmacao, nova.tentativaId))).code).toBe('ABERTURA_ENCERRADA');
    const ultima = await central.abrir(c.ownerUserId, c.tenantId, r.confirmacao, { cienteDaAberturaAnterior: true });
    await central.declararEnvio(c.ownerUserId, c.tenantId, r.confirmacao, ultima.tentativaId);
    expect((await recusa(central.reabrir(c.ownerUserId, c.tenantId, r.confirmacao, ultima.tentativaId))).code).toBe('JA_ENVIADA');
  });

  it('reabrir confere de novo: retirada, cancelamento, remarcação, troca de telefone, outra declaração e permissão', async () => {
    const c = await criarCenario();
    const r1 = await reservaAutorizada(c, 0, 'Ana Cliente');
    const r2 = await reservaAutorizada(c, 2, 'Beto Cliente');
    const r3 = await reservaAutorizada(c, 4, 'Caio Cliente');
    const r4 = await reservaAutorizada(c, 6, 'Dora Cliente');
    const r5 = await reservaAutorizada(c, 8, 'Eva Cliente');
    const r6 = await reservaAutorizada(c, 10, 'Fábio Cliente');
    const bruno = await pessoa(c, EstablishmentRole.DONO, 'Bruno');
    passar();

    // Retirada da autorização entre abrir e reabrir (pela outra forma do número).
    const a1 = await central.abrir(c.ownerUserId, c.tenantId, r1.confirmacao, {});
    await autorizar(c, r1.tel.n8, 'OPT_OUT');
    expect((await recusa(central.reabrir(c.ownerUserId, c.tenantId, r1.confirmacao, a1.tentativaId))).code).toBe('AUTORIZACAO_RETIRADA');
    // Nada gravado: a pergunta "Enviou?" continua respondível.
    expect(await tentativa(a1.tentativaId)).toMatchObject({ outcome: null });

    // Cancelamento entre abrir e reabrir.
    const a2 = await central.abrir(c.ownerUserId, c.tenantId, r2.confirmacao, {});
    await agendamentos.cancel(c.ownerUserId, c.tenantId, r2.reservaId, { expectedStartAt: horario(2) });
    expect((await recusa(central.reabrir(c.ownerUserId, c.tenantId, r2.confirmacao, a2.tentativaId))).code).toBe('TAREFA_INVALIDADA');

    // Remarcação entre abrir e reabrir: o link citaria o horário antigo.
    const a3 = await central.abrir(c.ownerUserId, c.tenantId, r3.confirmacao, {});
    await agendamentos.reschedule(c.ownerUserId, c.tenantId, r3.reservaId, { startAt: horario(12), expectedStartAt: horario(4) });
    expect((await recusa(central.reabrir(c.ownerUserId, c.tenantId, r3.confirmacao, a3.tentativaId))).code).toBe('TAREFA_INVALIDADA');

    // Troca de telefone entre abrir e reabrir, mesmo com o número novo autorizado.
    const a4 = await central.abrir(c.ownerUserId, c.tenantId, r4.confirmacao, {});
    const novo = celular();
    await trocarTelefone(c, r4.clienteId, novo.nove);
    await autorizar(c, novo.n9);
    const troca = await recusa(central.reabrir(c.ownerUserId, c.tenantId, r4.confirmacao, a4.tentativaId));
    expect(troca.code).toBe('TELEFONE_ALTERADO');
    expect(troca.corpo.registrada).toBeUndefined();
    expect(await tentativa(a4.tentativaId)).toEqual({ outcome: null, phone_normalized: r4.tel.n9 });
    // A outra forma do MESMO número continua valendo.
    const a5 = await central.abrir(c.ownerUserId, c.tenantId, r5.confirmacao, {});
    await trocarTelefone(c, r5.clienteId, r5.tel.oito, true);
    expect((await central.reabrir(c.ownerUserId, c.tenantId, r5.confirmacao, a5.tentativaId)).tentativaId).toBe(a5.tentativaId);

    // Permissão relida a cada pedido: sem ver a agenda, 403.
    const a5b = await central.reabrir(c.ownerUserId, c.tenantId, r5.confirmacao, a5.tentativaId);
    expect(a5b.tentativaId).toBe(a5.tentativaId);
    const [{ id: vinculo }] = linhasDe<{ id: string }>(
      await ds.query(`SELECT id FROM memberships WHERE tenant_id = $1 AND user_id = $2`, [c.tenantId, c.ownerUserId]),
    );
    await ds.query(
      `INSERT INTO membership_permission_overrides (id, tenant_id, membership_id, permission, mode) VALUES ($1, $2, $3, 'AGENDA_VISUALIZAR', 'DENIED')`,
      [generateId(), c.tenantId, vinculo],
    );
    expect((await recusa(central.reabrir(c.ownerUserId, c.tenantId, r5.confirmacao, a5.tentativaId))).status).toBe(403);
    await ds.query(`DELETE FROM membership_permission_overrides WHERE membership_id = $1`, [vinculo]);

    // Outra declaração de envio depois da abertura (aba antiga de outra pessoa).
    const antiga = await central.abrir(bruno, c.tenantId, r6.confirmacao, {});
    passar(5 * MINUTO);
    const a6 = await central.abrir(c.ownerUserId, c.tenantId, r6.confirmacao, { cienteDaAberturaAnterior: true });
    expect((await central.declararEnvio(bruno, c.tenantId, r6.confirmacao, antiga.tentativaId)).situacao).toBe('FORA_DA_RESERVA');
    expect((await recusa(central.reabrir(c.ownerUserId, c.tenantId, r6.confirmacao, a6.tentativaId))).code).toBe(
      'OUTRA_DECLARACAO_DE_ENVIO',
    );
  });

  // ------------------------------------------------------------ acesso e isolamento

  it('permissões: quem não vê agenda e telefone recebe 403; outro estabelecimento é 404', async () => {
    const c = await criarCenario();
    const r = await reservaAutorizada(c, 0);
    const profissional = await pessoa(c, EstablishmentRole.PROFISSIONAL, 'Profissional');
    const recepcao = await pessoa(c, EstablishmentRole.RECEPCIONISTA, 'Recepção');
    const semAgenda = await pessoa(c, EstablishmentRole.DONO, 'Dono sem agenda', ['AGENDA_VISUALIZAR']);
    for (const quem of [profissional, recepcao, semAgenda]) {
      expect((await recusa(central.listar(quem, c.tenantId))).status).toBe(403);
      expect((await recusa(central.abrir(quem, c.tenantId, r.confirmacao, {}))).status).toBe(403);
    }

    const outro = await criarCenario();
    // Conta de outro estabelecimento no caminho deste: 404, como inexistente.
    expect((await recusa(central.listar(outro.ownerUserId, c.tenantId))).status).toBe(404);
    // A mensagem deste estabelecimento no caminho do outro: 404, sem tocar nada.
    expect((await recusa(central.abrir(outro.ownerUserId, outro.tenantId, r.confirmacao, {}))).status).toBe(404);
    expect((await central.listar(outro.ownerUserId, outro.tenantId)).pendentes).toEqual([]);
    expect(await tarefa(r.confirmacao)).toEqual({ status: 'SCHEDULED', manual_attempt_id: null });
    // Tentativa de um estabelecimento não responde no outro.
    const aberta = await central.abrir(c.ownerUserId, c.tenantId, r.confirmacao, {});
    expect((await recusa(central.declararEnvio(outro.ownerUserId, outro.tenantId, r.confirmacao, aberta.tentativaId))).status).toBe(404);
  });

  // ------------------------------------------------------------ executor e compatibilidade

  it('o executor oficial nunca envia uma mensagem reservada ou declarada à mão', async () => {
    const c = await criarCenario();
    const r1 = await reservaAutorizada(c, 0);
    const r2 = await reservaAutorizada(c, 2);
    passar();
    await central.abrir(c.ownerUserId, c.tenantId, r1.confirmacao, {});
    const a2 = await central.abrir(c.ownerUserId, c.tenantId, r2.confirmacao, {});
    await central.declararEnvio(c.ownerUserId, c.tenantId, r2.confirmacao, a2.tentativaId);
    // Só estas tarefas ficam vencidas no banco compartilhado.
    await ds.query(
      `UPDATE notification_jobs SET scheduled_for = '2100-01-01', not_after = '2100-01-02', locked_by = NULL, locked_until = NULL
        WHERE status IN ('SCHEDULED', 'PROCESSING')`,
    );
    const provedor = new ProvedorWhatsappSimulado();
    await new ExecutorDeNotificacoes(ds, { envioHabilitado: true, provedor, executor: 'exec-manual', agora }).processarLote();
    expect(provedor.enviadas).toEqual([]);
    expect((await tarefa(r1.confirmacao)).status).toBe('MANUAL_CLAIMED');
    expect((await tarefa(r2.confirmacao)).status).toBe('MANUAL_SENT');
  });

  it('API anterior: o SQL dela não toca linhas MANUAL_*; o down da 43 recusa com registro manual', async () => {
    const c = await criarCenario();
    const r = await reservaAutorizada(c, 0);
    passar();
    const a = await central.abrir(c.ownerUserId, c.tenantId, r.confirmacao, {});
    const r2 = await reservaAutorizada(c, 2);
    const a2 = await central.abrir(c.ownerUserId, c.tenantId, r2.confirmacao, {});
    await central.declararEnvio(c.ownerUserId, c.tenantId, r2.confirmacao, a2.tentativaId);

    const tocadas = async (sql: string, params: unknown[]) => linhasDe<{ id: string }>(await ds.query(sql, params)).map((l) => l.id);
    for (const [reservaId, job] of [
      [r.reservaId, r.confirmacao],
      [r2.reservaId, r2.confirmacao],
    ]) {
      expect(await tocadas(SQL_ANTERIOR.reapontar, [c.tenantId, reservaId, new Date(horario(8)), relogio])).toEqual([]);
      expect(await tocadas(SQL_ANTERIOR.cancelar, [c.tenantId, reservaId, 'TESTE', relogio])).not.toContain(job);
      expect(await tocadas(SQL_ANTERIOR.reviver, [job, relogio])).toEqual([]);
    }
    expect(await tocadas(SQL_ANTERIOR.entregue, ['inexistente', relogio])).toEqual([]);
    expect(await tarefa(r.confirmacao)).toEqual({ status: 'MANUAL_CLAIMED', manual_attempt_id: a.tentativaId });
    expect(await tarefa(r2.confirmacao)).toEqual({ status: 'MANUAL_SENT', manual_attempt_id: a2.tentativaId });

    // Com registro manual, o down recusa antes de qualquer DDL.
    const qr = ds.createQueryRunner();
    await qr.startTransaction();
    try {
      await expect(new NotificationManualWhatsapp1795910400000().down(qr)).rejects.toThrow(MANUAL_REFUSE_DOWN_MESSAGE);
    } finally {
      await qr.rollbackTransaction();
      await qr.release();
    }
    const [{ existe }] = linhasDe<{ existe: boolean }>(
      await ds.query(`SELECT to_regclass('public.notification_manual_attempts') IS NOT NULL AS existe`),
    );
    expect(existe).toBe(true);
  });
});
