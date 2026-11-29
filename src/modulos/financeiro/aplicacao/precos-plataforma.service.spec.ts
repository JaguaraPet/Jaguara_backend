import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import type { ErroNegocio } from '../../../compartilhado/erros/erro-negocio';
import type { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import { PrecosPlataformaService } from './precos-plataforma.service';

const decimal = (v: number) => ({ toNumber: () => v });
const admin = { sub: 'adm' } as UsuarioAutenticado;

function montar(salvos: { chave: string; valorMensal: number }[] = []) {
  const prisma = {
    precoPlataforma: {
      findMany: jest.fn().mockResolvedValue(
        salvos.map((s) => ({
          ...s,
          valorMensal: decimal(s.valorMensal),
          atualizadoEm: new Date('2026-11-29T18:00:00Z'),
        })),
      ),
      upsert: jest.fn((a: unknown) => a),
    },
    $transaction: jest.fn((l: unknown[]) => Promise.resolve(l)),
  };
  const config = { get: jest.fn(() => 14.9) };
  return {
    prisma,
    servico: new PrecosPlataformaService(
      prisma as unknown as PrismaService,
      config as never,
    ),
  };
}

describe('Preços das assinaturas do Jaguara (administração)', () => {
  it('sem preço salvo, vale o padrão: PANTERA 14,90 e Enterprise 59, 119 e 229', async () => {
    const { servico } = montar();
    const todos = await servico.todos();
    expect(todos.pantera).toBe(14.9);
    expect(todos.planos.map((p) => p.precoMensal)).toEqual([59, 119, 229]);
  });

  it('o preço salvo pela administração vale no lugar do padrão', async () => {
    const { servico } = montar([
      { chave: 'PANTERA', valorMensal: 19.9 },
      { chave: 'EQUIPE', valorMensal: 99 },
    ]);
    expect(await servico.pantera()).toBe(19.9);
    expect((await servico.plano('EQUIPE'))?.precoMensal).toBe(99);
    expect((await servico.plano('ESSENCIAL'))?.precoMensal).toBe(59);
  });

  it('salva só os preços informados e recusa valor fora do intervalo', async () => {
    const { servico, prisma } = montar();
    await servico.salvar(admin, { pantera: 24.9 });
    expect(prisma.precoPlataforma.upsert).toHaveBeenCalledTimes(1);
    expect(prisma.precoPlataforma.upsert).toHaveBeenCalledWith({
      where: { chave: 'PANTERA' },
      create: { chave: 'PANTERA', valorMensal: 24.9, atualizadoPorId: 'adm' },
      update: { valorMensal: 24.9, atualizadoPorId: 'adm' },
    });
    const codigo = (p: Promise<unknown>) =>
      p.then(
        () => 'ok',
        (e: ErroNegocio) => e.codigo,
      );
    expect(await codigo(servico.salvar(admin, { essencial: 0.5 }))).toBe(
      'DADOS_INVALIDOS',
    );
    expect(await codigo(servico.salvar(admin, {}))).toBe('DADOS_INVALIDOS');
  });
});
