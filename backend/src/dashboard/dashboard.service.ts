// Indicadores da Visão geral: tudo contado no SERVIDOR, sobre o período
// inteiro, nunca sobre uma página de lista. Toda consulta leva `tenant_id`
// no WHERE, e o estabelecimento vem da autorização (`resolveAuthorizedTenant`),
// nunca da URL sozinha.
//
// FUSO: as datas do período são do estabelecimento. Os limites viram
// instantes no próprio PostgreSQL (`data::timestamp AT TIME ZONE fuso`), que
// conhece horário de verão; um atendimento pertence ao dia local em que
// COMEÇA, a mesma regra da agenda.
//
// O QUE CADA NÚMERO CONTA (ver docs/plans/operacao-diaria-configuracoes.md):
// - clientes previstos hoje: clientes DISTINTOS com atendimento hoje em
//   CONFIRMED, IN_PROGRESS ou COMPLETED;
// - clientes atendidos no período: clientes DISTINTOS com atendimento
//   COMPLETED no período;
// - atendimentos por situação: quantidade de ATENDIMENTOS (não de pessoas);
// - solicitações aguardando: PENDING que ainda não começou (mesma regra da
//   aba Solicitações), contadas sem o teto da lista;
// - plano e uso: profissionais ativos e vagas de funcionário (team/seats.ts).
//
// FINANCEIRO: só os recebimentos registrados à mão (payments/), com o mesmo
// cálculo da tela de Recebimentos (`resumoFinanceiro`). Preço de reserva
// nunca é dinheiro recebido.
//
// RECORTE (dashboard-access.ts): o dono vê tudo. Quem recebeu a Visão geral só
// recebe as partes que já pode consultar nas telas de origem. O que está fora
// do alcance vem `null` e nem é consultado no banco: nunca zero, nunca lista
// vazia. A permissão é relida a cada requisição, no mesmo retrato dos números.
import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { dataLocalDe, horaLocalDe } from '../availability/time-zone.js';
import { resolveAuthorizedTenant } from '../common/tenant-authorization.js';
import { linhasDe } from '../common/linhas-de.js';
import { activeProfessionals, EFFECTIVE_TEAM_USER_LIMIT_SQL, staffSeatUsage } from '../team/seats.js';
import { ENABLED_FEATURES_SQL } from '../commercial/feature-areas.js';
import { FeatureKey } from '../entities/enums/feature-key.enum.js';
import { contagemPorSituacao, mesDaData, type PeriodoLocal, type Situacao } from './dashboard-period.js';
import { canViewDashboard, DASHBOARD_FORBIDDEN_MESSAGE, dashboardScope } from './dashboard-access.js';
import type { DashboardQueryDto } from './dashboard.dto.js';
import { resumoFinanceiro } from '../payments/payments.service.js';
import { ITENS_DA_RESERVA_SQL } from '../appointments/appointment-items-sql.js';

/** Quantos próximos atendimentos o Início mostra; o resto fica na agenda. */
export const LIMITE_DE_PROXIMOS = 8;

const SITUACOES_PREVISTAS = ['CONFIRMED', 'IN_PROGRESS', 'COMPLETED'];

export interface ProximoAtendimento {
  id: string;
  startAt: string;
  localDate: string;
  localStart: string;
  status: Situacao;
  consumer: { name: string };
  service: { name: string };
  professional: { name: string };
}

/** `null` numa parte: fora do alcance de quem pediu (nunca no dono) ou, em
 * `periodSummary` e `finance`, também sem o adicional dos indicadores. */
export interface DashboardView {
  timezone: string;
  today: string;
  generatedAt: string;
  period: PeriodoLocal;
  todaySummary: {
    expectedClients: number;
    appointmentsByStatus: Record<Situacao, number>;
  } | null;
  /** Indicadores (adicional INDICADORES, recurso RELATORIOS). Sem o
   * adicional, `null`: a parte operacional (hoje, solicitações, próximos,
   * vagas) continua sempre disponível. */
  periodSummary: {
    servedClients: number;
    appointmentsByStatus: Record<Situacao, number>;
    appointmentsTotal: number;
  } | null;
  pendingRequests: number | null;
  upcoming: ProximoAtendimento[] | null;
  /** Recebimentos registrados no período (ver `resumoFinanceiro`). */
  finance: Awaited<ReturnType<typeof resumoFinanceiro>> | null;
  /** `addonName`: nome atual, no catálogo, do adicional que libera os
   * indicadores (editável em Planos e adicionais); `null` se não houver.
   * Situação comercial: só para o dono. */
  indicators: { contracted: boolean; addonName: string | null } | null;
  plan: {
    name: string;
    maxProfessionals: number | null;
    activeProfessionals: number;
    staffSeats: { used: number; pending: number; available: number; limit: number };
  } | null;
}

/** `WHERE` do período: início do primeiro dia local até o início do dia
 * seguinte ao último. Parâmetros: $2 = from, $3 = to, $4 = fuso. */
const NO_PERIODO = `a.start_at >= ($2::date)::timestamp AT TIME ZONE $4::text
  AND a.start_at < ($3::date + 1)::timestamp AT TIME ZONE $4::text`;

@Injectable()
export class DashboardService {
  constructor(private readonly dataSource: DataSource) {}

  async summary(userId: string, tenantId: string, query: DashboardQueryDto, now = new Date()): Promise<DashboardView> {
    return this.dataSource.transaction('REPEATABLE READ', async (manager) => {
      await manager.query('SET TRANSACTION READ ONLY');
      const authorized = await resolveAuthorizedTenant(manager, userId, tenantId, {
        permitido: canViewDashboard,
        mensagemProibido: DASHBOARD_FORBIDDEN_MESSAGE,
      });
      const tenant = authorized.tenantId;
      const ligados = new Set(
        (await manager.query<{ key: string }[]>(ENABLED_FEATURES_SQL, [tenant])).map((linha) => linha.key),
      );
      const alcance = dashboardScope(authorized.subject, authorized.overrides ?? [], ligados);
      const indicadores = ligados.has(FeatureKey.RELATORIOS);

      const [{ timezone }] = linhasDe<{ timezone: string }>(
        await manager.query('SELECT timezone FROM tenants WHERE id = $1', [tenant]),
      );
      const hoje = dataLocalDe(now, timezone);
      const periodo: PeriodoLocal = query.from && query.to ? { from: query.from, to: query.to } : mesDaData(hoje);

      return {
        timezone,
        today: hoje,
        generatedAt: now.toISOString(),
        period: periodo,
        todaySummary: alcance.agenda ? await this.resumoDeHoje(manager, tenant, hoje, timezone) : null,
        periodSummary: alcance.agenda && indicadores ? await this.resumoDoPeriodo(manager, tenant, periodo, timezone) : null,
        pendingRequests: alcance.requests ? await this.solicitacoesAguardando(manager, tenant, now) : null,
        finance: alcance.payments && indicadores ? await resumoFinanceiro(manager, tenant, periodo) : null,
        indicators: alcance.plan ? { contracted: indicadores, addonName: await this.nomeDoAdicional(manager) } : null,
        upcoming: alcance.agenda ? await this.proximos(manager, tenant, timezone, now) : null,
        plan: alcance.plan ? await this.planoEUso(manager, tenant, now) : null,
      };
    });
  }

  private async resumoDeHoje(manager: EntityManager, tenantId: string, hoje: string, timezone: string) {
    const [previstos] = linhasDe<{ total: number }>(
      await manager.query(
        `SELECT count(DISTINCT a.consumer_id)::int AS total FROM appointments a
          WHERE a.tenant_id = $1 AND ${NO_PERIODO} AND a.status::text = ANY($5::text[])`,
        [tenantId, hoje, hoje, timezone, SITUACOES_PREVISTAS],
      ),
    );
    return {
      expectedClients: previstos.total,
      appointmentsByStatus: await this.porSituacao(manager, tenantId, { from: hoje, to: hoje }, timezone),
    };
  }

  private async resumoDoPeriodo(manager: EntityManager, tenantId: string, periodo: PeriodoLocal, timezone: string) {
    const [atendidos] = linhasDe<{ total: number }>(
      await manager.query(
        `SELECT count(DISTINCT a.consumer_id)::int AS total FROM appointments a
          WHERE a.tenant_id = $1 AND ${NO_PERIODO} AND a.status = 'COMPLETED'`,
        [tenantId, periodo.from, periodo.to, timezone],
      ),
    );
    const appointmentsByStatus = await this.porSituacao(manager, tenantId, periodo, timezone);
    return {
      servedClients: atendidos.total,
      appointmentsByStatus,
      appointmentsTotal: Object.values(appointmentsByStatus).reduce((soma, n) => soma + n, 0),
    };
  }

  private async solicitacoesAguardando(manager: EntityManager, tenantId: string, now: Date): Promise<number> {
    const [pendentes] = linhasDe<{ total: number }>(
      await manager.query(
        `SELECT count(*)::int AS total FROM appointments
          WHERE tenant_id = $1 AND status = 'PENDING' AND start_at > $2`,
        [tenantId, now],
      ),
    );
    return pendentes.total;
  }

  private async proximos(manager: EntityManager, tenantId: string, timezone: string, now: Date): Promise<ProximoAtendimento[]> {
    const linhas = linhasDe<{
      id: string;
      start_at: Date;
      status: Situacao;
      consumer_name: string;
      service_name: string | null;
      professional_name: string | null;
    }>(
      await manager.query(
        `SELECT a.id, a.start_at, a.status::text AS status, a.consumer_name_snapshot AS consumer_name,
                i.service_name, p.name AS professional_name
           FROM appointments a
           LEFT JOIN professionals p ON p.tenant_id = a.tenant_id AND p.id = a.professional_id
           ${ITENS_DA_RESERVA_SQL}
          WHERE a.tenant_id = $1 AND a.status IN ('PENDING', 'CONFIRMED') AND a.start_at > $2
          ORDER BY a.start_at, a.id
          LIMIT ${LIMITE_DE_PROXIMOS}`,
        [tenantId, now],
      ),
    );
    return linhas.map((linha) => {
      const inicio = new Date(linha.start_at);
      return {
        id: linha.id,
        startAt: inicio.toISOString(),
        localDate: dataLocalDe(inicio, timezone),
        localStart: horaLocalDe(inicio, timezone),
        status: linha.status,
        consumer: { name: linha.consumer_name },
        service: { name: linha.service_name ?? '' },
        professional: { name: linha.professional_name ?? '' },
      };
    });
  }

  private async nomeDoAdicional(manager: EntityManager): Promise<string | null> {
    const [adicional] = await manager.query<{ name: string }[]>(
      `SELECT name FROM addon_modules WHERE feature_key = 'RELATORIOS'`,
    );
    return adicional?.name ?? null;
  }

  private async planoEUso(manager: EntityManager, tenantId: string, now: Date) {
    const [plano] = linhasDe<{ plan_name: string; max_professionals: number | null; team_user_limit: number }>(
      await manager.query(
        `SELECT p.name AS plan_name, p.max_professionals, ${EFFECTIVE_TEAM_USER_LIMIT_SQL} AS team_user_limit
           FROM tenants t JOIN plans p ON p.id = t.plan_id WHERE t.id = $1`,
        [tenantId],
      ),
    );
    const vagas = await staffSeatUsage(manager, tenantId, Number(plano.team_user_limit), now);
    return {
      name: plano.plan_name,
      maxProfessionals: plano.max_professionals,
      activeProfessionals: await activeProfessionals(manager, tenantId),
      staffSeats: {
        used: vagas.used,
        pending: vagas.pendingInvites,
        available: vagas.available,
        limit: vagas.limit,
      },
    };
  }

  private async porSituacao(
    manager: EntityManager,
    tenantId: string,
    periodo: PeriodoLocal,
    timezone: string,
  ): Promise<Record<Situacao, number>> {
    const linhas = linhasDe<{ status: string; total: number }>(
      await manager.query(
        `SELECT a.status::text AS status, count(*)::int AS total FROM appointments a
          WHERE a.tenant_id = $1 AND ${NO_PERIODO}
          GROUP BY a.status`,
        [tenantId, periodo.from, periodo.to, timezone],
      ),
    );
    return contagemPorSituacao(linhas);
  }
}
