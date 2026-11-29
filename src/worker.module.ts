import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ArquivosModule } from './compartilhado/arquivos/armazenamento';
import { validarAmbiente } from './compartilhado/config/ambiente';
import { AuditoriaModule } from './compartilhado/auditoria/auditoria.module';
import { BackupModule } from './compartilhado/backup/backup.module';
import { FilasModule } from './compartilhado/filas/filas.module';
import { PrismaModule } from './compartilhado/prisma/prisma.module';
import { EntregaWebhookProcessor } from './compartilhado/webhooks/entrega-webhook.processor';
import { WebhooksModule } from './compartilhado/webhooks/webhooks.module';
import { AtendimentoWorkerModule } from './modulos/atendimento/atendimento-worker.module';
import { FinanceiroWorkerModule } from './modulos/financeiro/financeiro-worker.module';
import { NotificacaoWorkerModule } from './modulos/notificacao/notificacao-worker.module';
import { PrivacidadeWorkerModule } from './modulos/privacidade/privacidade-worker.module';

/** Módulo do worker: processadores das filas BullMQ (ADR-011). */
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validarAmbiente }),
    FilasModule,
    PrismaModule,
    ArquivosModule,
    AuditoriaModule,
    BackupModule,
    WebhooksModule,
    NotificacaoWorkerModule,
    AtendimentoWorkerModule,
    FinanceiroWorkerModule,
    PrivacidadeWorkerModule,
  ],
  providers: [EntregaWebhookProcessor],
})
export class WorkerModule {}
