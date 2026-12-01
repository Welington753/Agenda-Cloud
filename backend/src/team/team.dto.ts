// Entradas de "Equipe e acessos" e da agenda do funcionário. `.strict()` em
// tudo: papel, estabelecimento, permissão fora da lista ou qualquer campo a
// mais é recusado em vez de ignorado.
import { z } from 'zod';
import { emailSchema, passwordSchema, usernameSchema } from '../auth/login.dto.js';
import { idSchema, requestKeySchema } from '../accounts/accounts.dto.js';
import { appointmentStatusActionSchema, rescheduleOptionsSchema } from '../appointments/appointment.dto.js';
import { STAFF_PERMISSIONS, TEAM_ROLES } from './staff-access.js';
import { MANAGER_PERMISSIONS } from '../common/manager-permissions.js';
import { APPROVABLE_ACTIONS } from '../common/approval-access.js';
import { INDIVIDUAL_OFFER } from './individual-team-access.js';

const nameSchema = z.string().trim().min(2).max(120);

export const staffInviteSchema = z
  .object({
    requestKey: requestKeySchema,
    professionalId: idSchema,
    name: nameSchema,
    email: emailSchema,
  })
  .strict();
export type StaffInviteDto = z.infer<typeof staffInviteSchema>;

/** Tudo o que a tela de equipe concede: as três ações sobre os próprios
 * atendimentos e as áreas do gerente. Quem pode receber o quê (papel,
 * profissional ligado, o que o dono tem) é conferido no serviço. */
export const TEAM_PERMISSIONS = [...STAFF_PERMISSIONS, ...MANAGER_PERMISSIONS] as const;
export type TeamPermission = (typeof TEAM_PERMISSIONS)[number];

const staffPermissionsSchema = z
  .array(z.enum(TEAM_PERMISSIONS))
  .max(TEAM_PERMISSIONS.length)
  .refine((lista) => new Set(lista).size === lista.length);

export const staffPermissionsChangeSchema = z
  .object({
    /** As liberações que a tela mostrava: se outra tela mudou, 409. */
    expectedGranted: staffPermissionsSchema,
    granted: staffPermissionsSchema,
  })
  .strict();
export type StaffPermissionsChangeDto = z.infer<typeof staffPermissionsChangeSchema>;

type PerfilComProfissional = { role: string; professionalId?: string | null };
type RegraDoPerfil = [(v: PerfilComProfissional) => boolean, { path: string[]; message: string }];
const exigeProfissional: RegraDoPerfil = [
  (v: PerfilComProfissional) => v.role !== 'PROFISSIONAL' || !!v.professionalId,
  { path: ['professionalId'], message: 'Escolha o profissional deste acesso.' },
];
const recepcionistaSemProfissional: RegraDoPerfil = [
  (v: PerfilComProfissional) => v.role !== 'RECEPCIONISTA' || !v.professionalId,
  { path: ['professionalId'], message: 'O perfil Recepcionista não tem profissional ligado.' },
];

/** Acesso de equipe com login interno, sem e-mail. `password` é a senha
 * escolhida pelo dono, com a mesma política das outras senhas, e definitiva:
 * a pessoa entra com ela, sem troca obrigatória. Sem `password` (o corpo da
 * tela anterior), o servidor gera uma senha temporária, devolvida só nesta
 * resposta, com troca no primeiro acesso.
 *
 * `role` ausente é `PROFISSIONAL` (o corpo da tela anterior). Profissional
 * sempre tem profissional ligado; gerente pode ter; recepcionista nunca tem. */
export const staffAccountSchema = z
  .object({
    requestKey: requestKeySchema,
    role: z.enum(TEAM_ROLES).default('PROFISSIONAL'),
    professionalId: idSchema.nullable().optional(),
    name: nameSchema,
    username: usernameSchema,
    permissions: staffPermissionsSchema,
    password: passwordSchema.optional(),
  })
  .strict()
  .refine(...exigeProfissional)
  .refine(...recepcionistaSemProfissional);
export type StaffAccountDto = z.infer<typeof staffAccountSchema>;

/** Troca do perfil e do profissional ligado de um acesso que já existe, com
 * o conjunto de permissões que o dono conferiu e confirmou na tela: a troca
 * nunca concede nada sozinha, o que vale depois é exatamente `granted`.
 * `expected` é o que a tela mostrava; se outra tela mudou o acesso, 409.
 * Profissional sempre tem profissional ligado; gerente pode não ter. */
export const staffAccessChangeSchema = z
  .object({
    expected: z
      .object({
        role: z.enum(TEAM_ROLES),
        professionalId: idSchema.nullable(),
        granted: staffPermissionsSchema,
      })
      .strict(),
    role: z.enum(TEAM_ROLES),
    professionalId: idSchema.nullable(),
    granted: staffPermissionsSchema,
  })
  .strict()
  .refine(...exigeProfissional)
  .refine(...recepcionistaSemProfissional);
export type StaffAccessChangeDto = z.infer<typeof staffAccessChangeSchema>;

/** Nova senha definida pelo dono para um acesso interno: definitiva. */
export const staffPasswordSchema = z.object({ password: passwordSchema }).strict();
export type StaffPasswordDto = z.infer<typeof staffPasswordSchema>;

/** Mesmo formato (e mesma validação de data) da agenda do dono. */
export const myAgendaQuerySchema = rescheduleOptionsSchema;
export type MyAgendaQuery = z.infer<typeof myAgendaQuerySchema>;

/** Mesmo controle otimista das ações de andamento do dono. */
export const ownStatusActionSchema = appointmentStatusActionSchema;
export type OwnStatusActionDto = z.infer<typeof ownStatusActionSchema>;

// ---------------------------------------------------------------------------
// Permissões individuais (docs/plans/permissoes-individuais.md, etapa 3,
// bloco 3). Só códigos do catálogo oferecido; o servidor confere de novo o
// que o dono pode conceder, as dependências, os adicionais e o profissional
// ligado. Nenhum corpo escolhe papel ou modelo: o servidor grava o modelo
// individual com o papel interno GERENTE, que não concede nada.

const individualGrantsSchema = z
  .array(z.enum(INDIVIDUAL_OFFER))
  .max(INDIVIDUAL_OFFER.length)
  .refine((lista) => new Set(lista).size === lista.length, { message: 'Permissão repetida.' });

/** Ações em "somente com autorização" (etapa 4). Ausente: nenhuma. */
const individualApprovalSchema = z
  .array(z.enum(APPROVABLE_ACTIONS))
  .max(APPROVABLE_ACTIONS.length)
  .refine((lista) => new Set(lista).size === lista.length, { message: 'Ação repetida.' })
  .optional();

/** Cargo: texto livre, só para mostrar. Vazio vira "sem cargo". */
const jobTitleSchema = z
  .string()
  .trim()
  .max(40)
  .nullable()
  .transform((v) => (v ? v : null));

/** Versão do acesso que a tela leu (`accessVersion` da visão da equipe). */
const accessVersionSchema = z.string().regex(/^[0-9a-f]{24}$/);

/** Acesso novo com permissões individuais: login interno e a senha escolhida
 * pelo dono (definitiva), cargo livre, profissional opcional e as concessões
 * marcadas. */
export const individualAccountSchema = z
  .object({
    requestKey: requestKeySchema,
    name: nameSchema,
    username: usernameSchema,
    password: passwordSchema,
    jobTitle: jobTitleSchema,
    professionalId: idSchema.nullable(),
    granted: individualGrantsSchema,
    approval: individualApprovalSchema,
  })
  .strict();
export type IndividualAccountDto = z.infer<typeof individualAccountSchema>;

/** Edição de um acesso já individual: cargo, profissional e o conjunto final
 * de concessões. Trocar só o cargo não muda nenhuma concessão. */
export const individualAccessChangeSchema = z
  .object({
    expectedVersion: accessVersionSchema,
    jobTitle: jobTitleSchema,
    professionalId: idSchema.nullable(),
    granted: individualGrantsSchema,
    approval: individualApprovalSchema,
  })
  .strict();
export type IndividualAccessChangeDto = z.infer<typeof individualAccessChangeSchema>;

/** Conversão de um acesso do modelo anterior: só com a confirmação explícita
 * do dono, que viu o acesso de hoje e as diferenças. */
export const individualConversionSchema = z
  .object({
    expectedVersion: accessVersionSchema,
    jobTitle: jobTitleSchema,
    granted: individualGrantsSchema,
    confirmConversion: z.literal(true),
  })
  .strict();
export type IndividualConversionDto = z.infer<typeof individualConversionSchema>;
