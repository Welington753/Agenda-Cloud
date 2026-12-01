// Autorização pontual (docs/plans/permissoes-individuais.md, seção 3): só a
// lista de quem pode autorizar. A autorização em si vai no corpo de cada
// operação (vendas e recebimentos), nunca por uma rota separada.
import { Controller, Get, Header, Param, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { AUTH_CONTEXT_REQUEST_KEY, type IdentityContext } from '../auth/session-context.js';
import { SessionGuard } from '../auth/session.guard.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { approversQuerySchema, type ApproversQueryDto } from './approval.dto.js';
import { ApprovalsService } from './approvals.service.js';

type AuthenticatedRequest = Request & { [AUTH_CONTEXT_REQUEST_KEY]: IdentityContext };

@Controller('tenants/:tenantId/approvals')
@UseGuards(SessionGuard)
export class ApprovalsController {
  constructor(private readonly approvals: ApprovalsService) {}

  @Get('approvers')
  @Header('Cache-Control', 'private, no-store')
  approvers(
    @Req() req: AuthenticatedRequest,
    @Param('tenantId') tenantId: string,
    @Query(new ZodValidationPipe(approversQuerySchema)) query: ApproversQueryDto,
  ) {
    return this.approvals.approvers(req[AUTH_CONTEXT_REQUEST_KEY].userId, tenantId, query.action);
  }
}
