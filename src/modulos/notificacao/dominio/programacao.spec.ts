import {
  ANTECEDENCIA_PADRAO,
  aposFalha,
  configuracaoEfetiva,
  MAXIMO_TENTATIVAS,
  normalizarAntecedencias,
  programar,
} from './programacao';

describe('programação das notificações (UC-31, RN37)', () => {
  const agora = new Date('2026-11-21T12:00:00Z');
  const dose20h = new Date('2026-11-21T23:00:00Z'); // 20h em Brasília

  it('CT-31-01: deve avisar às 19h30 a dose das 20h com 30 minutos de antecedência', () => {
    const configuracao = {
      tipoEvento: 'MEDICAMENTO' as const,
      canais: ['PUSH' as const],
      antecedencias: [30],
      ativa: true,
    };
    expect(
      programar(dose20h, configuracao, agora).map((d) => d.toISOString()),
    ).toEqual(['2026-11-21T22:30:00.000Z']);
  });

  it('deve avisar mais de uma vez (1 h antes e na hora) e pular o que já passou', () => {
    expect(
      programar(
        dose20h,
        { antecedencias: [0, 60, 60, 720], ativa: true },
        agora,
      ).map((d) => d.toISOString()),
    ).toEqual(['2026-11-21T22:00:00.000Z', '2026-11-21T23:00:00.000Z']);
    expect(normalizarAntecedencias([0, 1440, 60, 0])).toEqual([1440, 60, 0]);
  });

  it('deve usar o padrão do tipo e não agendar desligada ou no passado', () => {
    const padrao = configuracaoEfetiva('VACINA');
    expect(padrao).toMatchObject({
      canais: ['PUSH'],
      antecedencias: [ANTECEDENCIA_PADRAO.VACINA],
      ativa: true,
    });
    // Configuração salva vazia cai no padrão do tipo.
    expect(
      configuracaoEfetiva('VACINA', {
        ...padrao,
        canais: [],
        antecedencias: [],
      }),
    ).toMatchObject({ canais: ['PUSH'], antecedencias: [1440] });
    expect(programar(dose20h, { ...padrao, ativa: false }, agora)).toEqual([]);
    expect(programar(new Date('2026-11-21T12:30:00Z'), padrao, agora)).toEqual(
      [],
    );
  });

  it('CT-31-02: deve reagendar com espera exponencial e desistir na quinta falha', () => {
    expect(aposFalha(0, agora)).toEqual({
      status: 'AGENDADA',
      proxima: new Date('2026-11-21T12:01:00Z'),
    });
    expect(aposFalha(3, agora)).toEqual({
      status: 'AGENDADA',
      proxima: new Date('2026-11-21T12:08:00Z'),
    });
    expect(aposFalha(MAXIMO_TENTATIVAS - 1, agora)).toEqual({
      status: 'FALHOU',
    });
  });
});
