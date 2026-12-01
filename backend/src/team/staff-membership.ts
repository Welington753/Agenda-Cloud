// Leituras com trava usadas por todas as escritas de "Equipe e acessos"
// (team.service.ts e individual-access.service.ts): o vínculo de equipe
// deste estabelecimento e o profissional que um acesso passa a usar. Uma
// fonte só, para as duas telas aplicarem a mesma regra.
import { ConflictException, NotFoundException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { linhasDe } from '../common/linhas-de.js';
import { expireStaleStaffInvites } from './seats.js';
import type { OverrideRow, TeamRole } from './staff-access.js';

const conflito = (code: string, message: string) => new ConflictException({ code, message });
export const ACCESS_NOT_FOUND_MESSAGE = 'Acesso não encontrado. Ele pode já ter sido removido.';

export interface StaffMembershipRow {
  id: string;
  user_id: string;
  role: TeamRole;
  access_model: string;
  job_title: string | null;
  status: 'ACTIVE' | 'SUSPENDED';
  professional_id: string | null;
  email: string;
  name: string;
  user_status: string;
  professional_active: boolean | null;
  professional_name: string | null;
  papel_plataforma: boolean;
  vinculos: number;
  permissions_confirmed: boolean;
  overrides: OverrideRow[];
}

/** Trava um vínculo de EQUIPE (profissional, gerente ou recepcionista) deste
 * estabelecimento. Vínculo de dono, de outro estabelecimento ou inexistente:
 * 404 (indistinguíveis). */
export async function lockStaffMembership(
  manager: EntityManager,
  tenantId: string,
  membershipId: string,
): Promise<StaffMembershipRow> {
  const [vinculo] = linhasDe<StaffMembershipRow>(
    await manager.query(
      `SELECT m.id, m.user_id, m.role::text AS role, m.access_model, m.job_title, m.status, m.professional_id,
              m.permissions_confirmed_at IS NOT NULL AS permissions_confirmed,
              COALESCE(u.email::text, u.username::text) AS email, u.name, u.status AS user_status,
              p.active AS professional_active, p.name AS professional_name,
              u.platform_role IS NOT NULL AS papel_plataforma,
              (SELECT count(*)::int FROM memberships o WHERE o.user_id = u.id) AS vinculos,
              COALESCE((SELECT json_agg(json_build_object('permission', o.permission, 'mode', o.mode))
                FROM membership_permission_overrides o WHERE o.tenant_id = m.tenant_id AND o.membership_id = m.id),
                '[]'::json) AS overrides
         FROM memberships m
         JOIN users u ON u.id = m.user_id
         LEFT JOIN professionals p ON p.tenant_id = m.tenant_id AND p.id = m.professional_id
        WHERE m.id = $1 AND m.tenant_id = $2 AND m.role IN ('PROFISSIONAL', 'GERENTE', 'RECEPCIONISTA')
        FOR UPDATE OF m`,
      [membershipId, tenantId],
    ),
  );
  if (!vinculo) throw new NotFoundException(ACCESS_NOT_FOUND_MESSAGE);
  return vinculo;
}

/** O profissional que um acesso passa a usar: deste estabelecimento, ativo,
 * sem outro acesso e sem convite pendente (as regras da criação). */
export async function profissionalLivre(
  manager: EntityManager,
  tenantId: string,
  professionalId: string,
  now: Date,
): Promise<{ id: string; name: string }> {
  await expireStaleStaffInvites(manager, tenantId, now);
  const [encontrado] = await manager.query<{ id: string; name: string; active: boolean }[]>(
    'SELECT id, name, active FROM professionals WHERE tenant_id = $1 AND id = $2 FOR SHARE',
    [tenantId, professionalId],
  );
  if (!encontrado) throw new NotFoundException('Profissional não encontrado.');
  if (!encontrado.active) {
    throw conflito('PROFISSIONAL_INATIVO', 'Este profissional está desativado. Reative-o antes de ligá-lo ao acesso.');
  }
  const [vinculo] = await manager.query<unknown[]>('SELECT 1 FROM memberships WHERE tenant_id = $1 AND professional_id = $2', [
    tenantId,
    encontrado.id,
  ]);
  if (vinculo) {
    throw conflito('PROFISSIONAL_COM_ACESSO', 'Este profissional já tem um acesso. Escolha outro ou remova o acesso dele antes.');
  }
  const [pendente] = await manager.query<unknown[]>(
    `SELECT 1 FROM invites WHERE tenant_id = $1 AND professional_id = $2 AND status = 'PENDING'`,
    [tenantId, encontrado.id],
  );
  if (pendente) {
    throw conflito('CONVITE_PENDENTE', 'Este profissional já tem um convite pendente. Revogue o convite antes.');
  }
  return { id: encontrado.id, name: encontrado.name };
}
