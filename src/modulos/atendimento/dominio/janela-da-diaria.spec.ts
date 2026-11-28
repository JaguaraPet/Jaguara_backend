import {
  diaEmBrasilia,
  diariasDaEstadia,
  fimDaEstadia,
  janelaDaTurma,
  janelaDoServico,
  ondePetConflita,
  passaANoite,
  periodoDaDiaria,
  serveParaEstadia,
} from './estadia';

const time = (hhmm: string) => new Date(`1970-01-01T${hhmm}:00Z`);

describe('Entrada e saída da diária (check-in e check-out)', () => {
  it('deve ler a janela do serviço só com entrada e saída juntas', () => {
    expect(
      janelaDoServico({ horaEntrada: time('14:00'), horaSaida: time('12:00') }),
    ).toEqual({ entrada: 840, saida: 720 });
    expect(
      janelaDoServico({ horaEntrada: time('14:00'), horaSaida: null }),
    ).toBeNull();
    expect(janelaDoServico({})).toBeNull();
  });

  it('deve sair no dia seguinte no hotel e no mesmo dia na creche', () => {
    const hotel = { entrada: 14 * 60, saida: 12 * 60 };
    const creche = { entrada: 7 * 60, saida: 19 * 60 };
    expect(passaANoite(hotel)).toBe(true);
    expect(passaANoite(creche)).toBe(false);
    // Hotel, 3 diárias a partir de 02/12: entra 02/12 às 14:00 e sai 05/12 até as 12:00 (Brasília).
    expect(periodoDaDiaria('2026-12-02', 3, hotel)).toEqual({
      inicio: new Date('2026-12-02T17:00:00Z'),
      fim: new Date('2026-12-05T15:00:00Z'),
    });
    // Creche, 2 diárias: 02/12 e 03/12, das 07:00 às 19:00.
    expect(periodoDaDiaria('2026-12-02', 2, creche)).toEqual({
      inicio: new Date('2026-12-02T10:00:00Z'),
      fim: new Date('2026-12-03T22:00:00Z'),
    });
  });

  it('deve calcular o fim pela janela do serviço e contar as diárias de volta', () => {
    const hotel = {
      categoria: 'HOSPEDAGEM',
      duracaoMinutos: 30,
      horaEntrada: time('14:00'),
      horaSaida: time('12:00'),
    };
    const inicio = new Date('2026-12-02T17:00:00Z');
    const fim = fimDaEstadia(hotel, inicio, 3);
    expect(fim).toEqual(new Date('2026-12-05T15:00:00Z'));
    expect(diariasDaEstadia(hotel, inicio, fim)).toBe(3);
    const creche = {
      categoria: 'CRECHE',
      duracaoMinutos: 600,
      horaEntrada: time('07:00'),
      horaSaida: time('19:00'),
    };
    const entrada = new Date('2026-12-02T10:00:00Z');
    const saida = fimDaEstadia(creche, entrada, 2);
    expect(saida).toEqual(new Date('2026-12-03T22:00:00Z'));
    expect(diariasDaEstadia(creche, entrada, saida)).toBe(2);
    // Sem janela, continua como antes: hospedagem é entrada + 24 h por diária.
    expect(
      fimDaEstadia({ categoria: 'HOSPEDAGEM', duracaoMinutos: 30 }, inicio, 1),
    ).toEqual(new Date('2026-12-03T17:00:00Z'));
  });

  it('deve usar o horário da turma no dia da semana, do primeiro começo ao último fim', () => {
    const horarios = [
      {
        diaSemana: 'SEGUNDA',
        horaInicio: time('07:00'),
        horaFim: time('12:00'),
      },
      {
        diaSemana: 'SEGUNDA',
        horaInicio: time('13:00'),
        horaFim: time('19:00'),
      },
      {
        diaSemana: 'SABADO',
        horaInicio: time('08:00'),
        horaFim: time('13:00'),
      },
    ];
    expect(janelaDaTurma(horarios, 'SEGUNDA')).toEqual({
      entrada: 420,
      saida: 1140,
    });
    expect(janelaDaTurma(horarios, 'SABADO')).toEqual({
      entrada: 480,
      saida: 780,
    });
    expect(janelaDaTurma(horarios, 'DOMINGO')).toBeNull();
  });

  it('deve receber estadia em baia, turma ou espaço com vagas, e achar o dia em Brasília', () => {
    expect(serveParaEstadia({ tipo: 'TURMA', capacidade: 1 })).toBe(true);
    expect(serveParaEstadia({ tipo: 'BAIA', capacidade: 1 })).toBe(true);
    expect(serveParaEstadia({ tipo: 'SALA', capacidade: 1 })).toBe(false);
    expect(serveParaEstadia({ tipo: 'SALA', capacidade: 4 })).toBe(true);
    // 01:30 UTC de 03/12 ainda é 02/12 em Brasília.
    expect(diaEmBrasilia(new Date('2026-12-03T01:30:00Z'))).toBe('2026-12-02');
  });

  it('deve deixar banho na mesma empresa durante a estadia, e barrar o resto', () => {
    // Para um atendimento novo: conflitam outros atendimentos e estadias em outra empresa.
    expect(ondePetConflita(false, 'e1')).toEqual({
      OR: [
        { estadia: false },
        { estadia: true, servico: { empresaId: { not: 'e1' } } },
      ],
    });
    // Para uma estadia nova: outras estadias e atendimentos em outra empresa.
    expect(ondePetConflita(true, 'e1').OR[0]).toEqual({ estadia: true });
  });
});
