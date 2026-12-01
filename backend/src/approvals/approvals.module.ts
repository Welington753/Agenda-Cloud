// Autorização pontual (etapa 4 das permissões individuais): a lista de quem
// pode autorizar cada ação. A conferência da autorização mora em
// approval-verification.ts e é chamada pelas próprias operações.
import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { ApprovalsController } from './approvals.controller.js';
import { ApprovalsService } from './approvals.service.js';

@Module({
  imports: [AuthModule],
  controllers: [ApprovalsController],
  providers: [ApprovalsService],
})
export class ApprovalsModule {}
