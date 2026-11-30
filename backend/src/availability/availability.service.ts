// Consulta autenticada de disponibilidade (Lote 6D.4).
//
// ESCOPO: só LEITURA. Nada aqui cria, altera ou cancela agendamento, e a
// resposta é uma fotografia — consultar NÃO reserva. Entre esta consulta e
// uma gravação futura outro agendamento pode ocupar o mesmo horário; quem
// garante exclusividade é a constraint `appointments_no_overlap_excl` no
// momento da gravação, que não existe neste lote.
//
// SEPARAÇÃO: este arquivo só CARREGA os dados reais e traduz erro de domínio
// em erro HTTP. Toda a regra de cálculo está em `availability-rules.ts`
// (pura, com relógio injetado) e toda a conversão de fuso em `time-zone.ts`.
//
// ISOLAMENTO: o `tenantId` vem sempre de `resolveAuthorizedTenant`, nunca do
// caminho sem prova. Profissional, serviço, vínculo, jornada, agendamentos e
// bloqueios são TODOS buscados com `tenantId` no `where` — um id de outro
// estabelecimento simplesmente não é encontrado.
//
// PRIVACIDADE: os agendamentos entram no cálculo apenas como janelas
// `[start_at, end_at)`. Nome, contato, snapshot de consumidor e observações
// nunca são lidos para a resposta nem devolvidos.
//
// UNIDADE: `professionals.unit_id` é opcional e `professional_schedules` não
// tem unidade; a ocupação de uma pessoa vale em qualquer unidade em que ela
// atenda, então filtrar por unidade aqui esconderia conflito real. O fuso
// aplicado é `tenants.timezone`, o MESMO em que a jornada semanal foi
// definida no Lote 6D.3 — usar `units.timezone` reinterpretaria horas já
// gravadas.
import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { DataSource, In, LessThan, MoreThan } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { resolveAuthorizedTenant, type AuthorizedTenant } from '../common/tenant-authorization.js';
import { Appointment } from '../entities/appointment.entity.js';
import { AppointmentStatus } from '../entities/enums/appointment-status.enum.js';
import { BookingPolicy } from '../entities/booking-policy.entity.js';
import { Professional } from '../entities/professional.entity.js';
import { ProfessionalSchedule } from '../entities/professional-schedule.entity.js';
import { ProfessionalService } from '../entities/professional-service.entity.js';
import { Service } from '../entities/service.entity.js';
import { Tenant } from '../entities/tenant.entity.js';
import { TimeBlock } from '../entities/time-block.entity.js';
import { paraIntervalos } from '../professionals/working-hours.js';
import { AVAILABILITY_FORBIDDEN_MESSAGE, canSeeAvailabilityPrices, canViewAvailability } from './availability-access.js';
import {
  calcularHorariosDisponiveis,
  diaDaSemanaDe,
  PASSO_PADRAO_MINUTOS,
  type JanelaOcupada,
  type MotivoSemHorario,
  type ResultadoDeCalculo,
} from './availability-rules.js';
import type { AvailabilityQueryDto } from './availability.dto.js';
import { servicosDaEscolha } from '../appointments/service-selection.js';
import { ErroDeFuso, janelaDeCarregamento, type DataLocal } from './time-zone.js';
import { FeatureKey } from '../entities/enums/feature-key.enum.js';

const PROFESSIONAL_NOT_FOUND_MESSAGE = 'Profissional não encontrado.';
const SERVICE_NOT_FOUND_MESSAGE = 'Serviço não encontrado.';
const INACTIVE_PROFESSIONAL_MESSAGE = 'Este profissional está desativado.';
const INACTIVE_SERVICE_MESSAGE = 'Este serviço está desativado.';
const MISSING_LINK_MESSAGE = 'Este profissional não realiza o serviço selecionado.';
const MISSING_LINK_ALL_MESSAGE = 'Este profissional não realiza todos os serviços selecionados.';
const DUPLICATED_SERVICE_MESSAGE = 'O mesmo serviço foi escolhido mais de uma vez.';
const INVALID_DURATION_MESSAGE =
  'O serviço não tem duração válida cadastrada — corrija a duração antes de consultar.';
const TENANT_TIMEZONE_MESSAGE =
  'O fuso horário do estabelecimento está inválido — corrija-o antes de consultar.';

/**
 * Estados que OCUPAM a agenda. Só `CANCELED` libera — decisão de negócio do
 * Lote 6D.5.1 (correção da divergência apontada no Lote 6D.5): `NO_SHOW` é
 * falta já ocorrida, não desistência, então o horário permanece ocupado.
 * Mesma regra que a constraint anti-sobreposição do banco já aplicava
 * (`WHERE status <> 'CANCELED'`, ver appointment.entity.ts e
 * appointment-status.enum.ts) — este é o lado da aplicação alinhando ao
 * banco, não o contrário.
 */
export const STATUS_QUE_OCUPAM: readonly AppointmentStatus[] = [
  AppointmentStatus.PENDING,
  AppointmentStatus.CONFIRMED,
  AppointmentStatus.IN_PROGRESS,
  AppointmentStatus.COMPLETED,
  AppointmentStatus.NO_SHOW,
];

export interface HorarioDisponivelView {
  /** Instante inequívoco (ISO 8601 em UTC). */
  startAt: string;
  endAt: string;
  /** Hora de relógio no fuso do estabelecimento. */
  localStart: string;
  localEnd: string;
  /** Distingue dois horários com a MESMA hora local no dia em que o relógio
   * volta — sem isto a lista teria entradas indistinguíveis. */
  offsetMinutes: number;
  offsetLabel: string;
}

/** Saída de `AvailabilityService.calcular` — os horários JÁ calculados mais
 * as linhas reais que os produziram. A criação de agendamento precisa das
 * linhas (duração, buffer e preço do serviço, unidade do profissional) e
 * nunca deve relê-las por conta própria: seriam outras leituras, fora dos
 * locks, podendo divergir do que foi validado. */
export interface DisponibilidadeCalculada {
  professional: Professional;
  /** O PRIMEIRO serviço escolhido (compatibilidade com quem só usa um). */
  service: Service;
  /** Todos os serviços escolhidos, na ordem do atendimento. */
  services: Service[];
  /** Soma das durações dos serviços (ou a congelada, na remarcação). */
  duracaoMinutos: number;
  /** Maior buffer entre os serviços (ou o congelado, na remarcação). */
  bufferMinutos: number;
  timezone: string;
  data: DataLocal;
  policy: BookingPolicy | null;
  resultado: ResultadoDeCalculo;
  /** As janelas já ocupadas que entraram no cálculo. A criação de
   * agendamento usa isto para distinguir "o horário foi tomado" (409) de "o
   * horário nunca foi válido" (400) — sem elas, os dois casos virariam a
   * mesma resposta genérica. */
  ocupados: readonly JanelaOcupada[];
}

/**
 * Opções INTERNAS de `calcular` (Lote 6D.6). Nenhuma delas é exposta em rota:
 * quem as usa é a remarcação, depois de já ter autorizado a reserva.
 */
export interface OpcoesDeCalculo {
  /** `FOR SHARE` em serviço, profissional e vínculo — só faz sentido dentro
   * de uma transação que vai gravar. */
  travar?: boolean;
  /**
   * Remarcação: ignora a ocupação de UM agendamento — o que está sendo
   * movido. Sem isto, a própria reserva bloquearia o horário dela, e remarcar
   * para o mesmo instante (ou para um horário encostado) seria recusado.
   *
   * É um id ÚNICO de propósito, nunca uma lista: uma lista de "ignore estes"
   * vinda de fora viraria uma forma de mandar o motor esconder ocupação
   * alheia. Além disso a exclusão acontece DENTRO da consulta já filtrada por
   * `tenantId` e `professionalId`, então um id de outro estabelecimento
   * simplesmente não casa com nada — não esconde nada nem confirma que
   * existe.
   */
  ignorarAgendamentoId?: string;
  /**
   * Remarcação: usa a ocupação CONGELADA na reserva em vez da duração e do
   * buffer atuais do catálogo. É o que garante que mudar
   * `services.duration_minutes` ou `buffer_after_minutes` depois da reserva
   * não reescreva o quanto ela ocupa na agenda.
   *
   * A elegibilidade (serviço ativo, profissional ativo, vínculo, jornada,
   * políticas) continua sendo conferida com as linhas ATUAIS — é a ocupação
   * que é histórica, não o direito de atender.
   */
  ocupacaoCongelada?: { duracaoMinutos: number; bufferMinutos: number };
}

export interface AvailabilityView {
  professionalId: string;
  /** O primeiro serviço escolhido (compatibilidade). */
  serviceId: string;
  /** Todos os serviços escolhidos, na ordem do atendimento. */
  serviceIds: string[];
  /** Os serviços como seriam congelados agora, para o resumo antes de
   * confirmar. O preço segue a regra da agenda: gerente sem a consulta de
   * recebimentos recebe `null` e `priceHidden: true`. A reserva recalcula
   * tudo no servidor ao gravar. */
  services: { id: string; name: string; durationMinutes: number; priceCents: number | null }[];
  /** Soma dos preços; `null` se algum é sob consulta ou se o preço está
   * escondido. */
  totalPriceCents: number | null;
  priceHidden: boolean;
  /** Data de calendário consultada, no fuso abaixo. */
  date: string;
  timezone: string;
  durationMinutes: number;
  bufferAfterMinutes: number;
  slotStepMinutes: number;
  /** Regras comerciais efetivamente aplicadas. `null` quando o
   * estabelecimento não tem `booking_policies` gravada — e então nenhuma
   * antecedência ou limite futuro é inventado. */
  minLeadMinutes: number | null;
  maxFutureDays: number | null;
  slots: HorarioDisponivelView[];
  /** Preenchido SÓ quando `slots` está vazio, para a lista vazia legítima
   * nunca se confundir com falha. Erro de banco não chega aqui: sobe como
   * exceção e vira 5xx. */
  emptyReason: MotivoSemHorario | null;
}

/** Preços da consulta para quem pediu: só quem tem recorte (o GERENTE no
 * LEGADO, qualquer papel que não seja o dono no INDIVIDUAL) sem a consulta de
 * recebimentos recebe os preços `null` e `priceHidden: true`
 * (`canSeeAvailabilityPrices`). O total é `null` também quando algum serviço
 * é sob consulta. */
export function precosParaQuemPediu(
  servicos: readonly Pick<Service, 'id' | 'name' | 'durationMinutes' | 'priceCents'>[],
  quem: Pick<AuthorizedTenant, 'subject' | 'overrides'>,
): Pick<AvailabilityView, 'services' | 'totalPriceCents' | 'priceHidden'> {
  const veDinheiro = canSeeAvailabilityPrices(quem.subject, quem.overrides ?? []);
  const itens = servicos.map((s) => ({
    id: s.id,
    name: s.name,
    durationMinutes: s.durationMinutes,
    priceCents: veDinheiro ? (s.priceCents ?? null) : null,
  }));
  return {
    services: itens,
    totalPriceCents:
      veDinheiro && itens.every((i) => i.priceCents !== null)
        ? itens.reduce((total, i) => total + (i.priceCents ?? 0), 0)
        : null,
    priceHidden: !veDinheiro,
  };
}

@Injectable()
export class AvailabilityService {
  constructor(
    private readonly dataSource: DataSource,
    /** Relógio injetável: nenhum teste depende da hora em que roda.
     * `@Optional()` é o que faz o Nest NÃO tentar resolver este parâmetro no
     * container — em produção ele fica com o padrão, o relógio real. */
    @Optional()
    private readonly agora: () => Date = () => new Date(),
  ) {}

  async consult(
    userId: string,
    tenantId: string,
    professionalId: string,
    query: AvailabilityQueryDto,
  ): Promise<AvailabilityView> {
    const manager = this.dataSource.manager;

    const authorized = await resolveAuthorizedTenant(manager, userId, tenantId, {
      permitido: canViewAvailability,
      mensagemProibido: AVAILABILITY_FORBIDDEN_MESSAGE,
      recurso: FeatureKey.AGENDA,
    });

    const calculo = await this.calcular(
      manager,
      authorized.tenantId,
      professionalId,
      servicosDaEscolha(query),
      query.date,
    );
    const { professional, service, policy, resultado } = calculo;
    const precos = precosParaQuemPediu(calculo.services, authorized);

    return {
      professionalId: professional.id,
      serviceId: service.id,
      serviceIds: calculo.services.map((s) => s.id),
      services: precos.services,
      totalPriceCents: precos.totalPriceCents,
      priceHidden: precos.priceHidden,
      date: query.date,
      timezone: calculo.timezone,
      durationMinutes: calculo.duracaoMinutos,
      bufferAfterMinutes: calculo.bufferMinutos,
      slotStepMinutes: PASSO_PADRAO_MINUTOS,
      minLeadMinutes: policy?.minLeadMinutes ?? null,
      maxFutureDays: policy?.maxFutureDays ?? null,
      slots: resultado.slots.map((slot) => ({
        startAt: slot.startAt.toISOString(),
        endAt: slot.endAt.toISOString(),
        localStart: slot.localStart,
        localEnd: slot.localEnd,
        offsetMinutes: slot.offsetMinutes,
        offsetLabel: slot.offsetLabel,
      })),
      emptyReason: resultado.motivo,
    };
  }

  /**
   * Carrega tudo o que o cálculo precisa e roda as regras puras — o ÚNICO
   * lugar onde isso acontece. A consulta (`consult`) e a criação de
   * agendamento (appointments.service.ts) chamam este mesmo método, para as
   * duas jamais discordarem sobre o que está livre: uma segunda cópia do
   * carregamento seria a forma mais fácil de o GET oferecer um horário que o
   * POST recusa.
   *
   * `manager` é parâmetro (não `this.dataSource.manager`) exatamente para a
   * criação poder passar o manager da SUA transação — validar disponibilidade
   * fora da transação que grava não valeria nada.
   *
   * `travar` só faz sentido dentro de uma transação: pega `FOR SHARE`
   * (`pessimistic_read`) no serviço, no profissional e no vínculo. É o lock
   * mais fraco que conflita com o `FOR NO KEY UPDATE` de uma desativação e
   * com o `FOR UPDATE` de uma remoção de vínculo — sem ele, nada impede
   * `UPDATE services SET active = false` de commitar entre esta validação e o
   * INSERT do agendamento.
   *
   * ORDEM DE AQUISIÇÃO: serviço, depois profissional, depois vínculo. É a
   * mesma ordem que `professionals.service.ts` já usa (trava `services`
   * antes de escrever em `professionals`/`professional_services`), então
   * nenhum par desses caminhos toma os mesmos dois locks em ordem invertida.
   * A troca de jornada (working-hours.service.ts) pega `FOR UPDATE` na linha
   * do profissional e não toca em `services`, então também não fecha ciclo
   * com esta ordem. Isso vale para os caminhos existentes hoje — não é uma
   * promessa de que nenhum caminho futuro possa introduzir um ciclo.
   */
  async calcular(
    manager: EntityManager,
    tenantId: string,
    professionalId: string,
    servicos: string | readonly string[],
    date: string,
    opcoes: OpcoesDeCalculo = {},
  ): Promise<DisponibilidadeCalculada> {
    const lock = opcoes.travar ? ({ lock: { mode: 'pessimistic_read' as const } } as const) : {};
    const serviceIds = typeof servicos === 'string' ? [servicos] : [...servicos];
    if (serviceIds.length === 0) throw new BadRequestException(SERVICE_NOT_FOUND_MESSAGE);
    if (new Set(serviceIds).size !== serviceIds.length) throw new BadRequestException(DUPLICATED_SERVICE_MESSAGE);

    // Vários serviços: travados em ordem de id (sempre a mesma), para duas
    // reservas com os mesmos serviços em outra ordem nunca travarem em
    // sentidos opostos. Serviço de outro estabelecimento não casa com o
    // `tenantId` e vira "não encontrado".
    const porId = new Map<string, Service>();
    for (const id of [...serviceIds].sort()) {
      const encontrado = await manager.findOne(Service, { where: { id, tenantId }, ...lock });
      if (!encontrado) throw new NotFoundException(SERVICE_NOT_FOUND_MESSAGE);
      if (!encontrado.active) throw new BadRequestException(INACTIVE_SERVICE_MESSAGE);
      porId.set(id, encontrado);
    }
    const services = serviceIds.map((id) => porId.get(id)!);
    const service = services[0];

    const professional = await manager.findOne(Professional, {
      where: { id: professionalId, tenantId },
      ...lock,
    });
    if (!professional) throw new NotFoundException(PROFESSIONAL_NOT_FOUND_MESSAGE);
    if (!professional.active) throw new BadRequestException(INACTIVE_PROFESSIONAL_MESSAGE);

    // O mesmo profissional atende TODOS os serviços: um vínculo faltando
    // recusa a combinação inteira.
    for (const id of [...serviceIds].sort()) {
      const vinculo = await manager.findOne(ProfessionalService, {
        where: { tenantId, professionalId: professional.id, serviceId: id },
        ...lock,
      });
      if (!vinculo) throw new BadRequestException(serviceIds.length > 1 ? MISSING_LINK_ALL_MESSAGE : MISSING_LINK_MESSAGE);
    }

    for (const s of services) {
      if (!Number.isInteger(s.durationMinutes) || s.durationMinutes <= 0) {
        throw new BadRequestException(INVALID_DURATION_MESSAGE);
      }
    }

    const timezone = await this.timezoneDoTenant(manager, tenantId);
    const data = this.dataPedida(date);

    const intervalos = await this.jornadaDoDia(manager, tenantId, professional.id, diaDaSemanaDe(data));
    const policy = await manager.findOne(BookingPolicy, { where: { tenantId } });
    const ocupados = await this.conflitosDoDia(
      manager,
      tenantId,
      professional.id,
      data,
      opcoes.ignorarAgendamentoId,
    );

    // Catálogo atual por padrão; ocupação congelada da reserva quando quem
    // chama é a remarcação (ver `OpcoesDeCalculo.ocupacaoCongelada`).
    // Serviços em sequência com o mesmo profissional: a duração é a soma, e
    // o intervalo depois do atendimento é o MAIOR entre os escolhidos (não a
    // soma: entre um serviço e o seguinte não há troca de cliente).
    const duracaoMinutos =
      opcoes.ocupacaoCongelada?.duracaoMinutos ?? services.reduce((total, s) => total + s.durationMinutes, 0);
    const bufferMinutos =
      opcoes.ocupacaoCongelada?.bufferMinutos ?? Math.max(...services.map((s) => s.bufferAfterMinutes ?? 0));

    try {
      const resultado = calcularHorariosDisponiveis({
        data,
        timeZone: timezone,
        intervalos,
        duracaoMinutos,
        bufferMinutos,
        passoMinutos: PASSO_PADRAO_MINUTOS,
        ocupados,
        agora: this.agora(),
        antecedenciaMinimaMinutos: policy?.minLeadMinutes ?? 0,
        limiteDiasFuturos: policy?.maxFutureDays ?? null,
      });
      return {
        professional,
        service,
        services,
        duracaoMinutos,
        bufferMinutos,
        timezone,
        data,
        policy,
        resultado,
        ocupados,
      };
    } catch (erro) {
      if (erro instanceof ErroDeFuso) throw new BadRequestException(TENANT_TIMEZONE_MESSAGE);
      throw erro;
    }
  }

  /** `"YYYY-MM-DD"` já validado pelo DTO vira data de calendário — sem hora e
   * sem fuso, porque o fuso é decidido no servidor. */
  private dataPedida(valor: string): DataLocal {
    const [year, month, day] = valor.split('-').map(Number);
    return { year, month, day };
  }

  private async timezoneDoTenant(manager: EntityManager, tenantId: string): Promise<string> {
    const tenant = await manager.findOne(Tenant, { where: { id: tenantId } });
    if (!tenant) {
      // Inalcançável na prática: a autorização já provou o tenant. Nunca
      // devolver um fuso "padrão" inventado no lugar do real.
      throw new NotFoundException(PROFESSIONAL_NOT_FOUND_MESSAGE);
    }
    return tenant.timezone;
  }

  /**
   * Jornada do dia da semana pedido. Linha ausente OU `active = false` é dia
   * SEM atendimento — nunca "disponível sem restrição". As colunas viram
   * intervalos com a MESMA função do Lote 6D.3, para as duas telas jamais
   * discordarem sobre o que está gravado.
   */
  private async jornadaDoDia(
    manager: EntityManager,
    tenantId: string,
    professionalId: string,
    weekday: number,
  ) {
    const linha = await manager.findOne(ProfessionalSchedule, {
      where: { tenantId, professionalId, weekday },
    });
    if (!linha || !linha.active) return [];
    return paraIntervalos(linha);
  }

  /**
   * Agendamentos e bloqueios que SOBREPÕEM a janela do dia consultado.
   *
   * O filtro é por sobreposição (`start_at < fim da janela` E `end_at > início
   * da janela`), nunca por "data de início igual ao dia": um atendimento que
   * começou ontem à noite e termina hoje de manhã ocupa hoje, e filtrar pelo
   * dia de início o deixaria de fora.
   *
   * A janela é um superconjunto folgado do dia local (ver
   * `janelaDeCarregamento`): trazer alguns registros a mais é inofensivo,
   * trazer de menos ofereceria horário ocupado. O recorte exato é feito pela
   * comparação instante a instante no cálculo.
   */
  private async conflitosDoDia(
    manager: EntityManager,
    tenantId: string,
    professionalId: string,
    data: DataLocal,
    ignorarAgendamentoId?: string,
  ): Promise<JanelaOcupada[]> {
    const janela = janelaDeCarregamento(data);

    const encontrados = await manager.find(Appointment, {
      where: {
        tenantId,
        professionalId,
        status: In([...STATUS_QUE_OCUPAM]),
        startAt: LessThan(janela.fim),
        endAt: MoreThan(janela.inicio),
      },
      // Só as colunas de tempo: nada de consumidor, snapshot ou observação.
      select: { id: true, startAt: true, endAt: true },
    });

    // A remoção é feita AQUI (e não com um `Not(...)` no `where`) para a
    // consulta continuar sendo a mesma para todos os chamadores: o filtro por
    // `tenantId`/`professionalId` acima é o que garante que este id só pode
    // remover uma ocupação DESTE profissional neste estabelecimento.
    const agendamentos = ignorarAgendamentoId
      ? encontrados.filter((appointment) => appointment.id !== ignorarAgendamentoId)
      : encontrados;

    const bloqueios = await manager.find(TimeBlock, {
      where: {
        tenantId,
        professionalId,
        startAt: LessThan(janela.fim),
        endAt: MoreThan(janela.inicio),
      },
      select: { id: true, startAt: true, endAt: true },
    });

    return [
      ...agendamentos.map((a) => ({
        inicio: a.startAt,
        fim: a.endAt,
        origem: 'agendamento' as const,
      })),
      ...bloqueios.map((b) => ({
        inicio: b.startAt,
        fim: b.endAt,
        origem: 'bloqueio' as const,
      })),
    ];
  }
}
