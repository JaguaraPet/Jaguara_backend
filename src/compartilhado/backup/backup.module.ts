import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { BackupProcessor, FILA_BACKUP } from './backup.processor';
import { BackupService } from './backup.service';

/** Backup diário do banco com teste de restauração (só no worker). */
@Module({
  imports: [BullModule.registerQueue({ name: FILA_BACKUP })],
  providers: [BackupService, BackupProcessor],
})
export class BackupModule {}
