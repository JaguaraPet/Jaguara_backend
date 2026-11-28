import { descreverAtividade } from './descricao-atividade';

describe('descreverAtividade (atividade da equipe)', () => {
  it('deve transformar a rota numa frase', () => {
    expect(descreverAtividade('POST /solicitacoes/:solicitacaoId/aceite')).toBe(
      'Aceitou um pedido de agendamento',
    );
    expect(descreverAtividade('POST /empresas/:empresaId/clientes')).toBe(
      'Registrou um cliente',
    );
    expect(
      descreverAtividade('PATCH /empresas/:empresaId/perfil-publico'),
    ).toBe('Alterou o perfil da empresa');
    expect(
      descreverAtividade('DELETE /v1/empresas/:empresaId/servicos/:servicoId'),
    ).toBe('Excluiu um serviço');
  });

  it('deve usar um texto genérico para rota desconhecida', () => {
    expect(descreverAtividade('PUT /algo/novo')).toBe('Alterou um registro');
  });
});
