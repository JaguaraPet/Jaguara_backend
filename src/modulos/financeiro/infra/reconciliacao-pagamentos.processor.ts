import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Job, Queue } from 'bullmq';
import { PagamentosService } from '../aplicacao/pagamentos.service';
import { PlanosEmpresaService } from '../aplicacao/planos-empresa.service';

export const FILA_ROTINAS_FINANCEIRO = 'rotinas-financeiro';

/**
 * De hora em hora, confere no gateway os pagamentos que seguem pendentes e as assinaturas dos
 * planos que esperam confirmação ou vencem (webhook perdido).
 */
@Processor(FILA_ROTINAS_FINANCEIRO)
export class ReconciliacaoPagamentosProcessor
  extends WorkerHost
  implements OnApplicationBootstrap
{
  private readonly logger = new Logger(ReconciliacaoPagamentosProcessor.name);

  constructor(
    @InjectQueue(FILA_ROTINAS_FINANCEIRO) private readonly fila: Queue,
    private readonly pagamentos: PagamentosService,
    private readonly planos: PlanosEmpresaService,
  ) {
    super();
  }

  async onApplicationBootstrap() {
    await this.fila.upsertJobScheduler(
      'reconciliacao-pagamentos',
      { pattern: '0 * * * *', tz: 'America/Sao_Paulo' },
      { name: 'reconciliacao-pagamentos' },
    );
    await this.fila.upsertJobScheduler(
      'reconciliacao-assinaturas-empresa',
      { pattern: '30 * * * *', tz: 'America/Sao_Paulo' },
      { name: 'reconciliacao-assinaturas-empresa' },
    );
  }

  async process(job: Job): Promise<number> {
    if (job.name === 'reconciliacao-assinaturas-empresa') {
      const alteradas = await this.planos.reconciliar();
      this.logger.log(`Assinaturas dos planos conferidas: ${alteradas}`);
      return alteradas;
    }
    const alterados = await this.pagamentos.reconciliar();
    this.logger.log(`Pagamentos reconciliados: ${alterados}`);
    return alterados;
  }
}
