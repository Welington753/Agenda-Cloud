// Áreas da sessão do caixa (docs/plans/permissoes-individuais.md, seções 4.1 e
// 4.6), calculadas pelas mesmas políticas das rotas. Não autorizam nada: cada
// rota refaz a prova.
//
// - `CAIXA_ATIVO`: o controle de caixa está ativo (recebimentos e estornos
//   pedem caixa aberto; a tela avisa antes de enviar).
// - `CAIXA_MEU`: "Meu caixa" (quem pode abrir, ou quem tem um caixa aberto).
// - `CAIXA_FECHAR`, `CAIXA_ENTRADA`, `CAIXA_SANGRIA` (direta) e, pelas regras
//   da autorização pontual, `CAIXA_SANGRIA_COM_AUTORIZACAO`.
// - `CAIXAS_VER`: "Caixas", só o dono, com o controle ativo ou com histórico.
// - `CAIXA_CONTROLE`: a tela de ativação, só o dono, com o adicional Vendas
//   ou com o controle já ativo (para desativar, mesmo sem o adicional).
import type { EntityManager } from 'typeorm';
import type { AccessSubject } from '../common/access-evaluation.js';
import { actionMode } from '../common/approval-access.js';
import type { PermissionOverrideLike } from '../common/tenant-authorization.js';
import { canAddCash, canCloseCash, canOpenCash, canWithdrawCash, isCashOwner } from './cash-access.js';
import { CASH_CONTROL_FEATURE } from './cash-control.js';

export const CASH_AREAS = ['CAIXA_ATIVO', 'CAIXA_MEU', 'CAIXA_FECHAR', 'CAIXA_ENTRADA', 'CAIXA_SANGRIA', 'CAIXAS_VER', 'CAIXA_CONTROLE'] as const;

export async function cashAreas(
  manager: EntityManager,
  tenantId: string,
  membershipId: string,
  subject: AccessSubject,
  overrides: readonly PermissionOverrideLike[],
  /** Recursos ligados para o estabelecimento (`ENABLED_FEATURES_SQL`). */
  ligados: ReadonlySet<string>,
): Promise<string[]> {
  const [estado] = await manager.query<{ ativo: boolean; historico: boolean; aberto: boolean }[]>(
    `SELECT t.cash_control_enabled_at IS NOT NULL AS ativo,
            EXISTS (SELECT 1 FROM cash_sessions cs WHERE cs.tenant_id = t.id) AS historico,
            EXISTS (SELECT 1 FROM cash_sessions cs WHERE cs.tenant_id = t.id AND cs.membership_id = $2 AND cs.closed_at IS NULL) AS aberto
       FROM tenants t WHERE t.id = $1`,
    [tenantId, membershipId],
  );
  const dono = isCashOwner(subject);
  const areas: string[] = [];
  if (estado?.ativo) {
    areas.push('CAIXA_ATIVO');
    if (canOpenCash(subject, overrides) || estado.aberto) areas.push('CAIXA_MEU');
    if (dono || canCloseCash(subject, overrides)) areas.push('CAIXA_FECHAR');
    if (canAddCash(subject, overrides)) areas.push('CAIXA_ENTRADA');
    if (actionMode(subject, overrides, 'CAIXA_SANGRIA', canWithdrawCash) === 'DIRETO') areas.push('CAIXA_SANGRIA');
  }
  if (dono && (estado?.ativo || estado?.historico)) areas.push('CAIXAS_VER');
  if (dono && (estado?.ativo || ligados.has(CASH_CONTROL_FEATURE))) areas.push('CAIXA_CONTROLE');
  return areas;
}
