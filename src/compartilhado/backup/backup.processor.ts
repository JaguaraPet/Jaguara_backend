import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue } from 'bullmq';
import type { Ambiente } from '../config/ambiente';
import { BackupService } from './backup.service';
import type { ResultadoBackup } from './backup.service';

export const FILA_BACKUP = 'rotinas-backup';

/**
 * Backup diário do banco às 3h30 de Brasília (RNF07), com o teste de restauração logo depois.
 * Ligado por BACKUP_DIARIO=true no worker; na primeira vez que a rotina é criada, já roda uma.
 */
@Processor(FILA_BACKUP)
export class BackupProcessor
  extends WorkerHost
  implements OnApplicationBootstrap
{
  private readonly logger = new Logger(BackupProcessor.name);

  constructor(
    @InjectQueue(FILA_BACKUP) private readonly fila: Queue,
    private readonly backup: BackupService,
    private readonly config: ConfigService<Ambiente, true>,
  ) {
    super();
  }

  async onApplicationBootstrap() {
    if (!this.config.get('BACKUP_DIARIO', { infer: true })) {
      await this.fila.removeJobScheduler('backup-diario').catch(() => false);
      return;
    }
    const existente = await this.fila.getJobScheduler('backup-diario');
    await this.fila.upsertJobScheduler(
      'backup-diario',
      { pattern: '30 3 * * *', tz: 'America/Sao_Paulo' },
      { name: 'backup-diario' },
    );
    // Primeira vez: faz já uma cópia, para não esperar até a madrugada.
    if (!existente) await this.fila.add('backup-diario', {});
  }

  async process(): Promise<ResultadoBackup> {
    const resultado = await this.backup.fazer();
    this.logger.log(`Backup diário: ${resultado.chave}`);
    return resultado;
  }
}
