/* eslint-disable @typescript-eslint/no-unsafe-assignment -- expect.objectContaining e expect.any devolvem any */
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import type { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import type { PoliticaAcessoPet } from '../../pet/aplicacao/politica-acesso-pet';
import { GatewayIndisponivel } from '../infra/gateway-mercado-pago';
import type { CredenciaisPagamentoService } from './credenciais-pagamento.service';
import { PlanosClienteService } from './planos-cliente.service';
import type { RecebimentosService } from './recebimentos.service';

const decimal = (v: number) => ({ toNumber: () => v });

const dono: UsuarioAutenticado = {
  sub: 'e1',
  sid: 's',
  tipo: 'EMPRESA',
  perfil: 'Proprietário',
  empresaId: 'e1',
  permissoes: ['agenda:ler', 'agenda:editar', 'financeiro:configurar'],
};
const tutor: UsuarioAutenticado = {
  sub: 't1',
  sid: 's',
  tipo: 'TUTOR',
  perfil: 'Tutor',
  empresaId: null,
  permissoes: [],
};

const planoBanco = {
  id: 'pl1',
  empresaId: 'e1',
  nome: 'Banho todo mês',
  descricao: null,
  valorMensal: decimal(238),
  ativo: true,
  itens: [{ servicoId: 's1', quantidadeMes: 4, servico: { nome: 'Banho' } }],
  empresa: { nomeFantasia: 'Patas Felizes' },
};

function assinaturaBanco(extra: object = {}) {
  return {
    id: 'a1',
    planoId: 'pl1',
    petId: 'p1',
    status: 'PENDENTE',
    gatewayId: null,
    urlAutorizacao: null,
    periodoInicio: null,
    periodoAte: null,
    criadoEm: new Date('2026-11-01T12:00:00Z'),
    pet: { nome: 'Thor' },
    plano: planoBanco,
    ...extra,
  };
}

function montar(
  opcoes: { nivel?: string; simulado?: boolean; token?: string | null } = {},
) {
  const prisma = {
    planoCliente: {
      findMany: jest
        .fn()
        .mockResolvedValue([{ ...planoBanco, _count: { assinaturas: 3 } }]),
      findUnique: jest.fn().mockResolvedValue(planoBanco),
      create: jest.fn().mockResolvedValue(planoBanco),
      update: jest.fn().mockResolvedValue(planoBanco),
    },
    servico: { count: jest.fn().mockResolvedValue(1) },
    assinaturaCliente: {
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn().mockResolvedValue({ id: 'a1' }),
      delete: jest.fn().mockResolvedValue({}),
      update: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 2 }),
      findUnique: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([{ id: 'a1' }]),
      findUniqueOrThrow: jest.fn().mockResolvedValue(assinaturaBanco()),
    },
    responsavelPet: {
      findFirst: jest.fn().mockResolvedValue({ tutorId: 't1' }),
      findMany: jest.fn().mockResolvedValue([{ petId: 'p1' }]),
    },
    usuario: {
      findUniqueOrThrow: jest.fn().mockResolvedValue({ email: 'ana@x.com' }),
    },
    agendamento: { count: jest.fn().mockResolvedValue(1) },
  };
  const politica = {
    nivel: jest.fn().mockResolvedValue(opcoes.nivel ?? 'RESPONSAVEL_PRINCIPAL'),
  };
  const gateway = {
    criar: jest.fn().mockResolvedValue({
      id: 'g1',
      status: 'PENDENTE',
      urlPagamento: 'https://mp/autorizar',
    }),
    consultar: jest.fn().mockResolvedValue({
      id: 'g1',
      status: 'ATIVA',
      proximaCobranca: '2026-12-25T00:00:00Z',
    }),
    cancelar: jest.fn().mockResolvedValue(undefined),
  };
  const recebimentos = {
    recebePeloApp: jest.fn().mockResolvedValue(true),
    tokenDaEmpresa: jest.fn().mockResolvedValue(opcoes.token ?? null),
  };
  const credenciais = {
    simulado: jest.fn().mockResolvedValue(opcoes.simulado ?? true),
  };
  const config = {
    get: jest.fn((chave: string) =>
      chave === 'URL_WEB' ? 'https://app.jaguara/,https://outro' : undefined,
    ),
  };
  const servico = new PlanosClienteService(
    prisma as unknown as PrismaService,
    politica as unknown as PoliticaAcessoPet,
    gateway,
    recebimentos as unknown as RecebimentosService,
    credenciais as unknown as CredenciaisPagamentoService,
    config as never,
  );
  return { prisma, politica, gateway, recebimentos, servico };
}

describe('PlanosClienteService (UC-64, planos mensais da empresa)', () => {
  it('deve mostrar à empresa quantos pets assinam e ao tutor só os planos ativos', async () => {
    const { servico, prisma } = montar();
    const daEmpresa = await servico.listar(dono, 'e1');
    expect(daEmpresa[0]).toMatchObject({
      nome: 'Banho todo mês',
      valorMensal: 238,
      assinantes: 3,
      cobrancaAutomatica: true,
      itens: [{ servicoId: 's1', servico: 'Banho', quantidadeMes: 4 }],
    });
    const doTutor = await servico.listar(tutor, 'e1');
    expect(doTutor[0].assinantes).toBeUndefined();
    expect(prisma.planoCliente.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ where: { empresaId: 'e1', ativo: true } }),
    );
  });

  it('deve criar e alterar o plano só com serviços por atendimento da empresa, sem repetir', async () => {
    const { servico, prisma } = montar();
    const dados = {
      nome: ' Banho todo mês ',
      descricao: '  ',
      valorMensal: 238,
      itens: [{ servicoId: 's1', quantidadeMes: 4 }],
    };
    await servico.criar(dono, 'e1', dados);
    expect(prisma.planoCliente.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          nome: 'Banho todo mês',
          descricao: null,
          ativo: true,
        }),
      }),
    );
    await servico.alterar(dono, 'pl1', { ...dados, ativo: false });
    expect(prisma.planoCliente.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          ativo: false,
          itens: { deleteMany: {}, create: dados.itens },
        }),
      }),
    );

    await expect(
      servico.criar(dono, 'e1', {
        ...dados,
        itens: [
          { servicoId: 's1', quantidadeMes: 1 },
          { servicoId: 's1', quantidadeMes: 2 },
        ],
      }),
    ).rejects.toMatchObject({ status: 422 });
    prisma.servico.count.mockResolvedValueOnce(0);
    await expect(servico.criar(dono, 'e1', dados)).rejects.toMatchObject({
      status: 422,
    });
    prisma.planoCliente.findUnique.mockResolvedValueOnce(null);
    await expect(servico.alterar(dono, 'x', dados)).rejects.toMatchObject({
      status: 404,
    });
    await expect(servico.criar(dono, 'outra', dados)).rejects.toMatchObject({
      status: 403,
    });
  });

  it('deve assinar mês a mês pela empresa, com o tutor principal do pet', async () => {
    const { servico, prisma } = montar({ nivel: 'EMPRESA' });
    const a = await servico.assinar(dono, { planoId: 'pl1', petId: 'p1' });
    expect(prisma.assinaturaCliente.create).toHaveBeenCalledWith({
      data: { planoId: 'pl1', petId: 'p1', tutorId: 't1', status: 'PENDENTE' },
    });
    expect(a).toMatchObject({
      plano: 'Banho todo mês',
      pet: 'Thor',
      automatica: false,
      usos: [{ total: 4, usados: 0 }],
    });
  });

  it('deve recusar assinatura repetida, pet de outro tutor e plano inativo', async () => {
    const { servico, prisma, politica } = montar();
    prisma.assinaturaCliente.count.mockResolvedValueOnce(1);
    await expect(
      servico.assinar(tutor, { planoId: 'pl1', petId: 'p1' }),
    ).rejects.toMatchObject({
      status: 409,
      codigo: 'PLANO_JA_ASSINADO',
    });
    politica.nivel.mockResolvedValueOnce('NENHUM');
    await expect(
      servico.assinar(tutor, { planoId: 'pl1', petId: 'p1' }),
    ).rejects.toMatchObject({ status: 403 });
    prisma.planoCliente.findUnique.mockResolvedValueOnce({
      ...planoBanco,
      ativo: false,
    });
    await expect(
      servico.assinar(tutor, { planoId: 'pl1', petId: 'p1' }),
    ).rejects.toMatchObject({ status: 404 });
    politica.nivel.mockResolvedValueOnce('NENHUM');
    await expect(
      servico.assinar(dono, { planoId: 'pl1', petId: 'p1' }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('deve criar a cobrança automática no gateway e guardar onde o tutor autoriza', async () => {
    const { servico, prisma, gateway } = montar();
    prisma.assinaturaCliente.findUniqueOrThrow.mockResolvedValueOnce(
      assinaturaBanco({
        gatewayId: 'g1',
        urlAutorizacao: 'https://mp/autorizar',
      }),
    );
    const a = await servico.assinar(tutor, {
      planoId: 'pl1',
      petId: 'p1',
      automatica: true,
    });
    expect(gateway.criar).toHaveBeenCalledWith(
      expect.objectContaining({
        referencia: 'plano:a1',
        valorMensal: 238,
        urlRetorno: 'https://app.jaguara/',
      }),
    );
    expect(prisma.assinaturaCliente.update).toHaveBeenCalledWith({
      where: { id: 'a1' },
      data: { gatewayId: 'g1', urlAutorizacao: 'https://mp/autorizar' },
    });
    expect(a).toMatchObject({
      automatica: true,
      urlAutorizacao: 'https://mp/autorizar',
    });

    gateway.criar.mockResolvedValueOnce({ id: 'g2', status: 'ATIVA' });
    await servico.assinar(tutor, {
      planoId: 'pl1',
      petId: 'p1',
      automatica: true,
    });
    expect(prisma.assinaturaCliente.update).toHaveBeenLastCalledWith({
      where: { id: 'a1' },
      data: expect.objectContaining({
        gatewayId: 'g2',
        status: 'ATIVA',
        urlAutorizacao: null,
      }),
    });
  });

  it('deve desfazer a assinatura quando a empresa não recebe no cartão ou o gateway cai', async () => {
    const semConta = montar({ simulado: false, token: null });
    await expect(
      semConta.servico.assinar(tutor, {
        planoId: 'pl1',
        petId: 'p1',
        automatica: true,
      }),
    ).rejects.toMatchObject({ status: 409, codigo: 'SEM_COBRANCA_AUTOMATICA' });
    expect(semConta.prisma.assinaturaCliente.delete).toHaveBeenCalled();

    const fora = montar();
    fora.gateway.criar.mockRejectedValueOnce(new GatewayIndisponivel('rede'));
    await expect(
      fora.servico.assinar(tutor, {
        planoId: 'pl1',
        petId: 'p1',
        automatica: true,
      }),
    ).rejects.toMatchObject({ status: 503 });
    expect(fora.prisma.assinaturaCliente.delete).toHaveBeenCalled();

    const erro = montar();
    erro.gateway.criar.mockRejectedValueOnce(new Error('outro'));
    await expect(
      erro.servico.assinar(tutor, {
        planoId: 'pl1',
        petId: 'p1',
        automatica: true,
      }),
    ).rejects.toThrow('outro');
  });

  it('deve listar os planos do tutor e os da empresa, e barrar quem não pode ver', async () => {
    const { servico, prisma } = montar();
    prisma.assinaturaCliente.findUniqueOrThrow.mockResolvedValue(
      assinaturaBanco({
        status: 'ATIVA',
        periodoAte: new Date(Date.now() + 10 * 86_400_000),
      }),
    );
    const doTutor = await servico.assinaturas(tutor);
    expect(doTutor[0]).toMatchObject({
      status: 'ATIVA',
      usos: [{ total: 4, usados: 1 }],
    });
    await servico.assinaturas(dono, { petId: 'p1' });
    expect(prisma.assinaturaCliente.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { plano: { empresaId: 'e1' }, petId: 'p1' },
      }),
    );
    await expect(
      servico.assinaturas({ ...dono, tipo: 'FUNCIONARIO', permissoes: [] }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('deve cancelar no gateway e no banco, mantendo o mês já pago', async () => {
    const { servico, prisma, gateway } = montar();
    prisma.assinaturaCliente.findUnique.mockResolvedValue(
      assinaturaBanco({
        status: 'ATIVA',
        gatewayId: 'g1',
        plano: { empresaId: 'e1' },
      }),
    );
    gateway.cancelar.mockRejectedValueOnce(new Error('fora'));
    await servico.cancelar(tutor, 'a1');
    expect(gateway.cancelar).toHaveBeenCalledWith('g1');
    expect(prisma.assinaturaCliente.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'CANCELADA' }),
      }),
    );
    await servico.cancelar(dono, 'a1');

    prisma.assinaturaCliente.findUnique.mockResolvedValueOnce(
      assinaturaBanco({ status: 'CANCELADA', plano: { empresaId: 'e1' } }),
    );
    prisma.assinaturaCliente.update.mockClear();
    await servico.cancelar(tutor, 'a1');
    expect(prisma.assinaturaCliente.update).not.toHaveBeenCalled();

    await expect(
      servico.cancelar({ ...dono, permissoes: [] }, 'a1'),
    ).rejects.toMatchObject({ status: 403 });
    prisma.assinaturaCliente.findUnique.mockResolvedValueOnce(null);
    await expect(servico.cancelar(tutor, 'x')).rejects.toMatchObject({
      status: 404,
    });
  });

  it('deve sincronizar o aviso do gateway e conferir as automáticas de hora em hora', async () => {
    const { servico, prisma, gateway } = montar();
    expect(await servico.sincronizar('nao-e-plano')).toBe(false);

    prisma.assinaturaCliente.findUnique.mockResolvedValue(
      assinaturaBanco({ gatewayId: 'g1', plano: { empresaId: 'e1' } }),
    );
    expect(await servico.sincronizar('g1')).toBe(true);
    expect(prisma.assinaturaCliente.update).toHaveBeenCalledWith({
      where: { id: 'a1' },
      data: expect.objectContaining({
        status: 'ATIVA',
        periodoAte: new Date('2026-12-25T00:00:00Z'),
      }),
    });

    gateway.consultar.mockResolvedValueOnce({ id: 'g1', status: 'estranho' });
    prisma.assinaturaCliente.update.mockClear();
    expect(await servico.sincronizar('g1')).toBe(true);
    expect(prisma.assinaturaCliente.update).not.toHaveBeenCalled();

    prisma.assinaturaCliente.findMany.mockResolvedValueOnce([
      { gatewayId: 'g1' },
      { gatewayId: 'g2' },
    ]);
    gateway.consultar.mockRejectedValueOnce(new Error('rede'));
    expect(await servico.reconciliar(new Date('2026-12-01T12:00:00Z'))).toBe(4);
    expect(prisma.assinaturaCliente.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: 'ATRASADA' } }),
    );
  });

  it('deve usar a conta conectada da empresa quando não é simulado', async () => {
    const { servico, prisma } = montar({
      simulado: false,
      token: 'APP_USR-empresa',
    });
    prisma.assinaturaCliente.findUnique.mockResolvedValue(
      assinaturaBanco({
        status: 'ATIVA',
        gatewayId: null,
        plano: { empresaId: 'e1' },
      }),
    );
    await servico.cancelar(tutor, 'a1');
    expect(prisma.assinaturaCliente.update).toHaveBeenCalled();
  });
});
