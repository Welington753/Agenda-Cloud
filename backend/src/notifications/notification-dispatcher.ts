// Executor das notificações programadas. Roda FORA de qualquer requisição de
// usuário, chamado pelo comando avulso da fila (`executar-fila.ts`), que um
// agendador externo dispara — nunca por `setInterval`/timer em memória: o que
// garante que nada se perde é a tabela, não o processo.
//
// Ciclo de UMA tarefa:
//
//  1. RESERVA (um UPDATE ... FOR UPDATE SKIP LOCKED): a linha vira
//     `PROCESSING` para este executor, com concessão por tempo. Dois
//     executores nunca pegam a mesma linha.
//  2. CONFERÊNCIA, numa transação curta com a reserva travada `FOR SHARE`:
//     situação atual (CONFIRMED), início vigente igual ao programado,
//     atendimento ainda no futuro, dentro do prazo, cliente com autorização
//     de contato e telefone utilizável. Falhou: `SKIPPED` com o motivo.
//     Passou: `SENDING`, gravado e COMMITADO antes de qualquer chamada
//     externa — e só se a concessão da tarefa ainda comporta a chamada
//     inteira (tempo máximo do envio + margem para gravar o resultado). Quem
//     cancela a reserva trava a mesma linha `FOR UPDATE`, então ou a
//     conferência vê o cancelamento, ou o cancelamento acontece depois da
//     decisão de enviar (janela residual documentada no plano).
//  3. ENVIO, fora de transação.
//  4. RESULTADO: `SENT` (aceita pelo provedor — NÃO é entrega), `FAILED`,
//     de volta à fila com espera crescente (recusa temporária), `UNCERTAIN`
//     (sem resposta conclusiva de provedor não idempotente) ou de volta à
//     fila SEM gastar tentativa (recusa que não é da tarefa: o lote para).
//
// A reserva NUNCA é alterada aqui: falha do provedor não muda status, horário
// nem nada do agendamento.
//
// Entrega exatamente uma vez NÃO é prometida: entre o provedor aceitar e o
// resultado ser gravado, o processo pode morrer. Essa linha fica `SENDING` e,
// vencida a concessão, vira `UNCERTAIN` (ou volta à fila, se o provedor for
// idempotente pela chave da tarefa).
import type { DataSource } from 'typeorm';
import { TenantStatus } from '../entities/enums/tenant-status.enum.js';
import { AppointmentStatus } from '../entities/enums/appointment-status.enum.js';
import { montarMensagem, telefoneInternacional } from './notification-messages.js';
import { linhasDe } from '../common/linhas-de.js';
import { eventoAtualDoNumero, motivoDaPreferencia } from '../consumers/whatsapp-consent-rules.js';
import {
  devolverReservasNaoProcessadas,
  reservarTarefasVencidas,
  resolverEnviosAbandonados,
  transicionar,
  type TarefaDeNotificacao,
} from './notification-jobs.repository.js';
import type { MensagemParaEnviar, ProvedorWhatsapp, ResultadoDoEnvio } from './whatsapp-provider.js';

/** Espera antes da nova tentativa, por número de tentativas já feitas. */
const ESPERA_POR_TENTATIVA_MIN = [1, 5, 30, 120];
const MINUTO_MS = 60_000;
/** Concessão padrão de uma reserva (`locked_until`). */
export const CONCESSAO_PADRAO_MS = 5 * MINUTO_MS;
/** Folga, além do tempo máximo do envio, para gravar o resultado antes de a
 * concessão vencer. */
export const MARGEM_DE_FINALIZACAO_PADRAO_MS = 30_000;

/** Erro gravado quando o provedor lança em vez de devolver um resultado: a
 * mensagem da exceção nunca vai para o banco nem para log (poderia conter
 * dado do pedido). */
export const ERRO_DE_EXCECAO_DO_PROVEDOR = 'EXCECAO_DO_PROVEDOR';

export interface OpcoesDoExecutor {
  /** Desligado por padrão: sem isto, `processarLote` não toca em nada. */
  envioHabilitado?: boolean;
  provedor?: ProvedorWhatsapp | null;
  /** Identificador deste executor (aparece em `locked_by`). */
  executor: string;
  agora?: () => Date;
  limite?: number;
  concessaoMs?: number;
  maximoDeTentativas?: number;
  /** Nenhum envio começa se não couber inteiro antes disto (fim do tempo do
   * comando). */
  prazoFinal?: Date | null;
  /** Pedido de parada (sinal do sistema): termina a tarefa em andamento e
   * devolve o resto. */
  deveParar?: () => boolean;
  /** Tempo máximo de UMA chamada ao provedor. */
  timeoutDoEnvioMs?: number;
  /** Folga para gravar o resultado (padrão: 30 s). */
  margemDeFinalizacaoMs?: number;
}

export interface ResumoDoLote {
  desativado: boolean;
  reservadas: number;
  aceitas: number;
  puladas: number;
  falhas: number;
  incertas: number;
  reprogramadas: number;
  perdidas: number;
  /** Voltaram à fila sem gastar tentativa porque o lote foi interrompido. */
  interrompidas: number;
  /** Reservadas e devolvidas sem começar (tempo, parada, lote interrompido). */
  devolvidas: number;
  abandonadasResolvidas: number;
  /** Recusa explícita que não é da tarefa (conta, token, template, código
   * novo): nada mais foi enviado neste lote. */
  interrompido: boolean;
  /** Limite de taxa da conta: nada mais foi enviado neste lote. */
  pausadoPorLimite: boolean;
  /** Nem reservou: sem tempo para um envio inteiro, ou pedido de parada. */
  semTempoOuParado: boolean;
  /** Códigos de erro e de ressalva, com quantidade. Nunca dado pessoal. */
  ocorrencias: Record<string, number>;
}

export function resumoVazio(): ResumoDoLote {
  return {
    desativado: false,
    reservadas: 0,
    aceitas: 0,
    puladas: 0,
    falhas: 0,
    incertas: 0,
    reprogramadas: 0,
    perdidas: 0,
    interrompidas: 0,
    devolvidas: 0,
    abandonadasResolvidas: 0,
    interrompido: false,
    pausadoPorLimite: false,
    semTempoOuParado: false,
    ocorrencias: {},
  };
}

type Desfecho = 'aceitas' | 'puladas' | 'falhas' | 'incertas' | 'reprogramadas' | 'perdidas' | 'interrompidas';

export interface SituacaoDaReserva {
  status: AppointmentStatus;
  start_at: Date;
  consumer_name: string;
  whatsapp_normalized: string | null;
  /** Evento atual de preferência do NÚMERO que vai receber, pela
   * equivalência de número (`whatsapp-consent-rules.ts`), ou `null`. */
  consentimento: 'OPT_IN' | 'OPT_OUT' | null;
  timezone: string;
  tenant_status: TenantStatus;
  unit_name: string;
}

const ESTABELECIMENTO_ATIVO: ReadonlySet<TenantStatus> = new Set([
  TenantStatus.ACTIVE,
  TenantStatus.TRIAL,
]);

/** Motivo para NÃO enviar, ou `null` quando tudo confere. */
export function motivoParaNaoEnviar(
  tarefa: Pick<TarefaDeNotificacao, 'appointment_start_at' | 'not_after'>,
  situacao: SituacaoDaReserva | null,
  agora: Date,
): string | null {
  if (!situacao) return 'RESERVA_INEXISTENTE';
  if (!ESTABELECIMENTO_ATIVO.has(situacao.tenant_status)) return 'ESTABELECIMENTO_INATIVO';
  if (situacao.status !== AppointmentStatus.CONFIRMED) return 'RESERVA_NAO_CONFIRMADA';
  if (new Date(situacao.start_at).getTime() !== new Date(tarefa.appointment_start_at).getTime()) {
    return 'HORARIO_ALTERADO';
  }
  if (agora.getTime() >= new Date(situacao.start_at).getTime()) return 'ATENDIMENTO_JA_COMECOU';
  if (agora.getTime() > new Date(tarefa.not_after).getTime()) return 'FORA_DO_PRAZO';
  // D7: `AUTORIZACAO_RETIRADA` com retirada; `SEM_AUTORIZACAO` sem registro.
  const preferencia = motivoDaPreferencia(situacao.consentimento ? { kind: situacao.consentimento } : null);
  if (preferencia) return preferencia;
  if (!telefoneInternacional(situacao.whatsapp_normalized)) return 'TELEFONE_INVALIDO';
  return null;
}

function anotar(resumo: ResumoDoLote, codigo: string | undefined): void {
  if (!codigo) return;
  resumo.ocorrencias[codigo] = (resumo.ocorrencias[codigo] ?? 0) + 1;
}

export class ExecutorDeNotificacoes {
  private readonly agora: () => Date;
  private readonly limite: number;
  private readonly concessaoMs: number;
  private readonly maximoDeTentativas: number;
  private readonly folgaDoEnvioMs: number;

  constructor(
    private readonly dataSource: DataSource,
    private readonly opcoes: OpcoesDoExecutor,
  ) {
    this.agora = opcoes.agora ?? (() => new Date());
    this.limite = opcoes.limite ?? 20;
    this.concessaoMs = opcoes.concessaoMs ?? CONCESSAO_PADRAO_MS;
    this.maximoDeTentativas = opcoes.maximoDeTentativas ?? 5;
    this.folgaDoEnvioMs =
      (opcoes.timeoutDoEnvioMs ?? 0) + (opcoes.margemDeFinalizacaoMs ?? MARGEM_DE_FINALIZACAO_PADRAO_MS);
  }

  async processarLote(): Promise<ResumoDoLote> {
    const resumo = resumoVazio();
    const provedor = this.opcoes.provedor;
    if (!this.opcoes.envioHabilitado || !provedor) return { ...resumo, desativado: true };

    const inicio = this.agora();
    resumo.abandonadasResolvidas = await resolverEnviosAbandonados(
      this.dataSource.manager,
      inicio,
      provedor.idempotente,
      this.maximoDeTentativas,
    );
    // Sem tempo para um envio inteiro: nem reserva.
    if (this.devePararAntesDaProxima(resumo)) return { ...resumo, semTempoOuParado: true };

    const tarefas = await reservarTarefasVencidas(
      this.dataSource.manager,
      this.opcoes.executor,
      inicio,
      this.limite,
      this.concessaoMs,
    );
    resumo.reservadas = tarefas.length;

    try {
      for (const tarefa of tarefas) {
        if (this.devePararAntesDaProxima(resumo)) break;
        const desfecho = await this.processar(tarefa, provedor, resumo);
        if (desfecho) resumo[desfecho] += 1;
      }
    } catch (erro) {
      // O lote caiu (ex.: banco). Tenta devolver o que não começou; se nem
      // isso der, a concessão vence e a linha é retomada. O erro original
      // segue.
      try {
        await devolverReservasNaoProcessadas(this.dataSource.manager, this.opcoes.executor, this.agora());
      } catch {
        // Sem esconder o erro original.
      }
      throw erro;
    }
    // O que foi reservado e não começou volta para a fila, sem gastar
    // tentativa.
    resumo.devolvidas = await devolverReservasNaoProcessadas(
      this.dataSource.manager,
      this.opcoes.executor,
      this.agora(),
    );
    return resumo;
  }

  /** Instante mínimo até o qual a concessão precisa valer para um envio
   * começar agora: o envio inteiro e a gravação do resultado cabem nela. */
  private concessaoMinima(agora: Date): Date {
    return new Date(agora.getTime() + this.folgaDoEnvioMs);
  }

  private devePararAntesDaProxima(resumo: ResumoDoLote): boolean {
    if (resumo.interrompido || resumo.pausadoPorLimite) return true;
    if (this.opcoes.deveParar?.()) return true;
    const prazoFinal = this.opcoes.prazoFinal;
    return !!prazoFinal && this.concessaoMinima(this.agora()).getTime() > prazoFinal.getTime();
  }

  /** `null`: a tarefa não começou (fica para a devolução no fim do lote). */
  private async processar(
    tarefa: TarefaDeNotificacao,
    provedor: ProvedorWhatsapp,
    resumo: ResumoDoLote,
  ): Promise<Desfecho | null> {
    const executor = this.opcoes.executor;

    // Concessão DESTA tarefa: o lote pode ter andado devagar (provedor
    // lento) e a reserva, feita no início, estar perto de vencer. Enviar
    // agora arriscaria outro executor retomar a linha no meio da chamada.
    if (
      tarefa.locked_until &&
      new Date(tarefa.locked_until).getTime() < this.concessaoMinima(this.agora()).getTime()
    ) {
      return null;
    }

    // 2. Conferência + decisão, numa transação curta.
    const decisao = await this.dataSource.transaction(async (tx) => {
      const agora = this.agora();
      const [linha] = linhasDe<Omit<SituacaoDaReserva, 'consentimento'>>(
        await tx.query(
          `SELECT a.status, a.start_at, c.name AS consumer_name, c.whatsapp_normalized,
                  t.timezone, t.status AS tenant_status, u.name AS unit_name
             FROM appointments a
             JOIN consumers c ON c.tenant_id = a.tenant_id AND c.id = a.consumer_id
             JOIN tenants t ON t.id = a.tenant_id
             JOIN units u ON u.tenant_id = a.tenant_id AND u.id = a.unit_id
            WHERE a.tenant_id = $1 AND a.id = $2
            FOR SHARE OF a`,
          [tarefa.tenant_id, tarefa.appointment_id],
        ),
      );

      // Preferência do NÚMERO que vai receber, neste estabelecimento, pela
      // equivalência de número (formas de 8 e 9 dígitos): evento mais
      // recente; no empate, a retirada; sem evento, não envia. Trocar o
      // telefone do cadastro não leva a autorização do número antigo para o
      // novo. Lida na mesma transação, depois da reserva.
      const situacao: SituacaoDaReserva | null = linha
        ? {
            ...linha,
            consentimento: linha.whatsapp_normalized
              ? ((await eventoAtualDoNumero(tx, tarefa.tenant_id, linha.whatsapp_normalized))?.kind ?? null)
              : null,
          }
        : null;

      const motivo = motivoParaNaoEnviar(tarefa, situacao, agora);
      if (motivo) {
        const ok = await transicionar(
          tx,
          { id: tarefa.id, executor, de: 'PROCESSING' },
          { status: 'SKIPPED', agora, motivo },
        );
        return ok ? ('puladas' as const) : ('perdidas' as const);
      }

      const inicio = new Date(situacao!.start_at);
      const { parametros, parametrosNomeados, texto } = montarMensagem(tarefa.kind, {
        nomeDoCliente: situacao!.consumer_name,
        estabelecimento: situacao!.unit_name,
        inicio,
        timezone: situacao!.timezone,
      });
      const mensagem: MensagemParaEnviar = {
        para: telefoneInternacional(situacao!.whatsapp_normalized)!,
        modelo: tarefa.kind,
        parametros,
        parametrosNomeados,
        texto,
        chaveDeIdempotencia: tarefa.dedupe_key,
        referencia: tarefa.id,
      };
      // Decisão de enviar gravada ANTES da chamada externa — e só se a
      // concessão atual ainda comporta o envio inteiro.
      const ok = await transicionar(
        tx,
        { id: tarefa.id, executor, de: 'PROCESSING' },
        {
          status: 'SENDING',
          agora,
          concessaoAte: new Date(agora.getTime() + this.concessaoMs),
          concessaoMinima: this.concessaoMinima(agora),
        },
      );
      return ok ? mensagem : ('perdidas' as const);
    });

    if (typeof decisao === 'string') return decisao;

    // 3. Envio, fora de transação.
    let resultado: ResultadoDoEnvio;
    try {
      resultado = await provedor.enviar(decisao);
    } catch {
      resultado = { tipo: 'incerta', erro: ERRO_DE_EXCECAO_DO_PROVEDOR };
    }

    // 4. Resultado.
    const agora = this.agora();
    const daLinha = { id: tarefa.id, executor, de: 'SENDING' as const };
    const manager = this.dataSource.manager;

    if (resultado.tipo === 'aceita') {
      // Aceita pela API — não é entrega. Retida ou pausada pela Meta também
      // é aceita: o motivo fica gravado e a tarefa nunca volta à fila.
      await transicionar(manager, daLinha, {
        status: 'SENT',
        agora,
        idDaMensagem: resultado.idDaMensagem,
        motivo: resultado.motivo ?? null,
      });
      anotar(resumo, resultado.motivo);
      return 'aceitas';
    }

    anotar(resumo, resultado.erro);

    if (resultado.tipo === 'interromper') {
      await transicionar(manager, daLinha, {
        status: 'SCHEDULED',
        agora,
        erro: resultado.erro,
        devolverTentativa: true,
      });
      resumo.interrompido = true;
      return 'interrompidas';
    }

    if (resultado.tipo === 'recusada' && resultado.pausarLote) resumo.pausadoPorLimite = true;

    const espera = ESPERA_POR_TENTATIVA_MIN[Math.min(tarefa.attempts - 1, ESPERA_POR_TENTATIVA_MIN.length - 1)];
    const novaTentativa = new Date(agora.getTime() + espera * MINUTO_MS);
    const cabeNoPrazo = novaTentativa.getTime() <= new Date(tarefa.not_after).getTime();
    const podeRepetir =
      tarefa.attempts < this.maximoDeTentativas &&
      cabeNoPrazo &&
      (resultado.tipo === 'recusada' ? !resultado.definitiva : provedor.idempotente);

    if (podeRepetir) {
      await transicionar(manager, daLinha, {
        status: 'SCHEDULED',
        agora,
        erro: resultado.erro,
        reprogramarPara: novaTentativa,
      });
      return 'reprogramadas';
    }

    if (resultado.tipo === 'incerta') {
      await transicionar(manager, daLinha, {
        status: 'UNCERTAIN',
        agora,
        motivo: 'RESULTADO_INCERTO',
        erro: resultado.erro,
      });
      return 'incertas';
    }

    await transicionar(manager, daLinha, {
      status: 'FAILED',
      agora,
      motivo: resultado.definitiva ? 'RECUSA_DEFINITIVA' : 'TENTATIVAS_ESGOTADAS',
      erro: resultado.erro,
    });
    return 'falhas';
  }
}
