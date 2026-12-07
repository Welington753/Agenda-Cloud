// Permissões de funcionário: as do alcance PRÓPRIO (os atendimentos e as
// comissões do profissional ligado ao vínculo). Ficam em `common/` porque a
// base comum (access-evaluation.ts) calcula as concessões efetivas delas sem
// importar as políticas de área; team/staff-access.ts as reexporta. Sem Nest,
// sem banco e sem imports.

/** Valores do enum `permission` vindos das migrations TeamAccess1792886400000
 * e ProfessionalCommissions1793491200000 (também no enum TypeScript
 * `Permission`, que espelha o banco; esta lista explícita é que define o que
 * se concede ao funcionário). `COMISSOES_PROPRIAS_VISUALIZAR` libera só as PRÓPRIAS
 * comissões (commissions/commission-access.ts); é separada de
 * `COMISSOES_VISUALIZAR`, a consulta de todos os profissionais. */
export const STAFF_PERMISSIONS = [
  'ATENDIMENTO_PROPRIO_INICIAR',
  'ATENDIMENTO_PROPRIO_CONCLUIR',
  'ATENDIMENTO_PROPRIO_FALTA',
  'COMISSOES_PROPRIAS_VISUALIZAR',
] as const;
export type StaffPermission = (typeof STAFF_PERMISSIONS)[number];

/** Concessão que libera as próprias comissões. */
export const OWN_COMMISSIONS_PERMISSION = 'COMISSOES_PROPRIAS_VISUALIZAR' satisfies StaffPermission;

export function isStaffPermission(valor: string): valor is StaffPermission {
  return (STAFF_PERMISSIONS as readonly string[]).includes(valor);
}
