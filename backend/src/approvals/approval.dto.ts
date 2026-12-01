// Autorização pontual no corpo da operação (docs/plans/permissoes-individuais.md,
// seção 3.1): quem autoriza (o vínculo, dentro do estabelecimento da
// operação) e a senha dessa pessoa. A senha nunca vai para log, auditoria ou
// resposta, e nenhuma mensagem de validação ecoa o valor.
import { z } from 'zod';
import { idSchema } from '../accounts/accounts.dto.js';
import { APPROVABLE_ACTIONS } from '../common/approval-access.js';

export const approvalSchema = z
  .object({
    approverMembershipId: idSchema,
    password: z.string().min(1).max(128),
  })
  .strict();
export type ApprovalDto = z.infer<typeof approvalSchema>;

/** Campo opcional das operações com três níveis. */
export const optionalApprovalSchema = approvalSchema.optional();

/** Quem pode autorizar uma ação (lista da tela de quem executa). */
export const approversQuerySchema = z.object({ action: z.enum(APPROVABLE_ACTIONS) }).strict();
export type ApproversQueryDto = z.infer<typeof approversQuerySchema>;
