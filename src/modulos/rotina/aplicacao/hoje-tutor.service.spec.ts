import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import { ErroNegocio } from '../../../compartilhado/erros/erro-negocio';
import type { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import type { PoliticaAcessoPet } from '../../pet/aplicacao/politica-acesso-pet';
import { chaveDaTarefa, HojeTutorService } from './hoje-tutor.service';

const ROTINA = '11111111-1111-4111-8111-111111111111';
const REMEDIO = '22222222-2222-4222-8222-222222222222';
const agora = new Date('2026-11-26T15:00:00Z');

function montar(nivel = 'RESPONSAVEL') {
  const prisma = {
    responsavelPet: {
      findFirst: jest.fn(({ where }: { where: { tutorId: string } }) =>
        Promise.resolve(
          where.tutorId === 'estranho'
            ? null
            : {
                tutor: {
                  nome:
                    where.tutorId === 'pedro' ? 'Pedro Souza' : 'Marina Costa',
                },
              },
        ),
      ),
    },
    cuidadorDoDia: { upsert: jest.fn().mockResolvedValue({}) },
    tarefaDoDia: {
      upsert: jest.fn().mockResolvedValue({}),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    notificacao: { create: jest.fn().mockResolvedValue({}) },
    tutor: {
      findUnique: jest.fn().mockResolvedValue({ nome: 'Marina Costa' }),
    },
    pet: { findUnique: jest.fn().mockResolvedValue({ nome: 'Bento' }) },
    rotina: { findUnique: jest.fn().mockResolvedValue({ titulo: 'Passeio' }) },
    tratamentoMedicamentoso: {
      findUnique: jest.fn().mockResolvedValue({ medicamento: 'Apoquel' }),
    },
  };
  const politica = { nivel: jest.fn().mockResolvedValue(nivel) };
  const servico = new HojeTutorService(
    prisma as unknown as PrismaService,
    politica as unknown as PoliticaAcessoPet,
  );
  return { prisma, servico };
}

const marina = { sub: 'marina', tipo: 'TUTOR' } as UsuarioAutenticado;

const codigo = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return (e as ErroNegocio).codigo;
  }
  return 'SEM_ERRO';
};

describe('Quem cuida hoje e quem faz cada tarefa', () => {
  it('deve passar o dia para outra pessoa da família e avisá-la', async () => {
    const { prisma, servico } = montar();
    await expect(
      servico.definirCuidador(marina, 'p1', 'pedro', agora),
    ).resolves.toEqual({ tutorId: 'pedro', nome: 'Pedro', souEu: false });
    expect(prisma.notificacao.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        destinatarioId: 'pedro',
        titulo: 'O dia é seu',
        mensagem: 'Marina passou para você os cuidados de hoje com Bento.',
        status: 'AGENDADA',
      }) as unknown,
    });
    // Ficar com o próprio dia não avisa ninguém.
    prisma.notificacao.create.mockClear();
    await servico.definirCuidador(marina, 'p1', undefined, agora);
    expect(prisma.notificacao.create).not.toHaveBeenCalled();
  });

  it('deve escolher quem faz uma tarefa, avisar e devolver para quem cuida do dia', async () => {
    const { prisma, servico } = montar();
    const chave = chaveDaTarefa('ROTINA', ROTINA, '19:00');
    await expect(
      servico.definirResponsavelTarefa(
        marina,
        'p1',
        { chave, tutorId: 'pedro' },
        agora,
      ),
    ).resolves.toEqual({ tutorId: 'pedro', nome: 'Pedro', souEu: false });
    expect(prisma.tarefaDoDia.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: {
          petId: 'p1',
          data: new Date('2026-11-26T00:00:00Z'),
          chave,
          tutorId: 'pedro',
        },
      }),
    );
    expect(prisma.notificacao.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        mensagem: 'Marina pediu que você faça Passeio das 19:00 de Bento hoje.',
      }) as unknown,
    });

    const dose = chaveDaTarefa('REMEDIO', REMEDIO, '2026-11-26T23:00:00.000Z');
    await servico.definirResponsavelTarefa(
      marina,
      'p1',
      { chave: dose, tutorId: 'pedro' },
      agora,
    );
    expect(prisma.notificacao.create).toHaveBeenLastCalledWith({
      data: expect.objectContaining({
        mensagem:
          'Marina pediu que você faça a dose de Apoquel das 20:00 de Bento hoje.',
      }) as unknown,
    });

    await expect(
      servico.definirResponsavelTarefa(
        marina,
        'p1',
        { chave, limpar: true },
        agora,
      ),
    ).resolves.toBeNull();
    expect(prisma.tarefaDoDia.deleteMany).toHaveBeenCalled();
  });

  it('deve recusar tarefa estranha, quem não é responsável e quem só vê o pet', async () => {
    const { servico } = montar();
    expect(
      await codigo(
        servico.definirResponsavelTarefa(marina, 'p1', { chave: 'x' }, agora),
      ),
    ).toBe('DADOS_INVALIDOS');
    expect(
      await codigo(
        servico.definirResponsavelTarefa(
          marina,
          'p1',
          {
            chave: chaveDaTarefa('ROTINA', ROTINA, '07:00'),
            tutorId: 'estranho',
          },
          agora,
        ),
      ),
    ).toBe('DADOS_INVALIDOS');
    const soVe = montar('COMPARTILHADO').servico;
    expect(
      await codigo(
        soVe.definirResponsavelTarefa(
          marina,
          'p1',
          { chave: chaveDaTarefa('ROTINA', ROTINA, '07:00') },
          agora,
        ),
      ),
    ).toBe('SEM_PERMISSAO');
  });
});
