// Corpo do registro de preferência de mensagens automáticas pelo WhatsApp na
// ficha do cliente (`POST .../consumers/:id/whatsapp-consent`; plano
// docs/plans/whatsapp-oficial-etapa-2-consentimento.md, seção 5). Corpo
// estrito, um formato por operação:
//
// - aceite: canal obrigatório (D4) e a declaração marcada (T3);
// - nova autorização depois de retirada: o aceite mais `retomada`, com o id
//   da retirada ATUAL e a declaração própria (T4, D3);
// - retirada: só a declaração (T5). Sem canal.
//
// `expectedUpdatedAt` é o `updatedAt` do cadastro que a tela leu: o registro
// nunca vai para um número que o responsável não viu.
import { z } from 'zod';
import { CANAIS_DO_ACEITE } from './whatsapp-consent-rules.js';

const versao = z.iso.datetime({ offset: true });
const declaracao = z.literal(true, { error: 'Confirme a declaração para registrar.' });

const aceite = z
  .object({
    tipo: z.literal('OPT_IN'),
    canal: z.enum(CANAIS_DO_ACEITE, { error: 'Escolha por onde o cliente autorizou.' }),
    declaracao,
    expectedUpdatedAt: versao,
    retomada: z
      .object({
        idDaRetirada: z.string().trim().regex(/^[1-9][0-9]{0,18}$/),
        declaracao,
      })
      .strict()
      .optional(),
  })
  .strict();

const retirada = z
  .object({
    tipo: z.literal('OPT_OUT'),
    declaracao,
    expectedUpdatedAt: versao,
  })
  .strict();

export const whatsappConsentSchema = z.discriminatedUnion('tipo', [aceite, retirada]);
export type WhatsappConsentDto = z.infer<typeof whatsappConsentSchema>;
