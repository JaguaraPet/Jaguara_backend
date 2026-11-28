import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { PrismaClient } from '../src/generated/prisma/client';
import { criarAppTeste } from './utils/app';
import { criarPrismaTeste, limparBanco } from './utils/banco';
import {
  compartilhar,
  criarEmpresa,
  criarPet,
  criarTutor,
  entrar,
} from './utils/cenario';

/**
 * Tipos de estabelecimento por inteiro (UC-61, UC-62, UC-63, UC-44 FA8): produtos sem
 * marketplace, estadias por diária com vagas, diário e pacotes, e o recebimento no local com prova.
 */
describe('Produtos, estadias e contas (API)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaClient;
  let empresaId: string;
  let tokenEmpresa: string;
  let tokenAna: string;
  let petThor: string;
  let petMel: string;
  let produtoId: string;
  let hospedagem: string;
  let baia: string;

  const http = () => request(app.getHttpServer());
  const como = (token: string, r: request.Test) =>
    r.set('Authorization', `Bearer ${token}`);

  beforeAll(async () => {
    prisma = criarPrismaTeste();
    await limparBanco(prisma);
    app = await criarAppTeste();
    empresaId = await criarEmpresa(
      app,
      prisma,
      'recanto@exemplo.com',
      'Hotel Recanto',
    );
    await prisma.empresaEnterprise.update({
      where: { id: empresaId },
      data: { tipo: 'HOTEL_PET', fazEntrega: false },
    });
    tokenEmpresa = await entrar(app, 'recanto@exemplo.com');
    const ana = await criarTutor(prisma, 'ana.loja@exemplo.com', 'Ana');
    tokenAna = await entrar(app, 'ana.loja@exemplo.com');
    petThor = await criarPet(prisma, ana, 'Thor');
    petMel = await criarPet(prisma, ana, 'Mel');
    for (const pet of [petThor, petMel]) {
      await compartilhar(prisma, pet, empresaId, ['PERFIL_BASICO']);
    }
    // A Ana é cliente da empresa: vê os produtos dela no app.
    await prisma.cliente.create({
      data: {
        empresaId,
        tutorId: ana,
        codigo: 'CLI-0001',
        nome: 'Ana',
        dataVinculo: new Date(),
        ativo: true,
      },
    });
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('CT-62-01: o tutor reserva na loja e o estoque controlado cai; desistir devolve', async () => {
    produtoId = (
      (
        await como(
          tokenEmpresa,
          http().post(`/v1/empresas/${empresaId}/produtos`).send({
            nome: 'Petisco da estadia',
            categoria: 'PETISCO',
            preco: 19.9,
            estoque: 3,
          }),
        ).expect(201)
      ).body as { id: string }
    ).id;
    const lista = await como(tokenAna, http().get('/v1/produtos')).expect(200);
    expect((lista.body as { id: string; empresa: string }[])[0]).toEqual(
      expect.objectContaining({
        id: produtoId,
        empresa: 'Hotel Recanto',
        disponivel: true,
      }),
    );

    const pedido = (
      await como(
        tokenAna,
        http()
          .post('/v1/pedidos')
          .send({
            empresaId,
            itens: [{ produtoId, quantidade: 2 }],
          }),
      ).expect(201)
    ).body as { id: string; total: number; status: string; codigo: string };
    expect(pedido).toEqual(
      expect.objectContaining({ total: 39.8, status: 'RESERVADO' }),
    );
    expect(pedido.codigo).toMatch(/^P-/);
    expect(
      (await prisma.produto.findUniqueOrThrow({ where: { id: produtoId } }))
        .estoque,
    ).toBe(1);

    // Sem estoque para mais 2; e a loja não entrega.
    await como(
      tokenAna,
      http()
        .post('/v1/pedidos')
        .send({ empresaId, itens: [{ produtoId, quantidade: 2 }] }),
    ).expect(409);
    await como(
      tokenAna,
      http()
        .post('/v1/pedidos')
        .send({
          empresaId,
          itens: [{ produtoId, quantidade: 1 }],
          entrega: 'ENTREGA_DA_LOJA',
          enderecoEntrega: 'Rua A, 1',
        }),
    ).expect(422);

    await como(
      tokenAna,
      http().post(`/v1/pedidos/${pedido.id}/cancelamento`),
    ).expect(201);
    expect(
      (await prisma.produto.findUniqueOrThrow({ where: { id: produtoId } }))
        .estoque,
    ).toBe(3);
  });

  it('o estoque tem histórico e entrada, saída e contagem à mão, sem saldo negativo', async () => {
    type Estoque = {
      saldo: number;
      movimentos: {
        tipo: string;
        quantidade: number;
        saldo: number;
        motivo?: string;
        quem?: string;
      }[];
    };
    const historico = (
      await como(
        tokenEmpresa,
        http().get(`/v1/produtos/${produtoId}/estoque`),
      ).expect(200)
    ).body as Estoque;
    // Do mais novo ao mais antigo: o cadastro, a reserva do app e a devolução ao cancelar.
    expect(historico.saldo).toBe(3);
    expect(
      historico.movimentos.map((m) => [m.tipo, m.quantidade, m.saldo]),
    ).toEqual([
      ['DEVOLUCAO', 2, 3],
      ['RESERVA', -2, 1],
      ['CONTAGEM', 3, 3],
    ]);
    const mover = (corpo: object) =>
      como(
        tokenEmpresa,
        http().post(`/v1/produtos/${produtoId}/estoque`).send(corpo),
      );
    const entrada = (
      await mover({
        tipo: 'ENTRADA',
        quantidade: 5,
        motivo: 'Compra do fornecedor',
      }).expect(201)
    ).body as Estoque;
    expect(entrada.saldo).toBe(8);
    expect(entrada.movimentos[0]).toMatchObject({
      tipo: 'ENTRADA',
      quantidade: 5,
      saldo: 8,
      motivo: 'Compra do fornecedor',
    });
    expect(entrada.movimentos[0].quem).toBeTruthy();
    // Saída sem motivo não; maior que o saldo, também não.
    await mover({ tipo: 'SAIDA', quantidade: 1 }).expect(422);
    const demais = await mover({
      tipo: 'SAIDA',
      quantidade: 9,
      motivo: 'Perda',
    }).expect(409);
    expect((demais.body as { codigo: string }).codigo).toBe(
      'PRODUTO_SEM_ESTOQUE',
    );
    expect(
      (
        await mover({
          tipo: 'SAIDA',
          quantidade: 2,
          motivo: 'Produto vencido',
        }).expect(201)
      ).body,
    ).toMatchObject({ saldo: 6 });
    // Contagem: o saldo vira o contado e o histórico guarda a diferença.
    const contagem = (
      await mover({ tipo: 'CONTAGEM', quantidade: 4 }).expect(201)
    ).body as Estoque;
    expect(contagem.movimentos[0]).toMatchObject({
      tipo: 'CONTAGEM',
      quantidade: -2,
      saldo: 4,
    });
    // O tutor não mexe no estoque.
    await como(
      tokenAna,
      http().get(`/v1/produtos/${produtoId}/estoque`),
    ).expect(403);
    // Mínimo: com 4 e mínimo 5, aparece baixo para a loja.
    await como(
      tokenEmpresa,
      http().patch(`/v1/produtos/${produtoId}`).send({
        nome: 'Petisco da estadia',
        categoria: 'PETISCO',
        preco: 19.9,
        estoqueMinimo: 5,
      }),
    ).expect(200);
    const daLoja = (
      await como(
        tokenEmpresa,
        http().get(`/v1/empresas/${empresaId}/produtos`),
      ).expect(200)
    ).body as {
      id: string;
      estoque: number;
      estoqueBaixo?: boolean;
    }[];
    expect(daLoja.find((p) => p.id === produtoId)).toMatchObject({
      estoque: 4,
      estoqueBaixo: true,
    });
    // Devolve ao saldo dos próximos testes.
    await mover({ tipo: 'CONTAGEM', quantidade: 3 }).expect(201);
  });

  it('CT-63-01 e CT-63-02: a venda no balcão é recebida no local só com prova', async () => {
    const venda = (
      await como(
        tokenEmpresa,
        http()
          .post('/v1/pedidos/balcao')
          .send({ itens: [{ produtoId, quantidade: 1 }] }),
      ).expect(201)
    ).body as { id: string; status: string; saldo: number };
    expect(venda).toEqual(
      expect.objectContaining({ status: 'ENTREGUE', saldo: 19.9 }),
    );

    const aReceber = await como(tokenEmpresa, http().get('/v1/contas')).expect(
      200,
    );
    expect(
      (aReceber.body as { id: string; tipo: string }[]).map((c) => c.id),
    ).toContain(venda.id);

    // Sem comprovante e sem justificativa: recusa.
    await como(
      tokenEmpresa,
      http()
        .post('/v1/pagamentos/no-local')
        .send({ pedidoId: venda.id, valor: 19.9, metodo: 'DINHEIRO' }),
    ).expect(422);
    // Acima do que falta: recusa.
    await como(
      tokenEmpresa,
      http().post('/v1/pagamentos/no-local').send({
        pedidoId: venda.id,
        valor: 50,
        metodo: 'DINHEIRO',
        justificativa: 'Pagou em dinheiro no balcão.',
      }),
    ).expect(422);
    await como(
      tokenEmpresa,
      http().post('/v1/pagamentos/no-local').send({
        pedidoId: venda.id,
        valor: 19.9,
        metodo: 'DINHEIRO',
        justificativa: 'Pagou em dinheiro no balcão.',
      }),
    ).expect(201);

    const depois = await como(tokenEmpresa, http().get('/v1/contas')).expect(
      200,
    );
    expect((depois.body as { id: string }[]).map((c) => c.id)).not.toContain(
      venda.id,
    );
    const noLocal = await como(
      tokenEmpresa,
      http().get('/v1/pagamentos?noLocal=true'),
    ).expect(200);
    expect((noLocal.body as object[])[0]).toEqual(
      expect.objectContaining({
        noLocal: true,
        metodo: 'DINHEIRO',
        justificativa: 'Pagou em dinheiro no balcão.',
        registradoPor: 'Hotel Recanto',
        temComprovante: false,
      }),
    );
  });

  it('CT-61-01 e CT-61-02: a hospedagem ocupa a vaga para todas as noites', async () => {
    hospedagem = (
      (
        await como(
          tokenEmpresa,
          http().post(`/v1/empresas/${empresaId}/servicos`).send({
            nome: 'Hospedagem',
            descricao: 'Diária com passeios',
            categoria: 'HOSPEDAGEM',
            preco: 100,
            duracaoMinutos: 30,
          }),
        ).expect(201)
      ).body as { id: string; cobranca: string }
    ).id;
    baia = (
      (
        await como(
          tokenEmpresa,
          http()
            .post(`/v1/empresas/${empresaId}/recursos`)
            .send({ nome: 'Quarto 1', tipo: 'BAIA', capacidade: 1 }),
        ).expect(201)
      ).body as { id: string }
    ).id;
    const inicio = new Date(Date.now() - 3_600_000).toISOString();
    const estadia = (
      await como(
        tokenEmpresa,
        http().post('/v1/agendamentos').send({
          servicoId: hospedagem,
          petId: petThor,
          dataHoraInicio: inicio,
          diarias: 3,
        }),
      ).expect(201)
    ).body as {
      id: string;
      estadia: boolean;
      precoContratado: number;
      diarias: number;
      recursoId: string;
    };
    expect(estadia).toEqual(
      expect.objectContaining({
        estadia: true,
        precoContratado: 300,
        diarias: 3,
        recursoId: baia,
      }),
    );

    // Outro pet no mesmo período: sem vaga.
    const semVaga = await como(
      tokenEmpresa,
      http().post('/v1/agendamentos').send({
        servicoId: hospedagem,
        petId: petMel,
        dataHoraInicio: inicio,
        diarias: 1,
      }),
    ).expect(409);
    expect((semVaga.body as { codigo: string }).codigo).toBe(
      'ESTADIA_SEM_VAGA',
    );

    // Entrada, diário que o tutor vê e saída que lança a conta.
    await como(
      tokenEmpresa,
      http().post(`/v1/agendamentos/${estadia.id}/entrada`),
    ).expect(204);
    await como(
      tokenEmpresa,
      http()
        .post(`/v1/agendamentos/${estadia.id}/diario`)
        .send({ texto: 'Thor almoçou tudo.' }),
    ).expect(201);
    const diario = await como(
      tokenAna,
      http().get(`/v1/agendamentos/${estadia.id}/diario`),
    ).expect(200);
    expect((diario.body as { texto: string }[])[0].texto).toBe(
      'Thor almoçou tudo.',
    );
    await como(
      tokenEmpresa,
      http().post(`/v1/agendamentos/${estadia.id}/saida`),
    ).expect(204);
    const fechada = await prisma.agendamento.findUniqueOrThrow({
      where: { id: estadia.id },
      include: { atendimento: { include: { itemAtendimento: true } } },
    });
    expect(fechada.status).toBe('REALIZADO');
    expect(
      fechada.atendimento?.itemAtendimento[0].valorUnitario.toNumber(),
    ).toBe(300);

    // A conta da estadia aparece para o tutor pagar depois.
    const contas = await como(tokenAna, http().get('/v1/contas')).expect(200);
    expect(
      (contas.body as { id: string; saldo: number }[]).find(
        (c) => c.id === estadia.id,
      )?.saldo,
    ).toBe(300);
  });

  it('CT-61-03: a estadia sai pelo pacote e a diária volta se for cancelada', async () => {
    const pacote = (
      await como(
        tokenEmpresa,
        http().post('/v1/pacotes').send({
          petId: petMel,
          servicoId: hospedagem,
          diarias: 10,
          valor: 900,
        }),
      ).expect(201)
    ).body as {
      id: string;
      diariasRestantes: number;
      situacaoPagamento: string;
    };
    expect(pacote).toEqual(
      expect.objectContaining({
        diariasRestantes: 10,
        situacaoPagamento: 'A_PAGAR',
      }),
    );

    const daqui10 = new Date(Date.now() + 10 * 86_400_000).toISOString();
    const estadia = (
      await como(
        tokenEmpresa,
        http().post('/v1/agendamentos').send({
          servicoId: hospedagem,
          petId: petMel,
          dataHoraInicio: daqui10,
          diarias: 2,
        }),
      ).expect(201)
    ).body as { id: string; precoContratado: number; pacoteId: string };
    expect(estadia).toEqual(
      expect.objectContaining({ precoContratado: 0, pacoteId: pacote.id }),
    );
    expect(
      (
        await prisma.pacoteDiarias.findUniqueOrThrow({
          where: { id: pacote.id },
        })
      ).diariasUsadas,
    ).toBe(2);

    await como(
      tokenEmpresa,
      http().post(`/v1/agendamentos/${estadia.id}/cancelamento`).send({}),
    ).expect(204);
    expect(
      (
        await prisma.pacoteDiarias.findUniqueOrThrow({
          where: { id: pacote.id },
        })
      ).diariasUsadas,
    ).toBe(0);

    // O tutor vê o pacote a pagar.
    const pacotes = await como(tokenAna, http().get('/v1/pacotes')).expect(200);
    expect((pacotes.body as { id: string }[]).map((p) => p.id)).toContain(
      pacote.id,
    );
  });

  it('UC-44 FA9: a empresa que pede pagamento antecipado marca a agenda', async () => {
    await como(
      tokenEmpresa,
      http()
        .patch(`/v1/empresas/${empresaId}/perfil-publico`)
        .send({ pagamentoAntecipado: true }),
    ).expect(200);
    const segunda = new Date();
    segunda.setUTCDate(segunda.getUTCDate() - ((segunda.getUTCDay() + 6) % 7));
    const agenda = await como(
      tokenEmpresa,
      http().get(
        `/v1/empresas/${empresaId}/agenda?semana=${segunda.toISOString().slice(0, 10)}`,
      ),
    ).expect(200);
    expect(
      (agenda.body as { pagamentoAntecipado: boolean }).pagamentoAntecipado,
    ).toBe(true);
  });
});
