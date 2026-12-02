// Controle de caixa por estabelecimento (docs/plans/permissoes-individuais.md,
// seções 4.1, 4.3 e 4.5): o estado lido pelos recebimentos, estornos e pela
// equipe, e o caixa aberto de quem executa.
//
// ORDEM DE TRAVAS, sempre a mesma (seção 4.5):
// 1. a linha do estabelecimento, com FOR SHARE (`controleDeCaixa`), ANTES de
//    travar venda, atendimento ou recebimento; a ativação e a desativação
//    usam FOR UPDATE, então um recebimento que começou antes termina sem
//    caixa e um que começa depois exige caixa aberto;
// 2. o registro (venda, atendimento, recebimento), com FOR UPDATE;
// 3. o caixa aberto de quem executa (`caixaAbertoDe`), com FOR SHARE (ou FOR
//    UPDATE na sangria, que confere o saldo da gaveta);
// 4. o vínculo de quem autoriza, com FOR SHARE.
import { ConflictException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { linhasDe } from '../common/linhas-de.js';
import { generateId } from '../entities/common/generate-id.js';

/** Liberação da ativação pela plataforma (seção 4.1): desligada por padrão.
 * A ativação só aparece depois que o responsável encerrar a janela de retorno
 * da publicação do caixa; até lá nenhum dono cria dados que impeçam esse
 * retorno. Só um ambiente de demonstração local liga. */
export const CASH_CONTROL_ACTIVATION_ENV = 'CASH_CONTROL_ACTIVATION_ENABLED';

export function activationReleased(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[CASH_CONTROL_ACTIVATION_ENV] === 'true';
}

export const caixaNaoAberto = () =>
  new ConflictException({
    code: 'CAIXA_NAO_ABERTO',
    message: 'Abra o seu caixa em "Meu caixa" antes de receber ou estornar. Cada pessoa opera o próprio caixa.',
  });

/** Passo 1: o estado do controle, com a linha do estabelecimento travada em
 * FOR SHARE (`trava = false` só para leituras fora de transação). */
export async function controleDeCaixa(manager: EntityManager, tenantId: string, trava = true): Promise<boolean> {
  const [linha] = linhasDe<{ ativo: boolean }>(
    await manager.query(
      `SELECT cash_control_enabled_at IS NOT NULL AS ativo FROM tenants WHERE id = $1${trava ? ' FOR SHARE' : ''}`,
      [tenantId],
    ),
  );
  return linha?.ativo === true;
}

/** Passo 3: o caixa aberto de quem executa, travado. Sem caixa aberto, 409
 * `CAIXA_NAO_ABERTO`. */
export async function caixaAbertoDe(
  tx: EntityManager,
  tenantId: string,
  membershipId: string,
  trava: 'FOR SHARE' | 'FOR UPDATE' = 'FOR SHARE',
): Promise<string> {
  const [caixa] = linhasDe<{ id: string }>(
    await tx.query(
      `SELECT id FROM cash_sessions WHERE tenant_id = $1 AND membership_id = $2 AND closed_at IS NULL ${trava}`,
      [tenantId, membershipId],
    ),
  );
  if (!caixa) throw caixaNaoAberto();
  return caixa.id;
}

/** O caixa aberto de quem registra uma venda, se houver (a venda não exige
 * caixa: o barbeiro vende e outra pessoa recebe; seção 4.3). */
export async function caixaAbertoOpcional(tx: EntityManager, tenantId: string, membershipId: string): Promise<string | null> {
  const [caixa] = linhasDe<{ id: string }>(
    await tx.query(`SELECT id FROM cash_sessions WHERE tenant_id = $1 AND membership_id = $2 AND closed_at IS NULL FOR SHARE`, [
      tenantId,
      membershipId,
    ]),
  );
  return caixa?.id ?? null;
}

/** Movimento de recebimento ou estorno, na mesma transação do registro. O
 * gatilho confere que repete o registro (mesmo caixa, valor e forma) e o
 * índice único impede um segundo movimento do mesmo tipo. */
export async function lancarMovimentoDoRecebimento(
  tx: EntityManager,
  m: {
    tenantId: string;
    cashSessionId: string;
    kind: 'RECEBIMENTO' | 'ESTORNO';
    origin: 'VENDA' | 'ATENDIMENTO';
    paymentId: string;
    amountCents: number;
    method: string;
    membershipId: string;
    userId: string;
    now: Date;
  },
): Promise<void> {
  await tx.query(
    `INSERT INTO cash_movements (id, tenant_id, cash_session_id, kind, origin, amount_cents, method, sale_payment_id,
        appointment_payment_id, actor_membership_id, actor_user_id, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
    [
      generateId(),
      m.tenantId,
      m.cashSessionId,
      m.kind,
      m.origin,
      m.amountCents,
      m.method,
      m.origin === 'VENDA' ? m.paymentId : null,
      m.origin === 'ATENDIMENTO' ? m.paymentId : null,
      m.membershipId,
      m.userId,
      m.now,
    ],
  );
}
