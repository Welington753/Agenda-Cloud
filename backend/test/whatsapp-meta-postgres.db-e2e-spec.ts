// Provedor da Cloud API da Meta + executor + comando avulso contra
// PostgreSQL DESCARTÁVEL (nunca Neon, nunca banco existente, nunca `.env`) e
// um servidor HTTP FALSO da Graph API em 127.0.0.1. Nenhum pedido sai da
// máquina; telefone, nomes e token são fictícios. Só roda com
// `DB_E2E_DIRECT_URL`.
//
// Relógio: os casos do executor em processo usam o relógio controlado (2027);
// o comando compilado usa o relógio real, então as tarefas dele são
// colocadas como vencidas "agora" antes de cada execução.
import { execFileSync, spawn } from 'node:child_process';
import { globSync } from 'node:fs';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppointmentsService } from '../src/appointments/appointments.service.js';
import { AvailabilityService } from '../src/availability/availability.service.js';
import { linhasDe } from '../src/common/linhas-de.js';
import { ConsumersService } from '../src/consumers/consumers.service.js';
import { buildRuntimeDataSourceOptions } from '../src/database/runtime-data-source.js';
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
import { ExecutorDeNotificacoes, type OpcoesDoExecutor } from '../src/notifications/notification-dispatcher.js';
import { reservarTarefasVencidas } from '../src/notifications/notification-jobs.repository.js';
import {
  iniciarServidorMetaFalso,
  respostaAceita,
  respostaDeErro,
  type ServidorMetaFalso,
} from '../src/notifications/testing/servidor-meta-falso.js';
import type { ConfiguracaoDoProvedorMeta } from '../src/notifications/whatsapp-config.js';
import { ProvedorWhatsappMeta } from '../src/notifications/whatsapp-meta-provider.js';
import { ProfessionalsService } from '../src/professionals/professionals.service.js';
import { ProfessionalWorkingHoursService } from '../src/professionals/working-hours.service.js';
import { ServicesService } from '../src/services/services.service.js';

const DIRECT_URL = process.env.DB_E2E_DIRECT_URL;
const testDir = path.dirname(fileURLToPath(import.meta.url));
const backendDir = path.resolve(testDir, '..');
const ENTRADA_COMPILADA = path.join(backendDir, 'dist-fila-e2e', 'notifications', 'executar-fila.js');

const TOKEN = 'TOKENFICTICIO0123456789abcdefghij';
const ID_DO_NUMERO = '123456789012345';
const SP = 'America/Sao_Paulo';
const WEEKDAY = 0;
/** Domingo 2027-03-07, horas locais de São Paulo (UTC-3). */
const hora = (h: number) => `2027-03-07T${String(h + 3).padStart(2, '0')}:00:00.000Z`;
const DEZ = hora(10);
const ONZE = hora(11);
const MEIO_DIA = hora(12);
const TREZE = hora(13);
/** Semana anterior: a confirmação nasce vencida neste instante. */
const ANTECEDENCIA = new Date('2027-03-01T12:00:00.000Z');
const UM_MINUTO = 60_000;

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

interface Cenario {
  tenantId: string;
  ownerUserId: string;
  professionalId: string;
  serviceId: string;
  consumerId: string;
  unitName: string;
  /** Só dígitos, como vai para a Meta. */
  telefone: string;
}

interface Linha {
  id: string;
  tenant_id: string;
  appointment_id: string;
  kind: string;
  status: string;
  scheduled_for: Date;
  attempts: number;
  locked_by: string | null;
  locked_until: Date | null;
  outcome_reason: string | null;
  last_error: string | null;
  provider_message_id: string | null;
  delivered_at: Date | null;
}

interface CorpoEnviado {
  to: string;
  template: { name: string; components: { parameters: { parameter_name: string; text: string }[] }[] };
  biz_opaque_callback_data: string;
}

/** Porta onde ninguém escuta. */
async function portaFechada(): Promise<number> {
  const servidor = createServer();
  await new Promise<void>((resolve) => servidor.listen(0, '127.0.0.1', resolve));
  const { port } = servidor.address() as AddressInfo;
  await new Promise<void>((resolve) => servidor.close(() => resolve()));
  return port;
}

describe.skipIf(!DIRECT_URL)('WhatsApp pela Cloud API (servidor falso) contra PostgreSQL descartável', () => {
  let dataSource: DataSource;
  let agendamentos: AppointmentsService;
  let clientes: ConsumersService;
  let profissionais: ProfessionalsService;
  let servicos: ServicesService;
  let horarios: ProfessionalWorkingHoursService;
  let servidor: ServidorMetaFalso;
  let planId: string;
  let relogio = ANTECEDENCIA;
  const agora = () => relogio;
  const sufixo = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  let contador = 0;
  const tenantsDoArquivo: string[] = [];
  const textosEnviados = new Set<string>();

  function configuracao(timeoutMs = 2_000): ConfiguracaoDoProvedorMeta {
    return {
      baseUrl: servidor.url,
      versao: 'v27.0',
      idDoNumero: ID_DO_NUMERO,
      token: TOKEN,
      idioma: 'pt_BR',
      modelos: {
        CONFIRMATION: 'confirmacao_agendamento',
        REMINDER_DAY_BEFORE: 'lembrete_vespera',
        REMINDER_2H: 'lembrete_2h',
      },
      timeoutMs,
    };
  }

  function executorMeta(nome: string, opcoes: Partial<OpcoesDoExecutor> = {}, timeoutMs = 2_000) {
    return new ExecutorDeNotificacoes(dataSource, {
      envioHabilitado: true,
      provedor: new ProvedorWhatsappMeta(configuracao(timeoutMs)),
      executor: nome,
      agora,
      timeoutDoEnvioMs: timeoutMs,
      ...opcoes,
    });
  }

  async function criarCenario(
    opcoes: { consentimento?: 'OPT_IN' | 'NENHUM' | 'OPT_OUT_DEPOIS'; jornada?: [string, string] } = {},
  ): Promise<Cenario> {
    contador += 1;
    const nome = `w${contador}`;
    const manager = dataSource.manager;
    const tenant = await manager.save(
      manager.create(Tenant, {
        slug: `e2e-wa-${nome}-${sufixo}`,
        category: BusinessCategory.OTHER,
        timezone: SP,
        planId,
        status: TenantStatus.ACTIVE,
      }),
    );
    tenantsDoArquivo.push(tenant.id);
    await manager.query('UPDATE tenants SET access_legacy_since = now() WHERE id = $1', [tenant.id]);
    const unitName = `Ateliê Fictício ${nome}`;
    await manager.save(
      manager.create(Unit, { tenantId: tenant.id, name: unitName, address: '', timezone: SP, isPrimary: true }),
    );
    const user = await manager.save(
      manager.create(User, {
        name: `Dono ${nome}`,
        email: `dono-wa-${nome}-${sufixo}@example.test`,
        phone: '+5511900000000',
        status: UserStatus.ACTIVE,
      }),
    );
    await manager.save(manager.create(Membership, { userId: user.id, tenantId: tenant.id, role: EstablishmentRole.DONO }));
    const servico = await servicos.create(user.id, tenant.id, {
      name: 'Consulta de avaliação dermatológica',
      shortDescription: '',
      priceCents: 5000,
      priceVisible: true,
      durationMinutes: 60,
      bufferAfterMinutes: 0,
      modality: ServiceModality.IN_PERSON,
      activeInPublicBooking: true,
      requiresManualConfirmation: false,
    });
    const profissional = await profissionais.create(user.id, tenant.id, {
      name: `Profissional ${nome}`,
      serviceIds: [servico.id],
    });
    const [inicio, fim] = opcoes.jornada ?? ['09:00', '18:00'];
    await horarios.replace(user.id, tenant.id, profissional.id, {
      days: [{ weekday: WEEKDAY, intervals: [{ start: inicio, end: fim }] }],
    });
    const consumidor = await clientes.create(user.id, tenant.id, {
      name: 'Gertrudes Fictícia Souza',
      whatsapp: `(11) 9${String(Math.floor(Math.random() * 90_000_000 + 10_000_000))}`,
    });
    const consentimento = opcoes.consentimento ?? 'OPT_IN';
    const evento = (kind: string, quando: string) =>
      dataSource.query(
        `INSERT INTO whatsapp_consent_events (tenant_id, whatsapp_normalized, kind, source, occurred_at, consumer_id)
         SELECT tenant_id, whatsapp_normalized, $3, 'TESTE', $4, id FROM consumers WHERE tenant_id = $1 AND id = $2`,
        [tenant.id, consumidor.id, kind, new Date(quando)],
      );
    if (consentimento !== 'NENHUM') await evento('OPT_IN', '2027-01-01T00:00:00Z');
    if (consentimento === 'OPT_OUT_DEPOIS') await evento('OPT_OUT', '2027-01-02T00:00:00Z');
    const [{ whatsapp_normalized }] = linhasDe<{ whatsapp_normalized: string }>(
      await dataSource.query(`SELECT whatsapp_normalized FROM consumers WHERE tenant_id = $1 AND id = $2`, [
        tenant.id,
        consumidor.id,
      ]),
    );
    return {
      tenantId: tenant.id,
      ownerUserId: user.id,
      professionalId: profissional.id,
      serviceId: servico.id,
      consumerId: consumidor.id,
      unitName,
      telefone: whatsapp_normalized.replace(/\D/g, ''),
    };
  }

  function agendar(c: Cenario, startAt: string) {
    return agendamentos.create(c.ownerUserId, c.tenantId, {
      professionalId: c.professionalId,
      serviceId: c.serviceId,
      startAt,
      consumer: { mode: 'existing', consumerId: c.consumerId },
    });
  }

  async function tarefas(appointmentIds: string[]): Promise<Linha[]> {
    return linhasDe<Linha>(
      await dataSource.query(
        `SELECT * FROM notification_jobs WHERE appointment_id = ANY($1::varchar[]) ORDER BY scheduled_for, kind, id`,
        [appointmentIds],
      ),
    );
  }

  async function confirmacoes(appointmentIds: string[]): Promise<Linha[]> {
    return (await tarefas(appointmentIds)).filter((l) => l.kind === 'CONFIRMATION');
  }

  /** Só as tarefas destas reservas ficam vencidas; o resto do banco vai para
   * 2100 (outros casos, outros arquivos no mesmo banco descartável). */
  async function isolarFila(appointmentIds: string[]) {
    await dataSource.query(
      `UPDATE notification_jobs
          SET status = CASE WHEN status = 'SENDING' THEN 'UNCERTAIN' ELSE 'SCHEDULED' END,
              scheduled_for = '2100-01-01', not_after = '2100-01-02',
              locked_by = NULL, locked_until = NULL
        WHERE status IN ('SCHEDULED', 'PROCESSING', 'SENDING')
          AND NOT (appointment_id = ANY($1::varchar[]))`,
      [appointmentIds],
    );
  }

  /** Mantém só a confirmação destas reservas na fila (lembretes para 2100). */
  async function soConfirmacoes(appointmentIds: string[]) {
    await isolarFila(appointmentIds);
    await dataSource.query(
      `UPDATE notification_jobs SET scheduled_for = '2100-01-01', not_after = '2100-01-02'
        WHERE appointment_id = ANY($1::varchar[]) AND kind <> 'CONFIRMATION' AND status = 'SCHEDULED'`,
      [appointmentIds],
    );
  }

  function corpos(): CorpoEnviado[] {
    return servidor.pedidos.map((p) => p.corpo as CorpoEnviado);
  }

  function parametro(corpo: CorpoEnviado, nome: string): string | undefined {
    return corpo.template.components[0].parameters.find((p) => p.parameter_name === nome)?.text;
  }

  beforeAll(async () => {
    const entidades = await carregarEntidades();
    dataSource = new DataSource({
      ...buildRuntimeDataSourceOptions(DIRECT_URL as string),
      entities: entidades,
      logging: ['error'],
    });
    await dataSource.initialize();
    const disponibilidade = new AvailabilityService(dataSource, agora);
    clientes = new ConsumersService(dataSource);
    agendamentos = new AppointmentsService(dataSource, disponibilidade, clientes, agora);
    profissionais = new ProfessionalsService(dataSource);
    servicos = new ServicesService(dataSource);
    horarios = new ProfessionalWorkingHoursService(dataSource);
    const plan = await dataSource.manager.findOne(Plan, { where: { code: 'equipe' } });
    if (!plan) throw new Error('Catálogo de planos ausente — migrations não foram aplicadas.');
    planId = plan.id;
    servidor = await iniciarServidorMetaFalso();
  }, 60_000);

  beforeEach(() => {
    relogio = ANTECEDENCIA;
    for (const corpo of corpos()) {
      if (corpo?.template) {
        for (const p of corpo.template.components[0].parameters) textosEnviados.add(p.text);
      }
    }
    servidor.limpar();
  });

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      // Nada deste arquivo chega a DELIVERED: só o webhook (etapa futura)
      // confirma entrega.
      const [{ n }] = linhasDe<{ n: string }>(
        await dataSource.query(
          `SELECT count(*)::text AS n FROM notification_jobs WHERE tenant_id = ANY($1::varchar[]) AND (status = 'DELIVERED' OR delivered_at IS NOT NULL)`,
          [tenantsDoArquivo],
        ),
      );
      expect(n).toBe('0');
      await dataSource.destroy();
    }
    await servidor?.fechar();
  });

  // ------------------------------------------------------------ regras

  it('consentimento, cancelamento, remarcação e isolamento preservados com o provedor real', async () => {
    const a = await criarCenario();
    const semConsentimento = await criarCenario({ consentimento: 'NENHUM' });
    const desistiu = await criarCenario({ consentimento: 'OPT_OUT_DEPOIS' });
    const outroEstabelecimento = await criarCenario();

    const normal = await agendar(a, DEZ);
    const remarcada = await agendar(a, MEIO_DIA);
    const cancelada = await agendar(a, TREZE);
    await agendamentos.reschedule(a.ownerUserId, a.tenantId, remarcada.id, { startAt: ONZE, expectedStartAt: MEIO_DIA });
    await agendamentos.cancel(a.ownerUserId, a.tenantId, cancelada.id, { expectedStartAt: TREZE });
    const semAut = await agendar(semConsentimento, DEZ);
    const optOut = await agendar(desistiu, DEZ);
    const deB = await agendar(outroEstabelecimento, DEZ);
    const ids = [normal.id, remarcada.id, cancelada.id, semAut.id, optOut.id, deB.id];
    await soConfirmacoes(ids);

    relogio = new Date(ANTECEDENCIA.getTime() + UM_MINUTO);
    const r = await executorMeta('exec-regras').processarLote();
    expect(r).toMatchObject({ aceitas: 3, puladas: 2, interrompido: false, pausadoPorLimite: false });

    // Só sai para quem autorizou; cada mensagem com a unidade e o telefone
    // do PRÓPRIO estabelecimento.
    const porReserva = new Map<string, CorpoEnviado>();
    const linhas = await confirmacoes(ids);
    for (const corpo of corpos()) {
      const linha = linhas.find((l) => l.id === corpo.biz_opaque_callback_data)!;
      porReserva.set(linha.appointment_id, corpo);
    }
    expect([...porReserva.keys()].sort()).toEqual([normal.id, remarcada.id, deB.id].sort());
    expect(porReserva.get(normal.id)!.to).toBe(a.telefone);
    expect(parametro(porReserva.get(normal.id)!, 'estabelecimento')).toBe(a.unitName);
    expect(parametro(porReserva.get(normal.id)!, 'hora')).toBe('10:00');
    // A confirmação ainda não enviada passou a falar do horário novo.
    expect(parametro(porReserva.get(remarcada.id)!, 'hora')).toBe('11:00');
    expect(porReserva.get(deB.id)!.to).toBe(outroEstabelecimento.telefone);
    expect(parametro(porReserva.get(deB.id)!, 'estabelecimento')).toBe(outroEstabelecimento.unitName);
    for (const corpo of corpos()) expect(JSON.stringify(corpo)).not.toMatch(/Consulta|dermatol|Profissional|5000/);

    const status = (id: string) => linhas.find((l) => l.appointment_id === id)!;
    expect([status(semAut.id).status, status(semAut.id).outcome_reason]).toEqual(['SKIPPED', 'SEM_AUTORIZACAO']);
    // D7: retirada tem motivo próprio (etapa 2 do consentimento).
    expect([status(optOut.id).status, status(optOut.id).outcome_reason]).toEqual(['SKIPPED', 'AUTORIZACAO_RETIRADA']);
    expect([status(cancelada.id).status, status(cancelada.id).outcome_reason]).toEqual(['CANCELED', 'RESERVA_CANCELADA']);
    // Aceita pela Meta = SENT, com o id dela; nunca entregue aqui.
    for (const id of [normal.id, remarcada.id, deB.id]) {
      expect(status(id).status).toBe('SENT');
      expect(status(id).provider_message_id).toMatch(/^wamid\.FICTICIO-/);
      expect(status(id).delivered_at).toBeNull();
    }
    // Lembretes do horário antigo da remarcada: invalidados.
    const lembretesAntigos = (await tarefas([remarcada.id])).filter((l) => l.status === 'CANCELED');
    expect(lembretesAntigos.every((l) => l.outcome_reason === 'REMARCADA')).toBe(true);
    expect(lembretesAntigos.length).toBeGreaterThan(0);

    // Expiração: o lembrete da véspera, com o executor atrasado (19:00 da
    // véspera), vence o prazo e não sai.
    await isolarFila([normal.id]);
    servidor.pedidos.length = 0;
    relogio = new Date('2027-03-06T22:00:00.000Z');
    await dataSource.query(
      `UPDATE notification_jobs SET scheduled_for = '2027-03-06T12:00:00Z', not_after = '2027-03-06T18:00:00Z'
        WHERE appointment_id = $1 AND kind = 'REMINDER_DAY_BEFORE' AND status = 'SCHEDULED'`,
      [normal.id],
    );
    await executorMeta('exec-atrasado').processarLote();
    expect(servidor.pedidos).toHaveLength(0);
    const vespera = (await tarefas([normal.id])).find((l) => l.kind === 'REMINDER_DAY_BEFORE')!;
    expect([vespera.status, vespera.outcome_reason]).toEqual(['SKIPPED', 'FORA_DO_PRAZO']);
  });

  // ------------------------------------------------------------ resultados

  it('tempo esgotado: UNCERTAIN, e a execução seguinte não reenvia', async () => {
    const c = await criarCenario();
    const view = await agendar(c, DEZ);
    await soConfirmacoes([view.id]);
    servidor.responder({ tipo: 'pendurar' });
    relogio = new Date(ANTECEDENCIA.getTime() + UM_MINUTO);
    const r = await executorMeta('exec-timeout', {}, 300).processarLote();
    expect(r.incertas).toBe(1);
    let [linha] = await confirmacoes([view.id]);
    expect([linha.status, linha.outcome_reason, linha.last_error]).toEqual(['UNCERTAIN', 'RESULTADO_INCERTO', 'TEMPO_ESGOTADO']);

    relogio = new Date(relogio.getTime() + 60 * UM_MINUTO);
    await executorMeta('exec-timeout-2').processarLote();
    expect(servidor.pedidos).toHaveLength(1);
    [linha] = await confirmacoes([view.id]);
    expect(linha.status).toBe('UNCERTAIN');
  });

  it.each([
    ['token vencido (190)', respostaDeErro(401, 190), 'META_190'],
    ['código desconhecido', respostaDeErro(400, 999999), 'META_999999'],
    ['4xx sem corpo da Graph API', { tipo: 'texto' as const, status: 404, corpo: 'não encontrado' }, 'HTTP_404'],
  ])('%s: lote interrompido, nenhuma FAILED, tudo de volta à fila com as tentativas originais', async (_nome, resposta, codigo) => {
    const c = await criarCenario();
    const ids = [(await agendar(c, DEZ)).id, (await agendar(c, ONZE)).id, (await agendar(c, MEIO_DIA)).id];
    await soConfirmacoes(ids);
    servidor.responder(resposta);
    relogio = new Date(ANTECEDENCIA.getTime() + UM_MINUTO);
    const r = await executorMeta('exec-interrompe').processarLote();
    expect(r).toMatchObject({ reservadas: 3, interrompidas: 1, devolvidas: 2, interrompido: true, falhas: 0 });
    expect(r.ocorrencias).toEqual({ [codigo]: 1 });
    expect(servidor.pedidos).toHaveLength(1);
    const linhas = await confirmacoes(ids);
    expect(linhas.map((l) => [l.status, l.attempts, l.locked_by])).toEqual([
      ['SCHEDULED', 0, null],
      ['SCHEDULED', 0, null],
      ['SCHEDULED', 0, null],
    ]);
    expect(linhas.filter((l) => l.last_error === codigo)).toHaveLength(1);
    // A tarefa interrompida mantém o horário: sai na próxima execução, com a
    // conta consertada.
    expect(linhas.every((l) => new Date(l.scheduled_for).getTime() === ANTECEDENCIA.getTime())).toBe(true);

    servidor.pedidos.length = 0;
    const depois = await executorMeta('exec-consertado').processarLote();
    expect(depois.aceitas).toBe(3);
    expect((await confirmacoes(ids)).every((l) => l.status === 'SENT' && l.attempts === 1)).toBe(true);
  });

  it('limite da conta (130429): a tarefa volta com espera, as outras sem gastar tentativa, e o lote pausa', async () => {
    const c = await criarCenario();
    const ids = [(await agendar(c, DEZ)).id, (await agendar(c, ONZE)).id, (await agendar(c, MEIO_DIA)).id];
    await soConfirmacoes(ids);
    servidor.responder(respostaDeErro(429, 130429));
    relogio = new Date(ANTECEDENCIA.getTime() + UM_MINUTO);
    const r = await executorMeta('exec-limite').processarLote();
    expect(r).toMatchObject({ reprogramadas: 1, devolvidas: 2, pausadoPorLimite: true, interrompido: false });
    expect(servidor.pedidos).toHaveLength(1);
    const linhas = await confirmacoes(ids);
    const tentada = linhas.find((l) => l.last_error === 'META_130429')!;
    expect([tentada.status, tentada.attempts]).toEqual(['SCHEDULED', 1]);
    expect(new Date(tentada.scheduled_for).getTime()).toBe(relogio.getTime() + UM_MINUTO);
    expect(linhas.filter((l) => l !== tentada).map((l) => [l.status, l.attempts])).toEqual([
      ['SCHEDULED', 0],
      ['SCHEDULED', 0],
    ]);
  });

  it('recusa definitiva do destinatário (131026): FAILED só daquela tarefa, o lote segue', async () => {
    const c = await criarCenario();
    const ids = [(await agendar(c, DEZ)).id, (await agendar(c, ONZE)).id];
    await soConfirmacoes(ids);
    servidor.responder(respostaDeErro(400, 131026));
    relogio = new Date(ANTECEDENCIA.getTime() + UM_MINUTO);
    const r = await executorMeta('exec-definitiva').processarLote();
    expect(r).toMatchObject({ falhas: 1, aceitas: 1 });
    const linhas = await confirmacoes(ids);
    expect(linhas.map((l) => l.status).sort()).toEqual(['FAILED', 'SENT']);
    const falha = linhas.find((l) => l.status === 'FAILED')!;
    expect([falha.outcome_reason, falha.last_error]).toEqual(['RECUSA_DEFINITIVA', 'META_131026']);
  });

  it('retida pela Meta: SENT com o motivo e o id preservados; nunca entregue nem reenviada', async () => {
    const c = await criarCenario();
    const view = await agendar(c, DEZ);
    await soConfirmacoes([view.id]);
    servidor.responder(respostaAceita(`wamid.RETIDA-${sufixo}`, 'held_for_quality_assessment'));
    relogio = new Date(ANTECEDENCIA.getTime() + UM_MINUTO);
    const r = await executorMeta('exec-retida').processarLote();
    expect(r).toMatchObject({ aceitas: 1, ocorrencias: { RETIDA_PELA_META: 1 } });
    const [linha] = await confirmacoes([view.id]);
    expect([linha.status, linha.outcome_reason, linha.provider_message_id, linha.delivered_at]).toEqual([
      'SENT',
      'RETIDA_PELA_META',
      `wamid.RETIDA-${sufixo}`,
      null,
    ]);
    relogio = new Date(relogio.getTime() + 60 * UM_MINUTO);
    await executorMeta('exec-retida-2').processarLote();
    expect(servidor.pedidos).toHaveLength(1);
  });

  it('SENDING abandonado vira UNCERTAIN e não é reenviado', async () => {
    const c = await criarCenario();
    const view = await agendar(c, DEZ);
    await soConfirmacoes([view.id]);
    await dataSource.query(
      `UPDATE notification_jobs SET status = 'SENDING', locked_by = 'morto', locked_until = $2, attempts = 1
        WHERE appointment_id = $1 AND kind = 'CONFIRMATION'`,
      [view.id, new Date(ANTECEDENCIA.getTime() - UM_MINUTO)],
    );
    const r = await executorMeta('exec-abandono').processarLote();
    expect(r.abandonadasResolvidas).toBe(1);
    expect(servidor.pedidos).toHaveLength(0);
    const [linha] = await confirmacoes([view.id]);
    expect([linha.status, linha.outcome_reason]).toEqual(['UNCERTAIN', 'EXECUTOR_INTERROMPIDO']);
  });

  // ------------------------------------------------------------ concessão

  it('lote lento: nenhum envio começa sem caber na concessão; devolve só as próprias reservas', async () => {
    const c = await criarCenario({ jornada: ['08:00', '18:00'] });
    const ids: string[] = [];
    for (const h of [8, 9, 10, 11, 12, 13, 14, 15]) ids.push((await agendar(c, hora(h))).id);
    await soConfirmacoes(ids);

    // Relógio que anda com o tempo real (a concessão é medida de verdade).
    const base = ANTECEDENCIA.getTime() + UM_MINUTO;
    const t0 = Date.now();
    relogio = new Date(base);
    const andando = () => new Date(base + (Date.now() - t0));

    // Outro executor (B) segura duas tarefas: uma reservada, outra já decidida.
    const deB = await reservarTarefasVencidas(dataSource.manager, 'exec-B', andando(), 2, 60_000);
    expect(deB).toHaveLength(2);
    await dataSource.query(`UPDATE notification_jobs SET status = 'SENDING' WHERE id = $1`, [deB[1].id]);
    const antesDeB = linhasDe<Linha>(
      await dataSource.query(`SELECT * FROM notification_jobs WHERE id = ANY($1::varchar[]) ORDER BY id`, [
        deB.map((t) => t.id),
      ]),
    );

    // A: concessão de 4 s, envio de até 1 s, margem de 0,5 s; a Meta demora 0,7 s.
    for (let i = 1; i <= 6; i += 1) servidor.responder({ ...respostaAceita(`wamid.LENTA-${sufixo}-${i}`), atrasoMs: 700 });
    const inicioDeA = Date.now();
    const r = await executorMeta(
      'exec-A',
      { agora: andando, concessaoMs: 4_000, margemDeFinalizacaoMs: 500, limite: 10 },
      1_000,
    ).processarLote();

    expect(r.reservadas).toBe(6);
    expect(r.aceitas).toBeGreaterThanOrEqual(1);
    expect(r.devolvidas).toBeGreaterThanOrEqual(1);
    expect(r.aceitas + r.devolvidas).toBe(6);
    expect(servidor.pedidos).toHaveLength(r.aceitas);
    // Todo envio começou com a concessão comportando o tempo máximo do envio.
    for (const pedido of servidor.pedidos) expect(pedido.chegada - inicioDeA).toBeLessThan(4_000 - 1_000);
    // Nenhum pedido para as tarefas de B; B intocado.
    const idsDeB = new Set(deB.map((t) => t.id));
    expect(corpos().some((corpo) => idsDeB.has(corpo.biz_opaque_callback_data))).toBe(false);
    const depoisDeB = linhasDe<Linha>(
      await dataSource.query(`SELECT * FROM notification_jobs WHERE id = ANY($1::varchar[]) ORDER BY id`, [
        deB.map((t) => t.id),
      ]),
    );
    expect(depoisDeB.map((l) => [l.status, l.locked_by, l.attempts, new Date(l.locked_until!).getTime()])).toEqual(
      antesDeB.map((l) => [l.status, l.locked_by, l.attempts, new Date(l.locked_until!).getTime()]),
    );
    // As de A que não começaram voltaram à fila sem gastar tentativa.
    const deA = (await confirmacoes(ids)).filter((l) => !idsDeB.has(l.id));
    expect(deA.filter((l) => l.status === 'SENT')).toHaveLength(r.aceitas);
    expect(deA.filter((l) => l.status === 'SCHEDULED').map((l) => [l.attempts, l.locked_by])).toEqual(
      Array.from({ length: r.devolvidas }, () => [0, null]),
    );
  }, 30_000);

  it('dois executores simultâneos e lentos: cada tarefa no máximo uma vez, sempre dentro da concessão', async () => {
    const c = await criarCenario({ jornada: ['08:00', '18:00'] });
    const ids: string[] = [];
    for (const h of [8, 9, 10, 11, 12, 13, 14, 15]) ids.push((await agendar(c, hora(h))).id);
    await soConfirmacoes(ids);

    const base = ANTECEDENCIA.getTime() + UM_MINUTO;
    const t0 = Date.now();
    const andando = () => new Date(base + (Date.now() - t0));
    for (let i = 1; i <= 8; i += 1) servidor.responder({ ...respostaAceita(`wamid.PAR-${sufixo}-${i}`), atrasoMs: 600 });
    const opcoes = { agora: andando, concessaoMs: 3_000, margemDeFinalizacaoMs: 500, limite: 4 };
    const [r1, r2] = await Promise.all([
      executorMeta('exec-par-1', opcoes, 1_000).processarLote(),
      executorMeta('exec-par-2', opcoes, 1_000).processarLote(),
    ]);

    const referencias = corpos().map((corpo) => corpo.biz_opaque_callback_data);
    expect(new Set(referencias).size).toBe(referencias.length);
    expect(r1.aceitas + r2.aceitas).toBe(referencias.length);
    expect(r1.reservadas + r2.reservadas).toBe(8);
    for (const pedido of servidor.pedidos) expect(pedido.chegada - t0).toBeLessThan(3_000 - 1_000);
    const linhas = await confirmacoes(ids);
    expect(linhas.filter((l) => ['PROCESSING', 'SENDING'].includes(l.status))).toEqual([]);
    expect(linhas.filter((l) => l.status === 'SENT')).toHaveLength(referencias.length);
    expect(linhas.filter((l) => l.status === 'SCHEDULED').every((l) => l.attempts === 0)).toBe(true);
  }, 30_000);

  // ------------------------------------------------------------ comando compilado

  describe('comando compilado (processo separado)', () => {
    const URL_FECHADA = { valor: '' };
    const SEGREDOS: string[] = [TOKEN, 'disposable_pass', 'Gertrudes', 'Fictícia'];

    beforeAll(async () => {
      // Mesmo compilador do build; só o grafo do comando (testing/ fica de
      // fora, como no build de produção).
      execFileSync(process.execPath, [path.join(backendDir, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', 'tsconfig.fila-e2e.json'], {
        cwd: backendDir,
        stdio: 'pipe',
      });
      URL_FECHADA.valor = `postgresql://ninguem:nada@127.0.0.1:${await portaFechada()}/inexistente`;
    }, 120_000);

    interface Execucao {
      codigo: number | null;
      saida: string;
      erro: string;
    }

    function rodar(extra: Record<string, string>, argv: string[] = []): Promise<Execucao> {
      // Ambiente mínimo e explícito: nada do ambiente de quem roda o teste
      // (nem WHATSAPP_* nem DATABASE_URL) vaza para o comando.
      const base: Record<string, string> = {};
      for (const nome of ['PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'TEMP', 'TMP', 'NODE_EXTRA_CA_CERTS']) {
        if (process.env[nome] !== undefined) base[nome] = process.env[nome] as string;
      }
      return new Promise((resolve, reject) => {
        const filho = spawn(process.execPath, [ENTRADA_COMPILADA, ...argv], {
          cwd: backendDir,
          env: { ...base, NODE_ENV: 'test', ...extra },
        });
        let saida = '';
        let erro = '';
        filho.stdout.on('data', (parte: Buffer) => (saida += parte.toString('utf8')));
        filho.stderr.on('data', (parte: Buffer) => (erro += parte.toString('utf8')));
        const limite = setTimeout(() => filho.kill(), 60_000);
        filho.on('error', reject);
        filho.on('close', (codigo) => {
          clearTimeout(limite);
          resolve({ codigo, saida, erro });
        });
      });
    }

    function ligado(): Record<string, string> {
      return {
        WHATSAPP_SEND_ENABLED: 'true',
        DATABASE_URL: DIRECT_URL as string,
        WHATSAPP_GRAPH_API_VERSION: 'v27.0',
        WHATSAPP_PHONE_NUMBER_ID: ID_DO_NUMERO,
        WHATSAPP_ACCESS_TOKEN: TOKEN,
        WHATSAPP_TEMPLATE_CONFIRMATION: 'confirmacao_agendamento',
        WHATSAPP_TEMPLATE_REMINDER_DAY_BEFORE: 'lembrete_vespera',
        WHATSAPP_TEMPLATE_REMINDER_2H: 'lembrete_2h',
        WHATSAPP_API_BASE_URL: servidor.url,
        WHATSAPP_HTTP_TIMEOUT_MS: '2000',
      };
    }

    /** Coloca as confirmações destas reservas como vencidas no relógio REAL. */
    async function vencerAgora(appointmentIds: string[]) {
      await soConfirmacoes(appointmentIds);
      await dataSource.query(
        `UPDATE notification_jobs SET scheduled_for = now() - interval '1 minute'
          WHERE appointment_id = ANY($1::varchar[]) AND kind = 'CONFIRMATION' AND status = 'SCHEDULED'`,
        [appointmentIds],
      );
    }

    async function fotografia(): Promise<string> {
      return JSON.stringify(
        await dataSource.query(
          `SELECT id, status, attempts, scheduled_for, not_after, locked_by, locked_until, outcome_reason,
                  last_error, provider_message_id, sent_at, delivered_at, finished_at, updated_at
             FROM notification_jobs ORDER BY id`,
        ),
      );
    }

    function semVazamento(execucao: Execucao, c: Cenario) {
      const tudo = execucao.saida + execucao.erro;
      for (const proibido of [...SEGREDOS, c.telefone, c.telefone.slice(2), c.unitName, ...textosEnviados]) {
        expect(tudo).not.toContain(proibido);
      }
    }

    it('desligado (ausente ou "false"): código 0, sem conectar ao banco, sem chamar a Meta, sem tocar em tarefa', async () => {
      const c = await criarCenario();
      const view = await agendar(c, DEZ);
      await vencerAgora([view.id]);
      const antes = await fotografia();

      // Ausente, sem nenhuma outra variável.
      const ausente = await rodar({});
      expect(ausente).toMatchObject({ codigo: 0, saida: '{"envio":"desligado"}\n', erro: '' });
      // "false" com o resto ligado e o banco numa porta FECHADA: se tentasse
      // conectar, terminaria com erro.
      const falso = await rodar({ ...ligado(), WHATSAPP_SEND_ENABLED: 'false', DATABASE_URL: URL_FECHADA.valor });
      expect(falso).toMatchObject({ codigo: 0, saida: '{"envio":"desligado"}\n', erro: '' });

      expect(await fotografia()).toBe(antes);
      expect(servidor.pedidos).toHaveLength(0);
    });

    it('valor inválido ou argumento acima do teto: código 2, sem conectar', async () => {
      const antes = await fotografia();
      const invalido = await rodar({ ...ligado(), WHATSAPP_SEND_ENABLED: 'sim', DATABASE_URL: URL_FECHADA.valor });
      expect(invalido.codigo).toBe(2);
      expect(JSON.parse(invalido.erro)).toEqual({ erro: 'CONFIGURACAO_INVALIDA', campos: ['WHATSAPP_SEND_ENABLED'] });
      const argumento = await rodar(ligado(), ['--tempo-maximo-s', '600']);
      expect(argumento.codigo).toBe(2);
      const producao = await rodar({ ...ligado(), NODE_ENV: 'production' });
      expect(producao.codigo).toBe(2);
      expect(JSON.parse(producao.erro).campos).toEqual(['WHATSAPP_API_BASE_URL']);
      for (const execucao of [invalido, argumento, producao]) {
        expect(execucao.erro + execucao.saida).not.toContain(TOKEN);
        expect(execucao.erro + execucao.saida).not.toContain('disposable_pass');
      }
      expect(await fotografia()).toBe(antes);
      expect(servidor.pedidos).toHaveLength(0);
    });

    it('ligado: envia o que venceu e termina com 0; saída sem telefone, nome, texto ou token', async () => {
      const c = await criarCenario();
      const view = await agendar(c, DEZ);
      await vencerAgora([view.id]);
      const execucao = await rodar(ligado(), ['--max-mensagens', '5', '--tempo-maximo-s', '60']);
      expect(execucao.codigo).toBe(0);
      expect(execucao.erro).toBe('');
      const resumo = JSON.parse(execucao.saida);
      expect(resumo).toMatchObject({ envio: 'ligado', aceitas: 1, fim: 'fila_vazia' });
      expect(servidor.pedidos).toHaveLength(1);
      expect(corpos()[0].to).toBe(c.telefone);
      for (const corpo of corpos()) for (const p of corpo.template.components[0].parameters) textosEnviados.add(p.text);
      const [linha] = await confirmacoes([view.id]);
      expect(linha.status).toBe('SENT');
      expect(linha.locked_by).toBeNull();
      semVazamento(execucao, c);
    });

    it('token vencido: código 3, tarefas de volta à fila sem gastar tentativa', async () => {
      const c = await criarCenario();
      const ids = [(await agendar(c, DEZ)).id, (await agendar(c, ONZE)).id];
      await vencerAgora(ids);
      servidor.responder(respostaDeErro(401, 190));
      const execucao = await rodar(ligado());
      expect(execucao.codigo, execucao.saida + execucao.erro).toBe(3);
      expect(JSON.parse(execucao.saida)).toMatchObject({ fim: 'interrompido', ocorrencias: { META_190: 1 } });
      expect(servidor.pedidos).toHaveLength(1);
      expect((await confirmacoes(ids)).map((l) => [l.status, l.attempts])).toEqual([
        ['SCHEDULED', 0],
        ['SCHEDULED', 0],
      ]);
      semVazamento(execucao, c);
    });

    it('limite da Meta: código 4, lote pausado', async () => {
      const c = await criarCenario();
      const ids = [(await agendar(c, DEZ)).id, (await agendar(c, ONZE)).id];
      await vencerAgora(ids);
      servidor.responder(respostaDeErro(429, 130429));
      const execucao = await rodar(ligado());
      expect(execucao.codigo, execucao.saida + execucao.erro).toBe(4);
      expect(JSON.parse(execucao.saida)).toMatchObject({ fim: 'pausado', reprogramadas: 1, devolvidas: 1 });
      expect(servidor.pedidos).toHaveLength(1);
      semVazamento(execucao, c);
    });
  });
});
