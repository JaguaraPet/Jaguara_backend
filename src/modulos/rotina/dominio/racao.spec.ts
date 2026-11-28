import {
  consumoDoDia,
  diaDoLembrete,
  problemaNaRacao,
  quandoAcaba,
} from './racao';

describe('quando a ração acaba (só a conta)', () => {
  it('deve contar os dias do pacote pelo consumo do dia', () => {
    expect(
      quandoAcaba(
        {
          pacoteGramas: 10_000,
          abertoEm: '2026-11-01',
          consumoDiarioGramas: 250,
        },
        '2026-11-26',
      ),
    ).toEqual({ acabaEm: '2026-12-11', diasRestantes: 15 });
  });

  it('deve usar o consumo informado, depois o plano, depois a média de 3 dias de refeições', () => {
    expect(
      consumoDoDia({ informado: 300, metaDoPlano: 250, refeicoes: [] }),
    ).toEqual({ gramas: 300, origem: 'INFORMADO' });
    expect(consumoDoDia({ metaDoPlano: 250, refeicoes: [] })).toEqual({
      gramas: 250,
      origem: 'PLANO',
    });
    const refeicoes = [
      { dia: '2026-11-24', gramas: 100 },
      { dia: '2026-11-24', gramas: 120 },
      { dia: '2026-11-25', gramas: 200 },
      { dia: '2026-11-26', gramas: 240 },
    ];
    expect(consumoDoDia({ refeicoes })).toEqual({
      gramas: 220,
      origem: 'REFEICOES',
    });
    expect(consumoDoDia({ refeicoes: refeicoes.slice(0, 3) })).toBeNull();
  });

  it('deve lembrar 5 dias antes, às 9h, ou agora se já passou', () => {
    const agora = new Date('2026-11-26T15:00:00Z');
    expect(diaDoLembrete('2026-12-11', agora).toISOString()).toBe(
      '2026-12-06T12:00:00.000Z',
    );
    expect(diaDoLembrete('2026-11-28', agora)).toBe(agora);
  });

  it('deve recusar pacote fora de 0,1 a 50 kg e aberto no futuro', () => {
    expect(
      problemaNaRacao(
        { pacoteGramas: 50, abertoEm: '2026-11-26' },
        '2026-11-26',
      )?.campo,
    ).toBe('pacoteKg');
    expect(
      problemaNaRacao(
        { pacoteGramas: 10_000, abertoEm: '2026-11-27' },
        '2026-11-26',
      )?.campo,
    ).toBe('abertoEm');
  });
});
