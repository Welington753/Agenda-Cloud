// Autorização pontual no servidor (docs/plans/permissoes-individuais.md,
// seção 3.3). Quem executa uma ação em "somente com autorização" manda, no
// corpo da própria operação, quem autoriza e a senha dessa pessoa. Não existe
// token de aprovação: a autorização vale só para aquela requisição, com
// aqueles dados, e nunca para outra operação nem por uma janela de tempo.
//
// 1. FORA DA TRANSAÇÃO (`verificarAutorizador`), antes de qualquer trava,
//    para o Argon2 não segurar linha travada:
//    - limite de tentativas por quem executa e por quem foi indicado
//      (approval-attempts.ts), conferido antes da senha; a tentativa já conta
//      como recusa nesse mesmo passo e só sai se for aceita, para pedidos em
//      paralelo não passarem todos antes da primeira recusa ser contada;
//    - o vínculo indicado, buscado SÓ no estabelecimento da operação;
//    - a senha, sempre com Argon2id (com o hash fictício quando não há
//      credencial, como o login: o tempo não revela nada);
//    - vínculo e conta ativos, outra pessoa (nunca quem executa) e a política
//      de autorizar (`canAuthorize`, com a confirmação do dono aplicada).
//    Qualquer recusa responde o MESMO 403 `AUTORIZACAO_INVALIDA`, sem dizer o
//    motivo, e conta uma tentativa.
// 2. NA TRANSAÇÃO DA OPERAÇÃO (`confirmarAutorizadorNaTransacao`), depois de
//    travar o registro: relê o vínculo E a conta do autorizador com
//    `FOR SHARE` (a edição do acesso e a suspensão do vínculo travam ou
//    alteram o vínculo, e o bloqueio da conta altera a linha de `users`; uma
//    retirada simultânea espera ou é vista) e confere de novo. Se a permissão saiu
//    entre os dois passos, a operação é recusada.
//
// Nada de sessão para o autorizador: nenhuma sessão é criada, nenhuma senha
// recente é marcada e a senha nunca vai para log, auditoria ou resposta.
import { ConflictException, ForbiddenException, HttpException, HttpStatus } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { CREDENTIAL_ALGORITHM, DUMMY_PASSWORD_HASH, verifyPassword } from '../auth/password-hasher.js';
import { accessSubject } from '../common/access-evaluation.js';
import { canAuthorize, type ActionPolicy, type ApprovableAction } from '../common/approval-access.js';
import { linhasDe } from '../common/linhas-de.js';
import { effectiveOverrides, type PermissionOverrideLike } from '../common/tenant-authorization.js';
import { chavesDaTentativa, tentativasDeAutorizacao } from './approval-attempts.js';
import type { ApprovalDto } from './approval.dto.js';

export const AUTORIZACAO_INVALIDA = 'AUTORIZACAO_INVALIDA';
export const AUTORIZACAO_BLOQUEADA = 'AUTORIZACAO_BLOQUEADA';
export const AUTORIZACAO_NAO_SE_APLICA = 'AUTORIZACAO_NAO_SE_APLICA';

export const autorizacaoInvalida = () =>
  new ForbiddenException({
    code: AUTORIZACAO_INVALIDA,
    message: 'Não foi possível confirmar a autorização. Confira quem autoriza e a senha dessa pessoa.',
  });

export const autorizacaoBloqueada = () =>
  new HttpException(
    {
      code: AUTORIZACAO_BLOQUEADA,
      message: 'Muitas tentativas de autorização recusadas. Aguarde alguns minutos antes de tentar de novo.',
    },
    HttpStatus.TOO_MANY_REQUESTS,
  );

/** Autorização enviada para uma ação que, para quem executa, não está em
 * "somente com autorização" (é direta, ou a operação não precisa dela). A
 * senha nem é conferida. */
export const autorizacaoNaoSeAplica = () =>
  new ConflictException({
    code: AUTORIZACAO_NAO_SE_APLICA,
    message: 'Esta operação não pede autorização para você agora. Atualize a página e tente de novo.',
  });

/** Quem autorizou, já conferido: só identificadores e o nome para o
 * histórico. A senha não sai daqui. */
export interface VerifiedApprover {
  userId: string;
  membershipId: string;
  name: string;
}

export interface ApprovalContext {
  tenantId: string;
  executor: { userId: string; membershipId: string };
  action: ApprovableAction;
  /** A política da rota aplicada a quem autoriza, com o registro fechado (a
   * venda de quem autoriza conta como própria dela, como na rota). */
  policyFor: (approverUserId: string) => ActionPolicy;
}

interface VinculoDoAutorizador {
  id: string;
  user_id: string;
  role: string;
  status: string;
  access_model: string;
  confirmed: boolean;
  user_status: string;
  name: string;
}

const SELECT_VINCULO = `SELECT m.id, m.user_id, m.role::text AS role, m.status, m.access_model,
    m.permissions_confirmed_at IS NOT NULL AS confirmed, u.status::text AS user_status, u.name
  FROM memberships m JOIN users u ON u.id = m.user_id`;

async function podeAutorizar(
  manager: EntityManager,
  tenantId: string,
  v: VinculoDoAutorizador,
  ctx: Pick<ApprovalContext, 'executor' | 'action' | 'policyFor'>,
): Promise<boolean> {
  if (v.status !== 'ACTIVE' || v.user_status !== 'ACTIVE') return false;
  if (v.id === ctx.executor.membershipId || v.user_id === ctx.executor.userId) return false;
  const gravados = linhasDe<PermissionOverrideLike>(
    await manager.query(
      `SELECT permission::text AS permission, mode::text AS mode
         FROM membership_permission_overrides WHERE tenant_id = $1 AND membership_id = $2`,
      [tenantId, v.id],
    ),
  );
  const subject = accessSubject(v.role, v.access_model);
  return canAuthorize(subject, effectiveOverrides(subject, v.confirmed, gravados), ctx.action, ctx.policyFor(v.user_id));
}

/** Passo 1: confere quem autoriza e a senha, fora da transação. */
export async function verificarAutorizador(
  manager: EntityManager,
  ctx: ApprovalContext,
  approval: ApprovalDto,
  now: Date = new Date(),
): Promise<VerifiedApprover> {
  const chaves = chavesDaTentativa(ctx.tenantId, ctx.executor.membershipId, approval.approverMembershipId);
  // A tentativa conta desde já (reserva); só uma autorização aceita a desfaz.
  const liberar = tentativasDeAutorizacao.reservar(chaves, now.getTime());
  if (!liberar) throw autorizacaoBloqueada();

  const [v] = linhasDe<VinculoDoAutorizador & { password_hash: string | null; algorithm: string | null }>(
    await manager.query(
      `SELECT m.id, m.user_id, m.role::text AS role, m.status, m.access_model,
              m.permissions_confirmed_at IS NOT NULL AS confirmed, u.status::text AS user_status, u.name,
              c.password_hash, c.algorithm
         FROM memberships m JOIN users u ON u.id = m.user_id LEFT JOIN credentials c ON c.user_id = u.id
        WHERE m.tenant_id = $1 AND m.id = $2`,
      [ctx.tenantId, approval.approverMembershipId],
    ),
  );
  const real = !!v && v.algorithm === CREDENTIAL_ALGORITHM && !!v.password_hash;
  const confere = await verifyPassword(real ? v.password_hash! : DUMMY_PASSWORD_HASH, approval.password);
  const valido = real && confere && (await podeAutorizar(manager, ctx.tenantId, v, ctx));
  if (!valido) throw autorizacaoInvalida();
  liberar();
  return { userId: v.user_id, membershipId: v.id, name: v.name };
}

/** Passo 2: na transação da operação, depois de travar o registro, relê o
 * autorizador, vínculo e conta (`FOR SHARE`), e confere de novo. */
export async function confirmarAutorizadorNaTransacao(
  tx: EntityManager,
  ctx: ApprovalContext,
  aprovado: VerifiedApprover,
): Promise<void> {
  const [v] = linhasDe<VinculoDoAutorizador>(
    await tx.query(`${SELECT_VINCULO} WHERE m.tenant_id = $1 AND m.id = $2 FOR SHARE OF m, u`, [ctx.tenantId, aprovado.membershipId]),
  );
  if (!v || v.user_id !== aprovado.userId || !(await podeAutorizar(tx, ctx.tenantId, v, ctx))) throw autorizacaoInvalida();
}

/** Quem autorizou, para o histórico (sem senha). */
export const autorizadoPor = (a: VerifiedApprover) => ({ userId: a.userId, membershipId: a.membershipId, name: a.name });
