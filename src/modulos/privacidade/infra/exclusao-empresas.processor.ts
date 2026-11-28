import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Queue } from 'bullmq';
import { ExclusaoEmpresaService } from '../aplicacao/exclusao-empresa.service';

export const FILA_ROTINAS_PRIVACIDADE = 'rotinas-privacidade';

/** Rotina diária, às 3h30 de Brasília, que encerra as contas de empresa com o prazo vencido. */
@Processor(FILA_ROTINAS_PRIVACIDADE)
export class ExclusaoEmpresasProcessor
  extends WorkerHost
  implements OnApplicationBootstrap
{
  private readonly logger = new Logger(ExclusaoEmpresasProcessor.name);

  constructor(
    @InjectQueue(FILA_ROTINAS_PRIVACIDADE) private readonly fila: Queue,
    private readonly exclusoes: ExclusaoEmpresaService,
  ) {
    super();
  }

  async onApplicationBootstrap() {
    await this.fila.upsertJobScheduler(
      'exclusao-empresas',
      { pattern: '30 3 * * *', tz: 'America/Sao_Paulo' },
      { name: 'exclusao-empresas' },
    );
  }

  async process(): Promise<number> {
    const encerradas = await this.exclusoes.encerrarVencidas();
    this.logger.log(`Contas de empresa encerradas: ${encerradas}`);
    return encerradas;
  }
}
