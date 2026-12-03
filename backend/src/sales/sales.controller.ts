// Rotas de vendas e recebimentos de vendas (docs/plans/vendas-v1.md, seções
// 3 e 3.1). Sessão obrigatória; vínculo, recurso e permissão são conferidos
// pelo serviço em toda requisição. As rotas fixas vêm antes de `:saleId`.
import { Body, Controller, Get, Header, HttpCode, Param, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { AUTH_CONTEXT_REQUEST_KEY, type IdentityContext } from '../auth/session-context.js';
import { SessionGuard } from '../auth/session.guard.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { SaleDraftsService } from './sale-drafts.service.js';
import { SalePaymentsService } from './sale-payments.service.js';
import { SalesService } from './sales.service.js';
import {
  cancelSaleSchema,
  createSaleSchema,
  createSaleDraftSchema,
  createTypedSaleSchema,
  discardSaleDraftSchema,
  updateSaleDraftSchema,
  purchaseListQuerySchema,
  receivableListQuerySchema,
  recordSalePaymentSchema,
  refundSalePaymentSchema,
  saleCatalogQuerySchema,
  saleConsumerSearchSchema,
  saleIdSchema,
  saleListQuerySchema,
  salePaymentListQuerySchema,
  type CancelSaleDto,
  type CreateSaleDto,
  type CreateSaleDraftDto,
  type CreateTypedSaleDto,
  type DiscardSaleDraftDto,
  type UpdateSaleDraftDto,
  type PurchaseListQueryDto,
  type ReceivableListQueryDto,
  type RecordSalePaymentDto,
  type RefundSalePaymentDto,
  type SaleCatalogQueryDto,
  type SaleConsumerSearchDto,
  type SaleListQueryDto,
  type SalePaymentListQueryDto,
} from './sales.dto.js';

type AuthenticatedRequest = Request & { [AUTH_CONTEXT_REQUEST_KEY]: IdentityContext };
const identidade = (req: AuthenticatedRequest) => req[AUTH_CONTEXT_REQUEST_KEY];
const id = new ZodValidationPipe(saleIdSchema);

@Controller('tenants/:tenantId/sales')
@UseGuards(SessionGuard)
export class SalesController {
  constructor(
    private readonly sales: SalesService,
    private readonly payments: SalePaymentsService,
    private readonly drafts: SaleDraftsService,
  ) {}

  @Get('catalog')
  @Header('Cache-Control', 'private, no-store')
  catalog(
    @Req() req: AuthenticatedRequest,
    @Param('tenantId') tenantId: string,
    @Query(new ZodValidationPipe(saleCatalogQuerySchema)) query: SaleCatalogQueryDto,
  ) {
    return this.sales.catalog(identidade(req).userId, tenantId, query);
  }

  @Get('catalog/categories')
  @Header('Cache-Control', 'private, no-store')
  catalogCategories(@Req() req: AuthenticatedRequest, @Param('tenantId') tenantId: string) {
    return this.sales.catalogCategories(identidade(req).userId, tenantId);
  }

  @Get('consumers')
  @Header('Cache-Control', 'private, no-store')
  consumers(
    @Req() req: AuthenticatedRequest,
    @Param('tenantId') tenantId: string,
    @Query(new ZodValidationPipe(saleConsumerSearchSchema)) query: SaleConsumerSearchDto,
  ) {
    return this.sales.searchConsumers(identidade(req).userId, tenantId, query.q);
  }

  /** Vendas que a pessoa pode receber (`VENDAS_RECEBER`, e as de outras
   * pessoas com `VENDAS_RECEBER_OUTRAS`), sem a consulta geral. */
  @Get('receivable')
  @Header('Cache-Control', 'private, no-store')
  receivable(
    @Req() req: AuthenticatedRequest,
    @Param('tenantId') tenantId: string,
    @Query(new ZodValidationPipe(receivableListQuerySchema)) query: ReceivableListQueryDto,
  ) {
    return this.sales.receivable(identidade(req).userId, tenantId, query);
  }

  @Get('payments')
  @Header('Cache-Control', 'private, no-store')
  listPayments(
    @Req() req: AuthenticatedRequest,
    @Param('tenantId') tenantId: string,
    @Query(new ZodValidationPipe(salePaymentListQuerySchema)) query: SalePaymentListQueryDto,
  ) {
    return this.payments.list(identidade(req).userId, tenantId, query);
  }

  @Post('payments/:paymentId/refund')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  refund(
    @Req() req: AuthenticatedRequest,
    @Param('tenantId') tenantId: string,
    @Param('paymentId', id) paymentId: string,
    @Body(new ZodValidationPipe(refundSalePaymentSchema)) dto: RefundSalePaymentDto,
  ) {
    const { userId, sessionId } = identidade(req);
    return this.payments.refund(userId, sessionId, tenantId, paymentId, dto);
  }

  @Get()
  @Header('Cache-Control', 'private, no-store')
  list(
    @Req() req: AuthenticatedRequest,
    @Param('tenantId') tenantId: string,
    @Query(new ZodValidationPipe(saleListQuerySchema)) query: SaleListQueryDto,
  ) {
    return this.sales.list(identidade(req).userId, tenantId, query);
  }

  @Post()
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  create(
    @Req() req: AuthenticatedRequest,
    @Param('tenantId') tenantId: string,
    @Body(new ZodValidationPipe(createSaleSchema)) dto: CreateSaleDto,
  ) {
    return this.sales.create(identidade(req).userId, tenantId, dto);
  }

  /** Venda digitada (`VENDAS_DIGITAR`): valor, descrição e cliente opcionais. */
  @Post('typed')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  createTyped(
    @Req() req: AuthenticatedRequest,
    @Param('tenantId') tenantId: string,
    @Body(new ZodValidationPipe(createTypedSaleSchema)) dto: CreateTypedSaleDto,
  ) {
    return this.sales.createTyped(identidade(req).userId, tenantId, dto);
  }

  /** Vendas em espera (docs/plans/pdv-balcao.md, seção 3.4): as próprias e,
   * com `VENDAS_ESPERA_OUTRAS` (o dono sempre), as de outras pessoas. A
   * confirmação é a rota da venda com `draft`. */
  @Get('drafts')
  @Header('Cache-Control', 'private, no-store')
  listDrafts(@Req() req: AuthenticatedRequest, @Param('tenantId') tenantId: string) {
    return this.drafts.list(identidade(req).userId, tenantId);
  }

  @Post('drafts')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  createDraft(
    @Req() req: AuthenticatedRequest,
    @Param('tenantId') tenantId: string,
    @Body(new ZodValidationPipe(createSaleDraftSchema)) dto: CreateSaleDraftDto,
  ) {
    return this.drafts.create(identidade(req).userId, tenantId, dto);
  }

  /** Retomar: a espera com os produtos como estão agora e o que mudou. */
  @Get('drafts/:draftId')
  @Header('Cache-Control', 'private, no-store')
  getDraft(@Req() req: AuthenticatedRequest, @Param('tenantId') tenantId: string, @Param('draftId', id) draftId: string) {
    return this.drafts.get(identidade(req).userId, tenantId, draftId);
  }

  @Put('drafts/:draftId')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  updateDraft(
    @Req() req: AuthenticatedRequest,
    @Param('tenantId') tenantId: string,
    @Param('draftId', id) draftId: string,
    @Body(new ZodValidationPipe(updateSaleDraftSchema)) dto: UpdateSaleDraftDto,
  ) {
    return this.drafts.update(identidade(req).userId, tenantId, draftId, dto);
  }

  @Post('drafts/:draftId/discard')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  discardDraft(
    @Req() req: AuthenticatedRequest,
    @Param('tenantId') tenantId: string,
    @Param('draftId', id) draftId: string,
    @Body(new ZodValidationPipe(discardSaleDraftSchema)) dto: DiscardSaleDraftDto,
  ) {
    return this.drafts.discard(identidade(req).userId, tenantId, draftId, dto);
  }

  @Get(':saleId')
  @Header('Cache-Control', 'private, no-store')
  get(@Req() req: AuthenticatedRequest, @Param('tenantId') tenantId: string, @Param('saleId', id) saleId: string) {
    return this.sales.get(identidade(req).userId, tenantId, saleId);
  }

  @Post(':saleId/cancel')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  cancel(
    @Req() req: AuthenticatedRequest,
    @Param('tenantId') tenantId: string,
    @Param('saleId', id) saleId: string,
    @Body(new ZodValidationPipe(cancelSaleSchema)) dto: CancelSaleDto,
  ) {
    const { userId, sessionId } = identidade(req);
    return this.sales.cancel(userId, sessionId, tenantId, saleId, dto);
  }

  @Post(':saleId/payments')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  recordPayment(
    @Req() req: AuthenticatedRequest,
    @Param('tenantId') tenantId: string,
    @Param('saleId', id) saleId: string,
    @Body(new ZodValidationPipe(recordSalePaymentSchema)) dto: RecordSalePaymentDto,
  ) {
    return this.payments.record(identidade(req).userId, tenantId, saleId, dto);
  }
}

/** Compras na ficha do cliente (consulta geral de vendas e de clientes). */
@Controller('tenants/:tenantId/consumers/:consumerId/purchases')
@UseGuards(SessionGuard)
export class ConsumerPurchasesController {
  constructor(private readonly sales: SalesService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  list(
    @Req() req: AuthenticatedRequest,
    @Param('tenantId') tenantId: string,
    @Param('consumerId', id) consumerId: string,
    @Query(new ZodValidationPipe(purchaseListQuerySchema)) query: PurchaseListQueryDto,
  ) {
    return this.sales.purchases(identidade(req).userId, tenantId, consumerId, query);
  }
}
