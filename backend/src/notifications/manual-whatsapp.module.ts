// Central de mensagens (envio manual pelo WhatsApp; etapa 3). Sem rate limit
// próprio: rotas autenticadas por sessão, mesma decisão dos demais módulos do
// estabelecimento. Nada aqui chama serviço externo.
import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { ManualWhatsappController } from './manual-whatsapp.controller.js';
import { ManualWhatsappService } from './manual-whatsapp.service.js';

@Module({
  imports: [AuthModule],
  controllers: [ManualWhatsappController],
  providers: [ManualWhatsappService],
})
export class ManualWhatsappModule {}
