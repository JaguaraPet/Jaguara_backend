import {
  janelaDoMes,
  planoValeNaData,
  proximoPeriodo,
  saldoNoMes,
  umMesDepois,
} from './plano-cliente';

const d = (iso: string) => new Date(iso);

describe('Plano mensal do cliente', () => {
  it('deve somar um mês no mesmo dia ou no último dia do mês', () => {
    expect(umMesDepois(d('2026-01-31T12:00:00Z')).toISOString()).toBe(
      '2026-02-28T12:00:00.000Z',
    );
    expect(umMesDepois(d('2026-11-25T12:00:00Z')).toISOString()).toBe(
      '2026-12-25T12:00:00.000Z',
    );
  });

  it('deve achar o mês de cobrança da data, para trás e para a frente do período pago', () => {
    const fim = d('2026-12-10T12:00:00Z');
    expect(janelaDoMes(fim, d('2026-11-20T12:00:00Z'))).toEqual({
      inicio: d('2026-11-10T12:00:00Z'),
      fim,
    });
    expect(janelaDoMes(fim, d('2026-12-15T12:00:00Z'))).toEqual({
      inicio: fim,
      fim: d('2027-01-10T12:00:00Z'),
    });
  });

  it('deve cobrir só no mês pago, e depois dele só com cobrança automática', () => {
    const periodoAte = d('2026-12-10T12:00:00Z');
    const antes = d('2026-12-01T12:00:00Z');
    const depois = d('2026-12-20T12:00:00Z');
    expect(
      planoValeNaData(
        { status: 'ATIVA', periodoAte, automatica: false },
        antes,
      ),
    ).toBe(true);
    expect(
      planoValeNaData(
        { status: 'ATIVA', periodoAte, automatica: false },
        depois,
      ),
    ).toBe(false);
    expect(
      planoValeNaData(
        { status: 'ATIVA', periodoAte, automatica: true },
        depois,
      ),
    ).toBe(true);
    expect(
      planoValeNaData(
        { status: 'CANCELADA', periodoAte, automatica: true },
        antes,
      ),
    ).toBe(true);
    expect(
      planoValeNaData(
        { status: 'CANCELADA', periodoAte, automatica: true },
        depois,
      ),
    ).toBe(false);
    expect(
      planoValeNaData(
        { status: 'PENDENTE', periodoAte: null, automatica: false },
        antes,
      ),
    ).toBe(false);
  });

  it('deve emendar o próximo mês no fim do período pago, ou começar hoje se já venceu', () => {
    const agora = d('2026-11-25T12:00:00Z');
    expect(proximoPeriodo(d('2026-12-01T12:00:00Z'), agora).inicio).toEqual(
      d('2026-12-01T12:00:00Z'),
    );
    expect(proximoPeriodo(d('2026-11-01T12:00:00Z'), agora)).toEqual({
      inicio: agora,
      fim: d('2026-12-25T12:00:00Z'),
    });
    expect(saldoNoMes(4, 5)).toBe(0);
  });
});
