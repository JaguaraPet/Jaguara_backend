import { periodoCurto, problemaNoCuidado } from './cuidado';

describe('pet sitter por um período (regras do convite)', () => {
  const hoje = '2026-11-26';

  it('deve aceitar de hoje em diante, com o fim depois do começo e até 60 dias', () => {
    expect(
      problemaNoCuidado({ inicio: '2026-11-26', fim: '2026-11-30' }, hoje),
    ).toBeNull();
    expect(
      problemaNoCuidado({ inicio: '2026-11-25', fim: '2026-11-30' }, hoje)
        ?.campo,
    ).toBe('inicio');
    expect(
      problemaNoCuidado({ inicio: '2026-11-30', fim: '2026-11-28' }, hoje)
        ?.mensagem,
    ).toMatch(/depois do começo/);
    expect(
      problemaNoCuidado({ inicio: '2026-11-26', fim: '2027-01-30' }, hoje)
        ?.mensagem,
    ).toMatch(/60 dias/);
  });

  it('deve escrever o período curto', () => {
    expect(periodoCurto('2026-12-10', '2026-12-15')).toBe('10/12 a 15/12');
    expect(periodoCurto('2026-12-10', '2026-12-10')).toBe('10/12');
  });
});
