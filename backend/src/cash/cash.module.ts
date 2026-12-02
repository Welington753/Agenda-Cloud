// Caixas independentes e controle de caixa por estabelecimento
// (docs/plans/permissoes-individuais.md, seção 4). Cada rota confere vínculo,
// permissão e o estado do controle; o caixa faz parte do adicional Vendas.
import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { CashActivationService } from './cash-activation.service.js';
import { CashControlController, CashSessionsController } from './cash.controller.js';
import { CashService } from './cash.service.js';

@Module({
  imports: [AuthModule],
  controllers: [CashSessionsController, CashControlController],
  providers: [CashService, CashActivationService],
})
export class CashModule {}
