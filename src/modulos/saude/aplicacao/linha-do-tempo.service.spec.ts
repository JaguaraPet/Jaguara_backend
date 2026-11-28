import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import type { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import { LinhaDoTempoService } from './linha-do-tempo.service';
import type { PoliticaSaude } from './politica-saude';

describe('LinhaDoTempoService (UC-35)', () => {
  it('CT-35-01: deve juntar os registros em ordem cronológica', async () => {
    const prisma = {
      registroSintoma: { findMany: jest.fn().mockResolvedValue([]) },
      fotoPet: { findMany: jest.fn().mockResolvedValue([]) },
      vacinacao: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'v1',
            nomeVacina: 'V10',
            dataAplicacao: new Date('2026-03-01'),
          },
        ]),
      },
      exame: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'e1',
            tipoExame: 'Hemograma',
            dataRealizacao: new Date('2026-01-10'),
          },
        ]),
      },
      tratamentoMedicamentoso: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 't1',
            medicamento: 'Vermífugo',
            dataInicio: new Date('2026-02-01'),
          },
        ]),
      },
      eventoCalendario: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'ev1',
            titulo: 'Consulta',
            dataHoraInicio: new Date('2026-12-01T13:00:00Z'),
          },
        ]),
      },
      atendimento: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'a1',
            finalizadoEm: new Date('2026-05-05T15:00:00Z'),
            dataHoraInicio: new Date('2026-05-05T14:00:00Z'),
            agendamentoId: 'ag1',
            procedimentosRealizados: 'Banho com hidratação',
            itemAtendimento: [
              { quantidade: 1, valorUnitario: { toNumber: () => 60 } },
              { quantidade: 2, valorUnitario: { toNumber: () => 15.5 } },
            ],
            agendamento: {
              pagamento: [{ valor: { toNumber: () => 50 } }],
              servico: {
                nome: 'Banho',
                empresaId: 'e1',
                empresa: { nomeFantasia: 'Pet Shop' },
              },
            },
          },
          {
            id: 'a2',
            finalizadoEm: null,
            dataHoraInicio: new Date('2026-06-01T10:00:00Z'),
            agendamentoId: null,
            procedimentosRealizados: 'Consulta',
            itemAtendimento: [],
            agendamento: null,
          },
        ]),
      },
    };
    const politica = { garantir: jest.fn().mockResolvedValue(undefined) };
    const servico = new LinhaDoTempoService(
      prisma as unknown as PrismaService,
      politica as unknown as PoliticaSaude,
    );
    const itens = await servico.consultar(
      { sub: 't1' } as UsuarioAutenticado,
      'p1',
    );
    expect(itens.map((i) => i.titulo)).toEqual([
      'Exame: Hemograma',
      'Início do tratamento: Vermífugo',
      'Vacina V10',
      'Banho em Pet Shop',
      'Atendimento',
      'Consulta',
    ]);
    // Quem não é da família nem da empresa que atendeu não vê valor.
    expect(
      itens.find((i) => i.titulo === 'Banho em Pet Shop')?.valor,
    ).toBeUndefined();
    // A família vê o total, o que já pagou, o que foi feito e o agendamento (para pagar).
    const daFamilia = await servico.consultar(
      { sub: 't1', tipo: 'TUTOR' } as UsuarioAutenticado,
      'p1',
    );
    expect(
      daFamilia.find((i) => i.titulo === 'Banho em Pet Shop'),
    ).toMatchObject({
      valor: 91,
      pago: 50,
      agendamentoId: 'ag1',
      detalhe: 'Banho com hidratação',
    });
    // A empresa que atendeu também vê.
    const daEmpresa = await servico.consultar(
      { sub: 'u1', tipo: 'EMPRESA', empresaId: 'e1' } as UsuarioAutenticado,
      'p1',
    );
    expect(daEmpresa.find((i) => i.titulo === 'Banho em Pet Shop')?.valor).toBe(
      91,
    );
    // Datas sem hora ao meio-dia UTC, para não virarem o dia anterior em Brasília.
    expect(itens.find((i) => i.titulo === 'Vacina V10')?.data).toBe(
      '2026-03-01T12:00:00.000Z',
    );
    expect(politica.garantir).toHaveBeenCalledWith(
      expect.anything(),
      'p1',
      'LINHA_DO_TEMPO',
      'ler',
    );
  });

  it('não repete "Vacina" quando o nome já começa com a palavra', async () => {
    const vazio = { findMany: jest.fn().mockResolvedValue([]) };
    const prisma = {
      registroSintoma: { findMany: jest.fn().mockResolvedValue([]) },
      vacinacao: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'v1',
            nomeVacina: 'Vacina antirrábica',
            dataAplicacao: new Date('2025-12-18'),
          },
        ]),
      },
      exame: vazio,
      tratamentoMedicamentoso: vazio,
      eventoCalendario: vazio,
      atendimento: vazio,
    };
    const politica = { garantir: jest.fn().mockResolvedValue(undefined) };
    const servico = new LinhaDoTempoService(
      prisma as unknown as PrismaService,
      politica as unknown as PoliticaSaude,
    );
    const itens = await servico.consultar(
      { sub: 't1' } as UsuarioAutenticado,
      'p1',
    );
    expect(itens.map((i) => i.titulo)).toEqual(['Vacina antirrábica']);
  });
});
