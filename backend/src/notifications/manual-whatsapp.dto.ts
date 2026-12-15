// Corpos das rotas da central de mensagens (etapa 3). Corpo estrito.
//
// - abrir: substituir a PRÓPRIA tentativa ainda ativa (outra aba) só com o id
//   dela; abrir depois de uma abertura sem confirmação só ciente do alerta;
// - reabrir, enviada e liberar: sempre com o id da tentativa que a tela abriu,
//   para que uma aba antiga nunca responda pela abertura mais recente.
import { z } from 'zod';
import { idSchema } from '../accounts/accounts.dto.js';

export const manualJobIdParamSchema = idSchema;

export const abrirMensagemSchema = z
  .object({
    substituirTentativa: idSchema.optional(),
    cienteDaAberturaAnterior: z.literal(true).optional(),
  })
  .strict();
export type AbrirMensagemDto = z.infer<typeof abrirMensagemSchema>;

export const respostaDaTentativaSchema = z.object({ tentativaId: idSchema }).strict();
export type RespostaDaTentativaDto = z.infer<typeof respostaDaTentativaSchema>;
