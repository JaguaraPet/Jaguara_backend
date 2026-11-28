import { hash } from '@node-rs/argon2';
import type { ConfigService } from '@nestjs/config';
import type { AuditoriaService } from '../../../compartilhado/auditoria/auditoria.service';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import type { Ambiente } from '../../../compartilhado/config/ambiente';
import { ErroNegocio } from '../../../compartilhado/erros/erro-negocio';
import type { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import type { FilaEmailService } from '../../notificacao/aplicacao/fila-email.service';
import { ExclusaoEmpresaService } from './exclusao-empresa.service';

const empresa = {
  sub: 'e1',
  sid: 's',
  tipo: 'EMPRESA',
  perfil: 'Empresa',
  empresaId: 'e1',
  permissoes: [],
} as UsuarioAutenticado;

const codigo = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return (e as ErroNegocio).codigo;
  }
  return 'SEM_ERRO';
};

describe('ExclusaoEmpresaService (UC-46, FA2)', () => {
  const montar = async () => {
    const senhaHash = await hash('senhaForte1');
    const tx = {
      agendamento: { updateMany: jest.fn() },
      notificacao: { updateMany: jest.fn() },
      solicitacaoServico: { updateMany: jest.fn() },
      servico: { updateMany: jest.fn() },
      recurso: { updateMany: jest.fn() },
      compartilhamentoPet: { updateMany: jest.fn() },
      funcionarioEnterprise: { updateMany: jest.fn() },
      empresaEnterprise: { update: jest.fn() },
      usuario: { update: jest.fn() },
      sessao: { deleteMany: jest.fn() },
    };
    const prisma = {
      usuario: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          email: 'clinica@exemplo.com',
          senhaHash,
          empresaEnterprise: { nomeFantasia: 'Clínica Onça' },
        }),
      },
      solicitacaoPrivacidade: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn(({ data }: { data: Record<string, unknown> }) =>
          Promise.resolve({ id: 'sp1', ...data }),
        ),
        update: jest.fn(),
      },
      funcionarioEnterprise: {
        findMany: jest.fn().mockResolvedValue([{ id: 'f1' }]),
      },
      agendamento: { findMany: jest.fn().mockResolvedValue([{ id: 'a1' }]) },
      $transaction: jest.fn((fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
    };
    const auditoria = { registrar: jest.fn().mockResolvedValue(undefined) };
    const fila = { enviar: jest.fn().mockResolvedValue(undefined) };
    const servico = new ExclusaoEmpresaService(
      prisma as unknown as PrismaService,
      auditoria as unknown as AuditoriaService,
      fila as unknown as FilaEmailService,
      {
        get: () => 'https://app.exemplo.com',
      } as unknown as ConfigService<Ambiente, true>,
    );
    return { prisma, tx, fila, servico };
  };

  it('deve marcar a exclusão para 30 dias com senha e nome conferidos e avisar por e-mail', async () => {
    const { prisma, fila, servico } = await montar();
    const agora = new Date('2026-12-01T12:00:00Z');
    const marcada = await servico.agendar(
      empresa,
      'senhaForte1',
      ' clinica onca ',
      '::1',
      agora,
    );
    expect(marcada.executarEm).toBe('2026-12-31T12:00:00.000Z');
    expect(fila.enviar).toHaveBeenCalledWith(
      'EXCLUSAO_AGENDADA',
      'clinica@exemplo.com',
      expect.objectContaining({ empresa: 'Clínica Onça', data: '31/12/2026' }),
    );
    expect(
      await codigo(servico.agendar(empresa, 'errada', 'Clínica Onça', '::1')),
    ).toBe('DADOS_INVALIDOS');
    expect(
      await codigo(servico.agendar(empresa, 'senhaForte1', 'Outra', '::1')),
    ).toBe('DADOS_INVALIDOS');
    expect(
      await codigo(servico.agendar(empresa, undefined, 'Clínica Onça', '::1')),
    ).toBe('DADOS_INVALIDOS');

    // Já marcada: devolve a mesma, sem criar outra.
    prisma.solicitacaoPrivacidade.findFirst.mockResolvedValueOnce({
      id: 'sp1',
      dataSolicitacao: agora,
      executarEm: new Date('2026-12-31T12:00:00Z'),
    });
    await servico.agendar(empresa, 'senhaForte1', 'Clínica Onça', '::1', agora);
    expect(prisma.solicitacaoPrivacidade.create).toHaveBeenCalledTimes(1);
  });

  it('deve desfazer a exclusão marcada e recusar quando não há nenhuma', async () => {
    const { prisma, servico } = await montar();
    expect(await codigo(servico.desistir(empresa, '::1'))).toBe(
      'NAO_ENCONTRADO',
    );
    prisma.solicitacaoPrivacidade.findFirst.mockResolvedValueOnce({
      id: 'sp1',
      dataSolicitacao: new Date(),
      executarEm: new Date(),
    });
    await servico.desistir(empresa, '::1');
    expect(prisma.solicitacaoPrivacidade.update).toHaveBeenCalledWith({
      where: { id: 'sp1' },
      data: expect.objectContaining({ status: 'CANCELADA' }) as object,
    });
  });

  it('deve encerrar as contas vencidas: cancela o futuro, tira o acesso e anonimiza', async () => {
    const { prisma, tx, servico } = await montar();
    prisma.solicitacaoPrivacidade.findMany.mockResolvedValueOnce([
      { id: 'sp1', usuarioId: 'e1' },
    ]);
    expect(
      await servico.encerrarVencidas(new Date('2027-01-01T00:00:00Z')),
    ).toBe(1);
    expect(tx.agendamento.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['a1'] } },
      data: { status: 'CANCELADO' },
    });
    expect(tx.usuario.update).toHaveBeenCalledTimes(2);
    expect(tx.empresaEnterprise.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          nomeFantasia: 'Empresa encerrada',
          slug: null,
        }) as object,
      }),
    );
    expect(prisma.solicitacaoPrivacidade.update).toHaveBeenCalledWith({
      where: { id: 'sp1' },
      data: expect.objectContaining({ status: 'CONCLUIDA' }) as object,
    });
  });
});
