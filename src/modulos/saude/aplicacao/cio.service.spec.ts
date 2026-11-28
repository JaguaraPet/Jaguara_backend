import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import { ErroNegocio } from '../../../compartilhado/erros/erro-negocio';
import type { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import type { PoliticaAcessoPet } from '../../pet/aplicacao/politica-acesso-pet';
import { CioService } from './cio.service';

describe('CioService (registro do cio)', () => {
  const tutor = { sub: 't1', tipo: 'TUTOR' } as UsuarioAutenticado;
  const agora = new Date('2026-11-26T15:00:00Z');
  const d = (s: string) => new Date(`${s}T00:00:00Z`);
  const ciclo = (inicio: string, fim: string | null) => ({
    id: `c-${inicio}`,
    inicio: d(inicio),
    fim: fim ? d(fim) : null,
    observacao: null,
    tutor: { nome: 'Marina Costa' },
  });

  const montar = (pet = { sexo: 'FEMEA', castrado: false }) => {
    const prisma = {
      pet: { findUnique: jest.fn().mockResolvedValue(pet) },
      registroCio: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            ciclo('2026-06-01', '2026-06-10'),
            ciclo('2025-12-01', '2025-12-12'),
          ]),
        findFirst: jest.fn().mockResolvedValue(ciclo('2026-11-20', null)),
        create: jest.fn().mockResolvedValue(ciclo('2026-11-20', null)),
        update: jest.fn().mockResolvedValue(ciclo('2026-11-20', '2026-11-26')),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    const servico = new CioService(
      prisma as unknown as PrismaService,
      {
        nivel: jest.fn().mockResolvedValue('RESPONSAVEL_PRINCIPAL'),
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

  it('deve listar os ciclos com os dias e o resumo da média', async () => {
    const { servico } = montar();
    const r = await servico.listar(tutor, 'p1', agora);
    expect(r.ciclos[0]).toMatchObject({
      inicio: '2026-06-01',
      fim: '2026-06-10',
      dias: 10,
      quem: 'Marina',
    });
    expect(r.resumo).toMatchObject({
      emAndamento: false,
      mediaIntervaloDias: 182,
    });
  });

  it('deve registrar o cio em andamento só para fêmea não castrada', async () => {
    const { servico } = montar();
    await expect(
      servico.registrar(tutor, 'p1', { inicio: '2026-11-20' }, agora),
    ).resolves.toMatchObject({ inicio: '2026-11-20', dias: 7 });
    expect(
      await codigo(
        montar({ sexo: 'MACHO', castrado: false }).servico.registrar(
          tutor,
          'p1',
          { inicio: '2026-11-20' },
          agora,
        ),
      ),
    ).toBe('DADOS_INVALIDOS');
    expect(
      await codigo(
        montar({ sexo: 'FEMEA', castrado: true }).servico.registrar(
          tutor,
          'p1',
          { inicio: '2026-11-20' },
          agora,
        ),
      ),
    ).toBe('DADOS_INVALIDOS');
  });

  it('deve marcar o fim e recusar fim antes do início', async () => {
    const { prisma, servico } = montar();
    prisma.registroCio.findMany.mockResolvedValue([]);
    await servico.alterar(tutor, 'p1', 'c1', { fim: '2026-11-26' }, agora);
    expect(prisma.registroCio.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { inicio: d('2026-11-20'), fim: d('2026-11-26') },
      }) as unknown,
    );
    expect(
      await codigo(
        servico.alterar(tutor, 'p1', 'c1', { fim: '2026-11-01' }, agora),
      ),
    ).toBe('DADOS_INVALIDOS');
  });
});
