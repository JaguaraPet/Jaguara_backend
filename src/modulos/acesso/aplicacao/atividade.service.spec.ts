import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import { ErroNegocio } from '../../../compartilhado/erros/erro-negocio';
import type { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import { AtividadeService } from './atividade.service';

describe('AtividadeService (quem fez o quê na Enterprise)', () => {
  const empresa = {
    sub: 'e1',
    tipo: 'EMPRESA',
    empresaId: 'e1',
    permissoes: [],
  } as unknown as UsuarioAutenticado;
  const atendente = {
    sub: 'f2',
    tipo: 'FUNCIONARIO',
    empresaId: 'e1',
    permissoes: ['agenda:ler'],
  } as unknown as UsuarioAutenticado;
  const prisma = {
    logAuditoria: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'l1',
          dataHora: new Date('2026-11-23T13:00:00Z'),
          acao: 'POST /agendamentos/:agendamentoId/atendimento',
          autorId: 'f1',
          autor: {
            funcionarioEnterprise: { nome: 'Paulo Lima' },
            empresaEnterprise: null,
          },
        },
      ]),
    },
  } as unknown as PrismaService;
  const servico = new AtividadeService(prisma);

  it('deve listar a ação com o nome de quem fez e a frase', async () => {
    const r = await servico.listar(empresa, 'e1');
    expect(r.itens[0]).toEqual(
      expect.objectContaining({
        autorNome: 'Paulo Lima',
        descricao: 'Registrou um atendimento',
      }),
    );
    expect(r.pessoas).toEqual([{ id: 'f1', nome: 'Paulo Lima' }]);
  });

  it('deve negar a outra empresa e a quem não vê a equipe', async () => {
    await expect(servico.listar(empresa, 'e2')).rejects.toBeInstanceOf(
      ErroNegocio,
    );
    await expect(servico.listar(atendente, 'e1')).rejects.toBeInstanceOf(
      ErroNegocio,
    );
  });
});
