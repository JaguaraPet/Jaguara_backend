import {
  diaDaSemana,
  horariosDisponiveis,
  inicioDoDiaBrasilia,
} from './disponibilidade';

describe('disponibilidade (RN40, RN29)', () => {
  const agora = new Date('2026-11-20T12:00:00Z');
  const data = '2026-11-23'; // segunda-feira
  const janela = { donoId: 'vet', inicioMin: 14 * 60, fimMin: 18 * 60 };

  it('deve calcular a meia-noite e o dia da semana em Brasília', () => {
    expect(inicioDoDiaBrasilia(data).toISOString()).toBe(
      '2026-11-23T03:00:00.000Z',
    );
    expect(diaDaSemana(data)).toBe(1);
  });

  it('deve oferecer os inícios em que o serviço inteiro cabe no turno', () => {
    const livres = horariosDisponiveis({
      data,
      duracaoMinutos: 60,
      janelas: [janela],
      ocupacoes: [],
      agora,
    });
    expect(livres.map((d) => d.toISOString())).toEqual([
      '2026-11-23T17:00:00.000Z',
      '2026-11-23T17:30:00.000Z',
      '2026-11-23T18:00:00.000Z',
      '2026-11-23T18:30:00.000Z',
      '2026-11-23T19:00:00.000Z',
      '2026-11-23T19:30:00.000Z',
      '2026-11-23T20:00:00.000Z',
    ]);
  });

  it('não deve oferecer horários que cruzam um agendamento do mesmo profissional', () => {
    const ocupacoes = [
      {
        donoId: 'vet',
        inicio: new Date('2026-11-23T18:00:00Z'),
        fim: new Date('2026-11-23T19:00:00Z'),
      },
    ];
    const livres = horariosDisponiveis({
      data,
      duracaoMinutos: 60,
      janelas: [janela],
      ocupacoes,
      agora,
    });
    expect(livres).toHaveLength(4);
  });

  it('deve manter o horário quando outro profissional está livre', () => {
    const ocupacoes = [
      {
        donoId: 'vet',
        inicio: new Date('2026-11-23T18:00:00Z'),
        fim: new Date('2026-11-23T19:00:00Z'),
      },
    ];
    const livres = horariosDisponiveis({
      data,
      duracaoMinutos: 60,
      janelas: [janela, { ...janela, donoId: 'vet2' }],
      ocupacoes,
      agora,
    });
    expect(livres).toHaveLength(7);
  });

  it('não deve oferecer horários que já passaram', () => {
    const livres = horariosDisponiveis({
      data,
      duracaoMinutos: 60,
      janelas: [janela],
      ocupacoes: [],
      agora: new Date('2026-11-23T19:10:00Z'),
    });
    expect(livres.map((d) => d.toISOString())).toEqual([
      '2026-11-23T19:30:00.000Z',
      '2026-11-23T20:00:00.000Z',
    ]);
  });

  it('UC-24 FA7: plantão oferece a noite no dia dele e a madrugada no dia seguinte', () => {
    const base = { duracaoMinutos: 60, ocupacoes: [], agora };
    // Plantão de segunda das 22h às 2h: na segunda, 22:00 a 01:00 (o de 23:30 termina 00:30).
    const segunda = horariosDisponiveis({
      ...base,
      data,
      janelas: [{ donoId: 'vet', inicioMin: 22 * 60, fimMin: 26 * 60 }],
    });
    expect(segunda.map((d) => d.toISOString())).toEqual([
      '2026-11-24T01:00:00.000Z',
      '2026-11-24T01:30:00.000Z',
      '2026-11-24T02:00:00.000Z',
      '2026-11-24T02:30:00.000Z',
    ]);
    // Na terça, a parte da madrugada: 00:00 a 01:00.
    const terca = horariosDisponiveis({
      ...base,
      data: '2026-11-24',
      janelas: [{ donoId: 'vet', inicioMin: -2 * 60, fimMin: 2 * 60 }],
    });
    expect(terca.map((d) => d.toISOString())).toEqual([
      '2026-11-24T03:00:00.000Z',
      '2026-11-24T03:30:00.000Z',
      '2026-11-24T04:00:00.000Z',
    ]);
  });
});
