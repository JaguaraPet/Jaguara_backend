/* eslint-disable @typescript-eslint/no-unsafe-assignment -- expect.objectContaining e expect.any devolvem any */
import type { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import { coberturaDoPlano } from './cobertura-plano';

const periodoAte = new Date('2026-12-10T12:00:00Z');

function banco(assinaturas: object[], usados: number[]) {
  const b = {
    assinaturaCliente: { findMany: jest.fn().mockResolvedValue(assinaturas) },
    agendamento: { count: jest.fn() },
  };
  for (const n of usados) b.agendamento.count.mockResolvedValueOnce(n);
  return b;
}

const plano = (id: string, extra: object = {}) => ({
  id,
  status: 'ATIVA',
  periodoAte,
  gatewayId: null,
  plano: { itens: [{ quantidadeMes: 4 }] },
  ...extra,
});

describe('coberturaDoPlano (serviço sem custo pelo plano mensal)', () => {
  it('deve usar o primeiro plano que vale na data e ainda tem saldo no mês', async () => {
    const b = banco([plano('cheio'), plano('livre')], [4, 1]);
    const id = await coberturaDoPlano(
      b as unknown as PrismaService,
      'p1',
      's1',
      new Date('2026-11-27T13:00:00Z'),
      'ag-atual',
    );
    expect(id).toBe('livre');
    expect(b.agendamento.count).toHaveBeenLastCalledWith({
      where: expect.objectContaining({
        id: { not: 'ag-atual' },
        assinaturaClienteId: 'livre',
      }),
    });
  });

  it('não deve cobrir plano pendente, nem data depois do mês pago sem cobrança automática', async () => {
    const b = banco(
      [plano('pendente', { status: 'PENDENTE' }), plano('manual')],
      [],
    );
    expect(
      await coberturaDoPlano(
        b as unknown as PrismaService,
        'p1',
        's1',
        new Date('2027-01-05T13:00:00Z'),
      ),
    ).toBeNull();
    expect(b.agendamento.count).not.toHaveBeenCalled();
  });
});
