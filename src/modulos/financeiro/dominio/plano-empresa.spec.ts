import {
  diasRestantes,
  emDia,
  precisaConferirNoGateway,
  statusDaAssinaturaGateway,
} from './plano-empresa';

describe('plano da empresa', () => {
  const agora = new Date('2026-11-22T12:00:00Z');
  const dia = 86_400_000;

  it('deve considerar em dia o teste até o fim e o atraso só na tolerância', () => {
    const teste = { status: 'TESTE' as const, periodoAte: null };
    expect(
      emDia({ ...teste, testeAte: new Date(agora.getTime() + dia) }, agora),
    ).toBe(true);
    expect(
      emDia({ ...teste, testeAte: new Date(agora.getTime() - dia) }, agora),
    ).toBe(false);
    const atrasada = {
      status: 'ATRASADA' as const,
      testeAte: agora,
      periodoAte: new Date(agora.getTime() - 3 * dia),
    };
    expect(emDia(atrasada, agora)).toBe(true);
    expect(
      emDia(
        { ...atrasada, periodoAte: new Date(agora.getTime() - 8 * dia) },
        agora,
      ),
    ).toBe(false);
    expect(emDia({ ...atrasada, status: 'CANCELADA' }, agora)).toBe(false);
  });

  it('deve contar os dias de teste e traduzir o status do gateway', () => {
    expect(diasRestantes(new Date(agora.getTime() + 1.5 * dia), agora)).toBe(2);
    expect(diasRestantes(new Date(agora.getTime() - dia), agora)).toBe(0);
    expect(statusDaAssinaturaGateway('authorized')).toBe('ATIVA');
    expect(statusDaAssinaturaGateway('paused')).toBe('ATRASADA');
    expect(statusDaAssinaturaGateway('outro')).toBeNull();
  });

  it('deve conferir no gateway a pendente, a atrasada e a ativa que vence em 1 dia', () => {
    const base = { gatewayId: 'g1', periodoAte: null };
    expect(
      precisaConferirNoGateway({ ...base, status: 'PENDENTE' }, agora),
    ).toBe(true);
    expect(
      precisaConferirNoGateway({ ...base, status: 'ATRASADA' }, agora),
    ).toBe(true);
    expect(
      precisaConferirNoGateway(
        {
          ...base,
          status: 'ATIVA',
          periodoAte: new Date(agora.getTime() + dia / 2),
        },
        agora,
      ),
    ).toBe(true);
    expect(
      precisaConferirNoGateway(
        {
          ...base,
          status: 'ATIVA',
          periodoAte: new Date(agora.getTime() + 10 * dia),
        },
        agora,
      ),
    ).toBe(false);
    expect(precisaConferirNoGateway({ ...base, status: 'TESTE' }, agora)).toBe(
      false,
    );
    expect(
      precisaConferirNoGateway(
        { ...base, gatewayId: null, status: 'PENDENTE' },
        agora,
      ),
    ).toBe(false);
  });
});
