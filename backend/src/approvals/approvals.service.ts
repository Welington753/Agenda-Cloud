// Quem pode autorizar uma ação (docs/plans/permissoes-individuais.md, seção
// 3.2), para a tela de quem executa escolher. Só abre para quem tem a ação em
// "somente com autorização"; lista as outras pessoas ativas deste
// estabelecimento que a autorizam hoje (o dono, salvo restrição, e quem tem o
// `*_AUTORIZAR` com a ação permitida diretamente). Só nome e vínculo: nada de
// login, e-mail ou permissões.
//
// A lista ajuda a escolher; não autoriza nada. A operação confere de novo, no
// registro, com a senha e na transação (approval-verification.ts).
import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { accessSubject } from '../common/access-evaluation.js';
import { canAuthorize, needsApproval, type ApprovableAction } from '../common/approval-access.js';
import { linhasDe } from '../common/linhas-de.js';
import { effectiveOverrides, resolveAuthorizedTenant, type PermissionOverrideLike } from '../common/tenant-authorization.js';
import { REGRAS_DAS_ACOES } from './approval-rules.js';

export const APPROVALS_FORBIDDEN_MESSAGE = 'Esta operação não pede autorização para você neste estabelecimento.';

export interface ApproverOption {
  membershipId: string;
  name: string;
}

@Injectable()
export class ApprovalsService {
  constructor(private readonly dataSource: DataSource) {}

  async approvers(userId: string, tenantId: string, action: ApprovableAction): Promise<{ approvers: ApproverOption[] }> {
    const regra = REGRAS_DAS_ACOES[action];
    const manager = this.dataSource.manager;
    const a = await resolveAuthorizedTenant(manager, userId, tenantId, {
      permitido: (s, o) => needsApproval(s, o, action, regra.executor),
      mensagemProibido: APPROVALS_FORBIDDEN_MESSAGE,
      recurso: regra.recurso,
    });
    const vinculos = linhasDe<{ id: string; user_id: string; role: string; access_model: string; confirmed: boolean; name: string }>(
      await manager.query(
        `SELECT m.id, m.user_id, m.role::text AS role, m.access_model, m.permissions_confirmed_at IS NOT NULL AS confirmed, u.name
           FROM memberships m JOIN users u ON u.id = m.user_id
          WHERE m.tenant_id = $1 AND m.status = 'ACTIVE' AND u.status = 'ACTIVE' AND m.id <> $2 AND m.user_id <> $3
          ORDER BY u.name, m.id`,
        [a.tenantId, a.membershipId, userId],
      ),
    );
    const linhas = linhasDe<{ membership_id: string } & PermissionOverrideLike>(
      await manager.query(
        `SELECT membership_id, permission::text AS permission, mode::text AS mode
           FROM membership_permission_overrides WHERE tenant_id = $1`,
        [a.tenantId],
      ),
    );
    const approvers = vinculos
      .filter((v) => {
        const subject = accessSubject(v.role, v.access_model);
        const gravados = linhas.filter((l) => l.membership_id === v.id);
        return canAuthorize(subject, effectiveOverrides(subject, v.confirmed, gravados), action, regra.autorizador);
      })
      .map((v) => ({ membershipId: v.id, name: v.name }));
    return { approvers };
  }
}
