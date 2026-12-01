import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import { ErroNegocio } from '../../../compartilhado/erros/erro-negocio';
import type { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import { AgendaNotificacoesService } from './agenda-notificacoes.service';
import { ConfiguracoesNotificacaoService } from './configuracoes-notificacao.service';

const pendenteAdiado = {
  id: 'a1',
  destinatarioId: 'u1',
  titulo: 'Remédio',
  mensagem: 'Dose das 19h',
  canal: 'PUSH',
  origemTipo: 'ADIAMENTO',
  origemId: 'n1',
  status: 'AGENDADA',
  dataProgramada: new Date('2026-11-26T22:15:00Z'),
  dataEnvio: null,
  lidaEm: null,
};

describe('Notificações: preferências e agenda (UC-31, RN37)', () => {
  const usuario = { sub: 'u1', tipo: 'TUTOR' } as UsuarioAutenticado;
  const config = {
    id: 'c1',
    usuarioId: 'u1',
    tipoEvento: 'MEDICAMENTO' as const,
    canais: ['EMAIL' as const],
    antecedencias: [30],
    ativa: true,
  };

  const montar = () => {
    const prisma = {
      configuracaoNotificacao: {
        findMany: jest.fn().mockResolvedValue([config]),
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue(config),
        update: jest.fn().mockResolvedValue(config),
      },
      notificacao: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'n1',
            titulo: 'Remédio',
            mensagem: 'Dose',
            canal: 'PUSH',
            dataProgramada: new Date('2026-11-21T22:30:00Z'),
            dataEnvio: null,
            status: 'AGENDADA',
          },
        ]),
        findUnique: jest.fn(),
        findFirst: jest.fn().mockResolvedValue(null),
        update: jest.fn((a: { data: Record<string, unknown> }) =>
          Promise.resolve({ ...pendenteAdiado, ...a.data }),
        ),
        create: jest.fn((a: { data: Record<string, unknown> }) =>
          Promise.resolve({ id: 'n2', dataEnvio: null, ...a.data }),
        ),
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
        updateMany: jest.fn().mockResolvedValue({ count: 2 }),
      },
      responsavelPet: {
        findMany: jest.fn().mockResolvedValue([{ tutorId: 'u1' }]),
      },
    };
    return {
      prisma,
      configuracoes: new ConfiguracoesNotificacaoService(
        prisma as unknown as PrismaService,
      ),
      agenda: new AgendaNotificacoesService(prisma as unknown as PrismaService),
    };
  };

  const codigo = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (e) {
      return (e as ErroNegocio).codigo;
    }
    return 'SEM_ERRO';
  };

  it('deve completar as preferências com o padrão de cada tipo', async () => {
    const { configuracoes } = montar();
    const lista = await configuracoes.listar(usuario);
    expect(lista).toHaveLength(9);
    expect(lista).toContainEqual({
      tipoEvento: 'MEDICAMENTO',
      canais: ['EMAIL'],
      antecedencias: [30],
      ativa: true,
    });
    expect(lista).toContainEqual(
      expect.objectContaining({
        tipoEvento: 'VACINA',
        canais: ['PUSH'],
        antecedencias: [1440],
      }),
    );
  });

  it('deve criar ou atualizar e recusar SMS e antecedência fora do limite', async () => {
    const { prisma, configuracoes } = montar();
    const dados = {
      canais: ['PUSH' as const, 'EMAIL' as const, 'PUSH' as const],
      antecedencias: [0, 1440, 60, 0],
      ativa: true,
    };
    await configuracoes.salvar(usuario, 'MEDICAMENTO', dados);
    // Sem repetição e do aviso mais cedo para o mais tarde.
    expect(prisma.configuracaoNotificacao.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        canais: ['PUSH', 'EMAIL'],
        antecedencias: [1440, 60, 0],
      }) as unknown,
    });
    prisma.configuracaoNotificacao.findFirst.mockResolvedValueOnce(config);
    await configuracoes.salvar(usuario, 'MEDICAMENTO', dados);
    expect(prisma.configuracaoNotificacao.update).toHaveBeenCalled();
    expect(
      await codigo(
        configuracoes.salvar(usuario, 'VACINA', { ...dados, canais: ['SMS'] }),
      ),
    ).toBe('DADOS_INVALIDOS');
    expect(
      await codigo(
        configuracoes.salvar(usuario, 'VACINA', {
          ...dados,
          antecedencias: [99_999],
        }),
      ),
    ).toBe('DADOS_INVALIDOS');
    expect(
      await codigo(
        configuracoes.salvar(usuario, 'VACINA', {
          ...dados,
          antecedencias: [0, 5, 10, 15, 20, 25],
        }),
      ),
    ).toBe('DADOS_INVALIDOS');
    expect(
      await codigo(
        configuracoes.salvar(usuario, 'VACINA', { ...dados, canais: [] }),
      ),
    ).toBe('DADOS_INVALIDOS');
    await expect(configuracoes.notificacoes(usuario)).resolves.toHaveLength(2);
  });

  it('deve listar primeiro os avisos recebidos, do mais novo, e depois os próximos lembretes', async () => {
    const { prisma, configuracoes } = montar();
    const agora = new Date('2026-12-01T12:00:00Z');
    const base = {
      titulo: 'Aviso',
      mensagem: 'm',
      canal: 'PUSH',
      lidaEm: null,
    };
    prisma.notificacao.findMany
      .mockResolvedValueOnce([
        {
          ...base,
          id: 'novo',
          status: 'ENVIADA',
          dataProgramada: agora,
          dataEnvio: agora,
        },
      ])
      .mockResolvedValueOnce([
        {
          ...base,
          id: 'futuro',
          status: 'AGENDADA',
          dataProgramada: new Date('2027-03-01T12:00:00Z'),
          dataEnvio: null,
        },
      ]);
    const lista = await configuracoes.notificacoes(usuario, agora);
    expect(lista.map((n) => n.id)).toEqual(['novo', 'futuro']);
    expect(prisma.notificacao.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          destinatarioId: 'u1',
          status: 'ENVIADA',
          dataProgramada: { gte: new Date('2026-11-01T12:00:00Z') },
        },
        orderBy: [{ dataEnvio: 'desc' }, { dataProgramada: 'desc' }],
      }),
    );
    expect(prisma.notificacao.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { destinatarioId: 'u1', status: 'AGENDADA' },
        orderBy: { dataProgramada: 'asc' },
      }),
    );
  });

  it('deve adiar só um aviso já recebido, do próprio usuário, de 5 min a 1 dia', async () => {
    const { prisma, configuracoes } = montar();
    const agora = new Date('2026-11-26T22:00:00Z');
    const recebido = {
      id: 'n1',
      destinatarioId: 'u1',
      titulo: 'Remédio',
      mensagem: 'Dose das 19h',
      canal: 'PUSH',
      origemTipo: 'TRATAMENTO',
      origemId: 'tr1',
      status: 'ENVIADA',
    };
    prisma.notificacao.findUnique.mockResolvedValue(recebido);
    const adiada = await configuracoes.adiar(usuario, 'n1', 15, agora);
    expect(adiada).toMatchObject({
      status: 'AGENDADA',
      dataProgramada: '2026-11-26T22:15:00.000Z',
      titulo: 'Remédio',
    });
    expect(prisma.notificacao.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        origemTipo: 'ADIAMENTO',
        origemId: 'n1',
      }) as object,
    });
    // Tocar de novo não cria outro lembrete: só troca o horário do que já está marcado.
    prisma.notificacao.findFirst.mockResolvedValueOnce(pendenteAdiado);
    prisma.notificacao.create.mockClear();
    const deNovo = await configuracoes.adiar(usuario, 'n1', 60, agora);
    expect(prisma.notificacao.create).not.toHaveBeenCalled();
    expect(prisma.notificacao.update).toHaveBeenCalledWith({
      where: { id: 'a1' },
      data: { dataProgramada: new Date('2026-11-26T23:00:00Z'), tentativas: 0 },
    });
    expect(deNovo.dataProgramada).toBe('2026-11-26T23:00:00.000Z');
    expect(await codigo(configuracoes.adiar(usuario, 'n1', 2, agora))).toBe(
      'DADOS_INVALIDOS',
    );
    prisma.notificacao.findUnique.mockResolvedValue({
      ...recebido,
      status: 'AGENDADA',
    });
    expect(await codigo(configuracoes.adiar(usuario, 'n1', 15, agora))).toBe(
      'AVISO_NAO_ENTREGUE',
    );
    prisma.notificacao.findUnique.mockResolvedValue({
      ...recebido,
      destinatarioId: 'outra',
    });
    expect(await codigo(configuracoes.adiar(usuario, 'n1', 15, agora))).toBe(
      'NAO_ENCONTRADO',
    );
  });

  it('CT-31-01: deve agendar um aviso por horário e por canal do destinatário', async () => {
    const { prisma, agenda } = montar();
    prisma.configuracaoNotificacao.findMany.mockResolvedValueOnce([
      { ...config, canais: ['EMAIL', 'PUSH'], antecedencias: [60, 30] },
    ]);
    const dose = new Date(Date.now() + 86_400_000);
    await agenda.agendar([
      {
        destinatarioId: 'u1',
        titulo: 'Remédio',
        mensagem: 'Dose',
        dataReferencia: dose,
        tipoEvento: 'MEDICAMENTO',
        origemTipo: 'TRATAMENTO',
        origemId: 'tr1',
      },
    ]);
    const hora = (m: number) => new Date(dose.getTime() - m * 60_000);
    expect(prisma.notificacao.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({ canal: 'EMAIL', dataProgramada: hora(60) }),
        expect.objectContaining({ canal: 'PUSH', dataProgramada: hora(60) }),
        expect.objectContaining({ canal: 'EMAIL', dataProgramada: hora(30) }),
        expect.objectContaining({ canal: 'PUSH', dataProgramada: hora(30) }),
      ],
    });
    await expect(agenda.agendar([])).resolves.toBe(0);
    await expect(agenda.responsaveisDoPet('p1')).resolves.toEqual(['u1']);
    await expect(agenda.cancelar('TRATAMENTO', 'tr1')).resolves.toBe(2);
  });
});
