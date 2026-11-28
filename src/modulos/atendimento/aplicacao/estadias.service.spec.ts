import type { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import type { PoliticaAcessoPet } from '../../pet/aplicacao/politica-acesso-pet';
import { EstadiasService } from './estadias.service';

const inicio = new Date('2026-11-25T12:00:00Z');
const fim = new Date('2026-11-28T12:00:00Z');

function montar(recursos: object[], ocupadas: number[]) {
  const prisma = {
    recurso: { findMany: jest.fn().mockResolvedValue(recursos) },
    agendamento: { count: jest.fn() },
    pacoteDiarias: {
      findMany: jest.fn().mockResolvedValue([
        { id: 'k1', diariasTotal: 10, diariasUsadas: 9, criadoEm: new Date() },
        { id: 'k2', diariasTotal: 10, diariasUsadas: 2, criadoEm: new Date() },
      ]),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
  for (const n of ocupadas) prisma.agendamento.count.mockResolvedValueOnce(n);
  const servico = new EstadiasService(
    prisma as unknown as PrismaService,
    {} as PoliticaAcessoPet,
  );
  return { servico, prisma };
}

describe('EstadiasService (vagas e pacotes)', () => {
  it('deve achar a primeira baia ou sala com vaga para o período inteiro', async () => {
    const { servico } = montar(
      [
        { id: 'consultorio', tipo: 'SALA', capacidade: 1 },
        { id: 'quarto1', tipo: 'BAIA', capacidade: 1 },
        { id: 'turma', tipo: 'SALA', capacidade: 8 },
      ],
      // quarto1 ocupado; a turma tem 7 de 8.
      [1, 7],
    );
    const banco = (servico as unknown as { prisma: PrismaService }).prisma;
    expect(await servico.vagaLivre(banco, 'e1', inicio, fim)).toBe('turma');
  });

  it('deve recusar quando nenhuma vaga sobra e quando a sala escolhida não recebe estadia', async () => {
    const cheio = montar([{ id: 'quarto1', tipo: 'BAIA', capacidade: 1 }], [1]);
    const banco = (cheio.servico as unknown as { prisma: PrismaService })
      .prisma;
    await expect(
      cheio.servico.vagaLivre(banco, 'e1', inicio, fim),
    ).rejects.toMatchObject({ codigo: 'ESTADIA_SEM_VAGA' });
    const consultorio = montar(
      [{ id: 'consultorio', tipo: 'SALA', capacidade: 1 }],
      [],
    );
    const banco2 = (consultorio.servico as unknown as { prisma: PrismaService })
      .prisma;
    await expect(
      consultorio.servico.vagaLivre(banco2, 'e1', inicio, fim, 'consultorio'),
    ).rejects.toMatchObject({
      codigo: 'DADOS_INVALIDOS',
    });
  });

  it('deve usar o pacote com diárias sobrando e reservar as diárias', async () => {
    const { servico, prisma } = montar([], []);
    const banco = (servico as unknown as { prisma: PrismaService }).prisma;
    expect(await servico.usarPacote(banco, 'p1', 's1', 3, inicio)).toBe('k2');
    expect(prisma.pacoteDiarias.updateMany).toHaveBeenCalledWith({
      where: { id: 'k2', diariasUsadas: 2 },
      data: { diariasUsadas: { increment: 3 } },
    });
  });
});

describe('EstadiasService (turma da creche e janela da diária)', () => {
  const time = (hhmm: string) => new Date(`1970-01-01T${hhmm}:00Z`);
  const turma = {
    recurso: {
      id: 't1',
      nome: 'Turma dos pequenos',
      horarioAtuacao: [
        {
          diaSemana: 'QUARTA',
          horaInicio: time('07:00'),
          horaFim: time('19:00'),
        },
      ],
    },
  };

  function comTurma(vinculo: object | null) {
    const prisma = {
      petTurma: {
        findFirst: jest.fn().mockResolvedValue(vinculo),
        findMany: jest.fn().mockResolvedValue([
          {
            pet: { id: 'p1', nome: 'Pipoca' },
            desde: new Date('2026-11-01T12:00:00Z'),
          },
        ]),
        deleteMany: jest.fn().mockReturnValue('apagar'),
        create: jest.fn().mockReturnValue('criar'),
      },
      recurso: {
        findUnique: jest.fn().mockResolvedValue({
          id: 't1',
          empresaId: 'e1',
          tipo: 'TURMA',
          excluidoEm: null,
        }),
      },
      pet: { count: jest.fn().mockResolvedValue(1) },
      $transaction: jest.fn().mockResolvedValue([]),
    };
    const servico = new EstadiasService(
      prisma as unknown as PrismaService,
      {} as PoliticaAcessoPet,
    );
    return { servico, prisma };
  }
  const empresa = { sub: 'u1', empresaId: 'e1' } as never;
  const creche = {
    empresaId: 'e1',
    categoria: 'CRECHE',
    horaEntrada: time('08:00'),
    horaSaida: time('18:00'),
  };

  it('deve usar o horário da turma do pet na creche, e FECHADA quando ela não funciona no dia', async () => {
    const { servico } = comTurma(turma);
    // 02/12/2026 é quarta-feira.
    expect(await servico.janela(creche, 'p1', '2026-12-02')).toEqual({
      entrada: 420,
      saida: 1140,
    });
    expect(await servico.janela(creche, 'p1', '2026-12-03')).toBe('FECHADA');
  });

  it('deve usar a janela do serviço sem turma e fora da creche', async () => {
    const { servico } = comTurma(null);
    expect(await servico.janela(creche, 'p1', '2026-12-02')).toEqual({
      entrada: 480,
      saida: 1080,
    });
    const { servico: comTurmaHotel } = comTurma(turma);
    expect(
      await comTurmaHotel.janela(
        {
          ...creche,
          categoria: 'HOSPEDAGEM',
          horaEntrada: null,
          horaSaida: null,
        },
        'p1',
        '2026-12-02',
      ),
    ).toBeNull();
  });

  it('deve pôr o pet na turma tirando da outra, e listar os pets dela', async () => {
    const { servico, prisma } = comTurma(turma);
    expect(await servico.definirTurma(empresa, 'e1', 'p1', 't1')).toEqual({
      turmaId: 't1',
    });
    expect(prisma.$transaction).toHaveBeenCalledWith(['apagar', 'criar']);
    await servico.definirTurma(empresa, 'e1', 'p1', null);
    expect(prisma.$transaction).toHaveBeenLastCalledWith(['apagar']);
    expect(await servico.petsDaTurma(empresa, 't1')).toEqual([
      { petId: 'p1', nome: 'Pipoca', desde: '2026-11-01T12:00:00.000Z' },
    ]);
  });

  it('deve recusar pet que a empresa não atende e recurso que não é turma', async () => {
    const { servico, prisma } = comTurma(null);
    prisma.pet.count.mockResolvedValueOnce(0);
    await expect(
      servico.definirTurma(empresa, 'e1', 'p9', null),
    ).rejects.toThrow('Pet não encontrado');
    prisma.recurso.findUnique.mockResolvedValueOnce({
      id: 's1',
      empresaId: 'e1',
      tipo: 'SALA',
      excluidoEm: null,
    });
    await expect(servico.petsDaTurma(empresa, 's1')).rejects.toThrow(
      'Turma não encontrada',
    );
  });
});
