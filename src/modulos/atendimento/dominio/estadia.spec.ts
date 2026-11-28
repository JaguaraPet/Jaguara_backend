import {
  diariasDaEstadia,
  diariasValidas,
  fimDaEstadia,
  precoDaEstadia,
  serveParaEstadia,
} from './estadia';

describe('Estadia (hospedagem e creche)', () => {
  const entrada = new Date('2026-11-25T12:00:00Z');

  it('deve contar a hospedagem por noite e a creche pelo período do dia', () => {
    const hotel = { categoria: 'HOSPEDAGEM', duracaoMinutos: 30 };
    const creche = { categoria: 'CRECHE', duracaoMinutos: 600 };
    expect(fimDaEstadia(hotel, entrada, 3).toISOString()).toBe(
      '2026-11-28T12:00:00.000Z',
    );
    expect(fimDaEstadia(creche, entrada, 1).toISOString()).toBe(
      '2026-11-25T22:00:00.000Z',
    );
    expect(fimDaEstadia(creche, entrada, 2).toISOString()).toBe(
      '2026-11-26T22:00:00.000Z',
    );
    // O inverso devolve as diárias gravadas.
    expect(
      diariasDaEstadia(hotel, entrada, fimDaEstadia(hotel, entrada, 3)),
    ).toBe(3);
    expect(
      diariasDaEstadia(creche, entrada, fimDaEstadia(creche, entrada, 2)),
    ).toBe(2);
  });

  it('deve aceitar de 1 a 60 diárias e cobrar em centavos', () => {
    expect(diariasValidas(1)).toBe(true);
    expect(diariasValidas(60)).toBe(true);
    expect(diariasValidas(0)).toBe(false);
    expect(diariasValidas(1.5)).toBe(false);
    expect(precoDaEstadia(110.1, 3)).toBe(330.3);
  });

  it('deve receber estadia só em baia ou espaço com mais de uma vaga', () => {
    expect(serveParaEstadia({ tipo: 'BAIA', capacidade: 1 })).toBe(true);
    expect(serveParaEstadia({ tipo: 'SALA', capacidade: 8 })).toBe(true);
    expect(serveParaEstadia({ tipo: 'SALA', capacidade: 1 })).toBe(false);
  });
});
