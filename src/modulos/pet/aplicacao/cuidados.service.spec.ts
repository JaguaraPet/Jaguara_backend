import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import { ErroNegocio } from '../../../compartilhado/erros/erro-negocio';
import type { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import { CuidadosService } from './cuidados.service';
import type { PoliticaAcessoPet } from './politica-acesso-pet';

describe('CuidadosService (pet sitter por um período)', () => {
  const ana = { sub: 't-ana', tipo: 'TUTOR' } as UsuarioAutenticado;
  const julia = { sub: 't-julia', tipo: 'TUTOR' } as UsuarioAutenticado;
  const agora = new Date('2026-11-26T15:00:00Z');
  const d = (s: string) => new Date(`${s}T00:00:00Z`);
  const cuidado = (status = 'PENDENTE') => ({
    id: 'c1',
    petId: 'p1',
    tutorId: 't-julia',
    convidadoPorId: 't-ana',
    inicio: d('2026-11-26'),
    fim: d('2026-11-30'),
    escopos: ['PESO'],
    status,
    pet: { nome: 'Thor' },
    tutor: { nome: 'Júlia Souza' },
    convidadoPor: { nome: 'Ana Ribeiro' },
  });

  const montar = (nivel = 'RESPONSAVEL_PRINCIPAL') => {
    const prisma = {
      usuario: {
        findUnique: jest.fn().mockResolvedValue({
          id: 't-julia',
          status: 'ATIVA',
          tutor: { id: 't-julia' },
        }),
      },
      responsavelPet: { count: jest.fn().mockResolvedValue(0) },
      cuidadoTemporario: {
        count: jest.fn().mockResolvedValue(0),
        create: jest.fn().mockResolvedValue(cuidado()),
        findMany: jest.fn().mockResolvedValue([cuidado('ACEITO')]),
        findFirst: jest.fn().mockResolvedValue(cuidado()),
        update: jest.fn().mockResolvedValue(cuidado('ACEITO')),
      },
      notificacao: {
        create: jest.fn().mockResolvedValue({}),
        deleteMany: jest.fn().mockResolvedValue({ count: 2 }),
      },
    };
    const servico = new CuidadosService(
      prisma as unknown as PrismaService,
      {
        nivel: jest.fn().mockResolvedValue(nivel),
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

  it('deve convidar o pet sitter e avisar no app e por e-mail', async () => {
    const { prisma, servico } = montar();
    const c = await servico.convidar(
      ana,
      'p1',
      {
        email: ' Julia@Exemplo.com ',
        inicio: '2026-11-26',
        fim: '2026-11-30',
        escopos: ['PESO', 'PESO'],
      },
      agora,
    );
    expect(c).toMatchObject({
      sitterNome: 'Júlia',
      status: 'PENDENTE',
      emAndamento: false,
    });
    expect(prisma.usuario.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { email: 'julia@exemplo.com' },
      }) as unknown,
    );
    expect(prisma.notificacao.create).toHaveBeenCalledTimes(2);
  });

  it('deve recusar quem não é principal, sem conta, já responsável e datas que encostam', async () => {
    const entrada = {
      email: 'julia@exemplo.com',
      inicio: '2026-11-26',
      fim: '2026-11-30',
      escopos: [],
    };
    expect(
      await codigo(
        montar('RESPONSAVEL').servico.convidar(ana, 'p1', entrada, agora),
      ),
    ).toBe('SEM_PERMISSAO');
    const semConta = montar();
    semConta.prisma.usuario.findUnique.mockResolvedValueOnce(null);
    expect(
      await codigo(semConta.servico.convidar(ana, 'p1', entrada, agora)),
    ).toBe('NAO_ENCONTRADO');
    const responsavel = montar();
    responsavel.prisma.responsavelPet.count.mockResolvedValueOnce(1);
    expect(
      await codigo(responsavel.servico.convidar(ana, 'p1', entrada, agora)),
    ).toBe('JA_RESPONSAVEL');
    const encosta = montar();
    encosta.prisma.cuidadoTemporario.count.mockResolvedValueOnce(1);
    expect(
      await codigo(encosta.servico.convidar(ana, 'p1', entrada, agora)),
    ).toBe('CUIDADO_NO_PERIODO');
    expect(
      await codigo(
        montar().servico.convidar(
          ana,
          'p1',
          { ...entrada, inicio: '2026-11-20' },
          agora,
        ),
      ),
    ).toBe('DADOS_INVALIDOS');
  });

  it('deve aceitar, avisar quem convidou e agendar o aviso do fim para os dois', async () => {
    const { prisma, servico } = montar();
    const c = await servico.responder(julia, 'c1', true, agora);
    expect(c).toMatchObject({ status: 'ACEITO', emAndamento: true });
    // Aviso do aceite + aviso do fim para o sitter e para quem convidou.
    expect(prisma.notificacao.create).toHaveBeenCalledTimes(3);
    prisma.cuidadoTemporario.findFirst.mockResolvedValueOnce(cuidado('ACEITO'));
    expect(await codigo(servico.responder(julia, 'c1', false, agora))).toBe(
      'CONVITE_RESPONDIDO',
    );
  });

  it('deve encerrar antes, tirar o aviso do fim e listar para a família e para o sitter', async () => {
    const { prisma, servico } = montar();
    prisma.cuidadoTemporario.findFirst.mockResolvedValueOnce(cuidado('ACEITO'));
    await servico.encerrar(ana, 'p1', 'c1', agora);
    expect(prisma.cuidadoTemporario.update).toHaveBeenCalledWith({
      where: { id: 'c1' },
      data: { status: 'ENCERRADO' },
    });
    expect(prisma.notificacao.deleteMany).toHaveBeenCalled();
    expect(await servico.doPet(ana, 'p1')).toHaveLength(1);
    expect(await servico.meus(julia, agora)).toHaveLength(1);
    expect(
      await codigo(
        montar('RESPONSAVEL').servico.encerrar(ana, 'p1', 'c1', agora),
      ),
    ).toBe('SEM_PERMISSAO');
  });
});
