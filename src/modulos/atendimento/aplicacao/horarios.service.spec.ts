import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import { ErroNegocio } from '../../../compartilhado/erros/erro-negocio';
import { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import {
  caiNoHorario,
  duracao,
  hora,
  horaValida,
  minutos,
  sobrepoe,
  sobrepoeNaSemana,
  viraODia,
} from '../dominio/horarios';
import { HorariosService } from './horarios.service';

const empresa: UsuarioAutenticado = {
  sub: 'e1',
  sid: 's',
  tipo: 'EMPRESA',
  perfil: 'Empresa',
  empresaId: 'e1',
  permissoes: [],
};
const t = (hhmm: string) => new Date(`1970-01-01T${hhmm}:00Z`);

async function codigo(promessa: Promise<unknown>) {
  try {
    await promessa;
    return 'SEM_ERRO';
  } catch (erro) {
    return (erro as ErroNegocio).codigo;
  }
}

describe('horários (domínio)', () => {
  it('deve converter horas e detectar sobreposição', () => {
    expect(minutos('08:30')).toBe(510);
    expect(hora(510)).toBe('08:30');
    expect(horaValida('24:00')).toBe(false);
    expect(sobrepoe({ inicio: 480, fim: 720 }, { inicio: 660, fim: 780 })).toBe(
      true,
    );
    expect(sobrepoe({ inicio: 480, fim: 720 }, { inicio: 720, fim: 780 })).toBe(
      false,
    );
  });

  it('deve dizer se um agendamento cai no horário, no fuso de Brasília', () => {
    const segunda8a12 = {
      diaSemana: 'SEGUNDA' as const,
      inicio: 480,
      fim: 720,
    };
    // 30/11/2026 é segunda-feira; 09:00 em Brasília = 12:00 UTC.
    expect(caiNoHorario(new Date('2026-11-30T12:00:00Z'), segunda8a12)).toBe(
      true,
    );
    expect(caiNoHorario(new Date('2026-11-30T15:00:00Z'), segunda8a12)).toBe(
      false,
    );
    // Domingo 23:30 em Brasília já é segunda em UTC: não conta.
    expect(caiNoHorario(new Date('2026-11-30T02:30:00Z'), segunda8a12)).toBe(
      false,
    );
  });

  it('UC-24 FA7: plantão vira a noite e termina no dia seguinte; fim igual ao início é 24 horas', () => {
    expect(viraODia(22 * 60, 8 * 60)).toBe(true);
    expect(viraODia(8 * 60, 18 * 60)).toBe(false);
    expect(duracao(22 * 60, 8 * 60)).toBe(10 * 60);
    expect(duracao(8 * 60, 8 * 60)).toBe(24 * 60);
    const segunda22a8 = {
      diaSemana: 'SEGUNDA' as const,
      inicio: 22 * 60,
      fim: 8 * 60,
    };
    // Terça 03:00 em Brasília (06:00 UTC) ainda é o plantão de segunda.
    expect(caiNoHorario(new Date('2026-12-01T06:00:00Z'), segunda22a8)).toBe(
      true,
    );
    // Terça 09:00 já passou do fim.
    expect(caiNoHorario(new Date('2026-12-01T12:00:00Z'), segunda22a8)).toBe(
      false,
    );
    // Domingo 22h às 8h entra na segunda: segunda 02:00 em Brasília (05:00 UTC) conta.
    expect(
      caiNoHorario(new Date('2026-11-30T05:00:00Z'), {
        ...segunda22a8,
        diaSemana: 'DOMINGO',
      }),
    ).toBe(true);
  });

  it('RN29: plantão se cruza com o horário da manhã seguinte, inclusive de domingo para segunda', () => {
    const plantao = {
      diaSemana: 'SEGUNDA' as const,
      inicio: 22 * 60,
      fim: 8 * 60,
    };
    expect(
      sobrepoeNaSemana(plantao, {
        diaSemana: 'TERCA',
        inicio: 7 * 60,
        fim: 12 * 60,
      }),
    ).toBe(true);
    expect(
      sobrepoeNaSemana(plantao, {
        diaSemana: 'TERCA',
        inicio: 8 * 60,
        fim: 12 * 60,
      }),
    ).toBe(false);
    expect(
      sobrepoeNaSemana(
        { ...plantao, diaSemana: 'DOMINGO' },
        { diaSemana: 'SEGUNDA', inicio: 6 * 60, fim: 9 * 60 },
      ),
    ).toBe(true);
    expect(
      sobrepoeNaSemana(
        { diaSemana: 'SEGUNDA', inicio: 8 * 60, fim: 8 * 60 },
        { diaSemana: 'TERCA', inicio: 7 * 60, fim: 9 * 60 },
      ),
    ).toBe(true);
  });
});

describe('HorariosService', () => {
  let prisma: Record<string, Record<string, jest.Mock>>;
  let servico: HorariosService;
  const horario = {
    id: 'h1',
    diaSemana: 'SEGUNDA',
    horaInicio: t('08:00'),
    horaFim: t('12:00'),
    funcionarioId: 'f1',
    recursoId: null,
  };
  const novo = (extra: Record<string, string>) => ({
    diaSemana: 'SEGUNDA' as const,
    horaInicio: '08:00',
    horaFim: '12:00',
    ...extra,
  });

  beforeEach(() => {
    prisma = {
      horarioAtuacao: {
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn().mockResolvedValue(horario),
        findUnique: jest.fn().mockResolvedValue({
          ...horario,
          funcionario: { empresaId: 'e1' },
          recurso: null,
        }),
        delete: jest.fn(),
        update: jest.fn(({ data }: { data: object }) =>
          Promise.resolve({ ...horario, ...data }),
        ),
      },
      agendamento: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            { dataHoraInicio: new Date('2026-11-30T12:00:00Z') },
            { dataHoraInicio: new Date('2026-12-01T12:00:00Z') },
            { dataHoraInicio: new Date('2026-12-07T14:30:00Z') },
          ]),
      },
      funcionarioEnterprise: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ empresaId: 'e1', ativo: true }),
      },
      recurso: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ empresaId: 'e1', ativo: true }),
      },
    };
    servico = new HorariosService(prisma as unknown as PrismaService);
  });

  it('deve criar e devolver as horas em HH:MM', async () => {
    expect(
      await servico.criar(empresa, 'e1', novo({ funcionarioId: 'f1' })),
    ).toEqual({
      id: 'h1',
      diaSemana: 'SEGUNDA',
      horaInicio: '08:00',
      horaFim: '12:00',
      funcionarioId: 'f1',
    });
  });

  it('deve recusar sobreposição, dono inválido, hora inválida e sem dono', async () => {
    prisma.horarioAtuacao.findMany.mockResolvedValueOnce([horario]);
    expect(
      await codigo(
        servico.criar(
          empresa,
          'e1',
          novo({ horaInicio: '11:00', horaFim: '13:00', funcionarioId: 'f1' }),
        ),
      ),
    ).toBe('HORARIO_SOBREPOSTO');
    // 13h às 12h não é mais erro: é um plantão de 23 horas (UC-24 FA7).
    expect(
      await codigo(
        servico.criar(
          empresa,
          'e1',
          novo({ horaInicio: '13:00', recursoId: 'r1' }),
        ),
      ),
    ).toBe('SEM_ERRO');
    expect(await codigo(servico.criar(empresa, 'e1', novo({})))).toBe(
      'DADOS_INVALIDOS',
    );
    expect(
      await codigo(
        servico.criar(
          empresa,
          'e1',
          novo({ horaFim: '24:00', funcionarioId: 'f1' }),
        ),
      ),
    ).toBe('DADOS_INVALIDOS');
    prisma.recurso.findUnique.mockResolvedValueOnce({
      empresaId: 'e9',
      ativo: true,
    });
    expect(
      await codigo(servico.criar(empresa, 'e1', novo({ recursoId: 'r9' }))),
    ).toBe('DADOS_INVALIDOS');
    prisma.funcionarioEnterprise.findUnique.mockResolvedValueOnce(null);
    expect(
      await codigo(servico.criar(empresa, 'e1', novo({ funcionarioId: 'f9' }))),
    ).toBe('DADOS_INVALIDOS');
  });

  it('deve listar e remover só na própria empresa', async () => {
    prisma.horarioAtuacao.findMany.mockResolvedValueOnce([horario]);
    expect(await servico.listar(empresa, 'e1')).toHaveLength(1);
    await servico.remover(empresa, 'h1');
    expect(prisma.horarioAtuacao.delete).toHaveBeenCalled();
    prisma.horarioAtuacao.findUnique.mockResolvedValueOnce(null);
    expect(await codigo(servico.remover(empresa, 'h9'))).toBe('NAO_ENCONTRADO');
    expect(await codigo(servico.listar(empresa, 'e2'))).toBe('SEM_PERMISSAO');
  });

  it('UC-24 FA8: deve alterar o dia e as horas sem contar o próprio horário na sobreposição', async () => {
    const alterado = await servico.alterar(empresa, 'h1', {
      diaSemana: 'TERCA',
      horaInicio: '09:00',
      horaFim: '13:00',
    });
    expect(alterado).toMatchObject({
      diaSemana: 'TERCA',
      horaInicio: '09:00',
      horaFim: '13:00',
      funcionarioId: 'f1',
    });
    expect(prisma.horarioAtuacao.findMany).toHaveBeenCalledWith({
      where: { funcionarioId: 'f1', id: { not: 'h1' } },
    });
  });

  it('UC-24 FA7: deve aceitar plantão e recusar o que invade o horário da manhã seguinte', async () => {
    expect(
      await servico.alterar(empresa, 'h1', {
        diaSemana: 'DOMINGO',
        horaInicio: '22:00',
        horaFim: '07:00',
      }),
    ).toMatchObject({ horaInicio: '22:00', horaFim: '07:00' });
    // O horário das 8h às 12h de segunda (h1) não conta, porque é ele que muda.
    prisma.horarioAtuacao.findMany.mockResolvedValueOnce([horario]);
    expect(
      await codigo(
        servico.criar(
          empresa,
          'e1',
          novo({
            diaSemana: 'DOMINGO',
            horaInicio: '22:00',
            horaFim: '09:00',
            funcionarioId: 'f1',
          }),
        ),
      ),
    ).toBe('HORARIO_SOBREPOSTO');
  });

  it('UC-24 FA9: deve contar os agendamentos futuros que caem no horário', async () => {
    expect(
      await servico.agendamentosNoHorario(
        empresa,
        'h1',
        new Date('2026-11-29T00:00:00Z'),
      ),
    ).toEqual({ agendamentosFuturos: 2 });
    expect(prisma.agendamento.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: 'AGENDADO',
          profissionalId: 'f1',
        }) as object,
      }),
    );
  });
});
