// Áreas que um vínculo opera AGORA, para a tela montar o menu e esconder o
// que voltaria recusado. Calculadas pelas MESMAS políticas das rotas
// (accounts/tenant-effective-access.ts), com os mesmos ajustes efetivos
// (gerente sem confirmação do dono: nenhum `GRANTED`). Não autorizam nada:
// cada rota refaz a prova no banco a cada requisição, então uma permissão
// retirada vale na próxima requisição mesmo que o menu ainda a mostre.
//
// Áreas de recurso fora do plano do estabelecimento também ficam de fora
// (commercial/feature-areas.ts). A nova venda pede VENDAS e ESTOQUE; a
// manutenção das vendas já registradas aparece com VENDAS ligado ou, depois
// de uma retirada, enquanto houver alguma venda no estabelecimento.
//
// O modelo de acesso (LEGADO ou INDIVIDUAL) e a confirmação do dono são lidos
// aqui, do vínculo, pela mesma regra das rotas (`accessSubject`,
// `requiresConfirmation`): quem chama passa só o vínculo.
import type { EntityManager } from 'typeorm';
import { tenantEffectiveAccess, type OverrideLike } from '../accounts/tenant-effective-access.js';
import { effectiveOverrides } from '../common/tenant-authorization.js';
import { accessSubject, requiresConfirmation } from '../common/access-evaluation.js';
import { areaFeatures, ENABLED_FEATURES_SQL, SALES_MAINTENANCE_AREAS } from '../commercial/feature-areas.js';
import type { EstablishmentRole } from '../entities/enums/establishment-role.enum.js';
import { canViewOwnAgenda } from '../team/staff-access.js';
import { approvalAreas } from '../approvals/approval-rules.js';
import { cashAreas } from '../cash/cash-areas.js';

export async function sessionAreas(
  manager: EntityManager,
  membership: { id: string; tenantId: string; role: EstablishmentRole; professionalId?: string | null },
): Promise<string[]> {
  const gravados = await manager.query<OverrideLike[]>(
    `SELECT permission::text AS permission, mode::text AS mode
       FROM membership_permission_overrides WHERE tenant_id = $1 AND membership_id = $2`,
    [membership.tenantId, membership.id],
  );
  const [vinculo] = await manager.query<{ access_model: string; confirmed: boolean }[]>(
    'SELECT access_model, permissions_confirmed_at IS NOT NULL AS confirmed FROM memberships WHERE id = $1 AND tenant_id = $2',
    [membership.id, membership.tenantId],
  );
  const subject = accessSubject(membership.role, vinculo?.access_model);
  const confirmado = requiresConfirmation(subject) && vinculo?.confirmed === true;
  const valem = effectiveOverrides(subject, confirmado, gravados);
  const areas = tenantEffectiveAccess(subject, valem)
    .filter((a) => a.allowed && a.key !== 'AGENDA_PROPRIA_VER')
    .map((a) => a.key);
  // A agenda própria depende também do profissional ligado.
  if (membership.professionalId && canViewOwnAgenda(subject, valem, confirmado)) areas.push('AGENDA_PROPRIA_VER');
  // Ações em "somente com autorização" (etapa 4): a tela pede a autorização
  // de outra pessoa em vez do botão direto.
  areas.push(...approvalAreas(subject, valem));
  const ligados = new Set(
    (await manager.query<{ key: string }[]>(ENABLED_FEATURES_SQL, [membership.tenantId])).map((l) => l.key),
  );
  const comRecurso = areas.filter((area) => areaFeatures(area).every((recurso) => ligados.has(recurso)));
  // Caixa (etapa 5): operar, só com o controle ativo, segue a regra de
  // manutenção (sem recurso); a tela de ativação pede o adicional Vendas.
  // Caixas e o controle são só do dono.
  const caixa = await cashAreas(manager, membership.tenantId, membership.id, subject, valem, ligados);
  const semSangriaAutorizada = caixa.includes('CAIXA_ATIVO') ? comRecurso : comRecurso.filter((a) => a !== 'CAIXA_SANGRIA_COM_AUTORIZACAO');
  comRecurso.splice(0, comRecurso.length, ...semSangriaAutorizada, ...caixa);
  if (ligados.has('VENDAS') || !comRecurso.some((area) => SALES_MAINTENANCE_AREAS.includes(area))) return comRecurso;
  const [vendas] = await manager.query<{ existe: boolean }[]>(
    'SELECT EXISTS (SELECT 1 FROM sales WHERE tenant_id = $1) AS existe',
    [membership.tenantId],
  );
  return vendas?.existe === true ? comRecurso : comRecurso.filter((area) => !SALES_MAINTENANCE_AREAS.includes(area));
}
