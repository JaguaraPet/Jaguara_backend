import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import type { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import { GatewayIndisponivel } from '../infra/gateway-mercado-pago';
import { AssinaturasService } from './assinaturas.service';

const tutor: UsuarioAutenticado = {
  sub: 't1',
  sid: 's',
  tipo: 'TUTOR',
  perfil: 'Tutor',
  empresaId: null,
  permissoes: [],
};

const pendente = {
  id: 'as1',
  tutorId: 't1',
  plano: 'PANTERA' as const,
  status: 'PENDENTE' as const,
  dataInicio: new Date('2026-11-25T03:00:00Z'),
  dataFim: null,
  gatewayId: null,
};

function montar(comGateway = true) {
  const prisma = {
    assinatura: {
      findFirst: jest.fn().mockResolvedValue(null),
      findUnique: jest.fn().mockResolvedValue(pendente),
      findMany: jest
        .fn()
        .mockResolvedValue([{ gatewayId: 'g1' }, { gatewayId: 'g2' }]),
      create: jest.fn().mockResolvedValue(pendente),
      update: jest.fn().mockResolvedValue({ ...pendente, status: 'CANCELADA' }),
    },
    usuario: {
      findUniqueOrThrow: jest.fn().mockResolvedValue({ email: 'ana@x.com' }),
    },
  };
  const config = {
    get: jest.fn((chave: string) =>
      chave === 'URL_WEB'
        ? 'https://app.jaguara/'
        : chave === 'PANTERA_PRECO_MENSAL'
          ? 14.9
          : undefined,
    ),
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
      proximaCobranca: '2026-12-25T10:00:00Z',
    }),
    cancelar: jest.fn().mockResolvedValue(undefined),
  };
  const servico = new AssinaturasService(
    prisma as unknown as PrismaService,
    config as never,
    comGateway ? gateway : undefined,
  );
  return { prisma, gateway, servico };
}

describe('AssinaturasService (PANTERA com renovação automática)', () => {
  it('deve abrir a renovação no gateway e devolver onde o tutor autoriza', async () => {
    const { servico, prisma, gateway } = montar();
    expect(await servico.assinarAutomatico(tutor)).toEqual({
      urlAutorizacao: 'https://mp/autorizar',
      ativa: false,
    });
    expect(gateway.criar).toHaveBeenCalledWith(
      expect.objectContaining({
        referencia: 'pantera:as1',
        valorMensal: 14.9,
        urlRetorno: 'https://app.jaguara/',
      }),
    );
    expect(prisma.assinatura.update).toHaveBeenCalledWith({
      where: { id: 'as1' },
      data: { gatewayId: 'g1' },
    });

    gateway.criar.mockResolvedValueOnce({ id: 'g3', status: 'ATIVA' });
    expect(await servico.assinarAutomatico(tutor)).toEqual({ ativa: true });
  });

  it('deve recusar quando já é automática, sem gateway ou com o gateway fora', async () => {
    const { servico, prisma, gateway } = montar();
    prisma.assinatura.findFirst.mockResolvedValueOnce({
      ...pendente,
      status: 'ATIVA',
      gatewayId: 'g1',
    });
    await expect(servico.assinarAutomatico(tutor)).rejects.toMatchObject({
      status: 409,
    });
    gateway.criar.mockRejectedValueOnce(new GatewayIndisponivel('rede'));
    await expect(servico.assinarAutomatico(tutor)).rejects.toMatchObject({
      status: 503,
    });
    gateway.criar.mockRejectedValueOnce(new Error('outro'));
    await expect(servico.assinarAutomatico(tutor)).rejects.toThrow('outro');
    await expect(
      montar(false).servico.assinarAutomatico(tutor),
    ).rejects.toMatchObject({ status: 503 });
  });

  it('deve ativar e empurrar o fim a cada cobrança, e cancelar quando o gateway cancela', async () => {
    const { servico, prisma, gateway } = montar();
    expect(await servico.sincronizar('g1')).toBe(true);
    expect(prisma.assinatura.update).toHaveBeenCalledWith({
      where: { id: 'as1' },
      data: { status: 'ATIVA', dataFim: new Date('2026-12-25') },
    });

    prisma.assinatura.findUnique.mockResolvedValue({
      ...pendente,
      status: 'ATIVA',
    });
    gateway.consultar.mockResolvedValueOnce({ id: 'g1', status: 'CANCELADA' });
    await servico.sincronizar('g1');
    expect(prisma.assinatura.update).toHaveBeenLastCalledWith({
      where: { id: 'as1' },
      data: { status: 'CANCELADA' },
    });

    gateway.consultar.mockResolvedValueOnce({ id: 'g1' });
    expect(await servico.sincronizar('g1')).toBe(true);

    prisma.assinatura.findUnique.mockResolvedValueOnce(null);
    expect(await servico.sincronizar('outro')).toBe(false);
  });

  it('deve conferir de hora em hora e cancelar a renovação junto com o plano', async () => {
    const { servico, prisma, gateway } = montar();
    gateway.consultar.mockRejectedValueOnce(new Error('rede'));
    expect(await servico.reconciliar()).toBe(2);

    prisma.assinatura.findFirst.mockResolvedValueOnce({
      ...pendente,
      status: 'ATIVA',
      gatewayId: 'g1',
    });
    gateway.cancelar.mockRejectedValueOnce(new Error('fora'));
    const r = await servico.cancelar(tutor);
    expect(gateway.cancelar).toHaveBeenCalledWith('g1');
    expect(r).toMatchObject({
      status: 'CANCELADA',
      renovacaoAutomatica: false,
    });
  });
});
