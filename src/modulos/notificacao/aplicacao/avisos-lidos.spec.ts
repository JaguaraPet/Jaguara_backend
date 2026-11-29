import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import { ErroNegocio } from '../../../compartilhado/erros/erro-negocio';
import type { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import { ConfiguracoesNotificacaoService } from './configuracoes-notificacao.service';

describe('Avisos lidos no sino (UC-31)', () => {
  const ana = { sub: 'ana' } as UsuarioAutenticado;
  const montar = () => {
    const prisma = {
      notificacao: {
        count: jest.fn().mockResolvedValue(2),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    return {
      prisma,
      servico: new ConfiguracoesNotificacaoService(
        prisma as unknown as PrismaService,
      ),
    };
  };

  it('deve contar só os avisos recebidos e ainda não abertos', async () => {
    const { prisma, servico } = montar();
    await expect(servico.naoLidas(ana)).resolves.toEqual({ total: 2 });
    expect(prisma.notificacao.count).toHaveBeenCalledWith({
      where: { destinatarioId: 'ana', status: 'ENVIADA', lidaEm: null },
    });
  });

  it('deve marcar como lido só o aviso da própria pessoa e devolver a nova contagem', async () => {
    const { prisma, servico } = montar();
    await expect(servico.marcarLida(ana, 'n1')).resolves.toEqual({ total: 2 });
    expect(prisma.notificacao.updateMany).toHaveBeenCalledWith({
      where: { id: 'n1', destinatarioId: 'ana', lidaEm: null },
      data: { lidaEm: expect.any(Date) as Date },
    });
    prisma.notificacao.updateMany.mockResolvedValue({ count: 0 });
    prisma.notificacao.count.mockResolvedValue(0);
    const erro = await servico
      .marcarLida(ana, 'de-outra-pessoa')
      .catch((e: ErroNegocio) => e.codigo);
    expect(erro).toBe('NAO_ENCONTRADO');
  });

  it('deve marcar todas como lidas e zerar o número do sino', async () => {
    const { prisma, servico } = montar();
    await expect(servico.marcarTodasLidas(ana)).resolves.toEqual({ total: 0 });
    expect(prisma.notificacao.updateMany).toHaveBeenCalledWith({
      where: { destinatarioId: 'ana', status: 'ENVIADA', lidaEm: null },
      data: { lidaEm: expect.any(Date) as Date },
    });
  });
});
