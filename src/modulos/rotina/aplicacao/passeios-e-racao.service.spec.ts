import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import { ErroNegocio } from '../../../compartilhado/erros/erro-negocio';
import type { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import type { PoliticaAcessoPet } from '../../pet/aplicacao/politica-acesso-pet';
import {
  distanciaDoTrajeto,
  limparTrajeto,
  problemaNoPasseio,
} from '../dominio/passeio';
import { PasseiosService } from './passeios.service';
import { RacaoService } from './racao.service';

const tutor = { sub: 't1', tipo: 'TUTOR' } as UsuarioAutenticado;
const agora = new Date('2026-11-26T15:00:00Z');
const codigo = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return (e as ErroNegocio).codigo;
  }
  return 'SEM_ERRO';
};

describe('passeio (contas do trajeto)', () => {
  it('deve limpar pontos inválidos e saltos do GPS e somar a distância', () => {
    const limpo = limparTrajeto([
      [-23.5, -46.6],
      ['x', 1],
      [-23.499, -46.6],
      [-23.4, -46.6],
    ]);
    expect(limpo).toEqual([
      [-23.5, -46.6],
      [-23.499, -46.6],
    ]);
    expect(distanciaDoTrajeto(limpo)).toBe(111);
    const muitos = Array.from({ length: 4000 }, (_, i) => [
      -23.5 + i * 0.00001,
      -46.6,
    ]);
    expect(limparTrajeto(muitos)).toHaveLength(2000);
  });

  it('deve recusar passeio no futuro, ao contrário e longo demais', () => {
    const i = new Date('2026-11-26T14:00:00Z');
    expect(
      problemaNoPasseio(
        { inicio: i, fim: new Date('2026-11-27T00:00:00Z') },
        agora,
      )?.campo,
    ).toBe('fim');
    expect(
      problemaNoPasseio({ inicio: agora, fim: i }, agora)?.mensagem,
    ).toMatch(/depois do começo/);
    expect(
      problemaNoPasseio(
        { inicio: new Date('2026-11-26T05:00:00Z'), fim: agora },
        agora,
      )?.mensagem,
    ).toMatch(/6 horas/);
    expect(problemaNoPasseio({ inicio: i, fim: agora }, agora)).toBeNull();
  });
});

describe('PasseiosService', () => {
  const salvo = {
    id: 'w1',
    inicio: new Date('2026-11-26T14:30:00Z'),
    fim: agora,
    duracaoSegundos: 1500,
    distanciaMetros: 111,
    trajeto: [[-23.5, -46.6]],
    marcas: [],
    observacao: null,
    tutor: { nome: 'Ana Ribeiro' },
  };
  const montar = (pode = true) => {
    const prisma = {
      passeio: {
        create: jest.fn().mockResolvedValue(salvo),
        findMany: jest.fn().mockResolvedValue([salvo]),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      rotina: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'r1',
            frequencia: 'DIARIA',
            intervaloDias: null,
            diasSemana: [],
            dataInicio: new Date('2026-11-01T00:00:00Z'),
            horarios: ['07:00', '19:00'],
            registros: [{ horario: '07:00' }],
          },
        ]),
      },
      registroRotina: { create: jest.fn().mockResolvedValue({}) },
    };
    const servico = new PasseiosService(
      prisma as unknown as PrismaService,
      {
        podeCuidar: jest.fn().mockResolvedValue(pode),
      } as unknown as PoliticaAcessoPet,
    );
    return { prisma, servico };
  };

  it('deve salvar o passeio e marcar o primeiro horário em aberto da rotina de passeio', async () => {
    const { prisma, servico } = montar();
    const p = await servico.registrar(
      tutor,
      'p1',
      {
        inicio: '2026-11-26T14:30:00Z',
        fim: '2026-11-26T15:00:00Z',
        duracaoSegundos: 99999,
        trajeto: [
          [-23.5, -46.6],
          [-23.499, -46.6],
        ],
        marcas: [
          { tipo: 'XIXI', lat: -23.5, lng: -46.6, em: '2026-11-26T14:40:00Z' },
        ],
      },
      agora,
    );
    expect(p.quem).toBe('Ana');
    const [{ data }] = prisma.passeio.create.mock.calls[0] as [
      { data: { duracaoSegundos: number; distanciaMetros: number } },
    ];
    // O tempo andando nunca passa do tempo total (30 min).
    expect(data.duracaoSegundos).toBe(1800);
    expect(data.distanciaMetros).toBe(111);
    expect(prisma.registroRotina.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        rotinaId: 'r1',
        horario: '19:00',
      }) as unknown,
    });
  });

  it('deve listar com o resumo da semana, excluir e negar quem não cuida', async () => {
    const { prisma, servico } = montar();
    const r = await servico.listar(tutor, 'p1', agora);
    expect(r.semana).toEqual({ passeios: 1, metros: 111, segundos: 1500 });
    await servico.excluir(tutor, 'p1', 'w1');
    prisma.passeio.deleteMany.mockResolvedValueOnce({ count: 0 });
    expect(await codigo(servico.excluir(tutor, 'p1', 'w9'))).toBe(
      'NAO_ENCONTRADO',
    );
    expect(await codigo(montar(false).servico.listar(tutor, 'p1'))).toBe(
      'NAO_ENCONTRADO',
    );
  });
});

describe('RacaoService', () => {
  const montar = (estoque: object | null = null) => {
    const salvo = {
      id: 'e1',
      pacoteGramas: 10_000,
      abertoEm: new Date('2026-11-26T00:00:00Z'),
      consumoDiarioGramas: null,
      empresaId: 'loja',
      pet: { nome: 'Thor' },
      empresa: { nomeFantasia: 'Pet Shop' },
    };
    const prisma = {
      estoqueRacao: {
        findUnique: jest.fn().mockResolvedValue(estoque),
        findUniqueOrThrow: jest.fn().mockResolvedValue(salvo),
        upsert: jest.fn().mockResolvedValue(salvo),
        delete: jest.fn().mockResolvedValue({}),
      },
      empresaEnterprise: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ id: 'loja', nomeFantasia: 'Pet Shop' }]),
      },
      pedido: { findFirst: jest.fn().mockResolvedValue({ empresaId: 'loja' }) },
      planoAlimentar: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ metaDiariaGramas: { toNumber: () => 250 } }),
      },
      registroAlimentacao: { findMany: jest.fn().mockResolvedValue([]) },
      notificacao: {
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
        create: jest.fn().mockResolvedValue({}),
      },
    };
    const servico = new RacaoService(
      prisma as unknown as PrismaService,
      {
        nivel: jest.fn().mockResolvedValue('RESPONSAVEL_PRINCIPAL'),
      } as unknown as PoliticaAcessoPet,
    );
    return { prisma, servico };
  };

  it('deve sugerir a loja do último pedido e usar a meta do plano', async () => {
    const { servico } = montar();
    await expect(servico.ver(tutor, 'p1', agora)).resolves.toMatchObject({
      lojaSugerida: 'loja',
      consumoDiarioGramas: 250,
      origemDoConsumo: 'PLANO',
    });
  });

  it('deve acompanhar o pacote, trocar o lembrete e recusar loja de fora', async () => {
    const { prisma, servico } = montar();
    await servico.definir(
      tutor,
      'p1',
      { pacoteKg: 10, empresaId: 'loja' },
      agora,
    );
    expect(prisma.notificacao.deleteMany).toHaveBeenCalled();
    const [{ data }] = prisma.notificacao.create.mock.calls[0] as [
      { data: { mensagem: string; dataProgramada: Date } },
    ];
    expect(data.mensagem).toBe(
      'A ração de Thor acaba por volta de 05/01. Reserve na Pet Shop pelo app.',
    );
    expect(data.dataProgramada.toISOString()).toBe('2026-12-31T12:00:00.000Z');
    expect(
      await codigo(
        servico.definir(
          tutor,
          'p1',
          { pacoteKg: 10, empresaId: 'outra' },
          agora,
        ),
      ),
    ).toBe('DADOS_INVALIDOS');
  });

  it('deve recomeçar com o pacote novo e parar de acompanhar', async () => {
    const existente = {
      id: 'e1',
      pacoteGramas: 3000,
      consumoDiarioGramas: 100,
      empresaId: null,
      abertoEm: new Date('2026-11-01T00:00:00Z'),
      empresa: null,
    };
    const { prisma, servico } = montar(existente);
    await servico.pacoteNovo(tutor, 'p1', agora);
    expect(prisma.estoqueRacao.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({
          pacoteGramas: 3000,
          empresaId: null,
        }) as unknown,
      }) as unknown,
    );
    await servico.parar(tutor, 'p1');
    expect(prisma.estoqueRacao.delete).toHaveBeenCalled();
    expect(
      await codigo(montar(null).servico.pacoteNovo(tutor, 'p1', agora)),
    ).toBe('NAO_ENCONTRADO');
  });
});
