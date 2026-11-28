import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import { ErroNegocio } from '../../../compartilhado/erros/erro-negocio';
import type { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import type { PoliticaAcessoPet } from '../../pet/aplicacao/politica-acesso-pet';
import { problemaNoPeso } from '../dominio/peso';
import { PesoService } from './peso.service';

describe('PesoService (curva de peso)', () => {
  const tutor = { sub: 't1', tipo: 'TUTOR' } as UsuarioAutenticado;
  const decimal = (v: number) => ({ toNumber: () => v });
  const agora = new Date('2026-11-26T15:00:00Z');
  const registro = (
    data: string,
    kg: number,
    nome: string | null = 'Marina Costa',
    clinica: string | null = null,
  ) => ({
    id: `r-${data}`,
    data: new Date(`${data}T00:00:00Z`),
    pesoKg: decimal(kg),
    observacao: null,
    tutor: nome ? { nome } : null,
    empresa: clinica ? { nomeFantasia: clinica } : null,
  });

  const montar = (nivel = 'RESPONSAVEL_PRINCIPAL') => {
    const prisma = {
      registroPeso: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            registro('2026-10-26', 4),
            registro('2026-11-26', 4.2, null, 'Clínica Vida Animal'),
          ]),
        upsert: jest.fn().mockResolvedValue(registro('2026-11-26', 4.2)),
        findFirst: jest.fn().mockResolvedValue({ pesoKg: decimal(4.2) }),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      pet: { update: jest.fn().mockResolvedValue({}) },
    };
    const servico = new PesoService(
      prisma as unknown as PrismaService,
      {
        nivel: jest.fn().mockResolvedValue(nivel),
        podeCuidar: jest
          .fn()
          .mockResolvedValue(
            nivel === 'RESPONSAVEL_PRINCIPAL' || nivel === 'RESPONSAVEL',
          ),
      } as unknown as PoliticaAcessoPet,
    );
    return { prisma, servico };
  };

  const codigo = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (e) {
      return (e as ErroNegocio).codigo;
    }
    return 'SEM_ERRO';
  };

  it('deve listar os pesos em ordem, com quem pesou e a cor da origem (família ou clínica)', async () => {
    const { servico } = montar();
    await expect(servico.listar(tutor, 'p1')).resolves.toEqual({
      pesos: [
        {
          id: 'r-2026-10-26',
          data: '2026-10-26',
          pesoKg: 4,
          observacao: undefined,
          quem: 'Marina',
          origem: 'FAMILIA',
        },
        {
          id: 'r-2026-11-26',
          data: '2026-11-26',
          pesoKg: 4.2,
          observacao: undefined,
          quem: 'Clínica Vida Animal',
          origem: 'EMPRESA',
        },
      ],
    });
  });

  it('deve registrar o peso de hoje (trocando o do mesmo dia) e levar ao cadastro do pet', async () => {
    const { prisma, servico } = montar();
    await servico.registrar(
      tutor,
      'p1',
      { pesoKg: 4.2, observacao: '  depois do banho ' },
      agora,
    );
    const dia = new Date('2026-11-26T00:00:00Z');
    expect(prisma.registroPeso.upsert).toHaveBeenCalledWith({
      where: { petId_data: { petId: 'p1', data: dia } },
      create: {
        petId: 'p1',
        data: dia,
        pesoKg: 4.2,
        observacao: 'depois do banho',
        tutorId: 't1',
        empresaId: null,
      },
      update: {
        pesoKg: 4.2,
        observacao: 'depois do banho',
        tutorId: 't1',
        empresaId: null,
      },
      include: {
        tutor: { select: { nome: true } },
        empresa: { select: { nomeFantasia: true } },
      },
    });
    // O cadastro do pet recebe o peso do registro mais recente.
    const [{ where, data }] = prisma.pet.update.mock.calls[0] as [
      { where: { id: string }; data: { pesoKg: { toNumber(): number } } },
    ];
    expect(where).toEqual({ id: 'p1' });
    expect(data.pesoKg.toNumber()).toBe(4.2);
  });

  it('deve recusar peso inválido, dia no futuro e quem não é responsável', async () => {
    const { servico } = montar();
    expect(
      await codigo(servico.registrar(tutor, 'p1', { pesoKg: 0 }, agora)),
    ).toBe('DADOS_INVALIDOS');
    expect(
      await codigo(
        servico.registrar(
          tutor,
          'p1',
          { pesoKg: 4, data: '2026-11-27' },
          agora,
        ),
      ),
    ).toBe('DADOS_INVALIDOS');
    expect(await codigo(montar('EMPRESA').servico.listar(tutor, 'p1'))).toBe(
      'NAO_ENCONTRADO',
    );
  });

  it('deve excluir um registro e recalcular o peso do cadastro; registro de outro pet não existe', async () => {
    const { prisma, servico } = montar();
    await servico.excluir(tutor, 'p1', 'r1');
    expect(prisma.registroPeso.deleteMany).toHaveBeenCalledWith({
      where: { id: 'r1', petId: 'p1' },
    });
    expect(prisma.pet.update).toHaveBeenCalled();
    prisma.registroPeso.deleteMany.mockResolvedValueOnce({ count: 0 });
    expect(await codigo(servico.excluir(tutor, 'p1', 'r9'))).toBe(
      'NAO_ENCONTRADO',
    );
  });

  it('as regras do peso: maior que zero, até 200 kg e de hoje ou antes', () => {
    expect(problemaNoPeso(4.25, '2026-11-26', '2026-11-26')).toBeNull();
    expect(problemaNoPeso(-1, '2026-11-26', '2026-11-26')?.campo).toBe(
      'pesoKg',
    );
    expect(problemaNoPeso(250, '2026-11-26', '2026-11-26')?.mensagem).toMatch(
      /200 kg/,
    );
    expect(problemaNoPeso(4, '26/11/2026', '2026-11-26')?.campo).toBe('data');
    expect(problemaNoPeso(4, '2026-12-01', '2026-11-26')?.mensagem).toMatch(
      /hoje ou de antes/,
    );
  });
});
