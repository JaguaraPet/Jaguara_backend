import type { PrismaClient } from '../../../generated/prisma/client';
import { criarAdministrador } from './criar-administrador';

function prismaFalso(existente: unknown) {
  return {
    perfilAcesso: {
      findFirst: jest.fn().mockResolvedValue({ id: 'perfil-admin' }),
    },
    usuario: {
      findUnique: jest.fn().mockResolvedValue(existente),
      create: jest.fn().mockResolvedValue({ id: 'u1' }),
    },
    tokenAcesso: { updateMany: jest.fn(), create: jest.fn() },
    $transaction: jest.fn().mockResolvedValue([]),
  };
}

describe('criarAdministrador', () => {
  it('deve criar a conta sem senha e devolver o link para definir a senha', async () => {
    const prisma = prismaFalso(null);
    const r = await criarAdministrador(prisma as unknown as PrismaClient, {
      email: ' Admin@JaguaraPet.com.br ',
      nome: 'Administração Jaguara',
      urlWeb:
        'https://app.previa.jaguarapet.com.br,https://previa.jaguarapet.com.br',
      agora: new Date('2026-11-23T18:00:00Z'),
    });
    expect(r.nova).toBe(true);
    expect(r.link).toMatch(
      /^https:\/\/app\.previa\.jaguarapet\.com\.br\/redefinir-senha\?token=.+/,
    );
    expect(prisma.usuario.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          email: 'admin@jaguarapet.com.br',
          senhaHash: null,
          status: 'ATIVA',
          perfilId: 'perfil-admin',
          administrador: { create: { nome: 'Administração Jaguara' } },
        }) as object,
      }),
    );
    expect(prisma.tokenAcesso.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        tipo: 'RECUPERACAO_SENHA',
        expiraEm: new Date('2026-11-23T20:00:00Z'),
      }) as object,
    });
  });

  it('deve só gerar um link novo quando a conta de administração já existe', async () => {
    const prisma = prismaFalso({ id: 'u9', administrador: { id: 'u9' } });
    const r = await criarAdministrador(prisma as unknown as PrismaClient, {
      email: 'admin@jaguarapet.com.br',
      nome: 'Administração Jaguara',
      urlWeb: 'https://app.jaguarapet.com.br',
    });
    expect(r.nova).toBe(false);
    expect(prisma.usuario.create).not.toHaveBeenCalled();
  });

  it('deve recusar o e-mail de uma conta que não é de administração', async () => {
    const prisma = prismaFalso({ id: 'u2', administrador: null });
    await expect(
      criarAdministrador(prisma as unknown as PrismaClient, {
        email: 'tutor@exemplo.com',
        nome: 'X',
        urlWeb: 'https://app.jaguarapet.com.br',
      }),
    ).rejects.toThrow('não é de administração');
  });
});
