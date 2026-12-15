// Central de mensagens: envio MANUAL pelo WhatsApp do funcionário (etapa 3,
// docs/plans/whatsapp-semiautomatico-etapa-3.md).
//
// A fila é a mesma das mensagens automáticas (`notification_jobs`, gravada
// pelo agendador da reserva): mesmos horários, mesma quantidade, mesma
// conferência (`motivoParaNaoEnviar`, com a autorização do número da etapa 2).
// Aqui só se reserva, declara e lê. Nenhuma chamada externa: o link `wa.me`
// é montado pela tela, com o telefone que o `abrir` devolve.
//
// Toda ação é uma transação curta, na ordem de travas do executor e da
// reserva: reserva (`FOR SHARE`), tarefa (`FOR UPDATE`), tentativa, cadastro
// do cliente (`FOR SHARE`) e, por último, a trava da preferência do número.
//
// Limite: o WhatsApp não informa se a mensagem saiu. "Enviada" é uma
// declaração do funcionário. A central impede duas aberturas ao mesmo tempo,
// mas não impede escrever direto no WhatsApp.
//
// Nada aqui escreve log; o telefone só sai na resposta do `abrir`, para quem
// já o vê na agenda.
import { ConflictException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { resolveAuthorizedTenant } from '../common/tenant-authorization.js';
import { linhasDe } from '../common/linhas-de.js';
import { FeatureKey } from '../entities/enums/feature-key.enum.js';
import { generateId } from '../entities/common/generate-id.js';
import type { AppointmentStatus } from '../entities/enums/appointment-status.enum.js';
import type { TenantStatus } from '../entities/enums/tenant-status.enum.js';
import {
  eventoAtualDoNumero,
  mesmoNumero,
  tiposAtuaisDosNumeros,
  travarPreferenciaDoNumero,
} from '../consumers/whatsapp-consent-rules.js';
import { motivoParaNaoEnviar, type SituacaoDaReserva } from './notification-dispatcher.js';
import type { TipoDeNotificacao } from './notification-policy.js';
import { MANUAL_WHATSAPP_FORBIDDEN_MESSAGE, canUseManualWhatsapp } from './manual-whatsapp-access.js';
import type { AbrirMensagemDto } from './manual-whatsapp.dto.js';
import {
  DURACAO_DA_TENTATIVA_MS,
  JANELA_DA_CENTRAL_MS,
  JANELA_DAS_MINHAS_ABERTURAS_MS,
  LIMITE_POR_GRUPO,
  alertaDaTarefa,
  decidirAbertura,
  decidirDeclaracao,
  decidirLiberacao,
  decidirReabertura,
  grupoDaTarefa,
  reservaAtiva,
  type AlertaDaTarefa,
  type DesfechoDaTentativa,
  type Grupo,
  type Tentativa,
} from './manual-whatsapp-rules.js';

export const TAREFA_NAO_ENCONTRADA_MESSAGE = 'Mensagem não encontrada.';
export const TENTATIVA_NAO_ENCONTRADA_MESSAGE = 'Abertura não encontrada.';

/** Textos das recusas; a tela decide pelo `code`. */
export const MENSAGENS_DAS_RECUSAS: Readonly<Record<string, string>> = {
  TAREFA_INVALIDADA: 'Esta mensagem não vale mais: o agendamento mudou ou foi cancelado.',
  JA_ENVIADA: 'Esta mensagem já foi declarada como enviada.',
  AUTORIZACAO_RETIRADA: 'O cliente retirou a autorização para confirmações e lembretes pelo WhatsApp.',
  SEM_AUTORIZACAO: 'Este número não tem autorização registrada para confirmações e lembretes pelo WhatsApp.',
  SEM_TELEFONE: 'O cliente não tem um telefone válido cadastrado.',
  FORA_DO_PRAZO: 'O prazo desta mensagem já passou.',
  AINDA_NAO_E_HORA: 'Esta mensagem ainda não está no horário de envio.',
  EM_ENVIO_POR_OUTRA_PESSOA: 'Outra pessoa abriu esta mensagem e ainda não respondeu se enviou.',
  EM_ENVIO_POR_VOCE: 'Você já abriu esta mensagem, em outra aba ou antes. Responda se enviou antes de abrir de novo.',
  ABERTA_ANTES_SEM_CONFIRMACAO:
    'Esta mensagem foi aberta anteriormente, mas o envio não foi confirmado. Verifique antes de enviar novamente.',
  TELEFONE_ALTERADO:
    'O envio foi para o número anterior. O cliente tem um número novo; confira antes de enviar de novo.',
  ABERTURA_ENCERRADA:
    'Esta abertura já terminou (passaram 5 minutos, foi respondida ou substituída). Atualize a lista antes de abrir de novo.',
  OUTRA_DECLARACAO_DE_ENVIO:
    'Alguém declarou ter enviado esta mensagem depois que você a abriu. Confira antes de enviar.',
};

/** Código da recusa a partir do motivo do executor. */
export function codigoDoMotivo(motivo: string): string {
  switch (motivo) {
    case 'AUTORIZACAO_RETIRADA':
    case 'SEM_AUTORIZACAO':
    case 'FORA_DO_PRAZO':
      return motivo;
    case 'ATENDIMENTO_JA_COMECOU':
      return 'FORA_DO_PRAZO';
    case 'TELEFONE_INVALIDO':
      return 'SEM_TELEFONE';
    default:
      return 'TAREFA_INVALIDADA';
  }
}

function recusa(code: string, extra: Record<string, unknown> = {}): ConflictException {
  return new ConflictException({ statusCode: 409, code, message: MENSAGENS_DAS_RECUSAS[code] ?? code, ...extra });
}

interface LinhaDaTarefa {
  id: string;
  appointment_id: string;
  kind: TipoDeNotificacao;
  appointment_start_at: Date | string;
  scheduled_for: Date | string;
  not_after: Date | string;
  status: string;
  manual_attempt_id: string | null;
}

interface LinhaDaTentativa {
  id: string;
  job_id: string;
  user_id: string;
  user_name: string;
  phone_normalized: string;
  appointment_start_at: Date | string;
  opened_at: Date | string;
  expires_at: Date | string;
  outcome: DesfechoDaTentativa | null;
  outcome_at: Date | string | null;
}

interface LinhaDaReserva {
  status: AppointmentStatus;
  start_at: Date | string;
  consumer_id: string;
  consumer_name: string;
  whatsapp_normalized: string | null;
  timezone: string;
  tenant_status: TenantStatus;
  unit_name: string;
}

const data = (v: Date | string) => new Date(v);

function tentativaDaLinha(l: LinhaDaTentativa): Tentativa {
  return {
    id: l.id,
    userId: l.user_id,
    userName: l.user_name,
    openedAt: data(l.opened_at),
    expiresAt: data(l.expires_at),
    outcome: l.outcome,
    outcomeAt: l.outcome_at ? data(l.outcome_at) : null,
  };
}

const COLUNAS_DA_TENTATIVA = `m.id, m.job_id, m.user_id, u.name AS user_name, m.phone_normalized,
  m.appointment_start_at, m.opened_at, m.expires_at, m.outcome, m.outcome_at`;

export interface ReservaDaMensagem {
  por: string;
  desde: string;
  expiraEm: string;
  /** Só quando a reserva é de quem pediu. */
  tentativaId: string | null;
  minha: boolean;
}

export interface AlertaDaMensagem {
  tipo: AlertaDaTarefa['tipo'];
  por: string;
  em: string;
}

export interface MensagemDaCentral {
  id: string;
  tipo: TipoDeNotificacao;
  grupo: Grupo;
  cliente: string;
  /** Início do atendimento que o texto cita. */
  inicio: string;
  programadaPara: string;
  prazo: string;
  reserva: ReservaDaMensagem | null;
  alerta: AlertaDaMensagem | null;
  /** Enviadas: quem declarou e quando. */
  declarada: { por: string; em: string } | null;
}

export interface MinhaAbertura {
  tentativaId: string;
  tarefaId: string;
  tipo: TipoDeNotificacao;
  cliente: string;
  inicio: string;
  abertaEm: string;
  expiraEm: string;
  /** Ainda é a tentativa vigente da tarefa. */
  vigente: boolean;
}

export interface CentralDeMensagens {
  /** Relógio do servidor: a tela calcula o desvio do aparelho. */
  agora: string;
  fusoHorario: string | null;
  pendentes: MensagemDaCentral[];
  proximas: MensagemDaCentral[];
  enviadas: MensagemDaCentral[];
  vencidas: MensagemDaCentral[];
  /** Aberturas de quem pede ainda sem resposta (ex.: voltou do WhatsApp no
   * celular e a página recarregou). */
  minhasAberturas: MinhaAbertura[];
}

export interface AberturaDaMensagem {
  tentativaId: string;
  expiraEm: string;
  /** Telefone atual do cliente (normalizado), para o link `wa.me`. */
  telefone: string;
  tipo: TipoDeNotificacao;
  cliente: string;
  estabelecimento: string;
  inicio: string;
  fusoHorario: string;
  /** Relógio do servidor nesta conferência. "Hoje" e "amanhã" do texto saem
   * da data local (no fuso do estabelecimento) deste instante, nunca do
   * relógio do aparelho. */
  conferidoEm: string;
  /** Tentativa própria substituída por esta ("Abrir de novo"). */
  substituida: string | null;
  /** `true` quando é a MESMA tentativa reaberta ("Reabrir WhatsApp"). */
  reaberta?: boolean;
}

export type SituacaoDaDeclaracao = 'ENVIADA' | 'FORA_DA_RESERVA' | 'JA_RESPONDIDA';

export interface RespostaDaDeclaracao {
  situacao: SituacaoDaDeclaracao;
  /** O desfecho gravado na tentativa. */
  desfecho: DesfechoDaTentativa;
}

export interface RespostaDaLiberacao {
  liberada: boolean;
}

@Injectable()
export class ManualWhatsappService {
  constructor(
    private readonly dataSource: DataSource,
    @Optional()
    private readonly agora: () => Date = () => new Date(),
  ) {}

  private async autorizar(userId: string, tenantId: string): Promise<string> {
    const authorized = await resolveAuthorizedTenant(this.dataSource.manager, userId, tenantId, {
      permitido: canUseManualWhatsapp,
      mensagemProibido: MANUAL_WHATSAPP_FORBIDDEN_MESSAGE,
      recurso: FeatureKey.AGENDA,
    });
    return authorized.tenantId;
  }

  // ---------------------------------------------------------------- leitura

  async listar(userId: string, tenantId: string): Promise<CentralDeMensagens> {
    const tenant = await this.autorizar(userId, tenantId);
    const manager = this.dataSource.manager;
    const agora = this.agora();
    const desde = new Date(agora.getTime() - JANELA_DA_CENTRAL_MS);
    const ate = new Date(agora.getTime() + JANELA_DA_CENTRAL_MS);

    const linhas = linhasDe<LinhaDaTarefa & Omit<LinhaDaReserva, 'status'> & { appointment_status: AppointmentStatus }>(
      await manager.query(
        `SELECT j.id, j.appointment_id, j.kind, j.appointment_start_at, j.scheduled_for, j.not_after,
                j.status, j.manual_attempt_id,
                a.status AS appointment_status, a.start_at, a.consumer_id,
                c.name AS consumer_name, c.whatsapp_normalized,
                t.timezone, t.status AS tenant_status, u.name AS unit_name
           FROM notification_jobs j
           JOIN appointments a ON a.tenant_id = j.tenant_id AND a.id = j.appointment_id
           JOIN consumers c ON c.tenant_id = a.tenant_id AND c.id = a.consumer_id
           JOIN tenants t ON t.id = j.tenant_id
           JOIN units u ON u.tenant_id = a.tenant_id AND u.id = a.unit_id
          WHERE j.tenant_id = $1
            AND j.status IN ('SCHEDULED', 'MANUAL_CLAIMED', 'MANUAL_SENT')
            AND j.not_after > $2
            AND j.scheduled_for <= $3
          ORDER BY j.scheduled_for, j.id
          LIMIT 1000`,
        [tenant, desde, ate],
      ),
    );

    const ids = linhas.map((l) => l.id);
    const tentativasPorTarefa = new Map<string, Tentativa[]>();
    if (ids.length > 0) {
      const tentativas = linhasDe<LinhaDaTentativa>(
        await manager.query(
          `SELECT ${COLUNAS_DA_TENTATIVA}
             FROM notification_manual_attempts m
             JOIN users u ON u.id = m.user_id
            WHERE m.tenant_id = $1 AND m.job_id = ANY($2::varchar[])
            ORDER BY m.opened_at, m.id`,
          [tenant, ids],
        ),
      );
      for (const l of tentativas) {
        const lista = tentativasPorTarefa.get(l.job_id) ?? [];
        lista.push(tentativaDaLinha(l));
        tentativasPorTarefa.set(l.job_id, lista);
      }
    }

    const tipos = await tiposAtuaisDosNumeros(
      manager,
      tenant,
      linhas.map((l) => l.whatsapp_normalized).filter((t): t is string => !!t),
    );

    const central: CentralDeMensagens = {
      agora: agora.toISOString(),
      fusoHorario: linhas[0]?.timezone ?? (await this.fusoDoEstabelecimento(manager, tenant)),
      pendentes: [],
      proximas: [],
      enviadas: [],
      vencidas: [],
      minhasAberturas: [],
    };

    for (const l of linhas) {
      const tentativas = tentativasPorTarefa.get(l.id) ?? [];
      const situacao: SituacaoDaReserva = {
        status: l.appointment_status,
        start_at: data(l.start_at),
        consumer_name: l.consumer_name,
        whatsapp_normalized: l.whatsapp_normalized,
        consentimento: l.whatsapp_normalized ? (tipos.get(l.whatsapp_normalized) ?? null) : null,
        timezone: l.timezone,
        tenant_status: l.tenant_status,
        unit_name: l.unit_name,
      };
      // Prazos medidos na hora de envio: o grupo decide o tempo.
      const elegivel =
        motivoParaNaoEnviar(
          { appointment_start_at: data(l.appointment_start_at), not_after: data(l.not_after) },
          situacao,
          data(l.scheduled_for),
        ) === null;
      const vigente = tentativas.find((t) => t.id === l.manual_attempt_id) ?? null;
      const declaradaEm = l.status === 'MANUAL_SENT' ? (vigente?.outcomeAt ?? null) : null;
      const grupo = grupoDaTarefa({
        status: l.status,
        scheduledFor: data(l.scheduled_for),
        notAfter: data(l.not_after),
        agora,
        elegivel,
        teveTentativa: tentativas.length > 0,
        declaradaEm,
      });
      if (!grupo) continue;
      const ativa = reservaAtiva({ status: l.status, manualAttemptId: l.manual_attempt_id }, tentativas, agora);
      const alerta = grupo === 'ENVIADAS' ? null : alertaDaTarefa(tentativas, new Set(), ativa);
      const item: MensagemDaCentral = {
        id: l.id,
        tipo: l.kind,
        grupo,
        cliente: l.consumer_name,
        inicio: data(l.appointment_start_at).toISOString(),
        programadaPara: data(l.scheduled_for).toISOString(),
        prazo: data(l.not_after).toISOString(),
        reserva: ativa
          ? {
              por: ativa.userName,
              desde: ativa.openedAt.toISOString(),
              expiraEm: ativa.expiresAt.toISOString(),
              tentativaId: ativa.userId === userId ? ativa.id : null,
              minha: ativa.userId === userId,
            }
          : null,
        alerta: alerta ? { tipo: alerta.tipo, por: alerta.por, em: alerta.em.toISOString() } : null,
        declarada:
          grupo === 'ENVIADAS' && vigente && declaradaEm
            ? { por: vigente.userName, em: declaradaEm.toISOString() }
            : null,
      };
      const destino =
        grupo === 'PENDENTES'
          ? central.pendentes
          : grupo === 'PROXIMAS'
            ? central.proximas
            : grupo === 'ENVIADAS'
              ? central.enviadas
              : central.vencidas;
      if (destino.length < LIMITE_POR_GRUPO) destino.push(item);
    }
    // Mais recentes primeiro nas abas do passado.
    central.enviadas.sort((a, b) => (b.declarada?.em ?? '').localeCompare(a.declarada?.em ?? ''));
    central.vencidas.sort((a, b) => b.prazo.localeCompare(a.prazo));

    central.minhasAberturas = await this.minhasAberturas(manager, tenant, userId, agora);
    return central;
  }

  private async fusoDoEstabelecimento(manager: EntityManager, tenant: string): Promise<string | null> {
    const [linha] = linhasDe<{ timezone: string }>(
      await manager.query(`SELECT timezone FROM tenants WHERE id = $1`, [tenant]),
    );
    return linha?.timezone ?? null;
  }

  private async minhasAberturas(
    manager: EntityManager,
    tenant: string,
    userId: string,
    agora: Date,
  ): Promise<MinhaAbertura[]> {
    const linhas = linhasDe<{
      id: string;
      job_id: string;
      kind: TipoDeNotificacao;
      consumer_name: string;
      appointment_start_at: Date | string;
      opened_at: Date | string;
      expires_at: Date | string;
      vigente: boolean;
    }>(
      await manager.query(
        `SELECT m.id, m.job_id, j.kind, c.name AS consumer_name, m.appointment_start_at,
                m.opened_at, m.expires_at,
                (j.status = 'MANUAL_CLAIMED' AND j.manual_attempt_id = m.id) AS vigente
           FROM notification_manual_attempts m
           JOIN notification_jobs j ON j.tenant_id = m.tenant_id AND j.id = m.job_id
           JOIN appointments a ON a.tenant_id = j.tenant_id AND a.id = j.appointment_id
           JOIN consumers c ON c.tenant_id = a.tenant_id AND c.id = a.consumer_id
          WHERE m.tenant_id = $1 AND m.user_id = $2 AND m.outcome IS NULL AND m.opened_at > $3
          ORDER BY m.opened_at DESC
          LIMIT ${LIMITE_POR_GRUPO}`,
        [tenant, userId, new Date(agora.getTime() - JANELA_DAS_MINHAS_ABERTURAS_MS)],
      ),
    );
    return linhas.map((l) => ({
      tentativaId: l.id,
      tarefaId: l.job_id,
      tipo: l.kind,
      cliente: l.consumer_name,
      inicio: data(l.appointment_start_at).toISOString(),
      abertaEm: data(l.opened_at).toISOString(),
      expiraEm: data(l.expires_at).toISOString(),
      vigente: l.vigente === true,
    }));
  }

  // ------------------------------------------------------------- travas

  /** Tarefa, reserva (`FOR SHARE`), tarefa (`FOR UPDATE`): ordem do executor. */
  private async travarTarefa(tx: EntityManager, tenant: string, jobId: string): Promise<LinhaDaTarefa> {
    const [antes] = linhasDe<{ appointment_id: string }>(
      await tx.query(`SELECT appointment_id FROM notification_jobs WHERE tenant_id = $1 AND id = $2`, [tenant, jobId]),
    );
    if (!antes) throw new NotFoundException(TAREFA_NAO_ENCONTRADA_MESSAGE);
    await tx.query(`SELECT 1 FROM appointments WHERE tenant_id = $1 AND id = $2 FOR SHARE`, [
      tenant,
      antes.appointment_id,
    ]);
    const [tarefa] = linhasDe<LinhaDaTarefa>(
      await tx.query(
        `SELECT id, appointment_id, kind, appointment_start_at, scheduled_for, not_after, status, manual_attempt_id
           FROM notification_jobs WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
        [tenant, jobId],
      ),
    );
    if (!tarefa) throw new NotFoundException(TAREFA_NAO_ENCONTRADA_MESSAGE);
    return tarefa;
  }

  /** Reserva e cliente (`FOR SHARE`), depois a trava da preferência do número
   * (sempre por último) e o evento atual dele. */
  private async situacaoTravada(
    tx: EntityManager,
    tenant: string,
    appointmentId: string,
  ): Promise<SituacaoDaReserva & { consumer_id: string }> {
    const [linha] = linhasDe<LinhaDaReserva>(
      await tx.query(
        `SELECT a.status, a.start_at, a.consumer_id, c.name AS consumer_name, c.whatsapp_normalized,
                t.timezone, t.status AS tenant_status, u.name AS unit_name
           FROM appointments a
           JOIN consumers c ON c.tenant_id = a.tenant_id AND c.id = a.consumer_id
           JOIN tenants t ON t.id = a.tenant_id
           JOIN units u ON u.tenant_id = a.tenant_id AND u.id = a.unit_id
          WHERE a.tenant_id = $1 AND a.id = $2
          FOR SHARE OF a, c`,
        [tenant, appointmentId],
      ),
    );
    if (!linha) throw new NotFoundException(TAREFA_NAO_ENCONTRADA_MESSAGE);
    let consentimento: 'OPT_IN' | 'OPT_OUT' | null = null;
    if (linha.whatsapp_normalized) {
      await travarPreferenciaDoNumero(tx, tenant, linha.whatsapp_normalized);
      consentimento = (await eventoAtualDoNumero(tx, tenant, linha.whatsapp_normalized))?.kind ?? null;
    }
    return { ...linha, start_at: data(linha.start_at), consentimento };
  }

  private async tentativas(tx: EntityManager, tenant: string, jobId: string): Promise<Tentativa[]> {
    return linhasDe<LinhaDaTentativa>(
      await tx.query(
        `SELECT ${COLUNAS_DA_TENTATIVA}
           FROM notification_manual_attempts m
           JOIN users u ON u.id = m.user_id
          WHERE m.tenant_id = $1 AND m.job_id = $2
          ORDER BY m.opened_at, m.id`,
        [tenant, jobId],
      ),
    ).map(tentativaDaLinha);
  }

  /** A tentativa de QUEM PEDE nesta tarefa, travada. De outra pessoa: 404. */
  private async minhaTentativa(
    tx: EntityManager,
    tenant: string,
    jobId: string,
    tentativaId: string,
    userId: string,
  ): Promise<LinhaDaTentativa> {
    const [linha] = linhasDe<LinhaDaTentativa>(
      await tx.query(
        `SELECT ${COLUNAS_DA_TENTATIVA}
           FROM notification_manual_attempts m
           JOIN users u ON u.id = m.user_id
          WHERE m.tenant_id = $1 AND m.job_id = $2 AND m.id = $3 AND m.user_id = $4
          FOR UPDATE OF m`,
        [tenant, jobId, tentativaId, userId],
      ),
    );
    if (!linha) throw new NotFoundException(TENTATIVA_NAO_ENCONTRADA_MESSAGE);
    return linha;
  }

  private async gravarDesfecho(
    tx: EntityManager,
    tenant: string,
    tentativaId: string,
    desfecho: DesfechoDaTentativa,
    agora: Date,
  ): Promise<void> {
    await tx.query(
      `UPDATE notification_manual_attempts SET outcome = $3, outcome_at = $4 WHERE tenant_id = $1 AND id = $2`,
      [tenant, tentativaId, desfecho, agora],
    );
  }

  /** A tarefa volta a ficar livre, sem tentativa vigente. */
  private async soltarTarefa(tx: EntityManager, tenant: string, jobId: string, agora: Date): Promise<void> {
    await tx.query(
      `UPDATE notification_jobs SET status = 'SCHEDULED', manual_attempt_id = NULL, updated_at = $3
        WHERE tenant_id = $1 AND id = $2 AND status = 'MANUAL_CLAIMED'`,
      [tenant, jobId, agora],
    );
  }

  // -------------------------------------------------------------- abrir

  async abrir(userId: string, tenantId: string, jobId: string, dto: AbrirMensagemDto): Promise<AberturaDaMensagem> {
    const tenant = await this.autorizar(userId, tenantId);
    return this.dataSource.transaction(async (tx) => {
      const agora = this.agora();
      const tarefa = await this.travarTarefa(tx, tenant, jobId);
      if (tarefa.status === 'MANUAL_SENT') throw recusa('JA_ENVIADA');
      if (tarefa.status !== 'SCHEDULED' && tarefa.status !== 'MANUAL_CLAIMED') throw recusa('TAREFA_INVALIDADA');
      const situacao = await this.situacaoTravada(tx, tenant, tarefa.appointment_id);

      const motivo = motivoParaNaoEnviar(
        { appointment_start_at: data(tarefa.appointment_start_at), not_after: data(tarefa.not_after) },
        situacao,
        agora,
      );
      if (motivo) throw recusa(codigoDoMotivo(motivo));
      if (data(tarefa.scheduled_for).getTime() > agora.getTime()) throw recusa('AINDA_NAO_E_HORA');

      const tentativas = await this.tentativas(tx, tenant, jobId);
      const decisao = decidirAbertura({
        tarefa: { status: tarefa.status, manualAttemptId: tarefa.manual_attempt_id },
        tentativas,
        userId,
        agora,
        substituirTentativa: dto.substituirTentativa,
        cienteDaAberturaAnterior: dto.cienteDaAberturaAnterior === true,
      });
      if (decisao.tipo === 'EM_ENVIO_POR_OUTRA_PESSOA') {
        throw recusa(decisao.tipo, { por: decisao.ativa.userName, desde: decisao.ativa.openedAt.toISOString() });
      }
      if (decisao.tipo === 'EM_ENVIO_POR_VOCE') {
        throw recusa(decisao.tipo, {
          tentativaId: decisao.ativa.id,
          desde: decisao.ativa.openedAt.toISOString(),
        });
      }
      if (decisao.tipo === 'ABERTA_ANTES_SEM_CONFIRMACAO') {
        throw recusa(decisao.tipo, {
          alerta: { tipo: decisao.alerta.tipo, por: decisao.alerta.por, em: decisao.alerta.em.toISOString() },
        });
      }

      const telefone = situacao.whatsapp_normalized as string;
      const tentativaId = generateId();
      const expiraEm = new Date(agora.getTime() + DURACAO_DA_TENTATIVA_MS);
      await tx.query(
        `INSERT INTO notification_manual_attempts
           (id, tenant_id, job_id, user_id, phone_normalized, appointment_start_at, opened_at, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [tentativaId, tenant, jobId, userId, telefone, data(tarefa.appointment_start_at), agora, expiraEm],
      );
      await tx.query(
        `UPDATE notification_jobs SET status = 'MANUAL_CLAIMED', manual_attempt_id = $3, updated_at = $4
          WHERE tenant_id = $1 AND id = $2`,
        [tenant, jobId, tentativaId, agora],
      );
      return {
        tentativaId,
        expiraEm: expiraEm.toISOString(),
        telefone,
        tipo: tarefa.kind,
        cliente: situacao.consumer_name,
        estabelecimento: situacao.unit_name,
        inicio: data(tarefa.appointment_start_at).toISOString(),
        fusoHorario: situacao.timezone,
        conferidoEm: agora.toISOString(),
        substituida: decisao.substituida,
      };
    });
  }

  // ------------------------------------------------------------ reabrir

  /**
   * "Reabrir WhatsApp": devolve o link de novo pela MESMA tentativa, sem
   * renovar os 5 minutos e sem escrever nada. Antes, confere tudo outra vez,
   * com as mesmas travas do `abrir`: permissão (relida), tarefa e tentativa
   * (da própria pessoa, vigente e no prazo), outra declaração de envio,
   * situação e horário da reserva, autorização e telefone atuais.
   */
  async reabrir(userId: string, tenantId: string, jobId: string, tentativaId: string): Promise<AberturaDaMensagem> {
    const tenant = await this.autorizar(userId, tenantId);
    return this.dataSource.transaction(async (tx) => {
      const agora = this.agora();
      const tarefa = await this.travarTarefa(tx, tenant, jobId);
      const linha = await this.minhaTentativa(tx, tenant, jobId, tentativaId, userId);
      const situacao = await this.situacaoTravada(tx, tenant, tarefa.appointment_id);
      const tentativa = tentativaDaLinha(linha);

      // Prazos medidos AGORA: o link é uma entrega nova do telefone.
      const motivo = motivoParaNaoEnviar(
        { appointment_start_at: data(tarefa.appointment_start_at), not_after: data(tarefa.not_after) },
        situacao,
        agora,
      );
      const mesmoTelefone =
        !!situacao.whatsapp_normalized && (await mesmoNumero(tx, linha.phone_normalized, situacao.whatsapp_normalized));
      const decisao = decidirReabertura({
        tarefa: { status: tarefa.status, manualAttemptId: tarefa.manual_attempt_id },
        tentativa,
        tentativas: await this.tentativas(tx, tenant, jobId),
        agora,
        horarioMudou: data(linha.appointment_start_at).getTime() !== data(tarefa.appointment_start_at).getTime(),
        motivo,
        mesmoTelefone,
      });
      if (decisao.tipo === 'MOTIVO') throw recusa(codigoDoMotivo(decisao.motivo));
      if (decisao.tipo === 'RECUSADA') throw recusa(decisao.code);

      return {
        tentativaId: tentativa.id,
        expiraEm: tentativa.expiresAt.toISOString(),
        telefone: situacao.whatsapp_normalized as string,
        tipo: tarefa.kind,
        cliente: situacao.consumer_name,
        estabelecimento: situacao.unit_name,
        inicio: data(tarefa.appointment_start_at).toISOString(),
        fusoHorario: situacao.timezone,
        conferidoEm: agora.toISOString(),
        substituida: null,
        reaberta: true,
      };
    });
  }

  // ----------------------------------------------------------- declarar

  async declararEnvio(
    userId: string,
    tenantId: string,
    jobId: string,
    tentativaId: string,
  ): Promise<RespostaDaDeclaracao> {
    const tenant = await this.autorizar(userId, tenantId);
    // A recusa é decidida dentro da transação, mas lançada DEPOIS do commit:
    // o registro do possível envio na tentativa nunca é desfeito.
    const resultado = await this.dataSource.transaction(async (tx) => {
      const agora = this.agora();
      const tarefa = await this.travarTarefa(tx, tenant, jobId);
      const tentativa = await this.minhaTentativa(tx, tenant, jobId, tentativaId, userId);
      const situacao = await this.situacaoTravada(tx, tenant, tarefa.appointment_id);

      // Prazos medidos na ABERTURA: o envio aconteceu entre ela e agora. O
      // horário citado no texto é o da tentativa.
      const abertaEm = data(tentativa.opened_at);
      let motivo = motivoParaNaoEnviar(
        { appointment_start_at: data(tentativa.appointment_start_at), not_after: data(tarefa.not_after) },
        situacao,
        abertaEm,
      );
      if (!motivo && data(tentativa.appointment_start_at).getTime() !== data(tarefa.appointment_start_at).getTime()) {
        motivo = 'HORARIO_ALTERADO';
      }
      const mesmoTelefone =
        !!situacao.whatsapp_normalized && (await mesmoNumero(tx, tentativa.phone_normalized, situacao.whatsapp_normalized));

      const decisao = decidirDeclaracao({
        tarefa: { status: tarefa.status, manualAttemptId: tarefa.manual_attempt_id },
        tentativa: { id: tentativa.id, outcome: tentativa.outcome },
        motivo,
        mesmoTelefone,
      });

      switch (decisao.tipo) {
        case 'JA_RESPONDIDA':
          return { resposta: { situacao: 'JA_RESPONDIDA' as const, desfecho: decisao.outcome } };
        case 'ENVIADA':
          await this.gravarDesfecho(tx, tenant, tentativa.id, 'DECLARED_SENT', agora);
          await tx.query(
            `UPDATE notification_jobs
                SET status = 'MANUAL_SENT', outcome_reason = 'ENVIO_MANUAL_DECLARADO', finished_at = $3, updated_at = $3
              WHERE tenant_id = $1 AND id = $2`,
            [tenant, jobId, agora],
          );
          return { resposta: { situacao: 'ENVIADA' as const, desfecho: 'DECLARED_SENT' as const } };
        case 'FORA_DA_RESERVA':
          await this.gravarDesfecho(tx, tenant, tentativa.id, 'LATE_DECLARED_SENT', agora);
          return { resposta: { situacao: 'FORA_DA_RESERVA' as const, desfecho: 'LATE_DECLARED_SENT' as const } };
        case 'TELEFONE_ALTERADO':
          await this.gravarDesfecho(tx, tenant, tentativa.id, 'SENT_TO_PREVIOUS_PHONE', agora);
          await this.soltarTarefa(tx, tenant, jobId, agora);
          return { erro: recusa('TELEFONE_ALTERADO', { registrada: true }) };
        case 'RECUSADA':
          await this.gravarDesfecho(tx, tenant, tentativa.id, 'LATE_DECLARED_SENT', agora);
          await this.soltarTarefa(tx, tenant, jobId, agora);
          return { erro: recusa(codigoDoMotivo(decisao.motivo), { registrada: true }) };
      }
    });
    if ('erro' in resultado && resultado.erro) throw resultado.erro;
    return (resultado as { resposta: RespostaDaDeclaracao }).resposta;
  }

  // ------------------------------------------------------------ liberar

  async liberar(userId: string, tenantId: string, jobId: string, tentativaId: string): Promise<RespostaDaLiberacao> {
    const tenant = await this.autorizar(userId, tenantId);
    return this.dataSource.transaction(async (tx) => {
      const agora = this.agora();
      const tarefa = await this.travarTarefa(tx, tenant, jobId);
      const tentativa = await this.minhaTentativa(tx, tenant, jobId, tentativaId, userId);
      const decisao = decidirLiberacao({
        tarefa: { status: tarefa.status, manualAttemptId: tarefa.manual_attempt_id },
        tentativa: { id: tentativa.id, outcome: tentativa.outcome },
      });
      if (decisao.tipo === 'NADA') return { liberada: false };
      await this.gravarDesfecho(tx, tenant, tentativa.id, 'RELEASED', agora);
      if (decisao.tipo === 'LIBERAR_TAREFA') await this.soltarTarefa(tx, tenant, jobId, agora);
      return { liberada: decisao.tipo === 'LIBERAR_TAREFA' };
    });
  }
}

