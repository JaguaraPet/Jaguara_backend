import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import type { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import type { PoliticaAcessoPet } from '../../pet/aplicacao/politica-acesso-pet';
import { PedidosService } from './pedidos.service';
import { ProdutosService } from './produtos.service';

const decimal = (v: number) => ({ toNumber: () => v });

const tutor: UsuarioAutenticado = {
  sub: 't1',
  sid: 's',
  tipo: 'TUTOR',
  perfil: 'Tutor',
  empresaId: null,
  permissoes: [],
};

const produto = (id: string, extra: object = {}) => ({
  id,
  empresaId: 'e1',
  nome: id === 'racao' ? 'Ração 3 kg' : 'Bifinho',
  descricao: null,
  categoria: 'ALIMENTACAO',
  preco: decimal(id === 'racao' ? 129.9 : 24.9),
  estoque: 5,
  ativo: true,
  excluidoEm: null,
  fotoUrl: null,
  ...extra,
});

function montar(opcoes: { fazEntrega?: boolean; produtos?: object[] } = {}) {
  const criado = { id: 'pd1' };
  const tx = {
    produto: {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findUnique: jest
        .fn()
        .mockResolvedValue({ estoque: 5, nome: 'Ração 3 kg' }),
      findUniqueOrThrow: jest.fn().mockResolvedValue({ estoque: 4 }),
    },
    pedido: {
      create: jest.fn().mockResolvedValue(criado),
      update: jest.fn().mockResolvedValue({}),
    },
    movimentoEstoque: { create: jest.fn().mockResolvedValue({}) },
  };
  const prisma = {
    empresaEnterprise: {
      findUnique: jest.fn().mockResolvedValue({
        fazEntrega: opcoes.fazEntrega ?? false,
        verificacao: 'VERIFICADA',
      }),
    },
    cliente: { findFirst: jest.fn().mockResolvedValue({ id: 'c1' }) },
    produto: {
      findMany: jest
        .fn()
        .mockResolvedValue(
          opcoes.produtos ?? [produto('racao'), produto('bifinho')],
        ),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    pedido: {
      findUniqueOrThrow: jest.fn().mockResolvedValue({
        id: 'pd1',
        codigo: 'P-ABC234',
        status: 'RESERVADO',
        entrega: 'RETIRADA',
        enderecoEntrega: null,
        observacao: null,
        total: decimal(284.7),
        criadoEm: new Date('2026-11-25T12:00:00Z'),
        empresaId: 'e1',
        empresa: { nomeFantasia: 'Patas Felizes' },
        cliente: { nome: 'Marina' },
        tutor: { nome: 'Marina' },
        pet: null,
        itens: [
          {
            produtoId: 'racao',
            quantidade: 2,
            valorUnitario: decimal(129.9),
            produto: produto('racao'),
          },
          {
            produtoId: 'bifinho',
            quantidade: 1,
            valorUnitario: decimal(24.9),
            produto: produto('bifinho'),
          },
        ],
      }),
    },
    notificacao: { create: jest.fn().mockResolvedValue({}) },
    $transaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  const servico = new PedidosService(
    prisma as unknown as PrismaService,
    new ProdutosService(prisma as unknown as PrismaService),
    {
      nivel: jest.fn().mockResolvedValue('RESPONSAVEL_PRINCIPAL'),
    } as unknown as PoliticaAcessoPet,
  );
  return { servico, prisma, tx };
}

const codigo = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e: { codigo?: string }) => e.codigo ?? 'erro',
  );

describe('PedidosService (reserva sem marketplace)', () => {
  it('deve reservar na loja, somar o total, tirar do estoque e avisar a loja', async () => {
    const { servico, tx, prisma } = montar();
    const pedido = await servico.reservar(tutor, {
      empresaId: 'e1',
      itens: [
        { produtoId: 'racao', quantidade: 2 },
        { produtoId: 'bifinho', quantidade: 1 },
      ],
    });
    expect(pedido.codigo).toBe('P-ABC234');
    const dados = (
      tx.pedido.create.mock.calls[0] as [
        { data: { total: number; codigo: string; entrega: string } },
      ]
    )[0].data;
    expect(dados.total).toBe(284.7);
    expect(dados.entrega).toBe('RETIRADA');
    expect(dados.codigo).toMatch(/^P-[A-Z2-9]{6}$/);
    expect(tx.produto.updateMany).toHaveBeenCalledTimes(2);
    // Cada produto sai do estoque com a reserva registrada no histórico.
    expect(tx.movimentoEstoque.create).toHaveBeenCalledWith(
      expect.objectContaining({
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        data: expect.objectContaining({
          tipo: 'RESERVA',
          saldo: 4,
          pedidoId: 'pd1',
        }),
      }),
    );
    expect(prisma.notificacao.create).toHaveBeenCalledWith(
      expect.objectContaining({
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        data: expect.objectContaining({
          destinatarioId: 'e1',
          origemTipo: 'PEDIDO',
        }),
      }),
    );
  });

  it('deve recusar produto de outra loja, estoque curto e entrega quando a loja não entrega', async () => {
    expect(
      await codigo(
        montar({
          produtos: [produto('racao', { empresaId: 'e2' })],
        }).servico.reservar(tutor, {
          empresaId: 'e1',
          itens: [{ produtoId: 'racao', quantidade: 1 }],
        }),
      ),
    ).toBe('DADOS_INVALIDOS');
    expect(
      await codigo(
        montar().servico.reservar(tutor, {
          empresaId: 'e1',
          itens: [{ produtoId: 'racao', quantidade: 9 }],
        }),
      ),
    ).toBe('PRODUTO_SEM_ESTOQUE');
    expect(
      await codigo(
        montar({ fazEntrega: false }).servico.reservar(tutor, {
          empresaId: 'e1',
          itens: [{ produtoId: 'racao', quantidade: 1 }],
          entrega: 'ENTREGA_DA_LOJA',
          enderecoEntrega: 'Rua A, 1',
        }),
      ),
    ).toBe('DADOS_INVALIDOS');
  });
});

describe('PedidosService (balcão, lista e mudança de status)', () => {
  const loja: UsuarioAutenticado = {
    sub: 'e1',
    sid: 's',
    tipo: 'EMPRESA',
    perfil: 'Proprietário',
    empresaId: 'e1',
    permissoes: [],
  };

  function comStatus(status: string, tutorId: string | null = 't1') {
    const m = montar();
    const base =
      m.prisma.pedido.findUniqueOrThrow.getMockImplementation() as () => Promise<
        Record<string, unknown>
      >;
    const prisma = m.prisma as typeof m.prisma & Record<string, unknown>;
    Object.assign(prisma.pedido, {
      findUnique: jest.fn(async () => ({ ...(await base()), status, tutorId })),
      findMany: jest.fn(async () => [await base()]),
      update: jest.fn().mockResolvedValue({}),
    });
    prisma.pagamento = { count: jest.fn().mockResolvedValue(0) };
    Object.assign(prisma.cliente, {
      findUnique: jest
        .fn()
        .mockResolvedValue({ empresaId: 'e1', tutorId: 't1' }),
    });
    m.prisma.$transaction.mockImplementation((x: unknown) =>
      Array.isArray(x)
        ? Promise.all(x)
        : (x as (t: typeof m.tx) => unknown)(m.tx),
    );
    return m;
  }

  it('deve vender no balcão já entregue, para cliente da loja', async () => {
    const { servico, tx } = comStatus('ENTREGUE');
    await servico.venderNoBalcao(loja, {
      itens: [{ produtoId: 'racao', quantidade: 1 }],
      clienteId: 'c1',
    });
    expect(tx.pedido.create).toHaveBeenCalledWith(
      expect.objectContaining({
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        data: expect.objectContaining({ status: 'ENTREGUE', tutorId: 't1' }),
      }),
    );
    expect(
      await codigo(
        servico.venderNoBalcao({ ...loja, empresaId: null }, { itens: [] }),
      ),
    ).toBe('SEM_PERMISSAO');
  });

  it('deve listar os pedidos do tutor e os da loja', async () => {
    const { servico, prisma } = comStatus('RESERVADO');
    expect(await servico.listar(tutor)).toHaveLength(1);
    await servico.listar(loja, { status: 'RESERVADO' });
    expect(
      (prisma.pedido as unknown as { findMany: jest.Mock }).findMany,
    ).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { empresaId: 'e1', status: 'RESERVADO' },
      }),
    );
  });

  it('deve separar e avisar o tutor, e recusar mudança fora da ordem', async () => {
    const { servico, prisma, tx } = comStatus('RESERVADO');
    await servico.mudarStatus(loja, 'pd1', 'SEPARADO');
    expect(prisma.notificacao.create).toHaveBeenCalledWith(
      expect.objectContaining({
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        data: expect.objectContaining({ destinatarioId: 't1', canal: 'PUSH' }),
      }),
    );
    await servico.mudarStatus(loja, 'pd1', 'CANCELADO', ' sem estoque ');
    // Cancelou: o estoque volta, com a devolução no histórico.
    expect(tx.produto.updateMany).toHaveBeenCalled();
    expect(tx.movimentoEstoque.create).toHaveBeenCalledWith(
      expect.objectContaining({
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        data: expect.objectContaining({ tipo: 'DEVOLUCAO', pedidoId: 'pd1' }),
      }),
    );
    const entregue = comStatus('ENTREGUE');
    expect(
      await codigo(entregue.servico.mudarStatus(loja, 'pd1', 'CANCELADO')),
    ).toBe('PEDIDO_STATUS_INVALIDO');
  });

  it('deve deixar o tutor cancelar só o pedido reservado e ainda não pago', async () => {
    const reservado = comStatus('RESERVADO');
    expect(
      await codigo(reservado.servico.cancelarPeloTutor(tutor, 'pd1')),
    ).toBe('ok');
    const pago = comStatus('RESERVADO');
    (
      pago.prisma as unknown as { pagamento: { count: jest.Mock } }
    ).pagamento.count.mockResolvedValue(1);
    expect(await codigo(pago.servico.cancelarPeloTutor(tutor, 'pd1'))).toBe(
      'PEDIDO_PAGO',
    );
    const separado = comStatus('SEPARADO');
    expect(await codigo(separado.servico.cancelarPeloTutor(tutor, 'pd1'))).toBe(
      'PEDIDO_STATUS_INVALIDO',
    );
    const deOutro = comStatus('RESERVADO', 'outro');
    expect(await codigo(deOutro.servico.cancelarPeloTutor(tutor, 'pd1'))).toBe(
      'NAO_ENCONTRADO',
    );
  });
});
