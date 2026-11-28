import { problemaNoCiclo, resumoDoCio } from './cio';

describe('cio das fêmeas (só a conta da média)', () => {
  const hoje = '2026-11-26';

  it('deve calcular a duração média, o intervalo médio e a data a que a média leva', () => {
    const resumo = resumoDoCio(
      [
        { inicio: '2025-12-01', fim: '2025-12-12' },
        { inicio: '2026-06-01', fim: '2026-06-10' },
      ],
      hoje,
    );
    expect(resumo).toEqual({
      emAndamento: false,
      mediaDuracaoDias: 11,
      mediaIntervaloDias: 182,
      proximoPelaMedia: '2026-11-30',
    });
  });

  it('não deve inventar média com um ciclo só e deve marcar o cio em andamento', () => {
    expect(resumoDoCio([{ inicio: '2026-11-20' }], hoje)).toEqual({
      emAndamento: true,
      mediaDuracaoDias: undefined,
      mediaIntervaloDias: undefined,
      proximoPelaMedia: undefined,
    });
  });

  it('deve pular para a próxima volta quando a data da média já passou', () => {
    const r = resumoDoCio(
      [
        { inicio: '2025-01-01', fim: '2025-01-10' },
        { inicio: '2025-07-01', fim: '2025-07-10' },
      ],
      hoje,
    );
    expect(r.proximoPelaMedia! >= hoje).toBe(true);
  });

  it('deve recusar data futura, fim antes do início, dois em andamento e ciclos que se encostam', () => {
    expect(problemaNoCiclo({ inicio: '2026-12-01' }, [], hoje)?.campo).toBe(
      'inicio',
    );
    expect(
      problemaNoCiclo({ inicio: '2026-11-10', fim: '2026-11-05' }, [], hoje)
        ?.mensagem,
    ).toMatch(/depois do início/);
    expect(
      problemaNoCiclo(
        { inicio: '2026-11-20' },
        [{ inicio: '2026-11-01' }],
        hoje,
      )?.mensagem,
    ).toMatch(/em andamento/);
    expect(
      problemaNoCiclo(
        { inicio: '2026-06-05', fim: '2026-06-15' },
        [{ inicio: '2026-06-01', fim: '2026-06-10' }],
        hoje,
      )?.mensagem,
    ).toMatch(/encostam/);
    expect(
      problemaNoCiclo(
        { inicio: '2026-11-20', fim: '2026-11-25' },
        [{ inicio: '2026-06-01', fim: '2026-06-10' }],
        hoje,
      ),
    ).toBeNull();
  });
});
