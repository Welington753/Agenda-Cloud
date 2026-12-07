// Regras de comissão por profissional e serviço, e o relatório de todos
// (o dono e quem ele liberou, cada ação com a permissão dela).
// Autorização refeita a cada requisição (vínculo, estabelecimento, validade,
// recurso `COMISSOES` do plano e política do papel). Ids de profissional ou
// serviço de outro estabelecimento são indistinguíveis de inexistentes.
//
// Mudar uma regra vale só para as próximas conclusões: o que já foi apurado
// guarda a própria fotografia (commission-accrual.ts).
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { loadActor } from '../accounts/actor.js';
import { recordAudit } from '../accounts/audit.js';
import { dataLocalDe } from '../availability/time-zone.js';
import { linhasDe } from '../common/linhas-de.js';
import { resolveAuthorizedTenant } from '../common/tenant-authorization.js';
import { mesDaData } from '../dashboard/dashboard-period.js';
import { generateId } from '../entities/common/generate-id.js';
import { FeatureKey } from '../entities/enums/feature-key.enum.js';
import {
  COMMISSIONS_FORBIDDEN_MESSAGE,
  COMMISSION_RULES_FORBIDDEN_MESSAGE,
  canManageCommissionRules,
  canViewCommissions,
} from './commission-access.js';
import {
  CONFIGURACAO_SEM_LINHA,
  regraEfetiva,
  ruleToView,
  viewToRule,
  type CommissionSettings,
  type RuleScope,
  type RuleView,
  type StoredRule,
} from './commission-calculation.js';
import {
  MAXIMO_DA_APLICACAO_EM_MASSA,
  impressaoDaPrevia,
  planejarAplicacao,
  resumirResultados,
  type BulkMode,
  type BulkOutcome,
  type BulkTarget,
  type CurrentSettings,
} from './commission-bulk.js';
import { impressaoDasExcecoes, type ExceptionChoice, type StoredException } from './commission-exceptions.js';
import { commissionReport } from './commission-report.js';
import type {
  CommissionBulkApplyDto,
  CommissionBulkPreviewDto,
  CommissionReportQuery,
  CommissionRuleDto,
  CommissionSettingsDto,
} from './commissions.dto.js';

const PROFESSIONAL_NOT_FOUND_MESSAGE = 'Profissional não encontrado.';
const SERVICE_NOT_FOUND_MESSAGE = 'Serviço não encontrado.';

export interface ProfessionalRulesView {
  professional: { id: string; name: string; active: boolean };
  /** "Recebe comissão" e a regra geral. Desligado, as regras continuam
   * guardadas, mas nenhuma conclusão gera comissão. */
  settings: {
    receivesCommission: boolean;
    /** `null`: sem regra geral. Nunca "sem comissão". */
    defaultRule: RuleView | null;
  };
  services: {
    service: { id: string; name: string; priceCents: number | null; active: boolean };
    /** O profissional atende este serviço hoje. Regra de serviço que ele não
     * atende mais continua listada, e só vale se ele voltar a atender. */
    linked: boolean;
    /** Exceção do serviço; `null`: sem exceção (usa a regra geral). */
    rule: RuleView | null;
    /** A regra que a próxima conclusão aplicaria com o profissional
     * recebendo (mesma precedência da apuração, `regraEfetiva`). */
    effective: { source: RuleScope | null; rule: RuleView | null };
    updatedAt: string | null;
  }[];
  /** Impressão das exceções por serviço de agora: volta no pedido de
   * remoção, que é recusado (409) se as exceções mudaram desde a leitura. */
  exceptionsFingerprint: string;
}

/** Exceção por serviço lida com o nome do serviço (tela e auditoria). */
interface ExcecaoLida extends StoredException {
  serviceName: string;
}

interface ExceptionView {
  service: { id: string; name: string };
  rule: RuleView;
}

interface SettingsView {
  receivesCommission: boolean;
  defaultRule: RuleView | null;
}

/** Prévia e resultado da aplicação em massa (mesma forma). */
export interface BulkSettingsView {
  target: BulkTarget;
  mode: BulkMode;
  defaultRule: RuleView;
  /** `REMOVE` (só em SUBSTITUIR): remove as exceções do alcance. */
  exceptions: ExceptionChoice;
  /** Impressão do pedido e do estado do alcance (inclusive as exceções);
   * volta na aplicação. */
  fingerprint: string;
  summary: { change: number; preserve: number; unchanged: number; total: number; exceptionsRemoved: number };
  professionals: {
    professional: { id: string; name: string };
    current: SettingsView;
    next: SettingsView;
    /** As exceções do profissional e se serão (ou foram) removidas. */
    exceptions: { services: ExceptionView[]; removed: boolean };
    outcome: BulkOutcome;
  }[];
}

type PlanoEmMassa = BulkSettingsView & {
  /** Fica no servidor: o que gravar para cada profissional. */
  mudancas: Map<string, { settingsChange: boolean; excecoes: ExcecaoLida[] }>;
};

const vistaDaConfiguracao = (c: CommissionSettings): SettingsView => ({
  receivesCommission: c.receivesCommission,
  defaultRule: c.defaultRule ? ruleToView(c.defaultRule) : null,
});

const descreverVista = (c: SettingsView) =>
  c.receivesCommission ? `recebe, regra geral ${c.defaultRule ? descrever(c.defaultRule) : 'não definida'}` : 'não recebe';

const descreverConfiguracao = (c: CommissionSettings) =>
  c.receivesCommission
    ? `recebe, regra geral ${c.defaultRule ? descrever(ruleToView(c.defaultRule)) : 'não definida'}`
    : 'não recebe';

const vistaDaExcecao = (e: ExcecaoLida): ExceptionView => ({
  service: { id: e.serviceId, name: e.serviceName },
  rule: ruleToView(e.rule),
});

/** Auditoria: as exceções removidas, com o que valia em cada serviço. */
const dadosDasExcecoes = (lista: readonly ExcecaoLida[]) =>
  lista.map((e) => ({ serviceId: e.serviceId, serviceName: e.serviceName, rule: ruleToView(e.rule) }));

/** "; exceção por serviço removida: Barba 15.00%" ou "" sem remoção. */
function resumoDaRemocao(lista: readonly ExcecaoLida[]) {
  if (lista.length === 0) return '';
  const titulo = lista.length === 1 ? 'exceção por serviço removida' : `${lista.length} exceções por serviço removidas`;
  return `; ${titulo}: ${lista.map((e) => `${e.serviceName} ${descrever(ruleToView(e.rule))}`).join(', ')}`;
}

const descrever = (regra: RuleView | null) =>
  regra === null
    ? 'não configurada'
    : regra.kind === 'NONE'
      ? 'sem comissão'
      : regra.kind === 'PERCENTAGE'
        ? `${(regra.value! / 100).toFixed(2)}%`
        : `R$ ${(regra.value! / 100).toFixed(2)} fixo`;

@Injectable()
export class CommissionsService {
  constructor(private readonly dataSource: DataSource) {}

  private autorizar(manager: EntityManager, userId: string, tenantId: string, gerenciar: boolean) {
    return resolveAuthorizedTenant(manager, userId, tenantId, {
      permitido: gerenciar ? canManageCommissionRules : canViewCommissions,
      mensagemProibido: gerenciar ? COMMISSION_RULES_FORBIDDEN_MESSAGE : COMMISSIONS_FORBIDDEN_MESSAGE,
      recurso: FeatureKey.COMISSOES,
    });
  }

  async rules(userId: string, tenantId: string, professionalId: string): Promise<ProfessionalRulesView> {
    const manager = this.dataSource.manager;
    const autorizado = await this.autorizar(manager, userId, tenantId, true);
    return this.lerRegras(manager, autorizado.tenantId, professionalId);
  }

  async setRule(
    userId: string,
    tenantId: string,
    professionalId: string,
    serviceId: string,
    dto: CommissionRuleDto,
    now = new Date(),
  ): Promise<ProfessionalRulesView> {
    const tenant = await this.dataSource.transaction(async (manager) => {
      const autorizado = await this.autorizar(manager, userId, tenantId, true);
      const { profissional, servico, anterior } = await this.travarAlvo(manager, autorizado.tenantId, professionalId, serviceId);
      const [vinculo] = await manager.query<unknown[]>(
        `SELECT 1 FROM professional_services WHERE tenant_id = $1 AND professional_id = $2 AND service_id = $3`,
        [autorizado.tenantId, professionalId, serviceId],
      );
      if (!vinculo) {
        throw new ConflictException({
          code: 'SERVICO_NAO_VINCULADO',
          message: 'Este profissional não atende este serviço. Vincule o serviço antes de definir a comissão.',
        });
      }
      const nova = viewToRule(dto.kind === 'NONE' ? { kind: 'NONE', value: null } : { kind: dto.kind, value: dto.value });
      if (anterior && anterior.type === nova.type && anterior.value === nova.value) return autorizado.tenantId;
      await manager.query(
        `INSERT INTO commission_rules (id, tenant_id, professional_id, service_id, type, value, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5::commission_type, $6, $7, $7)
         ON CONFLICT ON CONSTRAINT uq_commission_rules_tenant_professional_service
         DO UPDATE SET type = EXCLUDED.type, value = EXCLUDED.value, updated_at = EXCLUDED.updated_at`,
        [generateId(), autorizado.tenantId, professionalId, serviceId, nova.type, nova.value, now],
      );
      await this.auditar(manager, userId, autorizado.tenantId, profissional, servico, anterior, nova, now);
      return autorizado.tenantId;
    });
    return this.lerRegras(this.dataSource.manager, tenant, professionalId);
  }

  /** Volta a "não configurada". As apurações já gravadas não mudam. */
  async clearRule(userId: string, tenantId: string, professionalId: string, serviceId: string, now = new Date()) {
    const tenant = await this.dataSource.transaction(async (manager) => {
      const autorizado = await this.autorizar(manager, userId, tenantId, true);
      const { profissional, servico, anterior } = await this.travarAlvo(manager, autorizado.tenantId, professionalId, serviceId);
      if (!anterior) return autorizado.tenantId;
      await manager.query(
        `DELETE FROM commission_rules WHERE tenant_id = $1 AND professional_id = $2 AND service_id = $3`,
        [autorizado.tenantId, professionalId, serviceId],
      );
      await this.auditar(manager, userId, autorizado.tenantId, profissional, servico, anterior, null, now);
      return autorizado.tenantId;
    });
    return this.lerRegras(this.dataSource.manager, tenant, professionalId);
  }

  /** Liga ou desliga "Recebe comissão" e define a regra geral. Vale só para
   * as próximas conclusões; desligar não apaga regras nem apurações. */
  async setSettings(
    userId: string,
    tenantId: string,
    professionalId: string,
    dto: CommissionSettingsDto,
    now = new Date(),
  ): Promise<ProfessionalRulesView> {
    const tenant = await this.dataSource.transaction(async (manager) => {
      const autorizado = await this.autorizar(manager, userId, tenantId, true);
      const profissional = await this.travarProfissional(manager, autorizado.tenantId, professionalId);
      const anterior = await this.lerConfiguracao(manager, autorizado.tenantId, professionalId);
      // Remoção das exceções: só as que a tela mostrou. Lidas depois da
      // trava do profissional, que `setRule`/`clearRule` também tomam.
      let removidas: ExcecaoLida[] = [];
      if (dto.exceptions === 'REMOVE') {
        removidas = (await this.lerExcecoes(manager, autorizado.tenantId, [professionalId])).get(professionalId) ?? [];
        if (impressaoDasExcecoes(removidas) !== dto.exceptionsFingerprint) {
          throw new ConflictException({
            code: 'EXCECOES_DESATUALIZADAS',
            message: 'As exceções por serviço deste profissional mudaram. Revise a lista atualizada antes de remover.',
          });
        }
      }
      const nova: CommissionSettings = {
        receivesCommission: dto.receivesCommission,
        defaultRule: dto.defaultRule ? viewToRule(dto.defaultRule) : null,
      };
      const igual =
        anterior.stored &&
        anterior.settings.receivesCommission === nova.receivesCommission &&
        anterior.settings.defaultRule?.type === nova.defaultRule?.type &&
        anterior.settings.defaultRule?.value === nova.defaultRule?.value;
      if (igual && removidas.length === 0) return autorizado.tenantId;
      if (!igual) {
        await manager.query(
          `INSERT INTO professional_commission_settings
              (tenant_id, professional_id, receives_commission, default_type, default_value, created_at, updated_at)
           VALUES ($1, $2, $3, $4::commission_type, $5, $6, $6)
           ON CONFLICT (tenant_id, professional_id) DO UPDATE SET receives_commission = EXCLUDED.receives_commission,
             default_type = EXCLUDED.default_type, default_value = EXCLUDED.default_value, updated_at = EXCLUDED.updated_at`,
          [autorizado.tenantId, professionalId, nova.receivesCommission, nova.defaultRule?.type ?? null, nova.defaultRule?.value ?? null, now],
        );
      }
      if (removidas.length > 0) {
        await manager.query(`DELETE FROM commission_rules WHERE tenant_id = $1 AND professional_id = $2`, [
          autorizado.tenantId,
          professionalId,
        ]);
      }
      const vista = (c: CommissionSettings) => ({
        receivesCommission: c.receivesCommission,
        defaultRule: c.defaultRule ? ruleToView(c.defaultRule) : null,
      });
      await recordAudit(
        manager,
        {
          action: 'COMMISSION_RULE_CHANGED',
          actor: await loadActor(manager, userId),
          tenantId: autorizado.tenantId,
          summary: `Comissão de ${profissional.name}: ${
            igual
              ? `${descreverConfiguracao(nova)} (sem mudança)`
              : `${descreverConfiguracao(anterior.settings)} → ${descreverConfiguracao(nova)}`
          }${resumoDaRemocao(removidas)}.`,
          previousData: {
            professionalId,
            settings: vista(anterior.settings),
            ...(removidas.length > 0 ? { exceptions: dadosDasExcecoes(removidas) } : {}),
          },
          newData: {
            professionalId,
            settings: vista(nova),
            ...(removidas.length > 0 ? { removedExceptions: dadosDasExcecoes(removidas) } : {}),
          },
        },
        now,
      );
      return autorizado.tenantId;
    });
    return this.lerRegras(this.dataSource.manager, tenant, professionalId);
  }

  /** Prévia da aplicação em massa: o que aconteceria com cada profissional do
   * alcance, sem gravar nada. A impressão volta na aplicação. */
  async previewBulkSettings(userId: string, tenantId: string, dto: CommissionBulkPreviewDto): Promise<BulkSettingsView> {
    return this.dataSource.transaction('REPEATABLE READ', async (manager) => {
      await manager.query('SET TRANSACTION READ ONLY');
      const autorizado = await this.autorizar(manager, userId, tenantId, true);
      const { mudancas: _mudancas, ...previa } = await this.planejarEmMassa(manager, autorizado.tenantId, dto, false);
      return previa;
    });
  }

  /** Aplica a regra geral a vários profissionais de uma vez, se o estado
   * travado ainda for o da prévia revisada (mesma impressão, que inclui as
   * exceções). Grava `professional_commission_settings` e, só em SUBSTITUIR
   * com `REMOVE`, apaga as exceções do alcance, tudo na mesma transação.
   * Apurações ficam como estão. Um registro de auditoria por profissional
   * alterado, com as exceções removidas. */
  async applyBulkSettings(
    userId: string,
    tenantId: string,
    dto: CommissionBulkApplyDto,
    now = new Date(),
  ): Promise<BulkSettingsView & { applied: true; operationId: string }> {
    return this.dataSource.transaction(async (manager) => {
      const autorizado = await this.autorizar(manager, userId, tenantId, true);
      const plano = await this.planejarEmMassa(manager, autorizado.tenantId, dto, true);
      if (plano.fingerprint !== dto.fingerprint) {
        throw new ConflictException({
          code: 'PREVIA_DESATUALIZADA',
          message: 'As comissões mudaram desde a prévia. Revise a prévia atualizada antes de aplicar.',
        });
      }
      const { mudancas, ...vista } = plano;
      const operationId = generateId();
      const alterados = vista.professionals.filter((p) => p.outcome === 'CHANGE');
      const comConfiguracaoNova = alterados.filter((p) => mudancas.get(p.professional.id)?.settingsChange);
      const semExcecoes = alterados.filter((p) => p.exceptions.removed);
      if (comConfiguracaoNova.length > 0) {
        const regra = viewToRule(dto.defaultRule);
        await manager.query(
          `INSERT INTO professional_commission_settings
              (tenant_id, professional_id, receives_commission, default_type, default_value, created_at, updated_at)
           SELECT $1, alvo.id, true, $3::commission_type, $4, $5, $5 FROM unnest($2::varchar[]) AS alvo(id)
           ON CONFLICT (tenant_id, professional_id) DO UPDATE SET receives_commission = EXCLUDED.receives_commission,
             default_type = EXCLUDED.default_type, default_value = EXCLUDED.default_value, updated_at = EXCLUDED.updated_at`,
          [autorizado.tenantId, comConfiguracaoNova.map((p) => p.professional.id), regra.type, regra.value, now],
        );
      }
      if (semExcecoes.length > 0) {
        await manager.query(`DELETE FROM commission_rules WHERE tenant_id = $1 AND professional_id = ANY($2::varchar[])`, [
          autorizado.tenantId,
          semExcecoes.map((p) => p.professional.id),
        ]);
      }
      if (alterados.length > 0) {
        const actor = await loadActor(manager, userId);
        const rotuloModo = dto.mode === 'REPLACE' ? 'substituir' : 'preservar';
        for (const p of alterados) {
          const mudanca = mudancas.get(p.professional.id);
          const removidas = mudanca?.excecoes ?? [];
          const configuracao = mudanca?.settingsChange
            ? `${descreverVista(p.current)} → ${descreverVista(p.next)}`
            : `${descreverVista(p.current)} (sem mudança)`;
          await recordAudit(
            manager,
            {
              action: 'COMMISSION_RULE_CHANGED',
              actor,
              tenantId: autorizado.tenantId,
              summary: `Comissão de ${p.professional.name} (aplicação em massa, ${rotuloModo}): ${configuracao}${resumoDaRemocao(removidas)}.`,
              previousData: {
                professionalId: p.professional.id,
                settings: p.current,
                ...(removidas.length > 0 ? { exceptions: dadosDasExcecoes(removidas) } : {}),
              },
              newData: {
                professionalId: p.professional.id,
                settings: p.next,
                ...(removidas.length > 0 ? { removedExceptions: dadosDasExcecoes(removidas) } : {}),
                bulk: { operationId, mode: dto.mode, exceptions: vista.exceptions },
              },
            },
            now,
          );
        }
      }
      return { ...vista, applied: true as const, operationId };
    });
  }

  /** Alcance, configuração atual, exceções e resultado de cada profissional.
   * Com `travar`, trava todo o alcance (`FOR UPDATE`, em ordem de id: duas
   * aplicações simultâneas não se travam mutuamente) e só DEPOIS lê as
   * configurações e as exceções, em instruções separadas (ver
   * commission-accrual.ts). `setRule`/`clearRule` travam o mesmo
   * profissional, então nenhuma exceção muda entre a leitura e a gravação. */
  private async planejarEmMassa(
    manager: EntityManager,
    tenantId: string,
    dto: CommissionBulkPreviewDto,
    travar: boolean,
  ): Promise<PlanoEmMassa> {
    const trava = travar ? 'FOR UPDATE' : '';
    const alvos = linhasDe<{ id: string; name: string; active: boolean }>(
      dto.target === 'ALL'
        ? await manager.query(
            `SELECT id, name, active FROM professionals WHERE tenant_id = $1 AND active ORDER BY id LIMIT $2 ${trava}`,
            [tenantId, MAXIMO_DA_APLICACAO_EM_MASSA + 1],
          )
        : await manager.query(
            `SELECT id, name, active FROM professionals WHERE tenant_id = $1 AND id = ANY($2::varchar[]) ORDER BY id ${trava}`,
            [tenantId, dto.professionalIds ?? []],
          ),
    );
    if (dto.target === 'ALL' && alvos.length > MAXIMO_DA_APLICACAO_EM_MASSA) {
      throw new ConflictException({
        code: 'LIMITE_DA_APLICACAO_EM_MASSA',
        message: `A aplicação em massa vai até ${MAXIMO_DA_APLICACAO_EM_MASSA} profissionais. Escolha os profissionais em partes.`,
      });
    }
    if (dto.target === 'SELECTED' && alvos.length !== (dto.professionalIds ?? []).length) {
      throw new NotFoundException(PROFESSIONAL_NOT_FOUND_MESSAGE);
    }
    if (alvos.some((p) => !p.active)) {
      throw new ConflictException({
        code: 'PROFISSIONAL_INATIVO',
        message: 'A aplicação em massa vale só para profissionais ativos. Tire os inativos da escolha.',
      });
    }
    const linhas = linhasDe<{
      professional_id: string;
      receives_commission: boolean;
      default_type: StoredRule['type'] | null;
      default_value: number | null;
    }>(
      await manager.query(
        `SELECT professional_id, receives_commission, default_type::text AS default_type, default_value
           FROM professional_commission_settings WHERE tenant_id = $1 AND professional_id = ANY($2::varchar[])`,
        [tenantId, alvos.map((p) => p.id)],
      ),
    );
    const gravadas = new Map(linhas.map((l) => [l.professional_id, l]));
    const excecoesPorProfissional = await this.lerExcecoes(
      manager,
      tenantId,
      alvos.map((p) => p.id),
    );
    const regra = viewToRule(dto.defaultRule);
    const escolha: ExceptionChoice = dto.exceptions ?? 'KEEP';
    const comAtual = alvos.map((p) => {
      const l = gravadas.get(p.id);
      const excecoes = excecoesPorProfissional.get(p.id) ?? [];
      const current: CurrentSettings = l
        ? {
            stored: true,
            settings: {
              receivesCommission: l.receives_commission,
              defaultRule: l.default_type === null ? null : { type: l.default_type, value: Number(l.default_value) },
            },
            exceptions: excecoes,
          }
        : { stored: false, settings: CONFIGURACAO_SEM_LINHA, exceptions: excecoes };
      return { ...p, current, excecoes, plano: planejarAplicacao(dto.mode, regra, current, escolha) };
    });
    const fingerprint = impressaoDaPrevia({
      target: dto.target,
      mode: dto.mode,
      rule: regra,
      exceptions: escolha,
      professionals: comAtual,
    });
    const mudancas: PlanoEmMassa['mudancas'] = new Map(
      comAtual.map((p) => [p.id, { settingsChange: p.plano.settingsChange, excecoes: p.plano.removesExceptions ? p.excecoes : [] }]),
    );
    const professionals = comAtual
      .map((p) => ({
        professional: { id: p.id, name: p.name },
        current: vistaDaConfiguracao(p.current.settings),
        next: vistaDaConfiguracao(p.plano.next),
        exceptions: { services: p.excecoes.map(vistaDaExcecao), removed: p.plano.removesExceptions },
        outcome: p.plano.outcome,
      }))
      .sort((a, b) => a.professional.name.localeCompare(b.professional.name, 'pt-BR') || (a.professional.id < b.professional.id ? -1 : 1));
    return {
      target: dto.target,
      mode: dto.mode,
      defaultRule: ruleToView(regra),
      exceptions: escolha,
      fingerprint,
      summary: resumirResultados(
        professionals.map((p) => ({ outcome: p.outcome, exceptionsRemoved: p.exceptions.removed ? p.exceptions.services.length : 0 })),
      ),
      professionals,
      mudancas,
    };
  }

  /** Exceções por serviço dos profissionais, com o nome do serviço, em ordem
   * de nome. Quem decide com base nelas trava antes os profissionais. */
  private async lerExcecoes(manager: EntityManager, tenantId: string, professionalIds: string[]) {
    const linhas = linhasDe<{
      professional_id: string;
      service_id: string;
      name: string;
      type: StoredRule['type'];
      value: number;
    }>(
      await manager.query(
        `SELECT cr.professional_id, cr.service_id, s.name, cr.type::text AS type, cr.value
           FROM commission_rules cr JOIN services s ON s.tenant_id = cr.tenant_id AND s.id = cr.service_id
          WHERE cr.tenant_id = $1 AND cr.professional_id = ANY($2::varchar[])
          ORDER BY s.name, s.id`,
        [tenantId, professionalIds],
      ),
    );
    const porProfissional = new Map<string, ExcecaoLida[]>();
    for (const l of linhas) {
      const lista = porProfissional.get(l.professional_id) ?? [];
      lista.push({ serviceId: l.service_id, serviceName: l.name, rule: { type: l.type, value: Number(l.value) } });
      porProfissional.set(l.professional_id, lista);
    }
    return porProfissional;
  }

  /** "Recebe comissão" de cada profissional, para a lista de profissionais. */
  async settingsSummary(userId: string, tenantId: string) {
    const manager = this.dataSource.manager;
    const autorizado = await this.autorizar(manager, userId, tenantId, true);
    const linhas = linhasDe<{ id: string; receives_commission: boolean | null }>(
      await manager.query(
        `SELECT p.id, pcs.receives_commission
           FROM professionals p
           LEFT JOIN professional_commission_settings pcs ON pcs.tenant_id = p.tenant_id AND pcs.professional_id = p.id
          WHERE p.tenant_id = $1 ORDER BY p.name, p.id`,
        [autorizado.tenantId],
      ),
    );
    return {
      professionals: linhas.map((l) => ({
        professionalId: l.id,
        receivesCommission: l.receives_commission ?? CONFIGURACAO_SEM_LINHA.receivesCommission,
      })),
    };
  }

  async report(userId: string, tenantId: string, query: CommissionReportQuery, now = new Date()) {
    return this.dataSource.transaction('REPEATABLE READ', async (manager) => {
      await manager.query('SET TRANSACTION READ ONLY');
      const autorizado = await this.autorizar(manager, userId, tenantId, false);
      const [t] = linhasDe<{ timezone: string }>(
        await manager.query('SELECT timezone FROM tenants WHERE id = $1', [autorizado.tenantId]),
      );
      if (query.professionalId) {
        const [p] = await manager.query<unknown[]>('SELECT 1 FROM professionals WHERE tenant_id = $1 AND id = $2', [
          autorizado.tenantId,
          query.professionalId,
        ]);
        if (!p) throw new NotFoundException(PROFESSIONAL_NOT_FOUND_MESSAGE);
      }
      const periodo = query.from && query.to ? { from: query.from, to: query.to } : mesDaData(dataLocalDe(now, t.timezone));
      const relatorio = await commissionReport(manager, {
        tenantId: autorizado.tenantId,
        timezone: t.timezone,
        period: periodo,
        professionalId: query.professionalId,
        withClientPayment: true,
      });
      const opcoes = linhasDe<{ id: string; name: string; active: boolean }>(
        await manager.query('SELECT id, name, active FROM professionals WHERE tenant_id = $1 ORDER BY name, id', [
          autorizado.tenantId,
        ]),
      );
      return { ...relatorio, professionalOptions: opcoes };
    });
  }

  /** `FOR UPDATE` na linha do profissional: serializa com outras mudanças de
   * regra ou configuração e com a apuração (`FOR KEY SHARE`,
   * commission-accrual.ts), que nunca vê uma mudança pela metade. */
  private async travarProfissional(manager: EntityManager, tenantId: string, professionalId: string) {
    const [profissional] = linhasDe<{ id: string; name: string }>(
      await manager.query('SELECT id, name FROM professionals WHERE tenant_id = $1 AND id = $2 FOR UPDATE', [
        tenantId,
        professionalId,
      ]),
    );
    if (!profissional) throw new NotFoundException(PROFESSIONAL_NOT_FOUND_MESSAGE);
    return profissional;
  }

  /** `stored: false`: sem linha, o estado anterior à regra geral. */
  private async lerConfiguracao(manager: EntityManager, tenantId: string, professionalId: string) {
    const [linha] = linhasDe<{ receives_commission: boolean; default_type: StoredRule['type'] | null; default_value: number | null }>(
      await manager.query(
        `SELECT receives_commission, default_type::text AS default_type, default_value
           FROM professional_commission_settings WHERE tenant_id = $1 AND professional_id = $2`,
        [tenantId, professionalId],
      ),
    );
    if (!linha) return { stored: false, settings: CONFIGURACAO_SEM_LINHA };
    const settings: CommissionSettings = {
      receivesCommission: linha.receives_commission,
      defaultRule: linha.default_type === null ? null : { type: linha.default_type, value: Number(linha.default_value) },
    };
    return { stored: true, settings };
  }

  private async travarAlvo(manager: EntityManager, tenantId: string, professionalId: string, serviceId: string) {
    const profissional = await this.travarProfissional(manager, tenantId, professionalId);
    const [servico] = linhasDe<{ id: string; name: string }>(
      await manager.query('SELECT id, name FROM services WHERE tenant_id = $1 AND id = $2', [tenantId, serviceId]),
    );
    if (!servico) throw new NotFoundException(SERVICE_NOT_FOUND_MESSAGE);
    const [anterior] = linhasDe<StoredRule>(
      await manager.query(
        `SELECT type::text AS type, value FROM commission_rules WHERE tenant_id = $1 AND professional_id = $2 AND service_id = $3`,
        [tenantId, professionalId, serviceId],
      ),
    );
    return { profissional, servico, anterior: anterior ? { type: anterior.type, value: Number(anterior.value) } : null };
  }

  private async auditar(
    manager: EntityManager,
    userId: string,
    tenantId: string,
    profissional: { id: string; name: string },
    servico: { id: string; name: string },
    anterior: StoredRule | null,
    nova: StoredRule | null,
    now: Date,
  ) {
    const antes = anterior ? ruleToView(anterior) : null;
    const depois = nova ? ruleToView(nova) : null;
    await recordAudit(
      manager,
      {
        action: 'COMMISSION_RULE_CHANGED',
        actor: await loadActor(manager, userId),
        tenantId,
        summary: `Comissão de ${profissional.name} em ${servico.name}: ${descrever(antes)} → ${descrever(depois)}.`,
        previousData: { professionalId: profissional.id, serviceId: servico.id, rule: antes },
        newData: { professionalId: profissional.id, serviceId: servico.id, rule: depois },
      },
      now,
    );
  }

  private async lerRegras(manager: EntityManager, tenantId: string, professionalId: string): Promise<ProfessionalRulesView> {
    const [profissional] = linhasDe<{ id: string; name: string; active: boolean }>(
      await manager.query('SELECT id, name, active FROM professionals WHERE tenant_id = $1 AND id = $2', [
        tenantId,
        professionalId,
      ]),
    );
    if (!profissional) throw new NotFoundException(PROFESSIONAL_NOT_FOUND_MESSAGE);
    const linhas = linhasDe<{
      id: string;
      name: string;
      price_cents: number | null;
      active: boolean;
      linked: boolean;
      type: StoredRule['type'] | null;
      value: number | null;
      updated_at: Date | null;
    }>(
      await manager.query(
        `SELECT s.id, s.name, s.price_cents, s.active,
                EXISTS (SELECT 1 FROM professional_services ps WHERE ps.tenant_id = s.tenant_id
                  AND ps.professional_id = $2 AND ps.service_id = s.id) AS linked,
                cr.type::text AS type, cr.value, cr.updated_at
           FROM services s
           LEFT JOIN commission_rules cr ON cr.tenant_id = s.tenant_id AND cr.professional_id = $2 AND cr.service_id = s.id
          WHERE s.tenant_id = $1
            AND (cr.id IS NOT NULL OR EXISTS (SELECT 1 FROM professional_services ps WHERE ps.tenant_id = s.tenant_id
              AND ps.professional_id = $2 AND ps.service_id = s.id))
          ORDER BY s.name, s.id`,
        [tenantId, professionalId],
      ),
    );
    const { settings } = await this.lerConfiguracao(manager, tenantId, professionalId);
    const excecoes: StoredException[] = linhas.flatMap((l) =>
      l.type === null ? [] : [{ serviceId: l.id, rule: { type: l.type, value: Number(l.value) } }],
    );
    return {
      exceptionsFingerprint: impressaoDasExcecoes(excecoes),
      professional: profissional,
      settings: {
        receivesCommission: settings.receivesCommission,
        defaultRule: settings.defaultRule ? ruleToView(settings.defaultRule) : null,
      },
      services: linhas.map((l) => {
        const excecao: StoredRule | null = l.type === null ? null : { type: l.type, value: Number(l.value) };
        const efetiva = regraEfetiva(excecao, settings.defaultRule);
        return {
          service: {
            id: l.id,
            name: l.name,
            priceCents: l.price_cents === null ? null : Number(l.price_cents),
            active: l.active,
          },
          linked: l.linked,
          rule: excecao ? ruleToView(excecao) : null,
          effective: { source: efetiva.scope, rule: efetiva.rule ? ruleToView(efetiva.rule) : null },
          updatedAt: l.updated_at ? new Date(l.updated_at).toISOString() : null,
        };
      }),
    };
  }
}
