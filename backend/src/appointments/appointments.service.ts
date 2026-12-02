// Agendamentos reais: criação (Lote 6D.5), pedido público, listagem do dia e
// do período, cancelamento, andamento e remarcação.
//
// ESCOPO: um profissional e UM OU MAIS serviços por agendamento, todos com o
// mesmo profissional, em sequência (ver
// docs/plans/agendamento-multiplos-servicos.md). Cada serviço vira um item
// (`appointment_items`) com nome, preço e duração congelados; a reserva é uma
// só, nunca várias parciais. Recebimentos ficam em payments/, e a rota
// pública em public-booking/, que chama `criarPedidoPublico` daqui.
//
// O QUE O SERVIDOR DECIDE (nunca o navegador): tenant, unidade, duração,
// fim, buffer, preço, snapshots e estado inicial. O DTO nem tem esses campos
// (ver appointment.dto.ts) — o cliente manda escolhas e um instante.
//
// ---------------------------------------------------------------------------
// OCUPAÇÃO PERSISTIDA E BUFFER
//
// `end_at` grava `início + duração + buffer`: é a janela que o profissional
// fica REALMENTE indisponível. `appointment_items.duration_minutes_snapshot`
// guarda só a duração do atendimento, então a tela mostra a janela do
// serviço a partir do snapshot, e a agenda respeita a janela cheia.
//
// É isto que faz o GET de disponibilidade e o POST concordarem: o motor lê
// `[start_at, end_at)` como ocupado (ver availability.service.ts,
// `conflitosDoDia`) e a constraint `appointments_no_overlap_excl` usa
// exatamente o mesmo intervalo. O buffer fica CONGELADO na janela no momento
// da reserva — mudar `services.buffer_after_minutes` depois não reescreve
// ocupação histórica nenhuma.
//
// ---------------------------------------------------------------------------
// CONCORRÊNCIA
//
// A disponibilidade é revalidada DENTRO da transação que grava, com a mesma
// função da consulta (`AvailabilityService.calcular`, com `travar: true`) —
// nunca "consultar livre, depois inserir" com a validação fora da transação.
//
// Dois níveis, porque cada um cobre uma corrida diferente:
//
//  1. `FOR SHARE` em serviço, profissional e vínculo: impede que uma
//     desativação ou uma remoção de vínculo commite entre a validação e o
//     INSERT. Também serializa contra a troca de jornada, que pega
//     `FOR UPDATE` na linha do profissional (working-hours.service.ts).
//  2. `appointments_no_overlap_excl`: dois `FOR SHARE` não conflitam entre
//     si, então duas reservas simultâneas para o mesmo horário passam as
//     duas pela validação. Quem decide é a constraint — uma commita, a outra
//     recebe `23P01` e vira 409. Essa é a garantia real de exclusividade,
//     não a validação em si.
//
// CONSISTÊNCIA GET/POST (Lote 6D.5.1): a constraint só ignora `CANCELED`, e
// `STATUS_QUE_OCUPAM` (availability.service.ts) agora ignora exatamente o
// mesmo estado — `NO_SHOW` ocupa nas duas camadas. Um horário liberado por
// `CANCELED` é o único caso em que GET oferece e POST aceita; `NO_SHOW` nunca
// é oferecido pelo GET, então o 409 da constraint por `NO_SHOW` deixou de
// ser alcançável por este caminho (ver divergência corrigida, antes
// documentada aqui e fixada em appointments-postgres.db-e2e-spec.ts).
//
// IDEMPOTÊNCIA: o schema não tem chave de idempotência (nem coluna, nem
// tabela). Nenhuma é inventada aqui, e memória de processo não seria
// garantia nenhuma. Consequência assumida: se a resposta do POST se perder
// na rede, o cliente não sabe se gravou — quem chama precisa CONFERIR a
// lista antes de tentar de novo, nunca reenviar automaticamente.
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { DataSource, In, LessThan, MoreThan } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { AvailabilityService } from '../availability/availability.service.js';
import { STATUS_QUE_OCUPAM } from '../availability/availability.service.js';
import type { MotivoSemHorario } from '../availability/availability-rules.js';
import {
  dataLocalDe,
  horaLocalDe,
  janelaDeCarregamento,
  type DataLocal,
} from '../availability/time-zone.js';
import { isExclusionViolation } from '../common/exclusion-violation.js';
import { resolveAuthorizedTenant } from '../common/tenant-authorization.js';
import { trimsResponseFields } from '../common/access-evaluation.js';
import { ConsumersService } from '../consumers/consumers.service.js';
import { clienteSemTelefone, clienteUnificado, principalDoErroDeUnificado, travarTelefoneDoCliente } from '../consumers/consumer-rules.js';
import { normalizePhone } from '../auth/phone-normalizer.js';
import { Appointment } from '../entities/appointment.entity.js';
import { AppointmentItem } from '../entities/appointment-item.entity.js';
import { AppointmentStatusChange } from '../entities/appointment-status-change.entity.js';
import { AppointmentStatus } from '../entities/enums/appointment-status.enum.js';
import { Professional } from '../entities/professional.entity.js';
import { Service } from '../entities/service.entity.js';
import { Tenant } from '../entities/tenant.entity.js';
import { Unit } from '../entities/unit.entity.js';
import { AgendadorDeNotificacoes } from '../notifications/notification-scheduler.js';
import {
  APPOINTMENT_CANCEL_FORBIDDEN_MESSAGE,
  APPOINTMENT_CREATE_FORBIDDEN_MESSAGE,
  APPOINTMENT_RESCHEDULE_FORBIDDEN_MESSAGE,
  APPOINTMENT_STATUS_FORBIDDEN_MESSAGE,
  APPOINTMENTS_FORBIDDEN_MESSAGE,
  canCancelAppointments,
  canCreateAppointments,
  canManageAppointmentStatus,
  canRescheduleAppointments,
  canHandleBookingRequests,
  canSeeAppointmentContact,
  canSeeAppointmentPrices,
  canViewAppointments,
  canViewBookingRequests,
} from './appointment-access.js';
import type { AuthorizedTenant } from '../common/tenant-authorization.js';
import {
  DESTINO_DA_ACAO,
  mensagemDeRecusa,
  transicaoPermitida,
  type AcaoDeStatus,
} from './appointment-status-transitions.js';
import type {
  AppointmentPeriodDto,
  AppointmentStatusActionDto,
  CancelAppointmentDto,
  CreateAppointmentDto,
  ListAppointmentsDto,
  RescheduleAppointmentDto,
  RescheduleOptionsDto,
} from './appointment.dto.js';
import { FeatureKey } from '../entities/enums/feature-key.enum.js';
import { servicosDaEscolha } from './service-selection.js';
import { apurarNaConclusao } from '../commissions/commission-accrual.js';

/** Nome exato da constraint do banco (ver 1788782400000-InitialSchema.ts).
 * Só ela vira 409 — qualquer outro erro sobe como está. */
export const OVERLAP_CONSTRAINT = 'appointments_no_overlap_excl';

/** Teto duro da listagem de um dia. Existe para a rota nunca virar um dump
 * da agenda — um dia real de um estabelecimento não chega perto disto. */
export const LIMITE_DO_DIA = 200;

/** Teto da agenda por período (até 42 dias): ainda longe de um dump, e acima
 * do que um mês cheio de um estabelecimento pequeno produz. */
export const LIMITE_DO_PERIODO = 2000;

/** `YYYY-MM-DD` já validado pelo DTO. */
export function dataLocalDaString(data: string): DataLocal {
  const [year, month, day] = data.split('-').map(Number);
  return { year, month, day };
}

/** Teto da lista de solicitações pendentes. Mesma razão de `LIMITE_DO_DIA`. */
export const LIMITE_DE_PENDENTES = 100;

/** Recusa de elegibilidade no agendamento público: uma só mensagem para
 * serviço/profissional inexistente, desativado, fora do online ou sem
 * vínculo. */
export const PUBLIC_UNAVAILABLE_MESSAGE =
  'Este serviço ou profissional não está disponível para agendamento online. Escolha outra opção.';

const CONSUMER_NOT_FOUND_MESSAGE = 'Cliente não encontrado.';
const APPOINTMENT_NOT_FOUND_MESSAGE = 'Agendamento não encontrado.';
const SLOT_TAKEN_MESSAGE =
  'Este horário acabou de ser ocupado. Consulte os horários disponíveis novamente.';
const SLOT_NOT_OFFERED_MESSAGE =
  'Este horário não está disponível para o serviço escolhido. Consulte os horários disponíveis e escolha um deles.';
const MISSING_UNIT_MESSAGE =
  'Este estabelecimento não tem unidade cadastrada — cadastre uma antes de agendar.';
const CANCEL_NOT_ALLOWED_MESSAGE =
  'Só é possível cancelar uma reserva aguardando confirmação ou confirmada que ainda não começou.';
const RESCHEDULE_NOT_ALLOWED_MESSAGE =
  'Só é possível remarcar uma reserva aguardando confirmação ou confirmada que ainda não começou.';
const RESCHEDULE_CANCELED_MESSAGE =
  'Esta reserva foi cancelada e não pode ser remarcada. Crie uma nova reserva.';
const CANCEL_STALE_MESSAGE =
  'O horário desta reserva mudou desde que a confirmação foi aberta. Confira os dados atualizados antes de cancelar.';
const STATUS_STALE_MESSAGE =
  'O horário desta reserva mudou desde que a agenda foi carregada. Confira os dados atualizados antes de tentar de novo.';
const RESCHEDULE_STALE_MESSAGE =
  'Esta reserva mudou desde que a tela carregou. Consulte a agenda novamente antes de remarcar.';

/**
 * Estados em que cancelar e remarcar são permitidos (Lote 6D.6). Regra
 * PROPOSTA e ADOTADA por este lote — o schema não tem tabela de transições
 * permitidas, e nenhuma foi inventada além destas duas ações.
 */
export const STATUS_ALTERAVEIS: readonly AppointmentStatus[] = [
  AppointmentStatus.PENDING,
  AppointmentStatus.CONFIRMED,
];

/** Um serviço da reserva, como contratado (snapshots do item). */
export interface AppointmentServiceItemView {
  id: string;
  /** Nome congelado na reserva; nos itens antigos (sem snapshot), o atual. */
  name: string;
  /** `null` = sob consulta (ou escondido de quem não vê preço). */
  priceCents: number | null;
  durationMinutes: number;
}

export interface AppointmentView {
  id: string;
  /** Início do atendimento (instante inequívoco, ISO 8601 em UTC). */
  startAt: string;
  /** Fim do ATENDIMENTO, derivado do snapshot de duração — é o que a pessoa
   * entende como "termina às". */
  serviceEndAt: string;
  /** Fim da OCUPAÇÃO (atendimento + buffer congelado). É este intervalo que
   * bloqueia a agenda e a constraint do banco. */
  occupancyEndAt: string;
  localStart: string;
  localServiceEnd: string;
  timezone: string;
  status: AppointmentStatus;
  durationMinutes: number;
  /** `null` = serviço sem preço definido ("sob consulta"). NUNCA zero: zero
   * seria "de graça", que é outra coisa. */
  priceCents: number | null;
  notes: string | null;
  professional: { id: string; name: string };
  /** Compatibilidade: o primeiro serviço, com o nome de TODOS ("Corte +
   * Barba") para quem só mostra um rótulo. */
  service: { id: string; name: string };
  /** Os serviços da reserva, na ordem do atendimento. `durationMinutes` e
   * `priceCents` acima são os totais deles. */
  services: AppointmentServiceItemView[];
  /** Snapshot congelado no momento da reserva — nunca relido do cadastro
   * atual do cliente. */
  /** `whatsapp` é `null` quando quem pediu não pode ver o contato do
   * cliente (ver `recortarParaQuemPediu`). */
  consumer: { id: string; name: string; whatsapp: string | null };
  unitId: string;
  createdAt: string;
  /** Presente só quando a resposta escondeu algo de quem pediu: `price`
   * (então `priceCents` null NÃO é "sob consulta") e `contact` (telefone e
   * observações). */
  hidden?: ('price' | 'contact')[];
}

/** Horários oferecidos para remarcar UMA reserva (Lote 6D.6). Mesma forma dos
 * slots da consulta de disponibilidade, para a tela não precisar de dois
 * formatos — mas calculados com a ocupação congelada da reserva. */
export interface RescheduleOptionsView {
  appointmentId: string;
  date: string;
  timezone: string;
  /** Duração congelada na reserva, nunca a atual do catálogo. */
  durationMinutes: number;
  slots: {
    startAt: string;
    endAt: string;
    localStart: string;
    localEnd: string;
    offsetMinutes: number;
    offsetLabel: string;
  }[];
  /** Preenchido só quando `slots` está vazio — lista vazia legítima nunca se
   * confunde com falha. */
  emptyReason: MotivoSemHorario | null;
}

@Injectable()
export class AppointmentsService {
  /** Grava a INTENÇÃO de notificar (confirmação e lembretes) dentro das
   * mesmas transações que mudam a reserva. Nenhuma chamada externa: quem
   * envia é o executor, depois do COMMIT (ver src/notifications/). */
  private readonly notificacoes = new AgendadorDeNotificacoes();

  constructor(
    private readonly dataSource: DataSource,
    private readonly availability: AvailabilityService,
    private readonly consumers: ConsumersService,
    /** Relógio injetável, mesmo padrão de AvailabilityService: a elegibilidade
     * de cancelar/remarcar depende de "já começou?", e nenhum teste pode
     * depender da hora em que roda. `@Optional()` é o que faz o Nest não
     * tentar resolver este parâmetro no container. */
    @Optional()
    private readonly agora: () => Date = () => new Date(),
  ) {}

  /**
   * Cria a reserva. Tudo numa transação só: cliente novo (quando houver),
   * agendamento e item. Uma falha em qualquer ponto desfaz os três — nunca
   * sobra agendamento sem item nem cliente órfão criado por uma tentativa
   * que não deu certo.
   */
  async create(
    userId: string,
    tenantId: string,
    dto: CreateAppointmentDto,
  ): Promise<AppointmentView> {
    const authorized = await resolveAuthorizedTenant(
      this.dataSource.manager,
      userId,
      tenantId,
      { permitido: canCreateAppointments, mensagemProibido: APPOINTMENT_CREATE_FORBIDDEN_MESSAGE, recurso: FeatureKey.AGENDA },
    );

    const startAt = new Date(dto.startAt);

    try {
      const salvo = await this.dataSource.transaction(async (tx) => {
        const timezone = await this.timezoneDoTenant(tx, authorized.tenantId);

        // A data de calendário é derivada do instante NO FUSO DO
        // ESTABELECIMENTO — nunca do relógio do servidor nem de um campo de
        // data enviado pelo cliente (que poderia discordar do instante).
        const date = dataLocalDe(startAt, timezone);

        // Cliente novo: a trava do telefone vem ANTES das travas do cálculo,
        // na mesma ordem do agendamento público (telefone, depois
        // profissional e serviço).
        if (dto.consumer.mode === 'new') {
          await travarTelefoneDoCliente(tx, authorized.tenantId, normalizePhone(dto.consumer.data.whatsapp));
        }

        // Revalidação dentro da transação, com as MESMAS regras da consulta
        // e travando serviço, profissional e vínculo.
        const calculo = await this.availability.calcular(
          tx,
          authorized.tenantId,
          dto.professionalId,
          servicosDaEscolha(dto),
          date,
          { travar: true },
        );

        const slot = calculo.resultado.slots.find(
          (candidato) => candidato.startAt.getTime() === startAt.getTime(),
        );
        if (!slot) {
          throw this.recusaDeHorario(startAt, calculo);
        }

        const consumer = await this.resolverCliente(tx, authorized.tenantId, dto);
        const unitId = await this.resolverUnidade(tx, authorized.tenantId, calculo.professional);

        const duracao = calculo.duracaoMinutos;
        const buffer = calculo.bufferMinutos;

        const appointment = await tx.save(
          tx.create(Appointment, {
            tenantId: authorized.tenantId,
            unitId,
            consumerId: consumer.id,
            // Snapshots: histórico imutável do que era verdade agora.
            consumerNameSnapshot: consumer.name,
            consumerWhatsappSnapshot: consumer.whatsapp,
            professionalId: calculo.professional.id,
            startAt,
            endAt: new Date(startAt.getTime() + (duracao + buffer) * 60_000),
            // Estado inicial vem de uma coluna REAL dos serviços, não de uma
            // regra inventada aqui: basta um exigir confirmação manual.
            status: calculo.services.some((s) => s.requiresManualConfirmation)
              ? AppointmentStatus.PENDING
              : AppointmentStatus.CONFIRMED,
            notes: dto.notes,
          }),
        );

        await this.gravarItens(tx, authorized.tenantId, appointment.id, calculo.services);

        // Nasceu confirmada: mesma política da ação "confirmar", sem exigir
        // um clique a mais. Pendente não programa nada ainda.
        if (appointment.status === AppointmentStatus.CONFIRMED) {
          await this.notificacoes.aoConfirmar(
            tx,
            { tenantId: authorized.tenantId, appointmentId: appointment.id, inicio: startAt, timezone },
            this.agora(),
          );
        }

        return appointment;
      });

      const [view] = await this.toViews(this.dataSource.manager, salvo.tenantId, [salvo], authorized);
      return view;
    } catch (error) {
      // SÓ a constraint de sobreposição vira 409. Um erro de FK, de conexão
      // ou um deadlock nunca pode se disfarçar de "horário ocupado" — o
      // usuário tentaria resolver trocando de horário, para sempre.
      if (isExclusionViolation(error, OVERLAP_CONSTRAINT)) {
        throw new ConflictException(SLOT_TAKEN_MESSAGE);
      }
      // Gatilho do banco: o cadastro foi unificado entre a leitura e a
      // gravação (ou por um caminho que não conferiu).
      const principal = principalDoErroDeUnificado(error);
      if (principal !== undefined) throw clienteUnificado(principal);
      throw error;
    }
  }

  /**
   * Grava a reserva de um PEDIDO PÚBLICO (agendamento online), dentro da
   * transação de quem chama (PublicBookingService), que já resolveu o
   * estabelecimento pelo slug, travou o telefone, conferiu os limites e
   * resolveu o cliente.
   *
   * Mesma disciplina de `create`: revalida com `calcular({ travar: true })`
   * dentro da transação, e a constraint de sobreposição continua sendo a
   * última palavra (o 23P01 sobe e quem chama o traduz em 409).
   *
   * O que muda em relação à agenda interna:
   * - o estado é SEMPRE `PENDING`, mesmo para serviço sem confirmação
   *   manual: o telefone não é verificado, então o estabelecimento decide;
   * - o serviço precisa estar `active_in_public_booking` e o profissional
   *   `online_booking_active` — conferidos nas linhas TRAVADAS pelo cálculo,
   *   então uma desativação concorrente não passa entre a conferência e o
   *   INSERT;
   * - qualquer recusa de elegibilidade (serviço/profissional inexistente,
   *   desativado, fora do online ou sem vínculo) vira a MESMA mensagem
   *   genérica: o público não precisa saber qual cadastro mudou;
   * - nenhuma notificação é programada: só reserva confirmada programa
   *   (ver `changeStatus`, ação `confirm`).
   */
  async criarPedidoPublico(
    tx: EntityManager,
    dados: {
      tenantId: string;
      professionalId: string;
      serviceIds: readonly string[];
      startAt: Date;
      consumerId: string;
      nomeInformado: string;
      whatsappInformado: string;
    },
  ): Promise<{ appointment: Appointment; timezone: string; serviceName: string; professionalName: string }> {
    const timezone = await this.timezoneDoTenant(tx, dados.tenantId);
    const date = dataLocalDe(dados.startAt, timezone);

    let calculo: Awaited<ReturnType<AvailabilityService['calcular']>>;
    try {
      calculo = await this.availability.calcular(
        tx,
        dados.tenantId,
        dados.professionalId,
        dados.serviceIds,
        date,
        { travar: true },
      );
    } catch (erro) {
      if (erro instanceof NotFoundException || erro instanceof BadRequestException) {
        throw new BadRequestException(PUBLIC_UNAVAILABLE_MESSAGE);
      }
      throw erro;
    }
    if (!calculo.services.every((s) => s.activeInPublicBooking) || !calculo.professional.onlineBookingActive) {
      throw new BadRequestException(PUBLIC_UNAVAILABLE_MESSAGE);
    }

    const slot = calculo.resultado.slots.find(
      (candidato) => candidato.startAt.getTime() === dados.startAt.getTime(),
    );
    if (!slot) throw this.recusaDeHorario(dados.startAt, calculo);

    const unitId = await this.resolverUnidade(tx, dados.tenantId, calculo.professional);
    const duracao = calculo.duracaoMinutos;
    const buffer = calculo.bufferMinutos;

    const appointment = await tx.save(
      tx.create(Appointment, {
        tenantId: dados.tenantId,
        unitId,
        consumerId: dados.consumerId,
        // Snapshot do que a PESSOA informou neste pedido — o cadastro do
        // cliente existente não é tocado (ver public-booking.repository.ts).
        consumerNameSnapshot: dados.nomeInformado,
        consumerWhatsappSnapshot: dados.whatsappInformado,
        professionalId: calculo.professional.id,
        startAt: dados.startAt,
        endAt: new Date(dados.startAt.getTime() + (duracao + buffer) * 60_000),
        status: AppointmentStatus.PENDING,
      }),
    );

    await this.gravarItens(tx, dados.tenantId, appointment.id, calculo.services);

    return {
      appointment,
      timezone,
      serviceName: nomeDosServicos(calculo.services.map((s) => s.name)),
      professionalName: calculo.professional.name,
    };
  }

  /**
   * Um item por serviço, na ordem do atendimento, com nome, preço e duração
   * CONGELADOS: mudar ou desativar o serviço depois não reescreve a reserva.
   * Preço nulo é "sob consulta" e continua nulo: zero seria afirmar que o
   * atendimento é gratuito. Mesma transação da reserva: nunca sobra reserva
   * sem item nem item sem reserva.
   */
  private async gravarItens(tx: EntityManager, tenantId: string, appointmentId: string, services: Service[]) {
    for (const [position, s] of services.entries()) {
      await tx.save(
        tx.create(AppointmentItem, {
          tenantId,
          appointmentId,
          serviceId: s.id,
          serviceNameSnapshot: s.name,
          priceCentsSnapshot: s.priceCents ?? undefined,
          durationMinutesSnapshot: s.durationMinutes,
          position,
        }),
      );
    }
  }

  /** Reservas `PENDING` com início no futuro, para o painel de solicitações.
   * Dono: a autorização da agenda; gerente: `SOLICITACOES_VISUALIZAR`
   * (`canViewBookingRequests`). */
  async listPending(
    userId: string,
    tenantId: string,
  ): Promise<{ appointments: AppointmentView[]; complete: boolean }> {
    const manager = this.dataSource.manager;
    const authorized = await resolveAuthorizedTenant(manager, userId, tenantId, {
      permitido: canViewBookingRequests,
      mensagemProibido: APPOINTMENTS_FORBIDDEN_MESSAGE,
      recurso: FeatureKey.AGENDA,
    });

    const encontrados = await manager.find(Appointment, {
      where: {
        tenantId: authorized.tenantId,
        status: AppointmentStatus.PENDING,
        startAt: MoreThan(this.agora()),
      },
      order: { startAt: 'ASC', id: 'ASC' },
      take: LIMITE_DE_PENDENTES,
    });

    return {
      appointments: await this.toViews(manager, authorized.tenantId, encontrados, authorized),
      complete: encontrados.length < LIMITE_DE_PENDENTES,
    };
  }

  /**
   * Por que o instante pedido não foi aceito.
   *
   * Sobrepor algo já ocupado é 409 (a agenda mudou); qualquer outro motivo é
   * 400 (o horário nunca foi válido: fora da jornada, fora da grade, no
   * passado, antes da antecedência mínima ou além do limite futuro). Os dois
   * exigem ações diferentes de quem chamou, então nunca viram a mesma
   * resposta.
   */
  private recusaDeHorario(
    startAt: Date,
    calculo: { ocupados: readonly { inicio: Date; fim: Date }[] },
  ): BadRequestException | ConflictException {
    const dentroDeOcupado = calculo.ocupados.some(
      (ocupado) => startAt >= ocupado.inicio && startAt < ocupado.fim,
    );
    return dentroDeOcupado
      ? new ConflictException(SLOT_TAKEN_MESSAGE)
      : new BadRequestException(SLOT_NOT_OFFERED_MESSAGE);
  }

  /** Cliente existente (sempre reconferido no tenant) ou cliente novo gravado
   * na MESMA transação da reserva. */
  private async resolverCliente(
    tx: EntityManager,
    tenantId: string,
    dto: CreateAppointmentDto,
  ): Promise<{ id: string; name: string; whatsapp: string }> {
    if (dto.consumer.mode === 'existing') {
      // Travado (`FOR SHARE`) até o fim da reserva; cadastro unificado
      // recusa com 409 `CLIENTE_UNIFICADO` e o principal.
      const consumer = await this.consumers.findForLink(tx, tenantId, dto.consumer.consumerId);
      // Id de cliente de outro estabelecimento é indistinguível de
      // inexistente — nunca confirma que o cadastro existe em outro lugar.
      if (!consumer) throw new NotFoundException(CONSUMER_NOT_FOUND_MESSAGE);
      // Cadastro rápido do Balcão sem telefone: o agendamento guarda o
      // telefone (snapshot obrigatório) e manda as mensagens por ele.
      if (!consumer.whatsapp) throw clienteSemTelefone();
      return { id: consumer.id, name: consumer.name, whatsapp: consumer.whatsapp };
    }

    const criado = await this.consumers.createWith(tx, tenantId, dto.consumer.data);
    return { id: criado.id, name: criado.name, whatsapp: dto.consumer.data.whatsapp };
  }

  /**
   * `appointments.unit_id` é NOT NULL, mas `professionals.unit_id` é
   * opcional: usa a unidade do profissional quando ele tem uma, senão a
   * unidade primária do estabelecimento (criada no cadastro, ver
   * auth.service.ts). Sem nenhuma das duas, recusa explicitamente — nunca
   * inventa um id para satisfazer a coluna.
   */
  private async resolverUnidade(
    tx: EntityManager,
    tenantId: string,
    professional: Professional,
  ): Promise<string> {
    if (professional.unitId) return professional.unitId;

    const primaria = await tx.findOne(Unit, { where: { tenantId, isPrimary: true } });
    if (primaria) return primaria.id;

    const qualquer = await tx.findOne(Unit, { where: { tenantId }, order: { createdAt: 'ASC' } });
    if (!qualquer) throw new BadRequestException(MISSING_UNIT_MESSAGE);
    return qualquer.id;
  }

  /**
   * Agenda de UM dia, no fuso do estabelecimento.
   *
   * O dia é decidido pelo INÍCIO do atendimento: um agendamento que começa
   * 23:00 e termina depois da meia-noite pertence ao dia em que começou. É a
   * leitura que a pessoa espera de "agenda de hoje", e evita depender de
   * meia-noite existir no fuso (ela não existe em toda virada de horário de
   * verão).
   */
  async list(
    userId: string,
    tenantId: string,
    query: ListAppointmentsDto,
  ): Promise<{
    timezone: string;
    date: string;
    appointments: AppointmentView[];
    complete: boolean;
  }> {
    const manager = this.dataSource.manager;
    const authorized = await resolveAuthorizedTenant(manager, userId, tenantId, {
      permitido: canViewAppointments,
      mensagemProibido: APPOINTMENTS_FORBIDDEN_MESSAGE,
      recurso: FeatureKey.AGENDA,
    });

    const timezone = await this.timezoneDoTenant(manager, authorized.tenantId);
    const [year, month, day] = query.date.split('-').map(Number);
    const data: DataLocal = { year, month, day };

    // Janela folgada no SQL (superconjunto do dia local, ver
    // `janelaDeCarregamento`) e recorte exato depois, comparando a data
    // local de cada início — trazer alguns registros a mais é inofensivo.
    const janela = janelaDeCarregamento(data);
    const encontrados = await manager.find(Appointment, {
      where: {
        tenantId: authorized.tenantId,
        ...(query.professionalId ? { professionalId: query.professionalId } : {}),
        startAt: LessThan(janela.fim),
        endAt: MoreThan(janela.inicio),
      },
      order: { startAt: 'ASC', id: 'ASC' },
      take: LIMITE_DO_DIA,
    });

    const doDia = encontrados.filter(
      (appointment) => dataLocalDe(appointment.startAt, timezone) === query.date,
    );

    return {
      timezone,
      date: query.date,
      appointments: await this.toViews(manager, authorized.tenantId, doDia, authorized),
      // A consulta bateu no teto: a janela é um superconjunto do dia e vem
      // ordenada por início, então o que ficou de fora são justamente as
      // ÚLTIMAS reservas do dia. `false` avisa o cliente de que a lista pode
      // estar incompleta — quem soma (a Visão geral) não deve produzir totais
      // com ela. Teto exato também conta como incompleto: não há como saber.
      complete: encontrados.length < LIMITE_DO_DIA,
    };
  }

  /**
   * Agenda por período (Calendário: mês, semana ou dia), com a mesma
   * autorização e a mesma forma de cada reserva da listagem do dia, mais a
   * data local (`localDate`) para a tela agrupar sem converter fuso no
   * navegador.
   *
   * Mesma estratégia de `list`: janela folgada no SQL (do início do primeiro
   * dia ao fim do último, com a folga de fuso) e recorte exato pela data
   * local de cada início. `complete: false` quando bateu no teto.
   */
  async listRange(
    userId: string,
    tenantId: string,
    query: AppointmentPeriodDto,
  ): Promise<{
    timezone: string;
    from: string;
    to: string;
    appointments: (AppointmentView & { localDate: string })[];
    complete: boolean;
  }> {
    const manager = this.dataSource.manager;
    const authorized = await resolveAuthorizedTenant(manager, userId, tenantId, {
      permitido: canViewAppointments,
      mensagemProibido: APPOINTMENTS_FORBIDDEN_MESSAGE,
      recurso: FeatureKey.AGENDA,
    });

    const timezone = await this.timezoneDoTenant(manager, authorized.tenantId);
    const inicio = janelaDeCarregamento(dataLocalDaString(query.from)).inicio;
    const fim = janelaDeCarregamento(dataLocalDaString(query.to)).fim;
    const encontrados = await manager.find(Appointment, {
      where: {
        tenantId: authorized.tenantId,
        ...(query.professionalId ? { professionalId: query.professionalId } : {}),
        startAt: LessThan(fim),
        endAt: MoreThan(inicio),
      },
      order: { startAt: 'ASC', id: 'ASC' },
      take: LIMITE_DO_PERIODO,
    });

    const doPeriodo = encontrados
      .map((appointment) => ({ appointment, localDate: dataLocalDe(appointment.startAt, timezone) }))
      .filter(({ localDate }) => localDate >= query.from && localDate <= query.to);
    const views = await this.toViews(
      manager,
      authorized.tenantId,
      doPeriodo.map(({ appointment }) => appointment),
      authorized,
    );

    return {
      timezone,
      from: query.from,
      to: query.to,
      appointments: views.map((view, indice) => ({ ...view, localDate: doPeriodo[indice].localDate })),
      complete: encontrados.length < LIMITE_DO_PERIODO,
    };
  }

  /**
   * Cancela a reserva (Lote 6D.6).
   *
   * NÃO chama o motor de disponibilidade, de propósito: cancelar precisa
   * funcionar mesmo que o serviço ou o profissional tenha sido desativado
   * depois da reserva, e `calcular` recusaria os dois casos com 400. Cancelar
   * não escolhe nada — só muda o estado de uma linha que já existe.
   *
   * TELA DESATUALIZADA: `expectedStartAt` é o instante que a confirmação
   * mostrava. Ele é comparado DEPOIS de travar e reler a linha, então uma
   * remarcação confirmada por outra sessão antes deste lock é sempre vista:
   * divergiu, 409 sem gravar nada. Cobre só o horário de início, não os
   * demais campos da reserva.
   *
   * IDEMPOTENTE: repetir o cancelamento de uma reserva já cancelada devolve o
   * estado dela e NÃO grava uma segunda transição. Sem isso, um duplo clique
   * ou um reenvio depois de falha de rede encheria o histórico de linhas
   * `CANCELED -> CANCELED`.
   *
   * O horário só fica livre depois do COMMIT: a constraint
   * `appointments_no_overlap_excl` ignora `CANCELED`, mas até a transação
   * confirmar nenhuma outra sessão vê o novo estado — então não existe
   * intervalo em que duas reservas se considerem donas do mesmo horário.
   */
  async cancel(
    userId: string,
    tenantId: string,
    appointmentId: string,
    dto: CancelAppointmentDto,
  ): Promise<AppointmentView> {
    // Recusar uma solicitação é cancelar uma reserva ainda `PENDING`: o
    // gerente com `SOLICITACOES_TRATAR` (sem o cancelamento geral) só passa
    // daqui para isso, conferido abaixo com a reserva travada.
    const authorized = await resolveAuthorizedTenant(this.dataSource.manager, userId, tenantId, {
      permitido: (subject, overrides) => canCancelAppointments(subject, overrides) || canHandleBookingRequests(subject, overrides),
      mensagemProibido: APPOINTMENT_CANCEL_FORBIDDEN_MESSAGE,
      recurso: FeatureKey.AGENDA,
    });
    const soSolicitacao = !canCancelAppointments(authorized.subject, authorized.overrides);

    const esperado = new Date(dto.expectedStartAt);

    const salvo = await this.dataSource.transaction(async (tx) => {
      const appointment = await this.travarReserva(tx, authorized.tenantId, appointmentId);

      // Mesmo controle otimista da remarcação, ANTES do retorno idempotente:
      // uma reserva movida e depois cancelada também não pode ser confirmada
      // como "cancelada" para a tela que mostrava o horário antigo.
      if (appointment.startAt.getTime() !== esperado.getTime()) {
        throw new ConflictException(CANCEL_STALE_MESSAGE);
      }

      // Já cancelada: devolve o estado, sem gravar nada.
      if (appointment.status === AppointmentStatus.CANCELED) return appointment;

      if (soSolicitacao && appointment.status !== AppointmentStatus.PENDING) {
        throw new ForbiddenException(APPOINTMENT_CANCEL_FORBIDDEN_MESSAGE);
      }

      this.exigirEstadoAlteravel(appointment, CANCEL_NOT_ALLOWED_MESSAGE);

      const anterior = appointment.status;
      await tx.update(
        Appointment,
        // Sempre pelas DUAS chaves: id sozinho poderia casar com a linha de
        // outro estabelecimento se o id viesse errado.
        { id: appointment.id, tenantId: authorized.tenantId },
        { status: AppointmentStatus.CANCELED },
      );

      // Transição gravada na MESMA transação da mudança de estado: um
      // cancelamento sem histórico (ou um histórico sem cancelamento) nunca
      // pode ficar visível.
      await tx.save(
        tx.create(AppointmentStatusChange, {
          tenantId: authorized.tenantId,
          appointmentId: appointment.id,
          fromStatus: anterior,
          toStatus: AppointmentStatus.CANCELED,
          // `changedBy` é `varchar` livre (ainda não é FK de `users`, ver
          // appointment-status-change.entity.ts) — grava o id do usuário
          // autenticado, que é o dado real disponível hoje.
          changedBy: userId,
        }),
      );

      // Nada pendente sai mais para uma reserva cancelada.
      await this.notificacoes.aoEncerrar(
        tx,
        { tenantId: authorized.tenantId, appointmentId: appointment.id },
        'RESERVA_CANCELADA',
        this.agora(),
      );

      // `appointment_items` e qualquer outro registro filho ficam intactos:
      // nada é apagado, o histórico da reserva continua legível.
      //
      // A entidade em memória acompanha o que acabou de ser gravado (em vez de
      // uma segunda leitura só para montar a resposta).
      appointment.status = AppointmentStatus.CANCELED;
      return appointment;
    });

    const [view] = await this.toViews(this.dataSource.manager, authorized.tenantId, [salvo], authorized);
    return view;
  }

  /**
   * Confirmar, iniciar, concluir ou registrar falta (Lote 6D.7).
   *
   * Mesma disciplina do cancelamento: trava e relê a reserva, confere o
   * `expectedStartAt` que a tela mostrava (409 se divergir), e grava o novo
   * status e a transição na MESMA transação. As regras de cada ação estão em
   * appointment-status-transitions.ts.
   *
   * Muda SÓ o status. `start_at`, `end_at`, preço, duração, buffer e
   * snapshots ficam intactos — e por isso não passa pelo motor de
   * disponibilidade: nenhuma ocupação muda (NO_SHOW e COMPLETED continuam
   * ocupando, como IN_PROGRESS e CONFIRMED já ocupavam).
   *
   * REPETIÇÃO: se o estado atual já é o destino da ação (duplo clique, reenvio
   * depois de falha de rede), devolve o estado sem gravar nada.
   *
   * HISTÓRICO: grava SÓ a transição realizada (`PENDING -> IN_PROGRESS` ao
   * iniciar de PENDING; `CONFIRMED -> COMPLETED` ao concluir direto de
   * CONFIRMED). `occurred_at` é o momento em que a ação foi REGISTRADA no
   * sistema, não prova do momento real do atendimento.
   */
  async changeStatus(
    userId: string,
    tenantId: string,
    appointmentId: string,
    acao: AcaoDeStatus,
    dto: AppointmentStatusActionDto,
  ): Promise<AppointmentView> {
    // Confirmar é a única ação que trata uma solicitação: o gerente com
    // `SOLICITACOES_TRATAR` (sem o andamento geral) confirma; iniciar,
    // concluir e marcar falta continuam exigindo o andamento. Confirmar só
    // sai de `PENDING` (appointment-status-transitions.ts).
    const authorized = await resolveAuthorizedTenant(this.dataSource.manager, userId, tenantId, {
      permitido: (role, overrides) =>
        canManageAppointmentStatus(role, overrides) || (acao === 'confirm' && canHandleBookingRequests(role, overrides)),
      mensagemProibido: APPOINTMENT_STATUS_FORBIDDEN_MESSAGE,
      recurso: FeatureKey.AGENDA,
    });

    const salvo = await this.applyStatusChange(authorized.tenantId, appointmentId, acao, dto, userId);
    const [view] = await this.toViews(this.dataSource.manager, authorized.tenantId, [salvo], authorized);
    return view;
  }

  /**
   * O núcleo de `changeStatus`, sem a autorização: quem chama já provou o
   * acesso ao estabelecimento. `professionalId` restringe a reserva à agenda
   * desse profissional (agenda do funcionário, ver team/my-agenda.service.ts):
   * reserva de outro profissional é indistinguível de inexistente.
   */
  async applyStatusChange(
    tenantId: string,
    appointmentId: string,
    acao: AcaoDeStatus,
    dto: AppointmentStatusActionDto,
    userId: string,
    professionalId?: string,
  ): Promise<Appointment> {
    const authorized = { tenantId };
    const esperado = new Date(dto.expectedStartAt);
    const destino = DESTINO_DA_ACAO[acao];

    return this.dataSource.transaction(async (tx) => {
      const appointment = await this.travarReserva(tx, authorized.tenantId, appointmentId, professionalId);

      // Mesmo controle otimista do cancelamento, antes de tudo: a tela que
      // mostrava outro horário não age sobre a reserva movida.
      if (appointment.startAt.getTime() !== esperado.getTime()) {
        throw new ConflictException(STATUS_STALE_MESSAGE);
      }

      // Já está no destino: devolve o estado, sem gravar nada.
      if (appointment.status === destino) return appointment;

      if (!transicaoPermitida(acao, appointment.status, appointment.startAt, this.agora())) {
        throw new BadRequestException(mensagemDeRecusa(acao));
      }

      const anterior = appointment.status;
      await tx.update(
        Appointment,
        { id: appointment.id, tenantId: authorized.tenantId },
        { status: destino },
      );
      await tx.save(
        tx.create(AppointmentStatusChange, {
          tenantId: authorized.tenantId,
          appointmentId: appointment.id,
          fromStatus: anterior,
          toStatus: destino,
          changedBy: userId,
        }),
      );

      // Comissão apurada na conclusão, na MESMA transação (fotografia do
      // preço de cada item e da regra que vale agora; ver
      // commissions/commission-accrual.ts). Repetir a conclusão já saiu acima.
      if (destino === AppointmentStatus.COMPLETED) {
        await apurarNaConclusao(
          tx,
          {
            tenantId: authorized.tenantId,
            id: appointment.id,
            professionalId: appointment.professionalId,
            startAt: appointment.startAt,
          },
          this.agora(),
        );
      }

      // Confirmar programa a confirmação e os lembretes; iniciar, concluir e
      // registrar falta invalidam o que ainda não saiu. Repetir a mesma ação
      // já saiu acima (estado atual === destino), sem programar nada de novo.
      const alvo = { tenantId: authorized.tenantId, appointmentId: appointment.id };
      if (destino === AppointmentStatus.CONFIRMED) {
        const timezone = await this.timezoneDoTenant(tx, authorized.tenantId);
        await this.notificacoes.aoConfirmar(
          tx,
          { ...alvo, inicio: appointment.startAt, timezone },
          this.agora(),
        );
      } else {
        await this.notificacoes.aoEncerrar(tx, alvo, `RESERVA_${destino}`, this.agora());
      }

      appointment.status = destino;
      return appointment;
    });
  }

  /**
   * Remarca SÓ o horário da mesma reserva (Lote 6D.6).
   *
   * O que é PRESERVADO: o id, o cliente (e os snapshots dele), a unidade, o
   * profissional, o serviço, o status e — o mais fácil de errar — o preço, a
   * duração e o buffer CONGELADOS. A nova ocupação tem exatamente a mesma
   * largura da antiga (`end_at - start_at`), calculada da própria linha e
   * nunca relida do catálogo: um serviço que hoje dura 90 min não estica uma
   * reserva de 60 min feita ontem.
   *
   * A reserva é ATUALIZADA. Nunca é cancelada para criar outra: isso trocaria
   * o id, duplicaria o histórico e perderia a ligação com `appointment_items`.
   *
   * A validação reusa `AvailabilityService.calcular` — a mesma função do GET e
   * da criação —, com dois parâmetros internos: ignorar a ocupação DESTA
   * reserva e usar a ocupação congelada dela. Não existe segunda cópia das
   * regras de jornada, fuso, grade ou política.
   */
  async reschedule(
    userId: string,
    tenantId: string,
    appointmentId: string,
    dto: RescheduleAppointmentDto,
  ): Promise<AppointmentView> {
    const authorized = await resolveAuthorizedTenant(this.dataSource.manager, userId, tenantId, {
      permitido: canRescheduleAppointments,
      mensagemProibido: APPOINTMENT_RESCHEDULE_FORBIDDEN_MESSAGE,
      recurso: FeatureKey.AGENDA,
    });

    const novoInicio = new Date(dto.startAt);
    const esperado = new Date(dto.expectedStartAt);

    try {
      const salvo = await this.dataSource.transaction(async (tx) => {
        const appointment = await this.travarReserva(tx, authorized.tenantId, appointmentId);

        // Cancelada nunca é remarcada: reviver uma reserva cancelada é uma
        // decisão de negócio (e outra operação), não um efeito de mover a hora.
        if (appointment.status === AppointmentStatus.CANCELED) {
          throw new BadRequestException(RESCHEDULE_CANCELED_MESSAGE);
        }
        this.exigirEstadoAlteravel(appointment, RESCHEDULE_NOT_ALLOWED_MESSAGE);

        // Concorrência otimista com uma coluna REAL: se a reserva já foi
        // movida depois de a tela carregar, o instante gravado não bate com o
        // que a pessoa estava vendo.
        if (appointment.startAt.getTime() !== esperado.getTime()) {
          throw new ConflictException(RESCHEDULE_STALE_MESSAGE);
        }

        const congelada = await this.ocupacaoCongelada(tx, authorized.tenantId, appointment);

        // Remarcar para o instante em que a reserva JÁ está é uma operação sem
        // alteração: nada é gravado e nenhuma transição é criada. Sai antes da
        // revalidação de propósito — a reserva já ocupa esse horário
        // legitimamente, e recusá-la porque a jornada mudou depois faria a
        // tela acusar conflito de uma reserva com ela mesma.
        if (appointment.startAt.getTime() === novoInicio.getTime()) return appointment;

        const timezone = await this.timezoneDoTenant(tx, authorized.tenantId);
        const date = dataLocalDe(novoInicio, timezone);

        const calculo = await this.availability.calcular(
          tx,
          authorized.tenantId,
          appointment.professionalId,
          congelada.serviceIds,
          date,
          {
            travar: true,
            ignorarAgendamentoId: appointment.id,
            ocupacaoCongelada: {
              duracaoMinutos: congelada.duracaoMinutos,
              bufferMinutos: congelada.bufferMinutos,
            },
          },
        );

        const slot = calculo.resultado.slots.find(
          (candidato) => candidato.startAt.getTime() === novoInicio.getTime(),
        );
        if (!slot) throw this.recusaDeHorario(novoInicio, calculo);

        const novoFim = new Date(novoInicio.getTime() + congelada.ocupacaoMinutos * 60_000);
        await tx.update(
          Appointment,
          { id: appointment.id, tenantId: authorized.tenantId },
          { startAt: novoInicio, endAt: novoFim },
        );

        // NENHUMA transição de status é gravada: o status não mudou. Ver a
        // limitação registrada em appointment-status-change.entity.ts — aquela
        // tabela é um histórico de STATUS (`from_status`/`to_status`), e não
        // tem coluna para horário antigo/novo. Inventar uma transição
        // `CONFIRMED -> CONFIRMED` para "registrar algo" produziria histórico
        // falso.
        // Lembretes do horário antigo saem; os do novo são recalculados a
        // partir de agora (ver notification-scheduler.ts, `aoRemarcar`).
        await this.notificacoes.aoRemarcar(
          tx,
          {
            tenantId: authorized.tenantId,
            appointmentId: appointment.id,
            inicio: novoInicio,
            timezone,
          },
          appointment.status === AppointmentStatus.CONFIRMED,
          this.agora(),
        );

        appointment.startAt = novoInicio;
        appointment.endAt = novoFim;
        return appointment;
      });

      const [view] = await this.toViews(this.dataSource.manager, authorized.tenantId, [salvo], authorized);
      return view;
    } catch (error) {
      // Mesmo tratamento da criação: SÓ a constraint de sobreposição vira 409.
      // Qualquer outra falha sobe como está — e como tudo acima corre numa
      // transação, o horário ORIGINAL da reserva fica intacto.
      if (isExclusionViolation(error, OVERLAP_CONSTRAINT)) {
        throw new ConflictException(SLOT_TAKEN_MESSAGE);
      }
      throw error;
    }
  }

  /**
   * Horários oferecidos para remarcar ESTA reserva, num dia.
   *
   * O profissional e o serviço vêm da própria reserva, nunca da query: assim
   * não existe como pedir a grade de uma combinação que não é a dela. A
   * ocupação da própria reserva é ignorada e a ocupação congelada é
   * respeitada, para a lista ser exatamente a que o POST vai aceitar.
   */
  async rescheduleOptions(
    userId: string,
    tenantId: string,
    appointmentId: string,
    query: RescheduleOptionsDto,
  ): Promise<RescheduleOptionsView> {
    const manager = this.dataSource.manager;
    const authorized = await resolveAuthorizedTenant(manager, userId, tenantId, {
      permitido: canRescheduleAppointments,
      mensagemProibido: APPOINTMENT_RESCHEDULE_FORBIDDEN_MESSAGE,
      recurso: FeatureKey.AGENDA,
    });

    const appointment = await manager.findOne(Appointment, {
      where: { id: appointmentId, tenantId: authorized.tenantId },
    });
    if (!appointment) throw new NotFoundException(APPOINTMENT_NOT_FOUND_MESSAGE);

    const congelada = await this.ocupacaoCongelada(manager, authorized.tenantId, appointment);

    const calculo = await this.availability.calcular(
      manager,
      authorized.tenantId,
      appointment.professionalId,
      congelada.serviceIds,
      query.date,
      {
        ignorarAgendamentoId: appointment.id,
        ocupacaoCongelada: {
          duracaoMinutos: congelada.duracaoMinutos,
          bufferMinutos: congelada.bufferMinutos,
        },
      },
    );

    return {
      appointmentId: appointment.id,
      date: query.date,
      timezone: calculo.timezone,
      /** Duração CONGELADA — nunca a do catálogo atual. */
      durationMinutes: congelada.duracaoMinutos,
      slots: calculo.resultado.slots.map((slot) => ({
        startAt: slot.startAt.toISOString(),
        endAt: slot.endAt.toISOString(),
        localStart: slot.localStart,
        localEnd: slot.localEnd,
        offsetMinutes: slot.offsetMinutes,
        offsetLabel: slot.offsetLabel,
      })),
      emptyReason: calculo.resultado.motivo,
    };
  }

  /**
   * Trava a linha da reserva (`FOR UPDATE`) pelas DUAS chaves.
   *
   * ORDEM DE LOCKS (Lote 6D.6): a reserva é travada ANTES de qualquer lock de
   * serviço/profissional/vínculo que `calcular({ travar: true })` pegue
   * depois. Nenhum caminho existente trava linha de `appointments` (a criação
   * só INSERE), então começar por ela não inverte nenhum par já usado; e
   * cancelar e remarcar usam a MESMA ordem, então não podem travar em sentidos
   * opostos entre si. Duas ações simultâneas sobre a mesma reserva
   * serializam aqui: a segunda só prossegue depois do commit da primeira, e
   * então já lê o estado novo.
   */
  private async travarReserva(
    tx: EntityManager,
    tenantId: string,
    appointmentId: string,
    professionalId?: string,
  ): Promise<Appointment> {
    const appointment = await tx.findOne(Appointment, {
      where: { id: appointmentId, tenantId, ...(professionalId ? { professionalId } : {}) },
      lock: { mode: 'pessimistic_write' },
    });
    // Id de outro estabelecimento é indistinguível de inexistente.
    if (!appointment) throw new NotFoundException(APPOINTMENT_NOT_FOUND_MESSAGE);
    return appointment;
  }

  /**
   * Estados e janela em que cancelar/remarcar fazem sentido: `PENDING` e
   * `CONFIRMED` que ainda não começaram.
   *
   * `IN_PROGRESS`, `COMPLETED` e `NO_SHOW` descrevem algo que já aconteceu —
   * mexer nisso é decisão de negócio de outro lote, não efeito colateral
   * destas ações. Início no passado também não: reescrever a agenda de um
   * atendimento que já deveria ter ocorrido apagaria o registro do que houve.
   */
  private exigirEstadoAlteravel(appointment: Appointment, mensagem: string): void {
    if (!STATUS_ALTERAVEIS.includes(appointment.status)) {
      throw new BadRequestException(mensagem);
    }
    if (appointment.startAt.getTime() <= this.agora().getTime()) {
      throw new BadRequestException(mensagem);
    }
  }

  /**
   * Ocupação CONGELADA da reserva, lida da própria linha e do item.
   *
   * `ocupacaoMinutos` vem de `end_at - start_at` (duração + buffer no momento
   * da reserva) e é o que define a largura da nova janela. A duração vem do
   * snapshot do item; o buffer é a diferença entre os dois — não existe coluna
   * de buffer congelado (ver availability-rules.ts, item 2), e derivá-lo assim
   * é exato, sem consultar o catálogo.
   */
  private async ocupacaoCongelada(
    manager: EntityManager,
    tenantId: string,
    appointment: Appointment,
  ): Promise<{
    serviceIds: string[];
    duracaoMinutos: number;
    bufferMinutos: number;
    ocupacaoMinutos: number;
  }> {
    const itens = await manager.find(AppointmentItem, {
      where: { tenantId, appointmentId: appointment.id },
      order: { position: 'ASC', id: 'ASC' },
    });
    if (itens.length === 0) throw new NotFoundException(APPOINTMENT_NOT_FOUND_MESSAGE);

    const ocupacaoMinutos = Math.round(
      (appointment.endAt.getTime() - appointment.startAt.getTime()) / 60_000,
    );
    // A soma das durações congeladas nunca pode passar da ocupação gravada;
    // se passar, a ocupação manda (é ela que a constraint aplica) e o buffer
    // é zero. Com um item só, é exatamente a regra de antes.
    const soma = itens.reduce((total, item) => total + item.durationMinutesSnapshot, 0);
    const duracaoMinutos = Math.min(soma, ocupacaoMinutos);
    return {
      serviceIds: itens.map((item) => item.serviceId),
      duracaoMinutos,
      bufferMinutos: ocupacaoMinutos - duracaoMinutos,
      ocupacaoMinutos,
    };
  }

  /** Detalhe de uma reserva — é o que permite conferir um agendamento pelo
   * id devolvido na criação. */
  async get(userId: string, tenantId: string, appointmentId: string): Promise<AppointmentView> {
    const manager = this.dataSource.manager;
    const authorized = await resolveAuthorizedTenant(manager, userId, tenantId, {
      permitido: canViewAppointments,
      mensagemProibido: APPOINTMENTS_FORBIDDEN_MESSAGE,
      recurso: FeatureKey.AGENDA,
    });

    const appointment = await manager.findOne(Appointment, {
      where: { id: appointmentId, tenantId: authorized.tenantId },
    });
    if (!appointment) throw new NotFoundException(APPOINTMENT_NOT_FOUND_MESSAGE);

    const [view] = await this.toViews(manager, authorized.tenantId, [appointment], authorized);
    return view;
  }

  private async timezoneDoTenant(manager: EntityManager, tenantId: string): Promise<string> {
    const tenant = await manager.findOne(Tenant, { where: { id: tenantId } });
    // Inalcançável na prática: a autorização já provou o tenant. Nunca
    // devolver um fuso "padrão" inventado no lugar do real.
    if (!tenant) throw new NotFoundException(APPOINTMENT_NOT_FOUND_MESSAGE);
    return tenant.timezone;
  }

  /**
   * Monta as views com os nomes atuais de profissional e serviço, e os
   * SNAPSHOTS do cliente, da duração e do preço. A distinção é proposital:
   * nome de profissional/serviço é rótulo de tela, enquanto duração, preço e
   * dados do cliente são o que valia no momento da reserva.
   *
   * Uma consulta por tabela (nunca uma por agendamento) — carregar item,
   * profissional e serviço dentro do laço viraria N+1 numa agenda cheia.
   */
  private async toViews(
    manager: EntityManager,
    tenantId: string,
    appointments: Appointment[],
    quem?: AuthorizedTenant,
  ): Promise<AppointmentView[]> {
    const views = await this.montarViews(manager, tenantId, appointments);
    return quem ? views.map((view) => recortarParaQuemPediu(view, quem)) : views;
  }

  private async montarViews(
    manager: EntityManager,
    tenantId: string,
    appointments: Appointment[],
  ): Promise<AppointmentView[]> {
    if (appointments.length === 0) return [];

    const timezone = await this.timezoneDoTenant(manager, tenantId);
    const ids = appointments.map((appointment) => appointment.id);

    const items = await manager.find(AppointmentItem, {
      where: { tenantId, appointmentId: In(ids) },
      order: { position: 'ASC', id: 'ASC' },
    });
    const itensPorAgendamento = new Map<string, AppointmentItem[]>();
    for (const item of items) {
      const lista = itensPorAgendamento.get(item.appointmentId) ?? [];
      lista.push(item);
      itensPorAgendamento.set(item.appointmentId, lista);
    }

    const professionals = await manager.find(Professional, {
      where: { tenantId, id: In(appointments.map((a) => a.professionalId)) },
    });
    const nomeDoProfissional = new Map(professionals.map((p) => [p.id, p.name]));

    const serviceIds = [...new Set(items.map((item) => item.serviceId))];
    const services =
      serviceIds.length > 0
        ? await manager.find(Service, { where: { tenantId, id: In(serviceIds) } })
        : [];
    const nomeDoServico = new Map(services.map((s) => [s.id, s.name]));

    return appointments.map((appointment) => {
      const itens = itensPorAgendamento.get(appointment.id) ?? [];
      const servicos: AppointmentServiceItemView[] = itens.map((item) => ({
        id: item.serviceId,
        name: item.serviceNameSnapshot ?? nomeDoServico.get(item.serviceId) ?? '',
        priceCents: item.priceCentsSnapshot ?? null,
        durationMinutes: item.durationMinutesSnapshot,
      }));
      const duracao = servicos.reduce((total, s) => total + s.durationMinutes, 0);
      const serviceEndAt = new Date(appointment.startAt.getTime() + duracao * 60_000);

      return {
        id: appointment.id,
        startAt: appointment.startAt.toISOString(),
        serviceEndAt: serviceEndAt.toISOString(),
        occupancyEndAt: appointment.endAt.toISOString(),
        localStart: horaLocalDe(appointment.startAt, timezone),
        localServiceEnd: horaLocalDe(serviceEndAt, timezone),
        timezone,
        status: appointment.status,
        durationMinutes: duracao,
        priceCents: precoTotal(servicos),
        notes: appointment.notes ?? null,
        professional: {
          id: appointment.professionalId,
          name: nomeDoProfissional.get(appointment.professionalId) ?? '',
        },
        service: {
          id: servicos[0]?.id ?? '',
          name: nomeDosServicos(servicos.map((s) => s.name)),
        },
        services: servicos,
        consumer: {
          id: appointment.consumerId,
          name: appointment.consumerNameSnapshot,
          whatsapp: appointment.consumerWhatsappSnapshot,
        },
        unitId: appointment.unitId,
        createdAt: appointment.createdAt.toISOString(),
      };
    });
  }
}

/**
 * O que a resposta mostra para quem pediu. O dono vê tudo, como sempre. Quem
 * tem recorte (`trimsResponseFields`: o GERENTE no LEGADO, qualquer papel
 * que não seja o dono no INDIVIDUAL) vê o telefone e as observações do cliente só com a consulta de
 * clientes (`CONSUMIDORES_VISUALIZAR`), e o preço só com a consulta de
 * recebimentos (`RECEBIMENTOS_VISUALIZAR`): ter a agenda ou as solicitações
 * não entrega contato nem dinheiro por tabela.
 */
export function recortarParaQuemPediu(view: AppointmentView, quem: Pick<AuthorizedTenant, 'subject' | 'overrides'>): AppointmentView {
  if (!trimsResponseFields(quem.subject)) return view;
  const overrides = quem.overrides ?? [];
  const contato = canSeeAppointmentContact(quem.subject, overrides);
  const dinheiro = canSeeAppointmentPrices(quem.subject, overrides);
  if (contato && dinheiro) return view;
  const hidden: ('price' | 'contact')[] = [];
  if (!dinheiro) hidden.push('price');
  if (!contato) hidden.push('contact');
  return {
    ...view,
    hidden,
    priceCents: dinheiro ? view.priceCents : null,
    services: dinheiro ? view.services : view.services.map((s) => ({ ...s, priceCents: null })),
    notes: contato ? view.notes : null,
    consumer: { ...view.consumer, whatsapp: contato ? view.consumer.whatsapp : null },
  };
}

/** Rótulo de uma reserva: "Corte" ou "Corte + Barba". */
export function nomeDosServicos(nomes: readonly string[]): string {
  return nomes.filter((nome) => nome !== '').join(' + ');
}

/** Soma dos preços congelados. Um item sob consulta (preço nulo) deixa o
 * total sob consulta: somar só os outros mostraria um valor menor que o
 * real. */
export function precoTotal(servicos: readonly { priceCents: number | null }[]): number | null {
  if (servicos.length === 0 || servicos.some((s) => s.priceCents === null)) return null;
  return servicos.reduce((total, s) => total + (s.priceCents ?? 0), 0);
}

/** Reexportado para os testes conferirem que a listagem e o motor de
 * disponibilidade concordam sobre quais estados ocupam a agenda. */
export { STATUS_QUE_OCUPAM };
