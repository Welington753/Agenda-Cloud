// Formas dos corpos das rotas do caixa (docs/plans/permissoes-individuais.md,
// seção 4). Corpos estritos; valores em centavos inteiros.
import { z } from 'zod';
import { idSchema, requestKeySchema } from '../accounts/accounts.dto.js';
import { optionalApprovalSchema } from '../approvals/approval.dto.js';
import { MAX_CASH_AMOUNT_CENTS } from '../migrations/1795046400000-CashSessions.js';

const valor = z.number().int().min(0).max(MAX_CASH_AMOUNT_CENTS);
const positivo = z.number().int().positive().max(MAX_CASH_AMOUNT_CENTS);
const observacao = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => v.replace(/\s+/g, ' '))
    .transform((v) => (v.length ? v : null))
    .nullable()
    .optional()
    .transform((v) => v ?? null);

export const cashSessionIdSchema = idSchema;

/** Abrir o próprio caixa: valor inicial opcional (vazio é zero). */
export const openCashSessionSchema = z
  .object({
    requestKey: requestKeySchema,
    openingCents: valor.optional().default(0),
  })
  .strict();
export type OpenCashSessionDto = z.infer<typeof openCashSessionSchema>;

/** Entrada ou sangria no próprio caixa aberto. `approval`: a sangria em
 * "somente com autorização". */
export const cashMovementSchema = z
  .object({
    requestKey: requestKeySchema,
    kind: z.enum(['ENTRADA', 'SANGRIA']),
    amountCents: positivo,
    note: observacao(120),
    approval: optionalApprovalSchema,
  })
  .strict();
export type CashMovementDto = z.infer<typeof cashMovementSchema>;

/** Fechar com a versão da conferência que a pessoa viu e o dinheiro contado.
 * O dono, ao encerrar o caixa de outra pessoa, pode encerrar sem conferência
 * (`withoutCount`), e a diferença fica desconhecida. */
export const closeCashSessionSchema = z
  .object({
    requestKey: requestKeySchema,
    expectedVersion: z.string().min(1).max(80),
    countedCents: valor.nullable().optional().transform((v) => v ?? null),
    withoutCount: z.boolean().optional().default(false),
    note: observacao(160),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.withoutCount && v.countedCents !== null) {
      ctx.addIssue({ code: 'custom', path: ['countedCents'], message: 'Sem conferência não leva valor contado.' });
    }
    if (!v.withoutCount && v.countedCents === null) {
      ctx.addIssue({ code: 'custom', path: ['countedCents'], message: 'Informe o dinheiro contado na gaveta.' });
    }
  });
export type CloseCashSessionDto = z.infer<typeof closeCashSessionSchema>;

const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** Filtros da lista do dono. */
export const cashSessionListQuerySchema = z
  .object({
    membershipId: idSchema.optional(),
    status: z.enum(['ALL', 'OPEN', 'CLOSED']).optional().default('ALL'),
    from: data.optional(),
    to: data.optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.from && v.to && v.from > v.to) ctx.addIssue({ code: 'custom', path: ['to'], message: 'Período inválido.' });
  });
export type CashSessionListQueryDto = z.infer<typeof cashSessionListQuerySchema>;

/** A escolha do dono para uma pessoa afetada pela ativação (seção 4.1): operar
 * caixa (abrir e, à escolha, fechar, entrada e sangria, direta ou com
 * autorização) ou deixar de receber e estornar. Nada vem marcado. */
const escolhaComCaixa = z
  .object({
    membershipId: idSchema,
    choice: z.literal('CAIXA'),
    close: z.boolean(),
    entry: z.boolean(),
    withdrawal: z.enum(['BLOQUEADO', 'COM_AUTORIZACAO', 'DIRETO']),
  })
  .strict();
const escolhaSemCaixa = z.object({ membershipId: idSchema, choice: z.literal('SEM_CAIXA') }).strict();

export const activateCashControlSchema = z
  .object({
    requestKey: requestKeySchema,
    expectedVersion: z.string().min(1).max(80),
    choices: z.array(z.discriminatedUnion('choice', [escolhaComCaixa, escolhaSemCaixa])).max(500),
  })
  .strict();
export type ActivateCashControlDto = z.infer<typeof activateCashControlSchema>;
export type ActivationChoice = ActivateCashControlDto['choices'][number];

export const deactivateCashControlSchema = z.object({}).strict();
