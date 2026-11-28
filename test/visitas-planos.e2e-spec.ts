import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { PrismaClient } from '../src/generated/prisma/client';
import { criarAppTeste } from './utils/app';
import { criarPrismaTeste, limparBanco } from './utils/banco';
import {
  compartilhar,
  criarAdministrador,
  criarEmpresa,
  criarPet,
  criarProfissional,
  criarTutor,
  entrar,
} from './utils/cenario';

const DIAS = [
  'SEGUNDA',
  'TERCA',
  'QUARTA',
  'QUINTA',
  'SEXTA',
  'SABADO',
  'DOMINGO',
] as const;

/** Um dia útil daqui a uma semana, às 10h de Brasília. */
function diaQueVem(hora = 13): Date {
  const d = new Date(Date.now() + 7 * 86_400_000);
  d.setUTCHours(hora, 0, 0, 0);
  return d;
}

/**
 * Vários serviços na mesma visita, recursos exigidos ao mesmo tempo (UC-39 e UC-40), planos
 * mensais das empresas para os clientes (UC-64), renovação automática do PANTERA (UC-43 FA1) e
 * a receita do Jaguara na administração (UC-65). Sem Mercado Pago no teste: gateway simulado.
 */
describe('Visitas, recursos extras, planos e receita (API)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaClient;
  let empresaId: string;
  let tokenEmpresa: string;
  let tokenAna: string;
  let tokenAdmin: string;
  let petThor: string;
  let banho: string;
  let tosa: string;
  let cirurgia: string;
  let sala: string;
  let aparelho: string;
  let profissional: string;

  const http = () => request(app.getHttpServer());
  const como = (token: string, r: request.Test) =>
    r.set('Authorization', `Bearer ${token}`);

  beforeAll(async () => {
    prisma = criarPrismaTeste();
    await limparBanco(prisma);
    app = await criarAppTeste();
    empresaId = await criarEmpresa(app, prisma, 'patas@exemplo.com', 'Patas');
    tokenEmpresa = await entrar(app, 'patas@exemplo.com');
    const ana = await criarTutor(prisma, 'ana.visita@exemplo.com', 'Ana');
    tokenAna = await entrar(app, 'ana.visita@exemplo.com');
    petThor = await criarPet(prisma, ana, 'Thor');
    await compartilhar(prisma, petThor, empresaId, ['PERFIL_BASICO']);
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
    profissional = await criarProfissional(
      prisma,
      empresaId,
      'tosador@exemplo.com',
    );
    // Expediente o dia todo, todos os dias, para os horários do tutor.
    await prisma.horarioAtuacao.createMany({
      data: DIAS.map((diaSemana) => ({
        diaSemana,
        horaInicio: new Date('1970-01-01T08:00:00Z'),
        horaFim: new Date('1970-01-01T20:00:00Z'),
        funcionarioId: profissional,
      })),
    });
    await criarAdministrador(prisma, 'admin.receita@exemplo.com');
    tokenAdmin = await entrar(app, 'admin.receita@exemplo.com');

    const recurso = async (nome: string, tipo: string) =>
      (
        (
          await como(
            tokenEmpresa,
            http()
              .post(`/v1/empresas/${empresaId}/recursos`)
              .send({ nome, tipo }),
          ).expect(201)
        ).body as { id: string }
      ).id;
    sala = await recurso('Centro cirúrgico', 'SALA');
    aparelho = await recurso('Aparelho de anestesia', 'EQUIPAMENTO');
    const servico = async (dados: object) =>
      (
        await como(
          tokenEmpresa,
          http().post(`/v1/empresas/${empresaId}/servicos`).send(dados),
        ).expect(201)
      ).body as { id: string; recursosExigidos: string[] };
    banho = (
      await servico({
        nome: 'Banho',
        descricao: 'Banho',
        categoria: 'BANHO_TOSA',
        preco: 60,
        duracaoMinutos: 60,
      })
    ).id;
    tosa = (
      await servico({
        nome: 'Tosa',
        descricao: 'Tosa',
        categoria: 'BANHO_TOSA',
        preco: 50,
        duracaoMinutos: 30,
      })
    ).id;
    const cir = await servico({
      nome: 'Castração',
      descricao: 'Cirurgia',
      categoria: 'CIRURGIA',
      preco: 600,
      duracaoMinutos: 90,
      recursosExigidos: [aparelho],
    });
    cirurgia = cir.id;
    expect(cir.recursosExigidos).toEqual([aparelho]);
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('CT-39-03: a empresa marca banho e tosa na mesma visita, um depois do outro', async () => {
    const inicio = diaQueVem(13);
    const criado = (
      await como(
        tokenEmpresa,
        http()
          .post('/v1/agendamentos')
          .send({
            servicoId: banho,
            petId: petThor,
            dataHoraInicio: inicio.toISOString(),
            profissionalId: profissional,
            adicionais: [{ servicoId: tosa, profissionalId: profissional }],
          }),
      ).expect(201)
    ).body as { id: string; visitaId: string };
    expect(criado.visitaId).toBeTruthy();
    const visita = await prisma.agendamento.findMany({
      where: { visitaId: criado.visitaId },
      orderBy: { dataHoraInicio: 'asc' },
    });
    expect(visita.map((a) => a.servicoId)).toEqual([banho, tosa]);
    expect(visita[1].dataHoraInicio.getTime()).toBe(
      inicio.getTime() + 60 * 60_000,
    );
    const detalhe = await como(
      tokenEmpresa,
      http().get(`/v1/agendamentos/${criado.id}`),
    ).expect(200);
    expect(
      (detalhe.body as { visita: { servico: string }[] }).visita.map(
        (v) => v.servico,
      ),
    ).toEqual(['Banho', 'Tosa']);
  });

  it('CT-39-04: o serviço que exige o aparelho não marca com o aparelho ocupado', async () => {
    const inicio = diaQueVem(16);
    const primeiro = (
      await como(
        tokenEmpresa,
        http().post('/v1/agendamentos').send({
          servicoId: cirurgia,
          petId: petThor,
          dataHoraInicio: inicio.toISOString(),
          recursoId: sala,
        }),
      ).expect(201)
    ).body as { id: string };
    expect(
      await prisma.agendamentoRecurso.count({
        where: { agendamentoId: primeiro.id, recursoId: aparelho },
      }),
    ).toBe(1);
    const mel = await criarPet(
      prisma,
      (
        await prisma.responsavelPet.findFirstOrThrow({
          where: { petId: petThor },
        })
      ).tutorId,
      'Mel',
    );
    await compartilhar(prisma, mel, empresaId, ['PERFIL_BASICO']);
    const outro = await como(
      tokenEmpresa,
      http()
        .post('/v1/agendamentos')
        .send({
          servicoId: cirurgia,
          petId: mel,
          dataHoraInicio: new Date(
            inicio.getTime() + 30 * 60_000,
          ).toISOString(),
        }),
    ).expect(409);
    expect((outro.body as { title: string }).title).toContain(
      'Aparelho de anestesia',
    );
    // Cancelar libera o aparelho.
    await como(
      tokenEmpresa,
      http().post(`/v1/agendamentos/${primeiro.id}/cancelamento`).send({}),
    ).expect(204);
    expect(
      await prisma.agendamentoRecurso.count({
        where: { agendamentoId: primeiro.id },
      }),
    ).toBe(0);
  });

  it('CT-40-03: o tutor pede banho com tosa e o horário considera a visita inteira', async () => {
    const dia = diaQueVem(12).toISOString().slice(0, 10);
    const horarios = await como(
      tokenAna,
      http()
        .get(`/v1/servicos/${banho}/horarios-disponiveis`)
        .query({ data: dia, adicionais: tosa }),
    ).expect(200);
    const livres = horarios.body as string[];
    expect(livres.length).toBeGreaterThan(0);
    const pedido = (
      await como(
        tokenAna,
        http()
          .post('/v1/solicitacoes')
          .send({
            servicoId: banho,
            petId: petThor,
            dataHoraDesejada: livres[livres.length - 1],
            adicionais: [tosa],
          }),
      ).expect(201)
    ).body as { id: string; adicionais: { nome: string }[] };
    expect(pedido.adicionais.map((a) => a.nome)).toEqual(['Tosa']);
    const aceito = await como(
      tokenEmpresa,
      http()
        .post(`/v1/solicitacoes/${pedido.id}/aceite`)
        .send({
          profissionalId: profissional,
          adicionais: [{ profissionalId: profissional }],
        }),
    ).expect(200);
    const visitaId = (aceito.body as { visitaId: string }).visitaId;
    expect(await prisma.agendamento.count({ where: { visitaId } })).toBe(2);
  });

  it('CT-64-01: o plano mensal cobre os banhos do mês e a mensalidade sai em "A pagar"', async () => {
    const plano = (
      await como(
        tokenEmpresa,
        http()
          .post(`/v1/empresas/${empresaId}/planos`)
          .send({
            nome: 'Banho semanal',
            valorMensal: 200,
            itens: [{ servicoId: banho, quantidadeMes: 1 }],
          }),
      ).expect(201)
    ).body as { id: string; cobrancaAutomatica: boolean };
    expect(plano.cobrancaAutomatica).toBe(true);

    // A empresa assina para o pet: sem cartão, a mensalidade fica em aberto.
    const assinatura = (
      await como(
        tokenEmpresa,
        http()
          .post('/v1/planos-assinados')
          .send({ planoId: plano.id, petId: petThor }),
      ).expect(201)
    ).body as { id: string; status: string };
    expect(assinatura.status).toBe('PENDENTE');
    const contas = await como(tokenAna, http().get('/v1/contas')).expect(200);
    expect(
      (contas.body as { tipo: string; id: string }[]).some(
        (c) => c.tipo === 'PLANO' && c.id === assinatura.id,
      ),
    ).toBe(true);
    await como(
      tokenEmpresa,
      http().post('/v1/pagamentos/no-local').send({
        assinaturaClienteId: assinatura.id,
        valor: 200,
        metodo: 'PIX',
        justificativa: 'Pagou a mensalidade no Pix da loja.',
      }),
    ).expect(201);
    const ativa = await prisma.assinaturaCliente.findUniqueOrThrow({
      where: { id: assinatura.id },
    });
    expect(ativa.status).toBe('ATIVA');

    // O primeiro banho do mês sai pelo plano; o segundo, pelo preço.
    const marcar = async (hora: number, dias: number) =>
      (
        await como(
          tokenEmpresa,
          http()
            .post('/v1/agendamentos')
            .send({
              servicoId: banho,
              petId: petThor,
              dataHoraInicio: new Date(
                Date.now() + dias * 86_400_000 + hora * 3_600_000,
              ).toISOString(),
            }),
        ).expect(201)
      ).body as { precoContratado: number; assinaturaClienteId?: string };
    const coberto = await marcar(1, 2);
    expect(coberto).toEqual(
      expect.objectContaining({
        precoContratado: 0,
        assinaturaClienteId: assinatura.id,
      }),
    );
    const pago = await marcar(2, 3);
    expect(pago.precoContratado).toBe(60);

    const doTutor = await como(
      tokenAna,
      http().get('/v1/planos-assinados'),
    ).expect(200);
    expect(
      (doTutor.body as { usos: { usados: number; total: number }[] }[])[0]
        .usos[0],
    ).toEqual(expect.objectContaining({ usados: 1, total: 1 }));
    await como(
      tokenAna,
      http().post(`/v1/planos-assinados/${assinatura.id}/cancelamento`),
    ).expect(201);
  });

  it('CT-64-02: o tutor assina no cartão e a cobrança automática ativa o plano', async () => {
    const plano = (
      await como(
        tokenEmpresa,
        http()
          .post(`/v1/empresas/${empresaId}/planos`)
          .send({
            nome: 'Tosa mensal',
            valorMensal: 45,
            itens: [{ servicoId: tosa, quantidadeMes: 1 }],
          }),
      ).expect(201)
    ).body as { id: string };
    const assinatura = (
      await como(
        tokenAna,
        http()
          .post('/v1/planos-assinados')
          .send({ planoId: plano.id, petId: petThor, automatica: true }),
      ).expect(201)
    ).body as { status: string; automatica: boolean };
    expect(assinatura).toEqual(
      expect.objectContaining({ status: 'ATIVA', automatica: true }),
    );
    await como(
      tokenAna,
      http()
        .post('/v1/planos-assinados')
        .send({ planoId: plano.id, petId: petThor }),
    ).expect(409);
  });

  it('CT-43-03: o PANTERA no cartão renova sozinho e a administração vê a receita', async () => {
    const r = await como(
      tokenAna,
      http().post('/v1/assinaturas/automatica'),
    ).expect(201);
    expect((r.body as { ativa: boolean }).ativa).toBe(true);
    const situacao = await como(
      tokenAna,
      http().get('/v1/assinaturas/atual'),
    ).expect(200);
    expect(
      situacao.body as {
        vigente: boolean;
        assinatura: { renovacaoAutomatica: boolean };
      },
    ).toEqual(
      expect.objectContaining({
        vigente: true,
        assinatura: expect.objectContaining({
          renovacaoAutomatica: true,
        }) as object,
      }),
    );

    // O plano Enterprise da empresa nasce na primeira leitura (teste grátis).
    await como(
      tokenEmpresa,
      http().get(`/v1/empresas/${empresaId}/plano`),
    ).expect(200);
    const receita = await como(
      tokenAdmin,
      http().get('/v1/admin/financeiro'),
    ).expect(200);
    const corpo = receita.body as {
      modo: string;
      pantera: { ativos: number; automaticos: number };
      assinaturas: { tipo: string; nome: string }[];
    };
    expect(corpo.modo).toBe('SIMULADO');
    expect(corpo.pantera).toEqual(
      expect.objectContaining({ ativos: 1, automaticos: 1 }),
    );
    expect(
      corpo.assinaturas.some(
        (a) => a.tipo === 'ENTERPRISE' && a.nome === 'Patas',
      ),
    ).toBe(true);
    await como(tokenEmpresa, http().get('/v1/admin/financeiro')).expect(403);

    // Trocar a conta do Jaguara pede a verificação em duas etapas na hora.
    const semDoisFatores = await como(
      tokenAdmin,
      http()
        .put('/v1/admin/pagamentos/configuracao')
        .send({ taxaPlataforma: 0 }),
    ).expect(403);
    expect(semDoisFatores.body).toMatchObject({
      codigo: 'DOIS_FATORES_NECESSARIO',
    });
    const config = await como(
      tokenAdmin,
      http().get('/v1/admin/pagamentos/configuracao'),
    ).expect(200);
    expect(config.body).toMatchObject({
      simulado: true,
      origem: 'NENHUMA',
      taxaPlataforma: 0,
    });
  });
});
