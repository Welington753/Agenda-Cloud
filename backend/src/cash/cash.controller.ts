// Rotas do caixa (docs/plans/permissoes-individuais.md, seção 4.6). Sessão
// obrigatória; vínculo, permissão e o controle de caixa são conferidos pelo
// serviço em toda requisição. Rotas fixas antes de `:sessionId`.
import { Body, Controller, Get, Header, HttpCode, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { AUTH_CONTEXT_REQUEST_KEY, type IdentityContext } from '../auth/session-context.js';
import { SessionGuard } from '../auth/session.guard.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { CashActivationService } from './cash-activation.service.js';
import { CashService } from './cash.service.js';
import {
  activateCashControlSchema,
  cashMovementSchema,
  cashSessionIdSchema,
  cashSessionListQuerySchema,
  closeCashSessionSchema,
  deactivateCashControlSchema,
  openCashSessionSchema,
  type ActivateCashControlDto,
  type CashMovementDto,
  type CashSessionListQueryDto,
  type CloseCashSessionDto,
  type OpenCashSessionDto,
} from './cash.dto.js';

type AuthenticatedRequest = Request & { [AUTH_CONTEXT_REQUEST_KEY]: IdentityContext };
const identidade = (req: AuthenticatedRequest) => req[AUTH_CONTEXT_REQUEST_KEY];
const id = new ZodValidationPipe(cashSessionIdSchema);

@Controller('tenants/:tenantId/cash-sessions')
@UseGuards(SessionGuard)
export class CashSessionsController {
  constructor(private readonly cash: CashService) {}

  /** Meu caixa: só o caixa aberto de quem pede. */
  @Get('current')
  @Header('Cache-Control', 'private, no-store')
  current(@Req() req: AuthenticatedRequest, @Param('tenantId') tenantId: string) {
    return this.cash.current(identidade(req).userId, tenantId);
  }

  @Get('current/closing')
  @Header('Cache-Control', 'private, no-store')
  closingPreview(@Req() req: AuthenticatedRequest, @Param('tenantId') tenantId: string) {
    return this.cash.closingPreview(identidade(req).userId, tenantId);
  }

  @Post('current/movements')
  @HttpCode(200)
  movement(
    @Req() req: AuthenticatedRequest,
    @Param('tenantId') tenantId: string,
    @Body(new ZodValidationPipe(cashMovementSchema)) dto: CashMovementDto,
  ) {
    return this.cash.movement(identidade(req).userId, tenantId, dto);
  }

  @Post('current/close')
  @HttpCode(200)
  closeOwn(
    @Req() req: AuthenticatedRequest,
    @Param('tenantId') tenantId: string,
    @Body(new ZodValidationPipe(closeCashSessionSchema)) dto: CloseCashSessionDto,
  ) {
    return this.cash.closeOwn(identidade(req).userId, tenantId, dto);
  }

  @Post()
  @HttpCode(200)
  open(
    @Req() req: AuthenticatedRequest,
    @Param('tenantId') tenantId: string,
    @Body(new ZodValidationPipe(openCashSessionSchema)) dto: OpenCashSessionDto,
  ) {
    return this.cash.open(identidade(req).userId, tenantId, dto);
  }

  /** Caixas (só o dono). */
  @Get()
  @Header('Cache-Control', 'private, no-store')
  list(
    @Req() req: AuthenticatedRequest,
    @Param('tenantId') tenantId: string,
    @Query(new ZodValidationPipe(cashSessionListQuerySchema)) query: CashSessionListQueryDto,
  ) {
    return this.cash.list(identidade(req).userId, tenantId, query);
  }

  @Get(':sessionId')
  @Header('Cache-Control', 'private, no-store')
  detail(@Req() req: AuthenticatedRequest, @Param('tenantId') tenantId: string, @Param('sessionId', id) sessionId: string) {
    return this.cash.detail(identidade(req).userId, tenantId, sessionId);
  }

  /** O dono encerra um caixa, com contagem ou sem conferência. */
  @Post(':sessionId/close')
  @HttpCode(200)
  closeByOwner(
    @Req() req: AuthenticatedRequest,
    @Param('tenantId') tenantId: string,
    @Param('sessionId', id) sessionId: string,
    @Body(new ZodValidationPipe(closeCashSessionSchema)) dto: CloseCashSessionDto,
  ) {
    return this.cash.closeByOwner(identidade(req).userId, tenantId, sessionId, dto);
  }
}

@Controller('tenants/:tenantId/cash-control')
@UseGuards(SessionGuard)
export class CashControlController {
  constructor(private readonly activation: CashActivationService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  status(@Req() req: AuthenticatedRequest, @Param('tenantId') tenantId: string) {
    return this.activation.status(identidade(req).userId, tenantId);
  }

  @Get('activation-preview')
  @Header('Cache-Control', 'private, no-store')
  preview(@Req() req: AuthenticatedRequest, @Param('tenantId') tenantId: string) {
    return this.activation.preview(identidade(req).userId, tenantId);
  }

  @Post('activate')
  @HttpCode(200)
  activate(
    @Req() req: AuthenticatedRequest,
    @Param('tenantId') tenantId: string,
    @Body(new ZodValidationPipe(activateCashControlSchema)) dto: ActivateCashControlDto,
  ) {
    const { userId, sessionId } = identidade(req);
    return this.activation.activate(userId, sessionId, tenantId, dto);
  }

  @Post('deactivate')
  @HttpCode(200)
  deactivate(
    @Req() req: AuthenticatedRequest,
    @Param('tenantId') tenantId: string,
    @Body(new ZodValidationPipe(deactivateCashControlSchema)) _dto: Record<string, never>,
  ) {
    const { userId, sessionId } = identidade(req);
    return this.activation.deactivate(userId, sessionId, tenantId);
  }
}
