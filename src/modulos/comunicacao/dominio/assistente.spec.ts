import {
  descreverPet,
  excedeuLimite,
  idadeAproximada,
  INSTRUCOES_SISTEMA,
  prepararHistorico,
} from './assistente';

describe('assistente virtual (UC-43, ARQ-03)', () => {
  const hoje = new Date('2026-11-20T12:00:00Z');

  it('deve mandar só a idade aproximada, sem a data de nascimento', () => {
    expect(idadeAproximada(null, hoje)).toBeNull();
    expect(idadeAproximada(new Date('2026-10-01'), hoje)).toBe(
      'menos de 2 meses',
    );
    expect(idadeAproximada(new Date('2026-05-21'), hoje)).toBe('5 meses');
    expect(idadeAproximada(new Date('2025-11-20'), hoje)).toBe('1 ano');
    expect(idadeAproximada(new Date('2020-12-01'), hoje)).toBe('5 anos');
    expect(idadeAproximada(new Date('2027-01-01'), hoje)).toBeNull();
  });

  it('deve descrever espécie, raça, idade e alergias do pet', () => {
    const texto = descreverPet({
      nome: 'Thor',
      especie: 'Cachorro',
      raca: 'SRD',
      idade: '3 anos',
      alergias: ['Frango (gravidade alta)'],
    });
    expect(texto).toContain('Cachorro, raça SRD');
    expect(texto).toContain('Frango (gravidade alta)');
    expect(descreverPet(null)).toContain('não escolheu');
    expect(
      descreverPet({
        nome: 'Mia',
        especie: 'Gato',
        raca: 'Siamês',
        idade: null,
        alergias: [],
      }),
    ).toContain('nenhuma registrada');
  });

  it('deve descrever cada pet na conversa sobre todos os pets', () => {
    const texto = descreverPet(null, [
      {
        nome: 'Thor',
        especie: 'Cachorro',
        raca: 'SRD',
        idade: '3 anos',
        alergias: [],
      },
      {
        nome: 'Mia',
        especie: 'Gato',
        raca: 'Siamês',
        idade: null,
        alergias: ['Frango'],
      },
    ]);
    expect(texto).toContain('todos os pets da família (2)');
    expect(texto).toContain('Pet 1: Thor, Cachorro');
    expect(texto).toContain('Pet 2: Mia, Gato');
    expect(texto).toContain('Frango');
    expect(texto).not.toContain('não escolheu');
  });

  it('deve incluir vacinas, remédios, rotinas e próximos agendamentos quando houver', () => {
    const texto = descreverPet({
      nome: 'Thor',
      especie: 'Cachorro',
      raca: 'Labrador',
      idade: '3 anos',
      alergias: [],
      sexo: 'macho',
      castrado: true,
      pesoKg: 29.5,
      vacinas: [
        { nome: 'V10', aplicadaEm: '10/03/2026', proximaDose: '10/03/2027' },
      ],
      medicamentos: [{ nome: 'Apoquel', dosagem: '16 mg', intervaloHoras: 12 }],
      rotinas: ['Passeio (diaria)'],
      agendamentos: [
        { servico: 'Banho', quando: '28/11/2026', empresa: 'Patas' },
      ],
    });
    expect(texto).toContain('macho, castrado, 29,5 kg');
    expect(texto).toContain('V10 em 10/03/2026 (próxima dose 10/03/2027)');
    expect(texto).toContain('Apoquel, 16 mg, a cada 12 h');
    expect(texto).toContain('Passeio (diaria)');
    expect(texto).toContain('Banho em 28/11/2026 (Patas)');
    expect(texto).not.toMatch(/CPF|e-mail|telefone/);
  });

  it('deve proibir diagnóstico e prescrição nas instruções fixas (R08)', () => {
    expect(INSTRUCOES_SISTEMA).toMatch(/não faça diagnóstico/i);
    expect(INSTRUCOES_SISTEMA).toMatch(/não prescreva/i);
  });

  it('deve montar o histórico alternado começando e terminando no tutor', () => {
    expect(
      prepararHistorico([
        { papel: 'assistente', texto: 'Olá!' },
        { papel: 'tutor', texto: 'Oi' },
        { papel: 'tutor', texto: 'Tudo bem?' },
        { papel: 'assistente', texto: 'Sim' },
        { papel: 'tutor', texto: 'E o Thor?' },
      ]),
    ).toEqual([
      { papel: 'tutor', texto: 'Oi\n\nTudo bem?' },
      { papel: 'assistente', texto: 'Sim' },
      { papel: 'tutor', texto: 'E o Thor?' },
    ]);
    expect(prepararHistorico([{ papel: 'assistente', texto: 'Olá!' }])).toEqual(
      [],
    );
    expect(
      prepararHistorico([
        { papel: 'tutor', texto: 'Oi' },
        { papel: 'assistente', texto: 'Olá' },
      ]),
    ).toEqual([{ papel: 'tutor', texto: 'Oi' }]);
  });

  it('deve bloquear quando chega ao limite do dia', () => {
    expect(excedeuLimite(29, 30)).toBe(false);
    expect(excedeuLimite(30, 30)).toBe(true);
  });
});
