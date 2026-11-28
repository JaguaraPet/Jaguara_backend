import { regraDaRotina, secoesLiberadas } from './perfil-empresa';

describe('perfil do pet para a empresa (UC-22, RN26)', () => {
  it('deve liberar o dia a dia só com o escopo que o tutor deu', () => {
    expect(
      secoesLiberadas({
        escopos: ['VACINAS', 'PESO', 'ROTINAS'],
        clienteSemConta: false,
      }),
    ).toEqual(['vacinas', 'peso', 'rotinas']);
    expect(
      secoesLiberadas({ escopos: ['PERFIL_BASICO'], clienteSemConta: false }),
    ).toEqual([]);
    // Pet de cliente sem conta é da própria empresa: tudo liberado.
    expect(secoesLiberadas({ escopos: [], clienteSemConta: true })).toContain(
      'alimentacao',
    );
  });

  it('deve descrever a regra de cada rotina numa frase curta', () => {
    const base = { intervaloDias: null, diasSemana: [], horarios: [] };
    expect(
      regraDaRotina({
        ...base,
        frequencia: 'DIARIA',
        horarios: ['08:00', '18:00'],
      }),
    ).toBe('Todo dia · 08:00 e 18:00');
    expect(
      regraDaRotina({
        ...base,
        frequencia: 'SEMANAL',
        diasSemana: [1, 3],
        horarios: ['07:00'],
      }),
    ).toBe('Seg, Qua · 07:00');
    expect(regraDaRotina({ ...base, frequencia: 'MENSAL' })).toBe('Todo mês');
    expect(
      regraDaRotina({
        ...base,
        frequencia: 'INTERVALO_DIAS',
        intervaloDias: 30,
      }),
    ).toBe('A cada 30 dias');
  });
});
