// Caixas independentes (docs/plans/permissoes-individuais.md, seções 4.2 a 4.6).
//
// MEU CAIXA (o próprio, identificado pela conta, nunca por texto digitado):
// - abrir com valor inicial opcional: um caixa aberto por pessoa (índice
//   único parcial) e só com o controle de caixa ativo (gatilho e serviço);
//   repetir com a mesma chave devolve o caixa aberto;
// - entrada e sangria no próprio caixa aberto, com observação opcional, cada
//   uma com a própria permissão; a sangria tem três níveis e usa a
//   autorização pontual de sempre (approvals/), nunca outra. Mesma chave com
//   o mesmo corpo devolve o movimento; com outro corpo, `CHAVE_REUTILIZADA`;
// - conferência (prévia com versão) e fechamento com o dinheiro contado e a
//   diferença. O fechamento trava o caixa com FOR UPDATE: espera os
//   movimentos em andamento (que travam o caixa com FOR SHARE) e grava a
//   fotografia, que nada reescreve depois. Quem chega depois recebe
//   `CAIXA_FECHADO`.
// - Depois de fechar, quem não é dono não consulta mais o resumo nem os
//   movimentos: o caixa fechado responde 404, também por endereço direto.
//
// CAIXAS (só o dono): lista com filtros, detalhe com a fotografia e os
// movimentos, e o encerramento do caixa de outra pessoa, com o valor contado
// ou "encerrado sem conferência" (diferença desconhecida, nunca zero).
import { Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { DataSource } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { loadActor } from '../accounts/actor.js';
import { recordAudit } from '../accounts/audit.js';
import type { ApprovalDto } from '../approvals/approval.dto.js';
import {
  autorizacaoInvalida,
  autorizacaoNaoSeAplica,
  autorizadoPor,
  confirmarAutorizadorNaTransacao,
  verificarAutorizador,
  type ApprovalContext,
  type VerifiedApprover,
} from '../approvals/approval-verification.js';
import { isUniqueViolation } from '../auth/unique-violation.js';
import type { AccessSubject } from '../common/access-evaluation.js';
import { actionMode, needsApproval } from '../common/approval-access.js';
import { linhasDe } from '../common/linhas-de.js';
import { resolveAuthorizedTenant, type AuthorizedTenant, type PermissionOverrideLike } from '../common/tenant-authorization.js';
import { generateId } from '../entities/common/generate-id.js';
import { CHAVE_EM_USO, CHAVE_REUTILIZADA, conflito, numero } from '../stock/stock-common.js';
import {
  CASH_CLOSE_FORBIDDEN_MESSAGE,
  CASH_ENTRY_FORBIDDEN_MESSAGE,
  CASH_FORBIDDEN_MESSAGE,
  CASH_OPEN_FORBIDDEN_MESSAGE,
  CASH_OWNER_ONLY_MESSAGE,
  CASH_WITHDRAWAL_FORBIDDEN_MESSAGE,
  canAddCash,
  canCloseCash,
  canOpenCash,
  canUseOwnCash,
  canWithdrawCash,
  isCashOwner,
} from './cash-access.js';
import { activationReleased, caixaAbertoDe, controleDeCaixa } from './cash-control.js';
import {
  diferencaDoFechamento,
  resumoDoCaixa,
  ticketMedio,
  trocoDe,
  versaoDaConferencia,
  type MovimentoParaConta,
  type ResumoDoCaixa,
  type TotalPorForma,
} from './cash-math.js';
import type { CashMovementDto, CashSessionListQueryDto, CloseCashSessionDto, OpenCashSessionDto } from './cash.dto.js';

/** Teto de movimentos devolvidos com um caixa (o resumo conta todos). */
export const LIMITE_DE_MOVIMENTOS = 500;
/** Teto da lista de caixas do dono. */
export const LIMITE_DA_LISTA_DE_CAIXAS = 100;

export const CASH_SESSION_NOT_FOUND_MESSAGE = 'Caixa não encontrado.';
const caixaNaoEncontrado = () => new NotFoundException(CASH_SESSION_NOT_FOUND_MESSAGE);
const controleInativo = () =>
  conflito('CONTROLE_DE_CAIXA_INATIVO', 'O controle de caixa não está ativo neste estabelecimento.');
const caixaFechado = () => conflito('CAIXA_FECHADO', 'Este caixa já foi fechado. Atualize a página.');

/** Entra no caminho da sangria com autorização: quem a faz diretamente (para
 * ouvir que a autorização não se aplica) ou em "somente com autorização". */
const podeSangriaComAutorizacao = (s: AccessSubject, o: readonly PermissionOverrideLike[]) =>
  canWithdrawCash(s, o) || needsApproval(s, o, 'CAIXA_SANGRIA', canWithdrawCash);

function contextoDaSangria(tenantId: string, executorMembershipId: string, executorUserId: string): ApprovalContext {
  return {
    tenantId,
    executor: { userId: executorUserId, membershipId: executorMembershipId },
    action: 'CAIXA_SANGRIA',
    policyFor: () => canWithdrawCash,
  };
}

/** Impressão do corpo de uma entrada ou sangria (para a repetição). */
export function impressaoDoMovimento(d: Pick<CashMovementDto, 'kind' | 'amountCents' | 'note'>): string {
  return createHash('sha256').update(JSON.stringify([d.kind, d.amountCents, d.note ?? null])).digest('hex');
}

interface SessaoRow {
  id: string;
  number: number;
  membership_id: string;
  operator_name: string;
  opened_at: Date;
  opening_cents: string;
  open_request_key: string;
  closed_at: Date | null;
  closed_by_name: string | null;
  close_request_key: string | null;
  closed_without_count: boolean;
  counted_cents: string | null;
  expected_cash_cents: string | null;
  difference_cents: string | null;
  gross_cents: string | null;
  refunded_cents: string | null;
  entries_cents: string | null;
  withdrawals_cents: string | null;
  cash_received_cents: string | null;
  cash_refunded_cents: string | null;
  sales_count: number | null;
  sales_total_cents: string | null;
  receivable_count: number | null;
  receivable_cents: string | null;
  movements_count: number | null;
  last_movement_id: string | null;
  closing_note: string | null;
}

const SELECT_SESSAO = `
  SELECT cs.id, cs.number, cs.membership_id, ou.name AS operator_name, cs.opened_at, cs.opening_cents::text AS opening_cents,
         cs.open_request_key, cs.closed_at, cu.name AS closed_by_name, cs.close_request_key, cs.closed_without_count,
         cs.counted_cents::text AS counted_cents, cs.expected_cash_cents::text AS expected_cash_cents,
         cs.difference_cents::text AS difference_cents, cs.gross_cents::text AS gross_cents,
         cs.refunded_cents::text AS refunded_cents, cs.entries_cents::text AS entries_cents,
         cs.withdrawals_cents::text AS withdrawals_cents, cs.cash_received_cents::text AS cash_received_cents,
         cs.cash_refunded_cents::text AS cash_refunded_cents, cs.sales_count, cs.sales_total_cents::text AS sales_total_cents,
         cs.receivable_count, cs.receivable_cents::text AS receivable_cents, cs.movements_count, cs.last_movement_id,
         cs.closing_note
    FROM cash_sessions cs
    JOIN memberships om ON om.tenant_id = cs.tenant_id AND om.id = cs.membership_id
    JOIN users ou ON ou.id = om.user_id
    LEFT JOIN users cu ON cu.id = cs.closed_by_user_id`;

export interface CashMovementView {
  id: string;
  kind: 'RECEBIMENTO' | 'ESTORNO' | 'ENTRADA' | 'SANGRIA';
  origin: 'VENDA' | 'ATENDIMENTO' | null;
  amountCents: number;
  method: string;
  createdAt: string;
  actor: { name: string };
  approvedBy: { name: string } | null;
  note: string | null;
  saleId: string | null;
  appointmentId: string | null;
  /** Recebimento de venda em dinheiro: entregue e troco (troco = entregue − valor). */
  tenderedCents: number | null;
  changeCents: number | null;
  refundReason: string | null;
}

interface MovimentoRow {
  id: string;
  kind: CashMovementView['kind'];
  origin: CashMovementView['origin'];
  amount_cents: string;
  method: string;
  created_at: Date;
  actor_name: string;
  approved_name: string | null;
  note: string | null;
  sale_id: string | null;
  appointment_id: string | null;
  tendered_cents: string | null;
  refund_reason: string | null;
}

export interface CashSessionView {
  id: string;
  number: number;
  operator: { membershipId: string; name: string };
  status: 'ABERTO' | 'FECHADO';
  openedAt: string;
  openingCents: number;
  closedAt: string | null;
  closedBy: { name: string } | null;
  closedWithoutCount: boolean;
  countedCents: number | null;
  differenceCents: number | null;
  closingNote: string | null;
  summary: ResumoDoCaixa;
  /** Só do caixa aberto: a versão da conferência (seção 4.5). */
  version: string | null;
  movements: CashMovementView[];
  movementsComplete: boolean;
}

/** O que a tela de Meu caixa pode oferecer a esta pessoa. */
export interface OwnCashAbilities {
  open: boolean;
  close: boolean;
  entry: boolean;
  withdrawal: 'DIRETO' | 'COM_AUTORIZACAO' | 'BLOQUEADO';
}

@Injectable()
export class CashService {
  constructor(private readonly dataSource: DataSource) {}

  private autorizar(manager: EntityManager, userId: string, tenantId: string, permitido: AuthorizedPolicy, mensagem: string) {
    // Operar o caixa segue a regra de manutenção (seção 4.7): sem recurso.
    return resolveAuthorizedTenant(manager, userId, tenantId, { permitido, mensagemProibido: mensagem, recurso: null });
  }

  /** Meu caixa: o caixa aberto de quem pede (só o dele) e o que a tela pode
   * oferecer. O caixa fechado nunca vem: só o número e a hora do último. */
  async current(userId: string, tenantId: string) {
    const manager = this.dataSource.manager;
    const a = await this.autorizar(manager, userId, tenantId, canUseOwnCash, CASH_FORBIDDEN_MESSAGE);
    const ativo = await controleDeCaixa(manager, a.tenantId, false);
    const [aberta] = linhasDe<SessaoRow>(
      await manager.query(`${SELECT_SESSAO} WHERE cs.tenant_id = $1 AND cs.membership_id = $2 AND cs.closed_at IS NULL`, [
        a.tenantId,
        a.membershipId,
      ]),
    );
    const [ultimo] = linhasDe<{ number: number; closed_at: Date }>(
      await manager.query(
        `SELECT number, closed_at FROM cash_sessions WHERE tenant_id = $1 AND membership_id = $2 AND closed_at IS NOT NULL
          ORDER BY closed_at DESC, number DESC LIMIT 1`,
        [a.tenantId, a.membershipId],
      ),
    );
    return {
      cashControl: ativo,
      abilities: habilidades(a),
      session: aberta ? await this.view(manager, a.tenantId, aberta) : null,
      lastClosed: ultimo ? { number: ultimo.number, closedAt: new Date(ultimo.closed_at).toISOString() } : null,
    };
  }

  async open(userId: string, tenantId: string, dto: OpenCashSessionDto, now = new Date()) {
    const manager = this.dataSource.manager;
    const a = await this.autorizar(manager, userId, tenantId, canOpenCash, CASH_OPEN_FORBIDDEN_MESSAGE);
    const repetido = await this.aberturaRepetida(manager, a.tenantId, a.membershipId, dto.requestKey);
    if (repetido) return { created: false, session: repetido };
    try {
      const id = await this.dataSource.transaction(async (tx) => {
        const aa = await this.autorizar(tx, userId, tenantId, canOpenCash, CASH_OPEN_FORBIDDEN_MESSAGE);
        if (!(await controleDeCaixa(tx, aa.tenantId))) throw controleInativo();
        const [jaAberto] = await tx.query<unknown[]>(
          `SELECT 1 FROM cash_sessions WHERE tenant_id = $1 AND membership_id = $2 AND closed_at IS NULL`,
          [aa.tenantId, aa.membershipId],
        );
        if (jaAberto) throw jaAbertoErro();
        const [contador] = linhasDe<{ last_number: number }>(
          await tx.query(
            `INSERT INTO cash_session_counters (tenant_id, last_number) VALUES ($1, 1)
             ON CONFLICT (tenant_id) DO UPDATE SET last_number = cash_session_counters.last_number + 1
             RETURNING last_number`,
            [aa.tenantId],
          ),
        );
        const novo = generateId();
        await tx.query(
          `INSERT INTO cash_sessions (id, tenant_id, number, membership_id, opened_by_user_id, opened_at, opening_cents, open_request_key)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [novo, aa.tenantId, contador.last_number, aa.membershipId, userId, now, dto.openingCents, dto.requestKey],
        );
        await recordAudit(
          tx,
          {
            action: 'CASH_SESSION_OPENED',
            actor: await loadActor(tx, userId),
            tenantId: aa.tenantId,
            summary: `Caixa nº ${contador.last_number} aberto com ${(dto.openingCents / 100).toFixed(2)} na gaveta.`,
            newData: { cashSessionId: novo, number: contador.last_number, membershipId: aa.membershipId, openingCents: dto.openingCents },
          },
          now,
        );
        return novo;
      });
      return { created: true, session: await this.viewPorId(manager, a.tenantId, id) };
    } catch (error) {
      if (isUniqueViolation(error, 'uq_cash_sessions_open_request_key') || isUniqueViolation(error, 'uq_cash_sessions_open')) {
        const outro = await this.aberturaRepetida(manager, a.tenantId, a.membershipId, dto.requestKey);
        if (outro) return { created: false, session: outro };
        throw jaAbertoErro();
      }
      throw error;
    }
  }

  private async aberturaRepetida(manager: EntityManager, tenantId: string, membershipId: string, chave: string) {
    const [l] = linhasDe<{ id: string; tenant_id: string; closed: boolean }>(
      await manager.query(
        `SELECT id, tenant_id, closed_at IS NOT NULL AS closed FROM cash_sessions WHERE membership_id = $1 AND open_request_key = $2`,
        [membershipId, chave],
      ),
    );
    if (!l) return null;
    if (l.tenant_id !== tenantId) throw CHAVE_EM_USO();
    if (l.closed) throw caixaFechado();
    return this.viewPorId(manager, tenantId, l.id);
  }

  /** Entrada ou sangria no próprio caixa aberto. */
  async movement(userId: string, tenantId: string, dto: CashMovementDto, now = new Date()) {
    const manager = this.dataSource.manager;
    const comAutorizacao = dto.approval !== undefined;
    const sangria = dto.kind === 'SANGRIA';
    const politica: AuthorizedPolicy = !sangria ? canAddCash : comAutorizacao ? podeSangriaComAutorizacao : canWithdrawCash;
    const mensagem = sangria ? CASH_WITHDRAWAL_FORBIDDEN_MESSAGE : CASH_ENTRY_FORBIDDEN_MESSAGE;
    const a = await this.autorizar(manager, userId, tenantId, politica, mensagem);
    const impressao = impressaoDoMovimento(dto);
    // Repetição antes de qualquer senha: o mesmo pedido já concluído devolve o
    // movimento gravado, sem conferir a senha de novo e sem efeito duplicado.
    const repetido = await this.movimentoRepetido(manager, a.tenantId, a.membershipId, dto.requestKey, impressao);
    if (repetido) return { created: false, movement: repetido };
    const aprovado = dto.approval ? await this.autorizacaoDaSangria(manager, a, userId, dto, now) : null;
    try {
      const id = await this.dataSource.transaction(async (tx) => {
        const aa = await this.autorizar(tx, userId, tenantId, politica, mensagem);
        const t = aa.tenantId;
        if (!(await controleDeCaixa(tx, t))) throw controleInativo();
        // A sangria confere o saldo da gaveta: trava o caixa com FOR UPDATE
        // (uma sangria por vez no mesmo caixa). A entrada só soma: FOR SHARE.
        const caixa = await caixaAbertoDe(tx, t, aa.membershipId, sangria ? 'FOR UPDATE' : 'FOR SHARE');
        if (comAutorizacao) {
          if (actionMode(aa.subject, aa.overrides ?? [], 'CAIXA_SANGRIA', canWithdrawCash) !== 'COM_AUTORIZACAO') throw autorizacaoNaoSeAplica();
          if (!aprovado) throw autorizacaoInvalida();
          await confirmarAutorizadorNaTransacao(tx, contextoDaSangria(t, aa.membershipId, userId), aprovado);
        }
        if (sangria) {
          const { resumo } = await this.resumo(tx, t, caixa, await this.abertura(tx, t, caixa));
          if (dto.amountCents > resumo.expectedCashCents) {
            throw conflito(
              'SANGRIA_MAIOR_QUE_A_GAVETA',
              `A sangria não pode ser maior que o dinheiro esperado na gaveta (${(resumo.expectedCashCents / 100).toFixed(2)}).`,
              { expectedCashCents: resumo.expectedCashCents },
            );
          }
        }
        const novo = generateId();
        await tx.query(
          `INSERT INTO cash_movements (id, tenant_id, cash_session_id, kind, amount_cents, method, actor_membership_id, actor_user_id,
              approved_by_membership_id, approved_by_user_id, note, request_key, request_fingerprint, created_at)
           VALUES ($1, $2, $3, $4, $5, 'DINHEIRO', $6, $7, $8, $9, $10, $11, $12, $13)`,
          [
            novo,
            t,
            caixa,
            dto.kind,
            dto.amountCents,
            aa.membershipId,
            userId,
            aprovado?.membershipId ?? null,
            aprovado?.userId ?? null,
            dto.note,
            dto.requestKey,
            impressao,
            now,
          ],
        );
        await recordAudit(
          tx,
          {
            action: 'CASH_MOVEMENT_RECORDED',
            actor: await loadActor(tx, userId),
            tenantId: t,
            summary: `${sangria ? 'Sangria' : 'Entrada'} de ${(dto.amountCents / 100).toFixed(2)} no caixa.`,
            newData: {
              movementId: novo,
              cashSessionId: caixa,
              kind: dto.kind,
              amountCents: dto.amountCents,
              ...(aprovado ? { approvedBy: autorizadoPor(aprovado) } : {}),
            },
          },
          now,
        );
        return novo;
      });
      return { created: true, movement: await this.movimentoPorId(manager, a.tenantId, id) };
    } catch (error) {
      if (isUniqueViolation(error, 'uq_cash_movements_request_key')) {
        const outro = await this.movimentoRepetido(manager, a.tenantId, a.membershipId, dto.requestKey, impressao);
        if (outro) return { created: false, movement: outro };
        throw CHAVE_EM_USO();
      }
      throw error;
    }
  }

  /** Passo 1 da autorização da sangria, fora da transação. */
  private async autorizacaoDaSangria(
    manager: EntityManager,
    a: AuthorizedTenant,
    userId: string,
    dto: CashMovementDto,
    now: Date,
  ): Promise<VerifiedApprover> {
    if (dto.kind !== 'SANGRIA' || actionMode(a.subject, a.overrides ?? [], 'CAIXA_SANGRIA', canWithdrawCash) !== 'COM_AUTORIZACAO') {
      throw autorizacaoNaoSeAplica();
    }
    return verificarAutorizador(manager, contextoDaSangria(a.tenantId, a.membershipId, userId), dto.approval as ApprovalDto, now);
  }

  private async movimentoRepetido(manager: EntityManager, tenantId: string, membershipId: string, chave: string, impressao: string) {
    const [l] = linhasDe<{ id: string; tenant_id: string; request_fingerprint: string }>(
      await manager.query(
        `SELECT id, tenant_id, request_fingerprint FROM cash_movements WHERE actor_membership_id = $1 AND request_key = $2`,
        [membershipId, chave],
      ),
    );
    if (!l) return null;
    if (l.tenant_id !== tenantId) throw CHAVE_EM_USO();
    if (l.request_fingerprint !== impressao) throw CHAVE_REUTILIZADA();
    return this.movimentoPorId(manager, tenantId, l.id);
  }

  /** Conferência do próprio caixa aberto: os totais e a versão. */
  async closingPreview(userId: string, tenantId: string) {
    const manager = this.dataSource.manager;
    const a = await this.autorizar(manager, userId, tenantId, canUseOwnCash, CASH_FORBIDDEN_MESSAGE);
    const [aberta] = linhasDe<SessaoRow>(
      await manager.query(`${SELECT_SESSAO} WHERE cs.tenant_id = $1 AND cs.membership_id = $2 AND cs.closed_at IS NULL`, [
        a.tenantId,
        a.membershipId,
      ]),
    );
    if (!aberta) throw conflito('CAIXA_NAO_ABERTO', 'Você não tem caixa aberto.');
    const { resumo, versao } = await this.resumo(manager, a.tenantId, aberta.id, numero(aberta.opening_cents));
    return { number: aberta.number, summary: resumo, version: versao };
  }

  /** Fechar o próprio caixa aberto (quem tem fechar; o dono sempre). */
  async closeOwn(userId: string, tenantId: string, dto: CloseCashSessionDto, now = new Date()) {
    if (dto.withoutCount) {
      throw conflito('SEM_CONFERENCIA_SO_DONO', 'Só o dono encerra um caixa sem conferência, pela tela Caixas.');
    }
    const permitido: AuthorizedPolicy = (s, o) => isCashOwner(s) || canCloseCash(s, o);
    return this.dataSource.transaction(async (tx) => {
      const a = await this.autorizar(tx, userId, tenantId, permitido, CASH_CLOSE_FORBIDDEN_MESSAGE);
      const [caixa] = linhasDe<{ id: string }>(
        await tx.query(`SELECT id FROM cash_sessions WHERE tenant_id = $1 AND membership_id = $2 AND closed_at IS NULL FOR UPDATE`, [
          a.tenantId,
          a.membershipId,
        ]),
      );
      // Repetição do fechamento já feito: a mesma chave devolve o resultado,
      // antes de olhar o caixa aberto (que pode ser um caixa novo, aberto
      // depois; ele nunca é fechado por um pedido antigo).
      const [feito] = linhasDe<{ id: string }>(
        await tx.query(
          `SELECT id FROM cash_sessions WHERE tenant_id = $1 AND membership_id = $2 AND close_request_key = $3 AND closed_at IS NOT NULL`,
          [a.tenantId, a.membershipId, dto.requestKey],
        ),
      );
      if (feito) return this.resultadoDoFechamento(tx, a, feito.id, false);
      if (!caixa) throw conflito('CAIXA_NAO_ABERTO', 'Você não tem caixa aberto. Se acabou de fechar, ele já está encerrado.');
      return this.fechar(tx, a, userId, caixa.id, dto, now);
    });
  }

  /** O dono encerra um caixa (de outra pessoa, ou o próprio), com contagem
   * ou sem conferência. */
  async closeByOwner(userId: string, tenantId: string, sessionId: string, dto: CloseCashSessionDto, now = new Date()) {
    return this.dataSource.transaction(async (tx) => {
      const a = await this.autorizar(tx, userId, tenantId, (s) => isCashOwner(s), CASH_OWNER_ONLY_MESSAGE);
      const [caixa] = linhasDe<{ id: string; closed: boolean; close_request_key: string | null }>(
        await tx.query(
          `SELECT id, closed_at IS NOT NULL AS closed, close_request_key FROM cash_sessions WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
          [a.tenantId, sessionId],
        ),
      );
      if (!caixa) throw caixaNaoEncontrado();
      if (caixa.closed) {
        if (caixa.close_request_key === dto.requestKey) return this.resultadoDoFechamento(tx, a, caixa.id, false);
        throw caixaFechado();
      }
      return this.fechar(tx, a, userId, caixa.id, dto, now);
    });
  }

  /** Grava a fotografia com o caixa travado (FOR UPDATE): todos os movimentos
   * que estavam em andamento já terminaram, e nenhum outro entra. */
  private async fechar(tx: EntityManager, a: AuthorizedTenant, userId: string, caixaId: string, dto: CloseCashSessionDto, now: Date) {
    const abertura = await this.abertura(tx, a.tenantId, caixaId);
    const { resumo, versao, contagem, ultimo } = await this.resumo(tx, a.tenantId, caixaId, abertura);
    if (versao !== dto.expectedVersion) {
      throw conflito('CONFERENCIA_DESATUALIZADA', 'Houve movimento no caixa depois da conferência. Confira de novo antes de fechar.', {
        preview: { summary: resumo, version: versao },
      });
    }
    const diferenca = dto.withoutCount ? null : diferencaDoFechamento(dto.countedCents, resumo.expectedCashCents);
    await tx.query(
      `UPDATE cash_sessions
          SET closed_at = $3, closed_by_membership_id = $4, closed_by_user_id = $5, close_request_key = $6,
              closed_without_count = $7, counted_cents = $8, expected_cash_cents = $9, difference_cents = $10,
              gross_cents = $11, refunded_cents = $12, net_cents = $13, entries_cents = $14, withdrawals_cents = $15,
              cash_received_cents = $16, cash_refunded_cents = $17, sales_count = $18, sales_total_cents = $19,
              receivable_count = $20, receivable_cents = $21, movements_count = $22, last_movement_id = $23, closing_note = $24
        WHERE tenant_id = $1 AND id = $2`,
      [
        a.tenantId,
        caixaId,
        now,
        a.membershipId,
        userId,
        dto.requestKey,
        dto.withoutCount,
        dto.withoutCount ? null : dto.countedCents,
        resumo.expectedCashCents,
        diferenca,
        resumo.grossCents,
        resumo.refundedCents,
        resumo.netCents,
        resumo.entriesCents,
        resumo.withdrawalsCents,
        resumo.cashReceivedCents,
        resumo.cashRefundedCents,
        resumo.sales.count,
        resumo.sales.totalCents,
        resumo.sales.receivableCount,
        resumo.sales.receivableCents,
        contagem,
        ultimo,
        dto.note,
      ],
    );
    for (const t of resumo.byMethod) {
      await tx.query(
        `INSERT INTO cash_session_totals (tenant_id, cash_session_id, origin, method, gross_cents, gross_count, refunded_cents, refunded_count)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [a.tenantId, caixaId, t.origin, t.method, t.grossCents, t.grossCount, t.refundedCents, t.refundedCount],
      );
    }
    const [info] = linhasDe<{ number: number; membership_id: string; user_id: string }>(
      await tx.query(
        `SELECT cs.number, cs.membership_id, m.user_id FROM cash_sessions cs JOIN memberships m ON m.tenant_id = cs.tenant_id AND m.id = cs.membership_id
          WHERE cs.tenant_id = $1 AND cs.id = $2`,
        [a.tenantId, caixaId],
      ),
    );
    await recordAudit(
      tx,
      {
        action: 'CASH_SESSION_CLOSED',
        actor: await loadActor(tx, userId),
        tenantId: a.tenantId,
        targetUserId: info.user_id === userId ? null : info.user_id,
        summary: dto.withoutCount
          ? `Caixa nº ${info.number} encerrado sem conferência.`
          : `Caixa nº ${info.number} fechado: esperado ${(resumo.expectedCashCents / 100).toFixed(2)}, contado ${((dto.countedCents ?? 0) / 100).toFixed(2)}.`,
        newData: {
          cashSessionId: caixaId,
          number: info.number,
          withoutCount: dto.withoutCount,
          countedCents: dto.countedCents,
          expectedCashCents: resumo.expectedCashCents,
          differenceCents: diferenca,
          movementsCount: contagem,
        },
      },
      now,
    );
    return this.resultadoDoFechamento(tx, a, caixaId, true);
  }

  /** Resposta do fechamento: o dono recebe a fotografia; os demais, só a
   * confirmação (não consultam o caixa fechado). */
  private async resultadoDoFechamento(manager: EntityManager, a: AuthorizedTenant, caixaId: string, created: boolean) {
    const [s] = linhasDe<SessaoRow>(await manager.query(`${SELECT_SESSAO} WHERE cs.tenant_id = $1 AND cs.id = $2`, [a.tenantId, caixaId]));
    if (isCashOwner(a.subject)) return { created, closed: { number: s.number, closedAt: new Date(s.closed_at!).toISOString() }, session: await this.view(manager, a.tenantId, s) };
    return { created, closed: { number: s.number, closedAt: new Date(s.closed_at!).toISOString() }, session: null };
  }

  /** Caixas (só o dono): abertos e fechados, com filtros. */
  async list(userId: string, tenantId: string, query: CashSessionListQueryDto) {
    const manager = this.dataSource.manager;
    const a = await this.autorizar(manager, userId, tenantId, (s) => isCashOwner(s), CASH_OWNER_ONLY_MESSAGE);
    const params: unknown[] = [a.tenantId];
    const filtros = ['cs.tenant_id = $1'];
    if (query.membershipId) {
      params.push(query.membershipId);
      filtros.push(`cs.membership_id = $${params.length}`);
    }
    if (query.status === 'OPEN') filtros.push('cs.closed_at IS NULL');
    if (query.status === 'CLOSED') filtros.push('cs.closed_at IS NOT NULL');
    if (query.from) {
      params.push(query.from);
      filtros.push(`(cs.opened_at AT TIME ZONE t.timezone)::date >= $${params.length}::date`);
    }
    if (query.to) {
      params.push(query.to);
      filtros.push(`(cs.opened_at AT TIME ZONE t.timezone)::date <= $${params.length}::date`);
    }
    const linhas = linhasDe<SessaoRow>(
      await manager.query(
        `${SELECT_SESSAO} JOIN tenants t ON t.id = cs.tenant_id
          WHERE ${filtros.join(' AND ')}
          ORDER BY cs.number DESC LIMIT ${LIMITE_DA_LISTA_DE_CAIXAS + 1}`,
        params,
      ),
    );
    const sessions = [];
    for (const l of linhas.slice(0, LIMITE_DA_LISTA_DE_CAIXAS)) {
      const resumo = l.closed_at ? this.resumoGravado(l, await this.totaisGravados(manager, a.tenantId, l.id)) : (await this.resumo(manager, a.tenantId, l.id, numero(l.opening_cents))).resumo;
      sessions.push({
        id: l.id,
        number: l.number,
        operator: { membershipId: l.membership_id, name: l.operator_name },
        status: l.closed_at ? 'FECHADO' : 'ABERTO',
        openedAt: new Date(l.opened_at).toISOString(),
        closedAt: l.closed_at ? new Date(l.closed_at).toISOString() : null,
        closedWithoutCount: l.closed_without_count,
        netCents: resumo.netCents,
        expectedCashCents: resumo.expectedCashCents,
        differenceCents: l.difference_cents === null ? null : numero(l.difference_cents),
      });
    }
    const equipe = linhasDe<{ id: string; name: string }>(
      await manager.query(
        `SELECT DISTINCT m.id, u.name FROM cash_sessions cs JOIN memberships m ON m.tenant_id = cs.tenant_id AND m.id = cs.membership_id
           JOIN users u ON u.id = m.user_id WHERE cs.tenant_id = $1 ORDER BY u.name, m.id`,
        [a.tenantId],
      ),
    );
    return {
      cashControl: await controleDeCaixa(manager, a.tenantId, false),
      activationReleased: activationReleased(a.tenantId),
      sessions,
      complete: linhas.length <= LIMITE_DA_LISTA_DE_CAIXAS,
      operators: equipe.map((e) => ({ membershipId: e.id, name: e.name })),
    };
  }

  /** Detalhe de um caixa. O dono vê qualquer um; os demais, NENHUM por aqui:
   * 404, mesmo o próprio e mesmo com todas as permissões (o próprio caixa
   * aberto é lido em Meu caixa). */
  async detail(userId: string, tenantId: string, sessionId: string) {
    const manager = this.dataSource.manager;
    const a = await this.autorizar(manager, userId, tenantId, () => true, CASH_FORBIDDEN_MESSAGE);
    if (!isCashOwner(a.subject)) throw caixaNaoEncontrado();
    const [s] = linhasDe<SessaoRow>(await manager.query(`${SELECT_SESSAO} WHERE cs.tenant_id = $1 AND cs.id = $2`, [a.tenantId, sessionId]));
    if (!s) throw caixaNaoEncontrado();
    return { session: await this.view(manager, a.tenantId, s) };
  }

  // ---------------------------------------------------------------------------

  private async abertura(manager: EntityManager, tenantId: string, caixaId: string): Promise<number> {
    const [l] = linhasDe<{ opening_cents: string }>(
      await manager.query(`SELECT opening_cents::text AS opening_cents FROM cash_sessions WHERE tenant_id = $1 AND id = $2`, [tenantId, caixaId]),
    );
    return numero(l?.opening_cents);
  }

  /** Os totais de um caixa a partir dos movimentos e das vendas registradas
   * nele. */
  private async resumo(manager: EntityManager, tenantId: string, caixaId: string, abertura: number) {
    const movimentos = linhasDe<{ id: string; kind: MovimentoParaConta['kind']; origin: MovimentoParaConta['origin']; method: string; amount_cents: string }>(
      await manager.query(
        `SELECT id, kind, origin, method, amount_cents::text AS amount_cents FROM cash_movements
          WHERE tenant_id = $1 AND cash_session_id = $2 ORDER BY created_at, id`,
        [tenantId, caixaId],
      ),
    );
    const [v] = linhasDe<{ count: number; total: string; receivable_count: number; receivable: string }>(
      await manager.query(
        `SELECT count(*) FILTER (WHERE s.status = 'ATIVA')::int AS count,
                COALESCE(sum(s.total_cents) FILTER (WHERE s.status = 'ATIVA'), 0)::text AS total,
                count(*) FILTER (WHERE s.status = 'ATIVA' AND NOT EXISTS (
                  SELECT 1 FROM sale_payments sp WHERE sp.tenant_id = s.tenant_id AND sp.sale_id = s.id AND sp.refunded_at IS NULL))::int
                  AS receivable_count,
                COALESCE(sum(s.total_cents) FILTER (WHERE s.status = 'ATIVA' AND NOT EXISTS (
                  SELECT 1 FROM sale_payments sp WHERE sp.tenant_id = s.tenant_id AND sp.sale_id = s.id AND sp.refunded_at IS NULL)), 0)::text
                  AS receivable
           FROM sales s WHERE s.tenant_id = $1 AND s.cash_session_id = $2`,
        [tenantId, caixaId],
      ),
    );
    const resumo = resumoDoCaixa(
      abertura,
      movimentos.map((m) => ({ kind: m.kind, origin: m.origin, method: m.method, amountCents: numero(m.amount_cents) })),
      { count: v.count, totalCents: numero(v.total), receivableCount: v.receivable_count, receivableCents: numero(v.receivable) },
    );
    const ultimo = movimentos.at(-1)?.id ?? null;
    return { resumo, versao: versaoDaConferencia(caixaId, movimentos.length, ultimo), contagem: movimentos.length, ultimo };
  }

  private async totaisGravados(manager: EntityManager, tenantId: string, caixaId: string): Promise<TotalPorForma[]> {
    const linhas = linhasDe<{ origin: TotalPorForma['origin']; method: string; gross_cents: string; gross_count: number; refunded_cents: string; refunded_count: number }>(
      await manager.query(
        `SELECT origin, method, gross_cents::text AS gross_cents, gross_count, refunded_cents::text AS refunded_cents, refunded_count
           FROM cash_session_totals WHERE tenant_id = $1 AND cash_session_id = $2 ORDER BY origin, method`,
        [tenantId, caixaId],
      ),
    );
    return linhas.map((l) => ({
      origin: l.origin,
      method: l.method,
      grossCents: numero(l.gross_cents),
      grossCount: l.gross_count,
      refundedCents: numero(l.refunded_cents),
      refundedCount: l.refunded_count,
    }));
  }

  /** A fotografia gravada no fechamento (nunca recalculada). */
  private resumoGravado(s: SessaoRow, totais: TotalPorForma[]): ResumoDoCaixa {
    const soma = (f: (t: TotalPorForma) => number, origem?: TotalPorForma['origin']) =>
      totais.filter((t) => !origem || t.origin === origem).reduce((n, t) => n + f(t), 0);
    const salesCount = s.sales_count ?? 0;
    const salesTotal = numero(s.sales_total_cents);
    return {
      openingCents: numero(s.opening_cents),
      grossCents: numero(s.gross_cents),
      grossCount: soma((t) => t.grossCount),
      refundedCents: numero(s.refunded_cents),
      refundedCount: soma((t) => t.refundedCount),
      netCents: numero(s.gross_cents) - numero(s.refunded_cents),
      cashReceivedCents: numero(s.cash_received_cents),
      cashRefundedCents: numero(s.cash_refunded_cents),
      entriesCents: numero(s.entries_cents),
      entriesCount: -1,
      withdrawalsCents: numero(s.withdrawals_cents),
      withdrawalsCount: -1,
      expectedCashCents: numero(s.expected_cash_cents),
      sales: {
        count: salesCount,
        totalCents: salesTotal,
        receivableCount: s.receivable_count ?? 0,
        receivableCents: numero(s.receivable_cents),
        averageTicketCents: ticketMedio({ count: salesCount, totalCents: salesTotal }),
      },
      appointments: {
        grossCents: soma((t) => t.grossCents, 'ATENDIMENTO'),
        refundedCents: soma((t) => t.refundedCents, 'ATENDIMENTO'),
        count: soma((t) => t.grossCount, 'ATENDIMENTO'),
      },
      byMethod: totais,
    };
  }

  private async viewPorId(manager: EntityManager, tenantId: string, id: string): Promise<CashSessionView> {
    const [s] = linhasDe<SessaoRow>(await manager.query(`${SELECT_SESSAO} WHERE cs.tenant_id = $1 AND cs.id = $2`, [tenantId, id]));
    return this.view(manager, tenantId, s);
  }

  private async view(manager: EntityManager, tenantId: string, s: SessaoRow): Promise<CashSessionView> {
    const movimentos = await this.movimentos(manager, tenantId, s.id);
    let summary: ResumoDoCaixa;
    let version: string | null = null;
    if (s.closed_at) {
      summary = this.resumoGravado(s, await this.totaisGravados(manager, tenantId, s.id));
      // As contagens de entradas e sangrias vêm da lista (só inserção).
      summary.entriesCount = movimentos.lista.filter((m) => m.kind === 'ENTRADA').length;
      summary.withdrawalsCount = movimentos.lista.filter((m) => m.kind === 'SANGRIA').length;
    } else {
      const r = await this.resumo(manager, tenantId, s.id, numero(s.opening_cents));
      summary = r.resumo;
      version = r.versao;
    }
    return {
      id: s.id,
      number: s.number,
      operator: { membershipId: s.membership_id, name: s.operator_name },
      status: s.closed_at ? 'FECHADO' : 'ABERTO',
      openedAt: new Date(s.opened_at).toISOString(),
      openingCents: numero(s.opening_cents),
      closedAt: s.closed_at ? new Date(s.closed_at).toISOString() : null,
      closedBy: s.closed_by_name ? { name: s.closed_by_name } : null,
      closedWithoutCount: s.closed_without_count,
      countedCents: s.counted_cents === null ? null : numero(s.counted_cents),
      differenceCents: s.difference_cents === null ? null : numero(s.difference_cents),
      closingNote: s.closing_note,
      summary,
      version,
      movements: movimentos.lista,
      movementsComplete: movimentos.completa,
    };
  }

  private async movimentos(manager: EntityManager, tenantId: string, caixaId: string) {
    const linhas = linhasDe<MovimentoRow>(
      await manager.query(
        `${SELECT_MOVIMENTO} WHERE cm.tenant_id = $1 AND cm.cash_session_id = $2
          ORDER BY cm.created_at DESC, cm.id DESC LIMIT ${LIMITE_DE_MOVIMENTOS + 1}`,
        [tenantId, caixaId],
      ),
    );
    return { lista: linhas.slice(0, LIMITE_DE_MOVIMENTOS).map(movimentoView), completa: linhas.length <= LIMITE_DE_MOVIMENTOS };
  }

  private async movimentoPorId(manager: EntityManager, tenantId: string, id: string): Promise<CashMovementView> {
    const [l] = linhasDe<MovimentoRow>(await manager.query(`${SELECT_MOVIMENTO} WHERE cm.tenant_id = $1 AND cm.id = $2`, [tenantId, id]));
    return movimentoView(l);
  }
}

type AuthorizedPolicy = (s: AccessSubject, o: readonly PermissionOverrideLike[]) => boolean;

const jaAbertoErro = () => conflito('CAIXA_JA_ABERTO', 'Você já tem um caixa aberto. Feche-o antes de abrir outro.');

const SELECT_MOVIMENTO = `
  SELECT cm.id, cm.kind, cm.origin, cm.amount_cents::text AS amount_cents, cm.method, cm.created_at,
         au.name AS actor_name, pu.name AS approved_name, cm.note,
         sp.sale_id, ap.appointment_id, sp.tendered_cents::text AS tendered_cents,
         CASE WHEN cm.kind = 'ESTORNO' THEN COALESCE(sp.refund_reason, ap.refund_reason) END AS refund_reason
    FROM cash_movements cm
    JOIN users au ON au.id = cm.actor_user_id
    LEFT JOIN users pu ON pu.id = cm.approved_by_user_id
    LEFT JOIN sale_payments sp ON sp.tenant_id = cm.tenant_id AND sp.id = cm.sale_payment_id
    LEFT JOIN appointment_payments ap ON ap.tenant_id = cm.tenant_id AND ap.id = cm.appointment_payment_id`;

function movimentoView(l: MovimentoRow): CashMovementView {
  const valor = numero(l.amount_cents);
  const entregue = l.kind === 'RECEBIMENTO' && l.tendered_cents !== null ? numero(l.tendered_cents) : null;
  return {
    id: l.id,
    kind: l.kind,
    origin: l.origin,
    amountCents: valor,
    method: l.method,
    createdAt: new Date(l.created_at).toISOString(),
    actor: { name: l.actor_name },
    approvedBy: l.approved_name ? { name: l.approved_name } : null,
    note: l.note,
    saleId: l.sale_id,
    appointmentId: l.appointment_id,
    tenderedCents: entregue,
    changeCents: trocoDe(entregue, valor),
    refundReason: l.refund_reason,
  };
}

function habilidades(a: AuthorizedTenant): OwnCashAbilities {
  const o = a.overrides ?? [];
  return {
    open: canOpenCash(a.subject, o),
    close: isCashOwner(a.subject) || canCloseCash(a.subject, o),
    entry: canAddCash(a.subject, o),
    withdrawal: actionMode(a.subject, o, 'CAIXA_SANGRIA', canWithdrawCash),
  };
}

/** Para os testes. */
export const CASH_ERRORS = { caixaNaoEncontrado, controleInativo, caixaFechado };
