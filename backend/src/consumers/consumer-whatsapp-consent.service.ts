// Preferência de mensagens automáticas pelo WhatsApp na ficha do cliente
// (docs/plans/whatsapp-oficial-etapa-2-consentimento.md, seções 3 a 6).
//
// - A preferência é do NÚMERO, por estabelecimento, pela equivalência de
//   número (`whatsapp-consent-rules.ts`). Vale para todos os cadastros do
//   estabelecimento com o número equivalente.
// - Ler: quem consulta clientes. Aceite e nova autorização: quem gerencia
//   clientes. Retirada pedida pelo cliente: quem gerencia OU só consulta (D6,
//   `canRecordWhatsappOptOut`), com a declaração marcada e auditoria.
// - Uma transação por registro: trava do telefone, linha do cadastro
//   (`FOR UPDATE`), lápide, versão, telefone e, por último, a trava da
//   preferência do número. Idempotente pelo estado: se o evento atual já é o
//   pedido, devolve a situação sem gravar.
// - Nada aqui escreve log. A auditoria nunca leva o telefone.
// - Esta etapa não liga envio: `envioAutomaticoAtivo` é sempre `false` até a
//   habilitação por estabelecimento existir.
import { ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { resolveAuthorizedTenant } from '../common/tenant-authorization.js';
import { linhasDe } from '../common/linhas-de.js';
import { FeatureKey } from '../entities/enums/feature-key.enum.js';
import { loadActor } from '../accounts/actor.js';
import { recordAudit } from '../accounts/audit.js';
import {
  CONSUMERS_FORBIDDEN_MESSAGE,
  canManageConsumers,
  canRecordWhatsappOptOut,
  canViewConsumers,
} from './consumer-access.js';
import { clienteAlterado, clienteUnificado, travarTelefoneDoCliente } from './consumer-rules.js';
import { CONSUMER_NOT_FOUND_MESSAGE } from './consumers.service.js';
import type { WhatsappConsentDto } from './consumer-whatsapp-consent.dto.js';
import {
  ORIGEM_RETIRADA_PELO_ESTABELECIMENTO,
  cadastrosComONumero,
  eventoAtualDoNumero,
  historicoDoNumero,
  instanteDoNovoEvento,
  origemDoAceite,
  retiradaAlterada,
  retiradaAnterior,
  semTelefoneParaMensagens,
  travarPreferenciaDoNumero,
  type EventoDoNumero,
  type TipoDoEvento,
} from './whatsapp-consent-rules.js';

export type SituacaoDoWhatsapp = 'AUTORIZADO' | 'RETIRADO' | 'SEM_REGISTRO' | 'SEM_TELEFONE';

export interface EventoDaFicha {
  id: string;
  tipo: TipoDoEvento;
  origem: string;
  em: string;
  registradoPor: string | null;
}

export interface WhatsappConsentView {
  situacao: SituacaoDoWhatsapp;
  /** O evento que decide a situação, ou `null` sem registro. */
  atual: EventoDaFicha | null;
  cadastrosComOMesmoNumero: number;
  /** Mais recentes primeiro; no máximo `LIMITE_DO_HISTORICO`. */
  historico: EventoDaFicha[];
  totalNoHistorico: number;
  /** Versão do cadastro que a tela manda de volta no registro. */
  updatedAt: string;
  /** O envio automático ainda não está ligado para nenhum estabelecimento. */
  envioAutomaticoAtivo: false;
  /** Fuso do estabelecimento (IANA): a tela mostra data e hora dos eventos nele. */
  fusoHorario: string;
  /** `true` quando este pedido gravou um evento novo (só no registro). */
  gravado?: boolean;
}

interface LinhaDoCadastro {
  id: string;
  whatsapp_normalized: string | null;
  updated_at: Date | string;
  merged_into_consumer_id: string | null;
}

function situacaoDoEvento(evento: EventoDoNumero | null): SituacaoDoWhatsapp {
  if (!evento) return 'SEM_REGISTRO';
  return evento.kind === 'OPT_IN' ? 'AUTORIZADO' : 'RETIRADO';
}

@Injectable()
export class ConsumerWhatsappConsentService {
  constructor(
    private readonly dataSource: DataSource,
    @Optional()
    private readonly agora: () => Date = () => new Date(),
  ) {}

  async get(userId: string, tenantId: string, consumerId: string): Promise<WhatsappConsentView> {
    const manager = this.dataSource.manager;
    const authorized = await resolveAuthorizedTenant(manager, userId, tenantId, {
      permitido: canViewConsumers,
      mensagemProibido: CONSUMERS_FORBIDDEN_MESSAGE,
      recurso: FeatureKey.CONSUMIDORES,
    });
    const cadastro = await this.cadastro(manager, authorized.tenantId, consumerId, false);
    if (cadastro.merged_into_consumer_id) throw clienteUnificado(cadastro.merged_into_consumer_id);
    return this.view(manager, authorized.tenantId, cadastro);
  }

  async record(
    userId: string,
    tenantId: string,
    consumerId: string,
    dto: WhatsappConsentDto,
  ): Promise<WhatsappConsentView> {
    // A permissão mínima (retirada) prova o vínculo; o aceite exige gerenciar.
    const authorized = await resolveAuthorizedTenant(this.dataSource.manager, userId, tenantId, {
      permitido: canRecordWhatsappOptOut,
      mensagemProibido: CONSUMERS_FORBIDDEN_MESSAGE,
      recurso: FeatureKey.CONSUMIDORES,
    });
    if (dto.tipo === 'OPT_IN' && !canManageConsumers(authorized.subject, authorized.overrides ?? [])) {
      throw new ForbiddenException(CONSUMERS_FORBIDDEN_MESSAGE);
    }
    const tenant = authorized.tenantId;

    // O telefone lido antes da trava só escolhe a trava: sob ela, a versão
    // conferida garante que ele não mudou.
    const antes = await this.cadastro(this.dataSource.manager, tenant, consumerId, false);

    return this.dataSource.transaction(async (tx) => {
      if (antes.whatsapp_normalized) await travarTelefoneDoCliente(tx, tenant, antes.whatsapp_normalized);
      const cadastro = await this.cadastro(tx, tenant, consumerId, true);
      if (cadastro.merged_into_consumer_id) throw clienteUnificado(cadastro.merged_into_consumer_id);
      if (
        new Date(cadastro.updated_at).getTime() !== new Date(dto.expectedUpdatedAt).getTime() ||
        cadastro.whatsapp_normalized !== antes.whatsapp_normalized
      ) {
        throw clienteAlterado();
      }
      const telefone = cadastro.whatsapp_normalized;
      if (!telefone) throw semTelefoneParaMensagens();

      await travarPreferenciaDoNumero(tx, tenant, telefone);
      const atual = await eventoAtualDoNumero(tx, tenant, telefone);

      let origem: string;
      let operacao: 'ACEITE' | 'NOVA_AUTORIZACAO' | 'RETIRADA';
      if (dto.tipo === 'OPT_OUT') {
        if (atual?.kind === 'OPT_OUT') return this.view(tx, tenant, cadastro, false);
        origem = ORIGEM_RETIRADA_PELO_ESTABELECIMENTO;
        operacao = 'RETIRADA';
      } else {
        if (atual?.kind === 'OPT_IN') return this.view(tx, tenant, cadastro, false);
        if (dto.retomada) {
          if (atual?.kind !== 'OPT_OUT' || atual.id !== dto.retomada.idDaRetirada) throw retiradaAlterada(atual);
          operacao = 'NOVA_AUTORIZACAO';
        } else {
          if (atual?.kind === 'OPT_OUT') throw retiradaAnterior(atual);
          operacao = 'ACEITE';
        }
        origem = origemDoAceite(dto.canal, dto.retomada !== undefined);
      }

      const quando = instanteDoNovoEvento(this.agora(), atual);
      const [gravado] = linhasDe<{ id: string }>(
        await tx.query(
          `INSERT INTO whatsapp_consent_events
             (tenant_id, whatsapp_normalized, kind, source, occurred_at, consumer_id, recorded_by_user_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           RETURNING id`,
          [tenant, telefone, dto.tipo, origem, quando, consumerId, userId],
        ),
      );

      // Sem telefone e sem nome do cliente: só o cadastro, a operação, o
      // canal e, na nova autorização, a retirada substituída.
      await recordAudit(
        tx,
        {
          action: 'CONSUMER_WHATSAPP_CONSENT',
          actor: await loadActor(tx, userId),
          tenantId: tenant,
          summary:
            operacao === 'RETIRADA'
              ? 'Cliente pediu para não receber mensagens automáticas pelo WhatsApp.'
              : operacao === 'NOVA_AUTORIZACAO'
                ? 'Nova autorização de mensagens automáticas pelo WhatsApp, depois de retirada.'
                : 'Autorização de mensagens automáticas pelo WhatsApp registrada.',
          previousData: { consumerId, situacao: situacaoDoEvento(atual) },
          newData: {
            consumerId,
            operacao,
            eventoId: String(gravado.id),
            ...(dto.tipo === 'OPT_IN' ? { canal: dto.canal } : {}),
            ...(operacao === 'NOVA_AUTORIZACAO' ? { retiradaSubstituida: atual!.id } : {}),
          },
        },
        // Hora real do registro, como as demais auditorias de clientes; o
        // evento usa o relógio do serviço (ver instanteDoNovoEvento).
        new Date(),
      );
      return this.view(tx, tenant, cadastro, true);
    });
  }

  private async cadastro(
    manager: EntityManager,
    tenantId: string,
    consumerId: string,
    travar: boolean,
  ): Promise<LinhaDoCadastro> {
    const [linha] = linhasDe<LinhaDoCadastro>(
      await manager.query(
        `SELECT id, whatsapp_normalized, updated_at, merged_into_consumer_id
           FROM consumers WHERE tenant_id = $1 AND id = $2
           ${travar ? 'FOR UPDATE' : ''}`,
        [tenantId, consumerId],
      ),
    );
    if (!linha) throw new NotFoundException(CONSUMER_NOT_FOUND_MESSAGE);
    return linha;
  }

  private async view(
    manager: EntityManager,
    tenantId: string,
    cadastro: LinhaDoCadastro,
    gravado?: boolean,
  ): Promise<WhatsappConsentView> {
    const [fuso] = linhasDe<{ timezone: string }>(
      await manager.query(`SELECT timezone FROM tenants WHERE id = $1`, [tenantId]),
    );
    const base = {
      updatedAt: new Date(cadastro.updated_at).toISOString(),
      envioAutomaticoAtivo: false as const,
      fusoHorario: fuso.timezone,
      ...(gravado === undefined ? {} : { gravado }),
    };
    const telefone = cadastro.whatsapp_normalized;
    if (!telefone) {
      return { ...base, situacao: 'SEM_TELEFONE', atual: null, cadastrosComOMesmoNumero: 0, historico: [], totalNoHistorico: 0 };
    }
    const { eventos, total } = await historicoDoNumero(manager, tenantId, telefone);
    const atual = await eventoAtualDoNumero(manager, tenantId, telefone);
    const daFicha = (e: EventoDoNumero & { recordedByName?: string | null }): EventoDaFicha => ({
      id: e.id,
      tipo: e.kind,
      origem: e.source,
      em: e.occurredAt.toISOString(),
      registradoPor: e.recordedByName ?? null,
    });
    const atualComNome = atual ? (eventos.find((e) => e.id === atual.id) ?? atual) : null;
    return {
      ...base,
      situacao: situacaoDoEvento(atual),
      atual: atualComNome ? daFicha(atualComNome) : null,
      cadastrosComOMesmoNumero: await cadastrosComONumero(manager, tenantId, telefone),
      historico: eventos.map(daFicha),
      totalNoHistorico: total,
    };
  }
}
