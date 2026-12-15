// Consentimento e retirada das mensagens automáticas pelo WhatsApp (etapa 2;
// docs/plans/whatsapp-oficial-etapa-2-consentimento.md) contra PostgreSQL
// DESCARTÁVEL — nunca Neon, nunca banco existente. Só roda com
// `DB_E2E_DIRECT_URL`.
//
// - Público: caixa marcada ou não, chave do pedido, resposta idêntica, nunca
//   desfaz retirada (nem na outra forma do número).
// - Ficha: aceite, retirada e nova autorização, idempotência pelo estado,
//   versão, lápide, sem telefone, permissões (D6), auditoria sem telefone.
// - Isolamento entre estabelecimentos, número compartilhado, equivalência de
//   8/9 dígitos e o que ela NÃO junta, concorrência, troca de telefone e o
//   executor da fila (provedor SIMULADO, local; nada sai daqui).
//
// Sem GERENTE (banco compartilhado no CI): quem "só consulta" é um DONO com
// `CONSUMIDORES_GERENCIAR` negada. Nomes e telefones fictícios.
import { globSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { HttpException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppointmentsService } from '../src/appointments/appointments.service.js';
import { AvailabilityService } from '../src/availability/availability.service.js';
import { ConsumersService } from '../src/consumers/consumers.service.js';
import { ConsumerWhatsappConsentService, type WhatsappConsentView } from '../src/consumers/consumer-whatsapp-consent.service.js';
import { eventoAtualDoNumero, travarPreferenciaDoNumero } from '../src/consumers/whatsapp-consent-rules.js';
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
import { ExecutorDeNotificacoes } from '../src/notifications/notification-dispatcher.js';
import { ProvedorWhatsappSimulado } from '../src/notifications/testing/whatsapp-provider-simulado.js';
import { ProfessionalsService } from '../src/professionals/professionals.service.js';
import { ProfessionalWorkingHoursService } from '../src/professionals/working-hours.service.js';
import { PublicBookingService } from '../src/public-booking/public-booking.service.js';
import { ServicesService } from '../src/services/services.service.js';
import type { WhatsappConsentDto } from '../src/consumers/consumer-whatsapp-consent.dto.js';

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

interface Cenario {
  tenantId: string;
  slug: string;
  ownerUserId: string;
  professionalId: string;
  serviceId: string;
  unitName: string;
}

/** Celular fictício com as duas formas: 9 dígitos (2º dígito 8) e a antiga de 8. */
interface Celular {
  nove: string;
  oito: string;
  n9: string;
  n8: string;
}

describe.skipIf(!DIRECT_URL)('consentimento do WhatsApp contra PostgreSQL descartável', () => {
  let ds: DataSource;
  let clientes: ConsumersService;
  let agendamentos: AppointmentsService;
  let publico: PublicBookingService;
  let profissionais: ProfessionalsService;
  let servicos: ServicesService;
  let horarios: ProfessionalWorkingHoursService;
  let consent: ConsumerWhatsappConsentService;
  let planId: string;
  /** Estabelecimentos criados aqui, para limpar o que o banco compartilhado não deve herdar. */
  const criados: string[] = [];
  let relogio = ANTECEDENCIA;
  const agora = () => relogio;
  /** Avança o relógio (eventos em ordem conhecida). */
  const passar = (ms = 1000) => (relogio = new Date(relogio.getTime() + ms));
  const sufixo = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  let contador = 0;
  let numero = 1_000_000 + Math.floor(Math.random() * 8_000_000);
  let chaves = 0;
  const chave = () => `wcons-${sufixo}-${(chaves += 1)}`.padEnd(16, 'x');

  function celular(ddd = '11'): Celular {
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

  async function usuario(c: Cenario, role: EstablishmentRole, negadas: string[] = []): Promise<string> {
    contador += 1;
    const user = await ds.manager.save(
      ds.manager.create(User, {
        name: `Pessoa ${contador}`,
        email: `wcons-${contador}-${sufixo}@example.test`,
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
    const nome = `w${contador}`;
    const slug = `e2e-wcons-${nome}-${sufixo}`;
    const tenant = await ds.manager.save(
      ds.manager.create(Tenant, { slug, category: BusinessCategory.OTHER, timezone: SP, planId, status: TenantStatus.ACTIVE }),
    );
    criados.push(tenant.id);
    await ds.query('UPDATE tenants SET access_legacy_since = now() WHERE id = $1', [tenant.id]);
    const unitName = `Estúdio ${nome}`;
    await ds.manager.save(ds.manager.create(Unit, { tenantId: tenant.id, name: unitName, address: 'Rua X', timezone: SP, isPrimary: true }));
    const user = await ds.manager.save(
      ds.manager.create(User, {
        name: `Dono ${nome}`,
        email: `dono-wcons-${nome}-${sufixo}@example.test`,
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
    await publico.updateSettings(user.id, tenant.id, true);
    return { tenantId: tenant.id, slug, ownerUserId: user.id, professionalId: profissional.id, serviceId: servico.id, unitName };
  }

  function pedir(c: Cenario, n: number, whatsapp: string, extra: { aceitaWhatsapp?: boolean; idempotencyKey?: string; name?: string } = {}) {
    return publico.request(c.slug, {
      serviceId: c.serviceId,
      professionalId: c.professionalId,
      startAt: horario(n),
      name: extra.name ?? 'Joana Pública',
      whatsapp,
      idempotencyKey: extra.idempotencyKey ?? chave(),
      ...(extra.aceitaWhatsapp === undefined ? {} : { aceitaWhatsapp: extra.aceitaWhatsapp }),
    });
  }

  const cliente = (c: Cenario, whatsapp: string, outraPessoa = false, name = 'Maria Souza') =>
    clientes.create(c.ownerUserId, c.tenantId, { name, whatsapp, ...(outraPessoa ? { outraPessoa: true } : {}) });

  async function registrar(c: Cenario, consumerId: string, corpo: Partial<WhatsappConsentDto> & { tipo: 'OPT_IN' | 'OPT_OUT' }, userId = c.ownerUserId) {
    const { updatedAt } = await consent.get(c.ownerUserId, c.tenantId, consumerId);
    passar();
    return consent.record(userId, c.tenantId, consumerId, {
      declaracao: true,
      expectedUpdatedAt: updatedAt,
      ...(corpo.tipo === 'OPT_IN' ? { canal: 'PRESENCIAL' } : {}),
      ...corpo,
    } as WhatsappConsentDto);
  }

  async function eventos(tenantId: string) {
    return linhasDe<{ id: string; whatsapp_normalized: string; kind: string; source: string; consumer_id: string | null; recorded_by_user_id: string | null }>(
      await ds.query(
        `SELECT id::text AS id, whatsapp_normalized, kind, source, consumer_id, recorded_by_user_id
           FROM whatsapp_consent_events WHERE tenant_id = $1 ORDER BY whatsapp_consent_events.id`,
        [tenantId],
      ),
    );
  }

  const consumidorDoTelefone = async (c: Cenario, normalizado: string) =>
    linhasDe<{ id: string }>(await ds.query(`SELECT id FROM consumers WHERE tenant_id = $1 AND whatsapp_normalized = $2`, [c.tenantId, normalizado]))[0]?.id;

  beforeAll(async () => {
    const entidades = await carregarEntidades();
    ds = new DataSource({ ...buildRuntimeDataSourceOptions(DIRECT_URL as string), entities: entidades, logging: ['error'] });
    await ds.initialize();
    const disponibilidade = new AvailabilityService(ds, agora);
    clientes = new ConsumersService(ds);
    agendamentos = new AppointmentsService(ds, disponibilidade, clientes, agora);
    publico = new PublicBookingService(ds, disponibilidade, agendamentos, agora);
    profissionais = new ProfessionalsService(ds);
    servicos = new ServicesService(ds);
    horarios = new ProfessionalWorkingHoursService(ds);
    consent = new ConsumerWhatsappConsentService(ds, agora);
    const plan = await ds.manager.findOne(Plan, { where: { code: 'equipe' } });
    if (!plan) throw new Error('Catálogo de planos ausente — migrations não foram aplicadas.');
    planId = plan.id;
  }, 30_000);

  beforeEach(() => {
    relogio = ANTECEDENCIA;
  });

  afterAll(async () => {
    if (!ds?.isInitialized) return;
    // Os pedidos públicos daqui gravam avisos de push PENDENTES no relógio
    // de teste (2027-03-01). No banco compartilhado do CI, a segunda passada
    // do push-postgres usa o mesmo relógio e um lote de 20: estes avisos
    // tomariam o lugar dos dele. Nenhum disparador roda aqui, então não há
    // entrega ligada a eles.
    if (criados.length > 0) {
      await ds.query(`DELETE FROM booking_request_alerts WHERE tenant_id = ANY($1) AND status = 'PENDING'`, [criados]);
    }
    await ds.destroy();
  });

  // ------------------------------------------------------------ público

  it('público: sem a caixa não grava; com a caixa grava um OPT_IN do pedido, sem autor', async () => {
    const c = await criarCenario();
    const a = celular();
    const b = celular();
    await pedir(c, 0, a.nove);
    await pedir(c, 2, b.nove, { aceitaWhatsapp: false });
    expect(await eventos(c.tenantId)).toEqual([]);

    const t = celular();
    await pedir(c, 4, t.nove, { aceitaWhatsapp: true });
    const consumerId = await consumidorDoTelefone(c, t.n9);
    expect(await eventos(c.tenantId)).toEqual([
      expect.objectContaining({ whatsapp_normalized: t.n9, kind: 'OPT_IN', source: 'AGENDAMENTO_PUBLICO', consumer_id: consumerId, recorded_by_user_id: null }),
    ]);
    // O aceite não confirma a reserva.
    const [reserva] = linhasDe<{ status: string }>(await ds.query(`SELECT status FROM appointments WHERE tenant_id = $1 AND consumer_id = $2`, [c.tenantId, consumerId]));
    expect(reserva.status).toBe('PENDING');
  });

  it('público: mesma chave grava um evento só; chave igual com escolha diferente dá 409', async () => {
    const c = await criarCenario();
    const t = celular();
    const k = chave();
    const primeiro = await pedir(c, 0, t.nove, { aceitaWhatsapp: true, idempotencyKey: k });
    const repetido = await pedir(c, 0, t.nove, { aceitaWhatsapp: true, idempotencyKey: k });
    expect(repetido.replayed).toBe(true);
    expect({ ...repetido, replayed: false }).toEqual(primeiro);
    expect(await eventos(c.tenantId)).toHaveLength(1);
    expect((await recusa(pedir(c, 0, t.nove, { idempotencyKey: k }))).status).toBe(409);
    expect((await recusa(pedir(c, 0, t.nove, { aceitaWhatsapp: false, idempotencyKey: k }))).status).toBe(409);
    expect(await eventos(c.tenantId)).toHaveLength(1);
  });

  it('público nunca desfaz retirada, nem na outra forma do número, e a resposta é igual em todo caso', async () => {
    const c = await criarCenario();
    const t = celular();
    const cadastro = await cliente(c, t.nove);
    await registrar(c, cadastro.id, { tipo: 'OPT_OUT' });

    passar();
    const comRetirada = await pedir(c, 0, t.oito, { aceitaWhatsapp: true });
    passar();
    const comRetirada9 = await pedir(c, 2, t.nove, { aceitaWhatsapp: true });
    const atual = await eventoAtualDoNumero(ds.manager, c.tenantId, t.n9);
    expect(atual?.kind).toBe('OPT_OUT');
    expect((await eventos(c.tenantId)).map((e) => e.kind)).toEqual(['OPT_OUT']);

    // Sem registro e já autorizado: a resposta tem a mesma forma e não fala
    // de preferência em nenhum dos casos.
    const semRegistro = await pedir(c, 4, celular().nove, { aceitaWhatsapp: true });
    const autorizado = celular();
    await pedir(c, 6, autorizado.nove, { aceitaWhatsapp: true });
    passar();
    const jaAutorizado = await pedir(c, 8, autorizado.oito, { aceitaWhatsapp: true });
    expect((await eventos(c.tenantId)).filter((e) => e.kind === 'OPT_IN')).toHaveLength(2);
    for (const r of [comRetirada, comRetirada9, semRegistro, jaAutorizado]) {
      expect(Object.keys(r).sort()).toEqual(Object.keys(semRegistro).sort());
      expect(r.status).toBe('PENDING');
      expect(JSON.stringify(r)).not.toMatch(/OPT_|aceit|consent|autoriz|retir/i);
    }
  });

  // ------------------------------------------------------------ ficha

  it('ficha: aceite e retirada idempotentes, com canal, autor e auditoria sem telefone', async () => {
    const c = await criarCenario();
    const t = celular();
    const cadastro = await cliente(c, t.nove);
    expect(await consent.get(c.ownerUserId, c.tenantId, cadastro.id)).toMatchObject({
      situacao: 'SEM_REGISTRO',
      atual: null,
      historico: [],
      cadastrosComOMesmoNumero: 1,
      envioAutomaticoAtivo: false,
    });
    // Fuso do próprio estabelecimento, para a tela mostrar data e hora nele.
    const [{ timezone }] = (await ds.query(`SELECT timezone FROM tenants WHERE id = $1`, [c.tenantId])) as { timezone: string }[];
    expect((await consent.get(c.ownerUserId, c.tenantId, cadastro.id)).fusoHorario).toBe(timezone);

    const aceite = await registrar(c, cadastro.id, { tipo: 'OPT_IN', canal: 'TELEFONE' });
    expect(aceite).toMatchObject({ situacao: 'AUTORIZADO', gravado: true, atual: { tipo: 'OPT_IN', origem: 'ESTABELECIMENTO_TELEFONE' } });
    expect(aceite.atual?.registradoPor).toMatch(/^Dono /);
    const repetido = await registrar(c, cadastro.id, { tipo: 'OPT_IN', canal: 'MENSAGEM' });
    expect(repetido).toMatchObject({ situacao: 'AUTORIZADO', gravado: false });

    const retirada = await registrar(c, cadastro.id, { tipo: 'OPT_OUT' });
    expect(retirada).toMatchObject({ situacao: 'RETIRADO', gravado: true, atual: { tipo: 'OPT_OUT', origem: 'ESTABELECIMENTO_RETIRADA' } });
    expect(await registrar(c, cadastro.id, { tipo: 'OPT_OUT' })).toMatchObject({ situacao: 'RETIRADO', gravado: false });

    const linhas = await eventos(c.tenantId);
    expect(linhas.map((e) => [e.kind, e.source, e.consumer_id, e.recorded_by_user_id])).toEqual([
      ['OPT_IN', 'ESTABELECIMENTO_TELEFONE', cadastro.id, c.ownerUserId],
      ['OPT_OUT', 'ESTABELECIMENTO_RETIRADA', cadastro.id, c.ownerUserId],
    ]);
    const historico = (await consent.get(c.ownerUserId, c.tenantId, cadastro.id)).historico;
    expect(historico.map((h) => h.tipo)).toEqual(['OPT_OUT', 'OPT_IN']);

    const auditoria = linhasDe<{ summary: string; previous_data: unknown; new_data: unknown }>(
      await ds.query(
        `SELECT summary, previous_data, new_data FROM audit_logs WHERE tenant_id = $1 AND action = 'CONSUMER_WHATSAPP_CONSENT' ORDER BY occurred_at`,
        [c.tenantId],
      ),
    );
    expect(auditoria).toHaveLength(2);
    expect(auditoria[0].new_data).toMatchObject({ consumerId: cadastro.id, operacao: 'ACEITE', canal: 'TELEFONE' });
    expect(auditoria[1].new_data).toMatchObject({ consumerId: cadastro.id, operacao: 'RETIRADA' });
    const digitos = t.n9.slice(-8);
    expect(JSON.stringify(auditoria)).not.toContain(digitos);
    expect(JSON.stringify(auditoria)).not.toContain('Maria');
  });

  it('nova autorização: RETIRADA_ANTERIOR, RETIRADA_ALTERADA e a retomada com a retirada substituída', async () => {
    const c = await criarCenario();
    const t = celular();
    const cadastro = await cliente(c, t.nove);
    await registrar(c, cadastro.id, { tipo: 'OPT_IN' });
    const primeira = await registrar(c, cadastro.id, { tipo: 'OPT_OUT' });

    const anterior = await recusa(registrar(c, cadastro.id, { tipo: 'OPT_IN', canal: 'PRESENCIAL' }));
    expect(anterior).toMatchObject({ status: 409, code: 'RETIRADA_ANTERIOR' });
    expect(anterior.corpo.retirada).toEqual({ id: primeira.atual!.id, desde: primeira.atual!.em, origem: 'ESTABELECIMENTO_RETIRADA' });

    // Outra retirada gravada depois que a tela abriu (pelo número equivalente).
    passar();
    await ds.query(
      `INSERT INTO whatsapp_consent_events (tenant_id, whatsapp_normalized, kind, source, occurred_at) VALUES ($1, $2, 'OPT_OUT', 'TESTE', $3)`,
      [c.tenantId, t.n8, relogio],
    );
    const alterada = await recusa(
      registrar(c, cadastro.id, { tipo: 'OPT_IN', canal: 'MENSAGEM', retomada: { idDaRetirada: primeira.atual!.id, declaracao: true } }),
    );
    expect(alterada).toMatchObject({ status: 409, code: 'RETIRADA_ALTERADA' });
    const atual = (await consent.get(c.ownerUserId, c.tenantId, cadastro.id)).atual!;
    expect(atual.tipo).toBe('OPT_OUT');

    const retomada = await registrar(c, cadastro.id, {
      tipo: 'OPT_IN',
      canal: 'MENSAGEM',
      retomada: { idDaRetirada: atual.id, declaracao: true },
    });
    expect(retomada).toMatchObject({ situacao: 'AUTORIZADO', gravado: true, atual: { origem: 'ESTABELECIMENTO_RETOMADA_MENSAGEM' } });
    const [ultima] = linhasDe<{ new_data: Record<string, unknown> }>(
      await ds.query(
        `SELECT new_data FROM audit_logs WHERE tenant_id = $1 AND action = 'CONSUMER_WHATSAPP_CONSENT' ORDER BY occurred_at DESC LIMIT 1`,
        [c.tenantId],
      ),
    );
    expect(ultima.new_data).toMatchObject({ operacao: 'NOVA_AUTORIZACAO', canal: 'MENSAGEM', retiradaSubstituida: atual.id });
    // Repetir a mesma retomada (rede caiu): idempotente pelo estado.
    expect(
      await registrar(c, cadastro.id, { tipo: 'OPT_IN', canal: 'MENSAGEM', retomada: { idDaRetirada: atual.id, declaracao: true } }),
    ).toMatchObject({ situacao: 'AUTORIZADO', gravado: false });
  });

  it('versão alterada, lápide e cliente sem telefone', async () => {
    const c = await criarCenario();
    const t = celular();
    const cadastro = await cliente(c, t.nove);
    const lida = (await consent.get(c.ownerUserId, c.tenantId, cadastro.id)).updatedAt;
    passar();
    await clientes.update(c.ownerUserId, c.tenantId, cadastro.id, { name: 'Maria S.', expectedUpdatedAt: lida });
    expect(
      await recusa(consent.record(c.ownerUserId, c.tenantId, cadastro.id, { tipo: 'OPT_OUT', declaracao: true, expectedUpdatedAt: lida })),
    ).toMatchObject({ status: 409, code: 'CLIENTE_ALTERADO' });

    const principal = await cliente(c, celular().nove, false, 'Principal');
    const lapide = await cliente(c, celular().nove, false, 'Lápide');
    await ds.query(
      `UPDATE consumers SET merged_into_consumer_id = $3, merged_at = now(), merged_by_user_id = $4 WHERE tenant_id = $1 AND id = $2`,
      [c.tenantId, lapide.id, principal.id, c.ownerUserId],
    );
    expect(await recusa(consent.get(c.ownerUserId, c.tenantId, lapide.id))).toMatchObject({ status: 409, code: 'CLIENTE_UNIFICADO' });

    const semTelefone = generateId();
    await ds.query(`INSERT INTO consumers (id, tenant_id, name) VALUES ($1, $2, 'Só Nome')`, [semTelefone, c.tenantId]);
    const vista = await consent.get(c.ownerUserId, c.tenantId, semTelefone);
    expect(vista).toMatchObject({ situacao: 'SEM_TELEFONE', historico: [] });
    expect(
      await recusa(consent.record(c.ownerUserId, c.tenantId, semTelefone, { tipo: 'OPT_OUT', declaracao: true, expectedUpdatedAt: vista.updatedAt })),
    ).toMatchObject({ status: 409, code: 'CLIENTE_SEM_TELEFONE' });
    expect(await eventos(c.tenantId)).toEqual([]);
  });

  it('permissões (D6): quem só consulta registra só a retirada; sem permissão, 403; de outro estabelecimento, 404', async () => {
    const c = await criarCenario();
    const cadastro = await cliente(c, celular().nove);
    const soConsulta = await usuario(c, EstablishmentRole.DONO, ['CONSUMIDORES_GERENCIAR']);
    const semAcesso = await usuario(c, EstablishmentRole.RECEPCIONISTA);

    expect((await consent.get(soConsulta, c.tenantId, cadastro.id)).situacao).toBe('SEM_REGISTRO');
    expect(await recusa(registrar(c, cadastro.id, { tipo: 'OPT_IN' }, soConsulta))).toMatchObject({ status: 403 });
    expect(await eventos(c.tenantId)).toEqual([]);
    const retirada = await registrar(c, cadastro.id, { tipo: 'OPT_OUT' }, soConsulta);
    expect(retirada).toMatchObject({ situacao: 'RETIRADO', gravado: true });
    expect(
      await recusa(
        registrar(c, cadastro.id, { tipo: 'OPT_IN', retomada: { idDaRetirada: retirada.atual!.id, declaracao: true } }, soConsulta),
      ),
    ).toMatchObject({ status: 403 });
    expect((await eventos(c.tenantId)).map((e) => [e.kind, e.recorded_by_user_id])).toEqual([['OPT_OUT', soConsulta]]);

    expect(await recusa(consent.get(semAcesso, c.tenantId, cadastro.id))).toMatchObject({ status: 403 });
    expect(await recusa(registrar(c, cadastro.id, { tipo: 'OPT_OUT' }, semAcesso))).toMatchObject({ status: 403 });

    const outro = await criarCenario();
    expect(await recusa(consent.get(outro.ownerUserId, c.tenantId, cadastro.id))).toMatchObject({ status: 404 });
    expect(await recusa(consent.get(outro.ownerUserId, outro.tenantId, cadastro.id))).toMatchObject({ status: 404 });
    expect(
      await recusa(
        consent.record(outro.ownerUserId, outro.tenantId, cadastro.id, {
          tipo: 'OPT_OUT',
          declaracao: true,
          expectedUpdatedAt: retirada.updatedAt,
        }),
      ),
    ).toMatchObject({ status: 404 });
  });

  // ------------------------------------------------------------ escopo do número

  it('isolamento: a preferência de A não aparece nem decide em B', async () => {
    const a = await criarCenario();
    const b = await criarCenario();
    const t = celular();
    const emA = await cliente(a, t.nove);
    const emB = await cliente(b, t.nove);
    await registrar(a, emA.id, { tipo: 'OPT_IN' });
    expect(await consent.get(b.ownerUserId, b.tenantId, emB.id)).toMatchObject({ situacao: 'SEM_REGISTRO', historico: [], cadastrosComOMesmoNumero: 1 });
    expect(await eventoAtualDoNumero(ds.manager, b.tenantId, t.n9)).toBeNull();

    await registrar(b, emB.id, { tipo: 'OPT_OUT' });
    expect((await consent.get(a.ownerUserId, a.tenantId, emA.id)).situacao).toBe('AUTORIZADO');
    // Público em B não grava nada (retirada em B) e não mexe em A.
    await pedir(b, 0, t.oito, { aceitaWhatsapp: true });
    expect((await eventos(b.tenantId)).map((e) => e.kind)).toEqual(['OPT_OUT']);
    expect((await eventos(a.tenantId)).map((e) => e.kind)).toEqual(['OPT_IN']);
  });

  it('número compartilhado: vale para todos os cadastros com o número equivalente', async () => {
    const c = await criarCenario();
    const t = celular();
    const um = await cliente(c, t.nove, false, 'Mãe');
    const dois = await cliente(c, t.nove, true, 'Filho');
    const tres = await cliente(c, t.oito, true, 'Filha');
    await cliente(c, celular().nove, false, 'Outra pessoa');
    await registrar(c, um.id, { tipo: 'OPT_IN' });
    for (const id of [um.id, dois.id, tres.id]) {
      expect(await consent.get(c.ownerUserId, c.tenantId, id)).toMatchObject({ situacao: 'AUTORIZADO', cadastrosComOMesmoNumero: 3 });
    }
    await registrar(c, tres.id, { tipo: 'OPT_OUT' });
    expect((await consent.get(c.ownerUserId, c.tenantId, dois.id)).situacao).toBe('RETIRADO');
  });

  it('equivalência: junta só as formas de 8 e 9 dígitos do mesmo celular', async () => {
    const c = await criarCenario();
    const evento = async (telefone: string, kind = 'OPT_OUT') => {
      passar();
      await ds.query(
        `INSERT INTO whatsapp_consent_events (tenant_id, whatsapp_normalized, kind, source, occurred_at) VALUES ($1, $2, $3, 'TESTE', $4)`,
        [c.tenantId, telefone, kind, relogio],
      );
    };
    const atual = async (telefone: string) => (await eventoAtualDoNumero(ds.manager, c.tenantId, telefone))?.kind ?? null;

    // Juntas, nos dois sentidos.
    const t = celular();
    await evento(t.n9);
    expect(await atual(t.n8)).toBe('OPT_OUT');
    const u = celular();
    await evento(u.n8);
    expect(await atual(u.n9)).toBe('OPT_OUT');
    // Separadas: outro DDD, fixo (2 a 5), celular 9[0-5], estrangeiro e +55 inválido.
    const v = celular('21');
    await evento(v.n9);
    expect(await atual(v.n9.replace('+5521', '+5511'))).toBeNull();
    await evento('+551133334444');
    expect(await atual('+5511933334444')).toBeNull();
    await evento('+5511953334444');
    expect(await atual('+551153334444')).toBeNull();
    await evento('+14155550123');
    expect(await atual('+14155550123')).toBe('OPT_OUT');
    expect(await atual('+141555501234')).toBeNull();
    await evento('+5501912345678');
    expect(await atual('+5501912345678')).toBe('OPT_OUT');
    expect(await atual('+5501812345678')).toBeNull();
    expect(await atual('+5502912345678')).toBeNull();
    // Empate de horário: a retirada vence.
    const w = celular();
    await ds.query(
      `INSERT INTO whatsapp_consent_events (tenant_id, whatsapp_normalized, kind, source, occurred_at)
       VALUES ($1, $2, 'OPT_OUT', 'TESTE', $4), ($1, $3, 'OPT_IN', 'TESTE', $4)`,
      [c.tenantId, w.n8, w.n9, relogio],
    );
    expect(await atual(w.n9)).toBe('OPT_OUT');
  });

  // ------------------------------------------------------------ concorrência

  it('concorrência: aceites simultâneos gravam um evento; aceite e retirada nas duas formas terminam coerentes', async () => {
    const c = await criarCenario();
    for (let i = 0; i < 4; i++) {
      const t = celular();
      const cadastro = await cliente(c, t.nove);
      const { updatedAt } = await consent.get(c.ownerUserId, c.tenantId, cadastro.id);
      const corpo = { tipo: 'OPT_IN' as const, canal: 'PRESENCIAL' as const, declaracao: true as const, expectedUpdatedAt: updatedAt };
      const [r1, r2] = await Promise.all([
        consent.record(c.ownerUserId, c.tenantId, cadastro.id, corpo),
        consent.record(c.ownerUserId, c.tenantId, cadastro.id, corpo),
      ]);
      expect([r1.gravado, r2.gravado].sort()).toEqual([false, true]);
      expect((await eventos(c.tenantId)).filter((e) => e.whatsapp_normalized === t.n9)).toHaveLength(1);
    }

    for (let i = 0; i < 6; i++) {
      const t = celular();
      const nove = await cliente(c, t.nove, false, `Nove ${i}`);
      const oito = await cliente(c, t.oito, true, `Oito ${i}`);
      const v9 = (await consent.get(c.ownerUserId, c.tenantId, nove.id)).updatedAt;
      const v8 = (await consent.get(c.ownerUserId, c.tenantId, oito.id)).updatedAt;
      passar();
      const [aceite, retirada] = await Promise.allSettled([
        consent.record(c.ownerUserId, c.tenantId, nove.id, { tipo: 'OPT_IN', canal: 'TELEFONE', declaracao: true, expectedUpdatedAt: v9 }),
        consent.record(c.ownerUserId, c.tenantId, oito.id, { tipo: 'OPT_OUT', declaracao: true, expectedUpdatedAt: v8 }),
      ]);
      expect(retirada.status).toBe('fulfilled');
      const doNumero = (await eventos(c.tenantId)).filter((e) => e.whatsapp_normalized === t.n9 || e.whatsapp_normalized === t.n8);
      if (aceite.status === 'fulfilled') {
        // Aceite primeiro, retirada depois.
        expect(doNumero.map((e) => e.kind)).toEqual(['OPT_IN', 'OPT_OUT']);
      } else {
        // Retirada primeiro: o aceite simples é recusado (D3).
        expect(await recusa(Promise.reject(aceite.reason))).toMatchObject({ status: 409, code: 'RETIRADA_ANTERIOR' });
        expect(doNumero.map((e) => e.kind)).toEqual(['OPT_OUT']);
      }
      expect((await eventoAtualDoNumero(ds.manager, c.tenantId, t.n9))?.kind).toBe('OPT_OUT');
    }
  });

  it('a trava da preferência alcança a outra forma do número (determinístico)', async () => {
    const c = await criarCenario();
    const t = celular();
    const cadastro = await cliente(c, t.nove);
    const { updatedAt } = await consent.get(c.ownerUserId, c.tenantId, cadastro.id);
    const qr = ds.createQueryRunner();
    await qr.connect();
    await qr.startTransaction();
    try {
      // Outra transação segura a trava pela forma de 8 dígitos.
      await travarPreferenciaDoNumero(qr.manager, c.tenantId, t.n8);
      let terminou = false;
      const registro = consent
        .record(c.ownerUserId, c.tenantId, cadastro.id, { tipo: 'OPT_OUT', declaracao: true, expectedUpdatedAt: updatedAt })
        .then((r) => {
          terminou = true;
          return r;
        });
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(terminou).toBe(false);
      await qr.commitTransaction();
      expect((await registro).gravado).toBe(true);
    } finally {
      if (qr.isTransactionActive) await qr.rollbackTransaction();
      await qr.release();
    }
  });

  it('concorrência: público com a caixa e retirada pela ficha na outra forma nunca terminam autorizados', async () => {
    const c = await criarCenario();
    for (let i = 0; i < 6; i++) {
      const t = celular();
      const cadastro = await cliente(c, t.nove);
      const { updatedAt } = await consent.get(c.ownerUserId, c.tenantId, cadastro.id);
      passar();
      const [pedido, retirada] = await Promise.allSettled([
        pedir(c, i * 2, t.oito, { aceitaWhatsapp: true }),
        consent.record(c.ownerUserId, c.tenantId, cadastro.id, { tipo: 'OPT_OUT', declaracao: true, expectedUpdatedAt: updatedAt }),
      ]);
      expect([pedido.status, retirada.status]).toEqual(['fulfilled', 'fulfilled']);
      expect((await eventoAtualDoNumero(ds.manager, c.tenantId, t.n8))?.kind).toBe('OPT_OUT');
      const doNumero = (await eventos(c.tenantId)).filter((e) => e.whatsapp_normalized === t.n9 || e.whatsapp_normalized === t.n8);
      expect(doNumero.filter((e) => e.kind === 'OPT_IN').length).toBeLessThanOrEqual(1);
      expect(doNumero.filter((e) => e.kind === 'OPT_OUT')).toHaveLength(1);
    }
  });

  // ------------------------------------------------------------ troca de telefone e executor

  describe('executor da fila (provedor simulado, local)', () => {
    function executor(nome: string, provedor: ProvedorWhatsappSimulado) {
      return new ExecutorDeNotificacoes(ds, { envioHabilitado: true, provedor, executor: nome, agora });
    }

    /** Só as tarefas destas reservas ficam vencidas (banco compartilhado). */
    async function isolarFila(appointmentIds: string[]) {
      await ds.query(
        `UPDATE notification_jobs
            SET status = CASE WHEN status = 'SENDING' THEN 'UNCERTAIN' ELSE 'SCHEDULED' END,
                scheduled_for = '2100-01-01', not_after = '2100-01-02',
                locked_by = NULL, locked_until = NULL
          WHERE status IN ('SCHEDULED', 'PROCESSING', 'SENDING')
            AND NOT (appointment_id = ANY($1::varchar[]))`,
        [appointmentIds],
      );
    }

    const confirmacao = async (appointmentId: string) =>
      linhasDe<{ status: string; outcome_reason: string | null }>(
        await ds.query(`SELECT status, outcome_reason FROM notification_jobs WHERE appointment_id = $1 AND kind = 'CONFIRMATION'`, [appointmentId]),
      )[0];

    const agendar = (c: Cenario, consumerId: string, n: number) =>
      agendamentos.create(c.ownerUserId, c.tenantId, {
        professionalId: c.professionalId,
        serviceId: c.serviceId,
        startAt: horario(n),
        consumer: { mode: 'existing', consumerId },
      });

    it('retirada: SKIPPED AUTORIZACAO_RETIRADA; nova autorização antes do horário: sai normalmente', async () => {
      const c = await criarCenario();
      const retirado = await cliente(c, celular().nove, false, 'Retirado');
      await registrar(c, retirado.id, { tipo: 'OPT_IN' });
      await registrar(c, retirado.id, { tipo: 'OPT_OUT' });
      const voltou = await cliente(c, celular().nove, false, 'Voltou');
      await registrar(c, voltou.id, { tipo: 'OPT_IN' });
      const saida = await registrar(c, voltou.id, { tipo: 'OPT_OUT' });
      await registrar(c, voltou.id, { tipo: 'OPT_IN', canal: 'TELEFONE', retomada: { idDaRetirada: saida.atual!.id, declaracao: true } });
      // Autorizado só na forma de 8 dígitos; o cadastro tem a de 9.
      const t = celular();
      const pelaOutraForma = await cliente(c, t.nove, false, 'Outra forma');
      await ds.query(
        `INSERT INTO whatsapp_consent_events (tenant_id, whatsapp_normalized, kind, source, occurred_at) VALUES ($1, $2, 'OPT_IN', 'TESTE', $3)`,
        [c.tenantId, t.n8, relogio],
      );

      const r1 = await agendar(c, retirado.id, 0);
      const r2 = await agendar(c, voltou.id, 2);
      const r3 = await agendar(c, pelaOutraForma.id, 4);
      await isolarFila([r1.id, r2.id, r3.id]);
      passar();
      const provedor = new ProvedorWhatsappSimulado();
      await executor('exec-consent', provedor).processarLote();
      expect(await confirmacao(r1.id)).toEqual({ status: 'SKIPPED', outcome_reason: 'AUTORIZACAO_RETIRADA' });
      expect((await confirmacao(r2.id)).status).toBe('SENT');
      expect((await confirmacao(r3.id)).status).toBe('SENT');
      expect(provedor.enviadas).toHaveLength(2);
    });

    it('troca de telefone: o número novo começa sem autorização; a outra forma do mesmo número mantém', async () => {
      const c = await criarCenario();
      const antigo = celular();
      const cadastro = await cliente(c, antigo.nove);
      await registrar(c, cadastro.id, { tipo: 'OPT_IN' });

      // Para a outra forma do MESMO número: continua autorizado.
      let lida = (await consent.get(c.ownerUserId, c.tenantId, cadastro.id)).updatedAt;
      passar();
      await clientes.update(c.ownerUserId, c.tenantId, cadastro.id, { whatsapp: antigo.oito, expectedUpdatedAt: lida, outraPessoa: true });
      expect((await consent.get(c.ownerUserId, c.tenantId, cadastro.id)).situacao).toBe('AUTORIZADO');

      const reserva = await agendar(c, cadastro.id, 0);
      // Para um número novo: sem registro; a tarefa pendente não é alterada e
      // termina SKIPPED na hora do envio.
      lida = (await consent.get(c.ownerUserId, c.tenantId, cadastro.id)).updatedAt;
      passar();
      await clientes.update(c.ownerUserId, c.tenantId, cadastro.id, { whatsapp: celular().nove, expectedUpdatedAt: lida });
      expect((await consent.get(c.ownerUserId, c.tenantId, cadastro.id)).situacao).toBe('SEM_REGISTRO');
      expect((await confirmacao(reserva.id)).status).toBe('SCHEDULED');
      await isolarFila([reserva.id]);
      passar();
      const provedor = new ProvedorWhatsappSimulado();
      await executor('exec-troca', provedor).processarLote();
      expect(await confirmacao(reserva.id)).toEqual({ status: 'SKIPPED', outcome_reason: 'SEM_AUTORIZACAO' });
      expect(provedor.enviadas).toEqual([]);
    });
  });

  it('a vista da ficha nunca devolve telefone', async () => {
    const c = await criarCenario();
    const t = celular();
    const cadastro = await cliente(c, t.nove);
    await registrar(c, cadastro.id, { tipo: 'OPT_IN' });
    const vista: WhatsappConsentView = await consent.get(c.ownerUserId, c.tenantId, cadastro.id);
    const texto = JSON.stringify(vista);
    expect(texto).not.toContain(t.n9.slice(-8));
    expect(texto).not.toMatch(/whatsapp_normalized|telefone|phone/i);
  });
});
