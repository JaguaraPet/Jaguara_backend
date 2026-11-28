/* eslint-disable @typescript-eslint/no-unsafe-assignment -- expect.objectContaining e expect.any devolvem any */
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import type { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import { ContasService } from './contas.service';
import type { RecebimentosService } from './recebimentos.service';

const decimal = (v: number) => ({ toNumber: () => v });

const tutor: UsuarioAutenticado = {
  sub: 't1',
  sid: 's',
  tipo: 'TUTOR',
  perfil: 'Tutor',
  empresaId: null,
  permissoes: [],
};
const recepcao: UsuarioAutenticado = {
  sub: 'f1',
  sid: 's',
  tipo: 'FUNCIONARIO',
  perfil: 'Atendente',
  empresaId: 'e1',
  permissoes: ['pagamento:registrar'],
};

const pet = {
  nome: 'Thor',
  clientePet: [{ cliente: { nome: 'Ana', empresaId: 'e1' } }],
};

function assinatura(status: string, extra: object = {}) {
  return {
    id: 'ac1',
    status,
    petId: 'p1',
    tutorId: null,
    criadoEm: new Date('2026-11-01T12:00:00Z'),
    periodoAte: new Date('2026-11-20T12:00:00Z'),
    pet,
    plano: {
      nome: 'Banho todo mês',
      valorMensal: decimal(238),
      empresaId: 'e1',
      empresa: { nomeFantasia: 'Patas' },
    },
    ...extra,
  };
}

function montar() {
  const prisma = {
    responsavelPet: {
      findMany: jest.fn().mockResolvedValue([{ petId: 'p1' }]),
      findFirst: jest.fn().mockResolvedValue({ tutorId: 't1' }),
    },
    agendamento: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'ag1',
          dataHoraInicio: new Date('2026-11-24T13:00:00Z'),
          precoContratado: decimal(80),
          servico: {
            nome: 'Banho',
            empresaId: 'e1',
            empresa: { nomeFantasia: 'Patas' },
          },
          pet,
          atendimento: null,
          pagamento: [],
        },
      ]),
    },
    pedido: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'pe1',
          codigo: 'A1B2',
          criadoEm: new Date('2026-11-23T13:00:00Z'),
          total: decimal(50),
          empresaId: 'e2',
          empresa: { nomeFantasia: 'Loja' },
          cliente: null,
          tutor: { nome: 'Ana' },
          pet: null,
          pagamento: [{ valor: decimal(50) }],
        },
      ]),
      findUnique: jest
        .fn()
        .mockResolvedValue({ total: decimal(50), pagamento: [] }),
    },
    pacoteDiarias: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'pa1',
          criadoEm: new Date('2026-11-22T13:00:00Z'),
          valor: decimal(300),
          diariasTotal: 5,
          empresaId: 'e1',
          empresa: { nomeFantasia: 'Patas' },
          servico: { nome: 'Hotel' },
          pet,
          pagamento: [{ valor: decimal(100) }],
        },
      ]),
      findUnique: jest.fn().mockResolvedValue(null),
    },
    assinaturaCliente: {
      findMany: jest.fn().mockResolvedValue([{ id: 'ac1' }]),
      findUnique: jest.fn().mockResolvedValue(assinatura('ATRASADA')),
      findUniqueOrThrow: jest
        .fn()
        .mockResolvedValue({ periodoAte: new Date('2026-11-20T12:00:00Z') }),
      update: jest.fn().mockResolvedValue({}),
    },
    pagamento: {
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockResolvedValue({}),
    },
  };
  const recebimentos = {
    recebePeloApp: jest.fn((empresaId: string) =>
      Promise.resolve(empresaId === 'e1'),
    ),
  };
  const auditoria = { registrar: jest.fn().mockResolvedValue(undefined) };
  const servico = new ContasService(
    prisma as unknown as PrismaService,
    auditoria as never,
    undefined,
    recebimentos as unknown as RecebimentosService,
  );
  return { prisma, servico, auditoria };
}

describe('ContasService (contas do tutor e mensalidade dos planos)', () => {
  it('deve juntar atendimento, plano e pacote em aberto e dizer se paga pelo app', async () => {
    const { servico } = montar();
    const contas = await servico.listar(tutor);
    expect(contas.map((c) => [c.tipo, c.situacao, c.pagavelNoApp])).toEqual([
      ['ATENDIMENTO', 'A_PAGAR', true],
      ['PACOTE', 'PARCIAL', true],
      ['PLANO', 'A_PAGAR', true],
    ]);
    const plano = contas.find((c) => c.tipo === 'PLANO')!;
    expect(plano).toMatchObject({
      descricao: 'Plano Banho todo mês · mensalidade',
      cliente: 'Ana',
      total: 238,
    });

    const todas = await servico.listar(tutor, { todas: true });
    expect(todas.find((c) => c.tipo === 'PEDIDO')).toMatchObject({
      situacao: 'PAGA',
      pagavelNoApp: false,
    });
  });

  it('deve mostrar à empresa só com permissão de ver valores', async () => {
    const { servico, prisma } = montar();
    await servico.listar(recepcao);
    expect(prisma.pedido.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { status: { not: 'CANCELADO' }, empresaId: 'e1' },
      }),
    );
    await expect(
      servico.listar({ ...recepcao, permissoes: [] }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('deve receber a mensalidade no local e renovar o plano por mais um mês', async () => {
    const { servico, prisma, auditoria } = montar();
    prisma.pagamento.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ valor: decimal(238) }]);
    await servico.registrarNoLocal(recepcao, {
      assinaturaClienteId: 'ac1',
      valor: 238,
      metodo: 'PIX',
      justificativa: 'Pix na recepção',
    });
    expect(prisma.pagamento.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          assinaturaClienteId: 'ac1',
          pagadorId: 't1',
        }),
      }),
    );
    expect(auditoria.registrar).toHaveBeenCalled();
    expect(prisma.assinaturaCliente.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'ATIVA' }),
      }),
    );
  });

  it('não deve renovar nem cobrar plano já ativo, e não deve receber de plano cancelado', async () => {
    const { servico, prisma } = montar();
    prisma.assinaturaCliente.findUnique.mockResolvedValue(assinatura('ATIVA'));
    expect(await servico.renovarPlanoSePago('ac1')).toBe(false);
    expect(await servico.saldo({ assinaturaClienteId: 'ac1' })).toMatchObject({
      total: 0,
    });

    prisma.assinaturaCliente.findUnique.mockResolvedValue(
      assinatura('CANCELADA'),
    );
    await expect(
      servico.registrarNoLocal(recepcao, {
        assinaturaClienteId: 'ac1',
        valor: 10,
        metodo: 'PIX',
        justificativa: 'x',
      }),
    ).rejects.toMatchObject({ status: 409, codigo: 'COBRANCA_CANCELADA' });

    prisma.assinaturaCliente.findUnique.mockResolvedValue(null);
    await expect(servico.mensalidadeEmAberto('x')).rejects.toMatchObject({
      status: 404,
    });
  });

  it('deve calcular o saldo de pedido e recusar pacote que não existe', async () => {
    const { servico } = montar();
    expect(await servico.saldo({ pedidoId: 'pe1' })).toMatchObject({
      total: 50,
      saldo: 50,
    });
    await expect(servico.saldo({ pacoteId: 'x' })).rejects.toMatchObject({
      status: 404,
    });
    expect(await servico.resumosDeAgendamentos([])).toEqual(new Map());
  });
});
