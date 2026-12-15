// Central de mensagens da Agenda: envio manual pelo WhatsApp do funcionário
// (etapa 3, docs/plans/whatsapp-semiautomatico-etapa-3.md). Rotas
// autenticadas por sessão; quem pode é decidido no serviço, relido a cada
// requisição.
import { Body, Controller, Get, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { AUTH_CONTEXT_REQUEST_KEY, type IdentityContext } from '../auth/session-context.js';
import { SessionGuard } from '../auth/session.guard.js';
import { ManualWhatsappService } from './manual-whatsapp.service.js';
import {
  abrirMensagemSchema,
  manualJobIdParamSchema,
  respostaDaTentativaSchema,
  type AbrirMensagemDto,
  type RespostaDaTentativaDto,
} from './manual-whatsapp.dto.js';

function identityOf(req: Request): IdentityContext {
  return (req as unknown as Record<string, unknown>)[AUTH_CONTEXT_REQUEST_KEY] as IdentityContext;
}

@Controller('tenants/:tenantId/whatsapp-manual')
@UseGuards(SessionGuard)
export class ManualWhatsappController {
  constructor(private readonly service: ManualWhatsappService) {}

  /** Pendentes, próximas, enviadas e vencidas, mais as aberturas sem resposta de quem pede. */
  @Get()
  async listar(@Param('tenantId') tenantId: string, @Req() req: Request) {
    return this.service.listar(identityOf(req).userId, tenantId);
  }

  /** Reserva a mensagem para quem pede e devolve o telefone atual para o link. */
  @Post(':jobId/abrir')
  @HttpCode(200)
  async abrir(
    @Param('tenantId') tenantId: string,
    @Param('jobId', new ZodValidationPipe(manualJobIdParamSchema)) jobId: string,
    @Body(new ZodValidationPipe(abrirMensagemSchema)) dto: AbrirMensagemDto,
    @Req() req: Request,
  ) {
    return this.service.abrir(identityOf(req).userId, tenantId, jobId, dto);
  }

  /** "Reabrir WhatsApp": a mesma tentativa, conferida de novo; nada é gravado. */
  @Post(':jobId/reabrir')
  @HttpCode(200)
  async reabrir(
    @Param('tenantId') tenantId: string,
    @Param('jobId', new ZodValidationPipe(manualJobIdParamSchema)) jobId: string,
    @Body(new ZodValidationPipe(respostaDaTentativaSchema)) dto: RespostaDaTentativaDto,
    @Req() req: Request,
  ) {
    return this.service.reabrir(identityOf(req).userId, tenantId, jobId, dto.tentativaId);
  }

  /** "Sim, enviei": declaração do funcionário (o WhatsApp não confirma). */
  @Post(':jobId/enviada')
  @HttpCode(200)
  async enviada(
    @Param('tenantId') tenantId: string,
    @Param('jobId', new ZodValidationPipe(manualJobIdParamSchema)) jobId: string,
    @Body(new ZodValidationPipe(respostaDaTentativaSchema)) dto: RespostaDaTentativaDto,
    @Req() req: Request,
  ) {
    return this.service.declararEnvio(identityOf(req).userId, tenantId, jobId, dto.tentativaId);
  }

  /** "Ainda não": devolve a mensagem para a fila. */
  @Post(':jobId/liberar')
  @HttpCode(200)
  async liberar(
    @Param('tenantId') tenantId: string,
    @Param('jobId', new ZodValidationPipe(manualJobIdParamSchema)) jobId: string,
    @Body(new ZodValidationPipe(respostaDaTentativaSchema)) dto: RespostaDaTentativaDto,
    @Req() req: Request,
  ) {
    return this.service.liberar(identityOf(req).userId, tenantId, jobId, dto.tentativaId);
  }
}
