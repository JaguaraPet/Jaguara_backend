import { celebracoesDoDia } from './celebracoes';

describe('comemorações da tela Hoje', () => {
  const pet = (nascimento: string | null, cadastroEm = '2026-01-10') => ({
    id: 'p1',
    nome: 'Thor',
    nascimento,
    cadastroEm,
  });

  it('deve achar o aniversário do pet com a idade', () => {
    expect(celebracoesDoDia([pet('2021-11-22')], '2026-11-22')).toEqual([
      { petId: 'p1', petNome: 'Thor', tipo: 'ANIVERSARIO', anos: 5 },
    ]);
    expect(celebracoesDoDia([pet('2026-11-22')], '2026-11-22')).toEqual([]);
    expect(celebracoesDoDia([pet(null)], '2026-11-22')).toEqual([]);
  });

  it('deve comemorar 29/02 em 28/02 no ano que não é bissexto', () => {
    expect(celebracoesDoDia([pet('2024-02-29')], '2027-02-28')).toHaveLength(1);
    expect(celebracoesDoDia([pet('2024-02-29')], '2028-02-28')).toHaveLength(0);
  });

  it('deve comemorar cada ano do pet no Jaguara', () => {
    expect(celebracoesDoDia([pet(null, '2025-11-22')], '2026-11-22')).toEqual([
      { petId: 'p1', petNome: 'Thor', tipo: 'ANIVERSARIO_JAGUARA', anos: 1 },
    ]);
  });
});
