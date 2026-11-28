import type { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import {
  janelaDoMes,
  planoValeNaData,
  saldoNoMes,
} from '../../financeiro/dominio/plano-cliente';

type Banco = Pick<PrismaService, 'assinaturaCliente' | 'agendamento'>;

/**
 * O plano mensal do pet cobre este serviço nesta data? Devolve a assinatura que paga (preço
 * zero no agendamento) ou null. Conta o que já foi marcado no mesmo mês de cobrança.
 */
export async function coberturaDoPlano(
  banco: Banco,
  petId: string,
  servicoId: string,
  inicio: Date,
  ignorar?: string,
): Promise<string | null> {
  const assinaturas = await banco.assinaturaCliente.findMany({
    where: {
      petId,
      status: { in: ['ATIVA', 'ATRASADA', 'CANCELADA'] },
      plano: { itens: { some: { servicoId } } },
    },
    orderBy: { criadoEm: 'asc' },
    select: {
      id: true,
      status: true,
      periodoAte: true,
      gatewayId: true,
      plano: {
        select: {
          itens: { where: { servicoId }, select: { quantidadeMes: true } },
        },
      },
    },
  });
  for (const a of assinaturas) {
    const vale = planoValeNaData(
      { status: a.status, periodoAte: a.periodoAte, automatica: !!a.gatewayId },
      inicio,
    );
    if (!vale || !a.periodoAte) continue;
    const mes = janelaDoMes(a.periodoAte, inicio);
    const usados = await banco.agendamento.count({
      where: {
        assinaturaClienteId: a.id,
        servicoId,
        status: { not: 'CANCELADO' },
        dataHoraInicio: { gte: mes.inicio, lt: mes.fim },
        ...(ignorar ? { id: { not: ignorar } } : {}),
      },
    });
    if (saldoNoMes(a.plano.itens[0]?.quantidadeMes ?? 0, usados) > 0)
      return a.id;
  }
  return null;
}
