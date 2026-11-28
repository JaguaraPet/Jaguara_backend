/* eslint-disable @typescript-eslint/no-unsafe-assignment -- expect.objectContaining e expect.any devolvem any */
import type { Armazenamento } from '../../../compartilhado/arquivos/armazenamento';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import type { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import { ProdutosService } from './produtos.service';

const decimal = (v: number) => ({ toNumber: () => v });

const dono: UsuarioAutenticado = {
  sub: 'e1',
  sid: 's',
  tipo: 'EMPRESA',
  perfil: 'Proprietário',
  empresaId: 'e1',
  permissoes: ['catalogo:editar', 'financeiro:configurar'],
};
const atendente: UsuarioAutenticado = {
  ...dono,
  sub: 'f1',
  tipo: 'FUNCIONARIO',
  perfil: 'Atendente',
  permissoes: ['catalogo:editar'],
};
const tutor: UsuarioAutenticado = {
  sub: 't1',
  sid: 's',
  tipo: 'TUTOR',
  perfil: 'Tutor',
  empresaId: null,
  permissoes: [],
};

const produto = {
  id: 'pr1',
  empresaId: 'e1',
  nome: 'Ração 10 kg',
  descricao: null,
  categoria: 'ALIMENTACAO' as const,
  preco: decimal(150),
  estoque: 0,
  ativo: true,
  fotoUrl: 'empresas/e1/produtos/pr1.jpg',
  excluidoEm: null,
  empresa: { nomeFantasia: 'Patas' },
};

function montar(comArmazenamento = true) {
  const prisma = {
    produto: {
      findMany: jest.fn().mockResolvedValue([produto]),
      findUnique: jest.fn().mockResolvedValue(produto),
      create: jest.fn().mockResolvedValue(produto),
      update: jest.fn().mockResolvedValue(produto),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: jest.fn().mockResolvedValue(produto),
    },
    movimentoEstoque: {
      create: jest.fn().mockResolvedValue({}),
      findMany: jest.fn().mockResolvedValue([]),
    },
    // Transação com função: roda com o próprio cliente, como o Prisma.
    $transaction: jest.fn(),
    cliente: {
      findMany: jest
        .fn()
        .mockResolvedValue([
          { empresaId: 'e1' },
          { empresaId: 'e1' },
          { empresaId: 'e2' },
        ]),
    },
    itemPedido: { count: jest.fn().mockResolvedValue(0) },
  };
  prisma.$transaction.mockImplementation((fn: (tx: typeof prisma) => unknown) =>
    fn(prisma),
  );
  const armazenamento = {
    urlEnvio: jest.fn().mockReturnValue('https://s3/envio'),
    urlLeitura: jest.fn().mockReturnValue('https://s3/foto'),
  };
  const servico = new ProdutosService(
    prisma as unknown as PrismaService,
    comArmazenamento ? (armazenamento as unknown as Armazenamento) : undefined,
  );
  return { prisma, armazenamento, servico };
}

const entrada = {
  nome: ' Ração 10 kg ',
  categoria: 'ALIMENTACAO' as const,
  preco: 150,
  estoque: 5,
};

describe('ProdutosService (loja da empresa)', () => {
  it('deve mostrar esgotado e a foto, e ao tutor só produtos ativos de empresas verificadas', async () => {
    const { servico, prisma } = montar();
    const [p] = await servico.listarDaEmpresa(dono, 'e1');
    expect(p).toMatchObject({
      preco: 150,
      disponivel: false,
      fotoUrl: 'https://s3/foto',
      empresa: 'Patas',
    });
    await servico.listarDaEmpresa(tutor, 'e1');
    expect(prisma.produto.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          ativo: true,
          empresa: { verificacao: 'VERIFICADA' },
        }),
      }),
    );
  });

  it('deve buscar nas lojas em que o tutor é cliente, por nome e categoria', async () => {
    const { servico, prisma } = montar(false);
    const [p] = await servico.listarParaTutor(tutor, {
      busca: ' ração ',
      categoria: 'ALIMENTACAO',
    });
    expect(p.fotoUrl).toBeUndefined();
    expect(prisma.produto.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          empresaId: { in: ['e1', 'e2'] },
          categoria: 'ALIMENTACAO',
          OR: expect.any(Array),
        }),
      }),
    );
    await servico.listarParaTutor(tutor, { empresaId: 'e9' });
    expect(prisma.produto.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ empresaId: { in: ['e9'] } }),
      }),
    );
  });

  it('deve criar e alterar, e só quem configura preços muda o preço', async () => {
    const { servico, prisma } = montar();
    await servico.criar(dono, 'e1', entrada);
    expect(prisma.produto.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          nome: 'Ração 10 kg',
          estoque: 5,
          ativo: true,
        }),
      }),
    );
    // Mesmo preço: o atendente pode corrigir o resto.
    await servico.alterar(atendente, 'pr1', {
      ...entrada,
      descricao: ' nova ',
    });
    await expect(
      servico.alterar(atendente, 'pr1', { ...entrada, preco: 99 }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(servico.criar(atendente, 'e1', entrada)).rejects.toMatchObject(
      { status: 403 },
    );
  });

  it('deve recusar nome vazio, preço inválido, estoque negativo e produto de outra empresa', async () => {
    const { servico, prisma } = montar();
    await expect(
      servico.criar(dono, 'e1', { ...entrada, nome: ' ' }),
    ).rejects.toMatchObject({ status: 422 });
    await expect(
      servico.criar(dono, 'e1', { ...entrada, preco: -1 }),
    ).rejects.toMatchObject({ status: 422 });
    await expect(
      servico.criar(dono, 'e1', { ...entrada, estoque: -2 }),
    ).rejects.toMatchObject({ status: 422 });
    await expect(servico.criar(dono, 'e2', entrada)).rejects.toMatchObject({
      status: 403,
    });
    prisma.produto.findUnique.mockResolvedValueOnce({
      ...produto,
      excluidoEm: new Date(),
    });
    await expect(servico.alterar(dono, 'pr1', entrada)).rejects.toMatchObject({
      status: 404,
    });
  });

  it('deve abrir o histórico com o estoque inicial e mostrar o estoque baixo só à empresa', async () => {
    const { servico, prisma } = montar();
    prisma.produto.create.mockResolvedValueOnce({ ...produto, estoque: 5 });
    await servico.criar(dono, 'e1', { ...entrada, estoqueMinimo: 6 });
    expect(prisma.movimentoEstoque.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        tipo: 'CONTAGEM',
        quantidade: 5,
        saldo: 5,
        usuarioId: 'e1',
      }),
    });
    prisma.produto.findMany.mockResolvedValue([
      { ...produto, estoque: 3, estoqueMinimo: 4 },
    ]);
    const [daLoja] = await servico.listarDaEmpresa(dono, 'e1');
    expect(daLoja).toMatchObject({ estoqueMinimo: 4, estoqueBaixo: true });
    const [doTutor] = await servico.listarDaEmpresa(tutor, 'e1');
    expect(doTutor.estoqueMinimo).toBeUndefined();
    expect(doTutor.estoqueBaixo).toBeUndefined();
  });

  it('deve registrar entrada, saída com motivo e contagem, sem deixar o saldo negativo', async () => {
    const { servico, prisma } = montar();
    prisma.produto.findUnique.mockResolvedValue({ ...produto, estoque: 4 });
    prisma.produto.findUniqueOrThrow.mockResolvedValue({ estoque: 10 });
    await servico.movimentar(dono, 'pr1', { tipo: 'ENTRADA', quantidade: 6 });
    expect(prisma.produto.updateMany).toHaveBeenLastCalledWith({
      where: { id: 'pr1', estoque: { not: null } },
      data: { estoque: { increment: 6 } },
    });
    expect(prisma.movimentoEstoque.create).toHaveBeenLastCalledWith({
      data: expect.objectContaining({
        tipo: 'ENTRADA',
        quantidade: 6,
        saldo: 10,
        motivo: 'Entrada de mercadoria',
      }),
    });
    // Saída sem motivo não passa; com motivo, sai com o sinal negativo.
    await expect(
      servico.movimentar(dono, 'pr1', { tipo: 'SAIDA', quantidade: 1 }),
    ).rejects.toMatchObject({ status: 422 });
    await servico.movimentar(dono, 'pr1', {
      tipo: 'SAIDA',
      quantidade: 2,
      motivo: 'Produto vencido',
    });
    expect(prisma.produto.updateMany).toHaveBeenLastCalledWith({
      where: { id: 'pr1', estoque: { gte: 2 } },
      data: { estoque: { increment: -2 } },
    });
    // Mais do que há: recusa sem mexer no saldo.
    prisma.produto.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(
      servico.movimentar(dono, 'pr1', {
        tipo: 'SAIDA',
        quantidade: 50,
        motivo: 'Perda',
      }),
    ).rejects.toMatchObject({ codigo: 'PRODUTO_SEM_ESTOQUE' });
    // Contagem: o saldo vira o contado e o histórico guarda a diferença.
    prisma.produto.findUniqueOrThrow.mockResolvedValue({ estoque: 7 });
    await servico.movimentar(dono, 'pr1', { tipo: 'CONTAGEM', quantidade: 7 });
    expect(prisma.movimentoEstoque.create).toHaveBeenLastCalledWith({
      data: expect.objectContaining({
        tipo: 'CONTAGEM',
        quantidade: 3,
        saldo: 7,
      }),
    });
    // Sem controle de estoque, não há o que movimentar.
    prisma.produto.findUnique.mockResolvedValue({ ...produto, estoque: null });
    await expect(
      servico.movimentar(dono, 'pr1', { tipo: 'ENTRADA', quantidade: 1 }),
    ).rejects.toMatchObject({ status: 422 });
  });

  it('deve excluir só sem pedido em aberto', async () => {
    const { servico, prisma } = montar();
    prisma.itemPedido.count.mockResolvedValueOnce(1);
    await expect(servico.excluir(dono, 'pr1')).rejects.toMatchObject({
      status: 409,
      codigo: 'PRODUTO_EM_PEDIDO',
    });
    await servico.excluir(dono, 'pr1');
    expect(prisma.produto.update).toHaveBeenCalledWith({
      where: { id: 'pr1' },
      data: { excluidoEm: expect.any(Date), ativo: false },
    });
  });

  it('deve dar o endereço para enviar a foto e recusar arquivo que não é foto', async () => {
    const { servico } = montar();
    expect(
      await servico.enviarFoto(dono, 'pr1', {
        nomeArquivo: 'racao.JPG',
        tamanhoBytes: 1000,
      }),
    ).toEqual({
      urlEnvio: 'https://s3/envio',
    });
    await expect(
      servico.enviarFoto(dono, 'pr1', {
        nomeArquivo: 'racao.pdf',
        tamanhoBytes: 1000,
      }),
    ).rejects.toMatchObject({ status: 422 });
    await expect(
      montar(false).servico.enviarFoto(dono, 'pr1', {
        nomeArquivo: 'a.jpg',
        tamanhoBytes: 10,
      }),
    ).rejects.toMatchObject({ status: 422 });
  });
});
