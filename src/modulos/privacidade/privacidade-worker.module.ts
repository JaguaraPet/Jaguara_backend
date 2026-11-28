import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { PrismaModule } from '../../compartilhado/prisma/prisma.module';
import { NotificacaoModule } from '../notificacao/notificacao.module';
import { ExclusaoEmpresaService } from './aplicacao/exclusao-empresa.service';
import {
  ExclusaoEmpresasProcessor,
  FILA_ROTINAS_PRIVACIDADE,
} from './infra/exclusao-empresas.processor';

/** Rotinas da privacidade no worker: encerramento das contas de empresa com prazo vencido. */
@Module({
  imports: [
    PrismaModule,
    NotificacaoModule,
    BullModule.registerQueue({ name: FILA_ROTINAS_PRIVACIDADE }),
  ],
  providers: [ExclusaoEmpresaService, ExclusaoEmpresasProcessor],
})
export class PrivacidadeWorkerModule {}
