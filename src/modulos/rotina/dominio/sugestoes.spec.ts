import { sugestoesDeServico, tempoDesde } from './sugestoes';

describe('lembretes de serviço da tela Hoje', () => {
  const agora = new Date('2026-11-22T12:00:00Z');
  const diasAtras = (n: number) => new Date(agora.getTime() - n * 86_400_000);
  const banho = (dias: number, petId = 'p1') => ({
    petId,
    petNome: 'Thor',
    categoria: 'BANHO_TOSA',
    servicoId: 's1',
    servicoNome: 'Banho',
    empresaNome: 'Patas',
    feitoEm: diasAtras(dias),
  });

  it('deve lembrar do banho depois de 45 dias, pela vez mais recente', () => {
    const lista = sugestoesDeServico([banho(200), banho(70)], new Set(), agora);
    expect(lista).toEqual([
      expect.objectContaining({
        diasDesde: 70,
        texto: 'Faz 2 meses do último banho de Thor na Patas.',
      }),
    ]);
    expect(sugestoesDeServico([banho(30)], new Set(), agora)).toEqual([]);
  });

  it('não deve lembrar quando já há outro agendado ou a categoria não tem prazo', () => {
    expect(
      sugestoesDeServico([banho(90)], new Set(['p1:BANHO_TOSA']), agora),
    ).toEqual([]);
    expect(
      sugestoesDeServico(
        [{ ...banho(500), categoria: 'VACINACAO' }],
        new Set(),
        agora,
      ),
    ).toEqual([]);
  });

  it('deve escrever o tempo em semanas, meses ou anos', () => {
    expect(tempoDesde(50)).toBe('7 semanas');
    expect(tempoDesde(200)).toBe('6 meses');
    expect(tempoDesde(400)).toBe('1 ano');
  });
});
