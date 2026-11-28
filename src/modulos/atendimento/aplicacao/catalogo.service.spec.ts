import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import { ErroNegocio } from '../../../compartilhado/erros/erro-negocio';
import { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import { CatalogoService } from './catalogo.service';

const empresa: UsuarioAutenticado = {
  sub: 'e1',
  sid: 's',
  tipo: 'EMPRESA',
  perfil: 'Empresa',
  empresaId: 'e1',
  permissoes: ['financeiro:configurar'],
};
/** Funcionário da recepção: edita o serviço, mas não mexe no preço. */
const recepcao: UsuarioAutenticado = {
  ...empresa,
  sub: 'f1',
  tipo: 'FUNCIONARIO',
  permissoes: ['servico:editar'],
};
const tutor: UsuarioAutenticado = {
  ...empresa,
  sub: 't1',
  tipo: 'TUTOR',
  empresaId: null,
};

const servicoBanco = {
  id: 's1',
  empresaId: 'e1',
  nome: 'Banho',
  descricao: 'Banho',
  categoria: 'BANHO_TOSA' as const,
  preco: { toNumber: () => 60 },
  duracaoMinutos: 60,
  ativo: true,
};
const entrada = {
  nome: ' Banho ',
  descricao: 'Banho',
  categoria: 'BANHO_TOSA' as const,
  preco: 70,
  duracaoMinutos: 60,
};

async function codigo(promessa: Promise<unknown>) {
  try {
    await promessa;
    return 'SEM_ERRO';
  } catch (erro) {
    return (erro as ErroNegocio).codigo;
  }
}

describe('CatalogoService', () => {
  let prisma: Record<string, Record<string, jest.Mock>>;
  let servico: CatalogoService;

  beforeEach(() => {
    prisma = {
      empresaEnterprise: {
        findUnique: jest.fn().mockResolvedValue({ id: 'e1' }),
      },
      servico: {
        findMany: jest.fn().mockResolvedValue([servicoBanco]),
        findUnique: jest.fn().mockResolvedValue(servicoBanco),
        create: jest.fn().mockResolvedValue(servicoBanco),
        update: jest.fn().mockResolvedValue({ ...servicoBanco, preco: 70 }),
      },
      recurso: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'r1',
            empresaId: 'e1',
            nome: 'Sala',
            tipo: 'SALA',
            ativo: true,
          },
        ]),
        findUnique: jest.fn().mockResolvedValue({
          id: 'r1',
          empresaId: 'e1',
          nome: 'Sala',
          tipo: 'SALA',
          ativo: true,
        }),
        create: jest.fn().mockResolvedValue({
          id: 'r1',
          empresaId: 'e1',
          nome: 'Sala',
          tipo: 'SALA',
          ativo: true,
        }),
        update: jest.fn().mockResolvedValue({
          id: 'r1',
          empresaId: 'e1',
          nome: 'Sala 2',
          tipo: 'SALA',
          ativo: false,
        }),
      },
    };
    prisma.agendamento = { count: jest.fn().mockResolvedValue(0) };
    prisma.solicitacaoServico = { count: jest.fn().mockResolvedValue(0) };
    prisma.itemAtendimento = { count: jest.fn().mockResolvedValue(0) };
    prisma.horarioAtuacao = {
      deleteMany: jest.fn().mockReturnValue('apagar-horarios'),
    };
    prisma.servico.delete = jest.fn().mockResolvedValue(servicoBanco);
    prisma.recurso.delete = jest.fn().mockReturnValue('apagar-recurso');
    (prisma as unknown as { $transaction: jest.Mock }).$transaction = jest
      .fn()
      .mockResolvedValue([]);
    servico = new CatalogoService(prisma as unknown as PrismaService);
  });

  it('deve mostrar ao tutor só serviços ativos e à empresa o catálogo completo', async () => {
    await servico.listarServicos(tutor, 'e1');
    expect(prisma.servico.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { empresaId: 'e1', excluidoEm: null, ativo: true },
      }),
    );
    const lista = await servico.listarServicos(empresa, 'e1');
    expect(prisma.servico.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ where: { empresaId: 'e1', excluidoEm: null } }),
    );
    expect(lista[0].preco).toBe(60);
  });

  it('deve responder 404 quando a empresa não existe', async () => {
    prisma.empresaEnterprise.findUnique.mockResolvedValue(null);
    expect(await codigo(servico.listarServicos(tutor, 'x'))).toBe(
      'NAO_ENCONTRADO',
    );
  });

  it('deve criar e alterar serviços só da própria empresa', async () => {
    await servico.criarServico(empresa, 'e1', entrada);
    expect(prisma.servico.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ nome: 'Banho', ativo: true }) as object,
      }),
    );
    expect(await codigo(servico.criarServico(empresa, 'e2', entrada))).toBe(
      'SEM_PERMISSAO',
    );
    const alterado = await servico.alterarServico(empresa, 's1', entrada);
    expect(alterado.preco).toBe(70);
    prisma.servico.findUnique.mockResolvedValue({
      ...servicoBanco,
      empresaId: 'e2',
    });
    expect(await codigo(servico.alterarServico(empresa, 's1', entrada))).toBe(
      'SEM_PERMISSAO',
    );
    prisma.servico.findUnique.mockResolvedValue(null);
    expect(await codigo(servico.alterarServico(empresa, 's1', entrada))).toBe(
      'NAO_ENCONTRADO',
    );
  });

  it('não deve deixar quem não tem financeiro:configurar definir ou mudar preço', async () => {
    expect(await codigo(servico.criarServico(recepcao, 'e1', entrada))).toBe(
      'SEM_PERMISSAO',
    );
    // Mesmo preço: pode alterar o resto (nome, descrição, duração).
    const mesmoPreco = { ...entrada, preco: 60, descricao: 'Banho completo' };
    prisma.servico.findUnique.mockResolvedValue(servicoBanco);
    await servico.alterarServico(recepcao, 's1', mesmoPreco);
    expect(
      await codigo(
        servico.alterarServico(recepcao, 's1', { ...entrada, preco: 99 }),
      ),
    ).toBe('SEM_PERMISSAO');
  });

  it('deve gerenciar recursos só da própria empresa', async () => {
    expect(await servico.listarRecursos(empresa, 'e1')).toHaveLength(1);
    await servico.criarRecurso(empresa, 'e1', { nome: 'Sala', tipo: 'SALA' });
    const alterado = await servico.alterarRecurso(empresa, 'r1', {
      nome: 'Sala 2',
      tipo: 'SALA',
      ativo: false,
    });
    expect(alterado.ativo).toBe(false);
    expect(await codigo(servico.listarRecursos(empresa, 'e2'))).toBe(
      'SEM_PERMISSAO',
    );
    prisma.recurso.findUnique.mockResolvedValue(null);
    expect(
      await codigo(
        servico.alterarRecurso(empresa, 'r9', { nome: 'X', tipo: 'SALA' }),
      ),
    ).toBe('NAO_ENCONTRADO');
  });

  describe('UC-38 FA2: excluir', () => {
    it('deve apagar o serviço que nunca foi usado', async () => {
      await servico.excluirServico(empresa, 's1');
      expect(prisma.servico.delete).toHaveBeenCalledWith({
        where: { id: 's1' },
      });
    });

    it('deve só tirar do catálogo o serviço com histórico, mantendo os atendimentos antigos', async () => {
      prisma.agendamento.count
        .mockResolvedValueOnce(0) // agendamentos futuros
        .mockResolvedValueOnce(4); // histórico
      await servico.excluirServico(empresa, 's1');
      expect(prisma.servico.delete).not.toHaveBeenCalled();
      expect(prisma.servico.update).toHaveBeenCalledWith({
        where: { id: 's1' },
        data: { ativo: false, excluidoEm: expect.any(Date) as Date },
      });
    });

    it('deve recusar a exclusão com agendamento futuro ou pedido em aberto', async () => {
      prisma.solicitacaoServico.count.mockResolvedValueOnce(1);
      expect(await codigo(servico.excluirServico(empresa, 's1'))).toBe(
        'SERVICO_EM_USO',
      );
      prisma.agendamento.count.mockResolvedValueOnce(2);
      expect(await codigo(servico.excluirRecurso(empresa, 'r1'))).toBe(
        'RECURSO_EM_USO',
      );
    });

    it('deve tirar os horários junto com o recurso e só arquivar o que tem histórico', async () => {
      prisma.recurso.update.mockReturnValue('arquivar-recurso');
      await servico.excluirRecurso(empresa, 'r1');
      expect(prisma.$transaction).toHaveBeenLastCalledWith([
        'apagar-horarios',
        'apagar-recurso',
      ]);
      prisma.agendamento.count
        .mockResolvedValueOnce(0)
        .mockResolvedValueOnce(3);
      await servico.excluirRecurso(empresa, 'r1');
      expect(prisma.$transaction).toHaveBeenLastCalledWith([
        'apagar-horarios',
        'arquivar-recurso',
      ]);
    });

    it('não deve excluir item de outra empresa nem o que já foi excluído', async () => {
      prisma.servico.findUnique.mockResolvedValue({
        ...servicoBanco,
        empresaId: 'e2',
      });
      expect(await codigo(servico.excluirServico(empresa, 's1'))).toBe(
        'SEM_PERMISSAO',
      );
      prisma.recurso.findUnique.mockResolvedValue({
        id: 'r1',
        empresaId: 'e1',
        excluidoEm: new Date(),
      });
      expect(await codigo(servico.excluirRecurso(empresa, 'r1'))).toBe(
        'NAO_ENCONTRADO',
      );
    });
  });
});
