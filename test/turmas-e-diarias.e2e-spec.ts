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
  criarProfissional,
  criarTutor,
  entrar,
} from './utils/cenario';

/** Próxima quarta-feira a pelo menos 2 dias de hoje (AAAA-MM-DD), e a quinta depois dela. */
function proximaQuarta(): { quarta: string; quinta: string } {
  const d = new Date(Date.now() + 2 * 86_400_000);
  while (d.getUTCDay() !== 3) d.setUTCDate(d.getUTCDate() + 1);
  const quarta = d.toISOString().slice(0, 10);
  d.setUTCDate(d.getUTCDate() + 1);
  return { quarta, quinta: d.toISOString().slice(0, 10) };
}

/**
 * Testes de 26/11: a diária tem entrada e saída (check-in e check-out) em vez de um horário; a
 * turma da creche é um recurso com horário por dia da semana e os pets dela; e o agendamento
 * pode ter mais de um profissional e mais recursos.
 */
describe('Turmas, entrada e saída da diária e equipe do agendamento (API)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaClient;
  let empresaId: string;
  let tokenEmpresa: string;
  let tokenAna: string;
  let pipoca: string;
  let thor: string;
  let julia: string;
  let paulo: string;
  const { quarta, quinta } = proximaQuarta();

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
      'bagunca@exemplo.com',
      'Creche Bagunça Boa',
    );
    tokenEmpresa = await entrar(app, 'bagunca@exemplo.com');
    julia = await criarProfissional(
      prisma,
      empresaId,
      'julia@exemplo.com',
      'Júlia',
    );
    paulo = await criarProfissional(
      prisma,
      empresaId,
      'paulo@exemplo.com',
      'Paulo',
    );
    const ana = await criarTutor(prisma, 'ana.creche@exemplo.com', 'Ana');
    tokenAna = await entrar(app, 'ana.creche@exemplo.com');
    pipoca = await criarPet(prisma, ana, 'Jorginho');
    thor = await criarPet(prisma, ana, 'Julieta');
    for (const pet of [pipoca, thor]) {
      await compartilhar(prisma, pet, empresaId, ['PERFIL_BASICO']);
    }
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  const criar = async (caminho: string, corpo: object) =>
    (
      (await como(tokenEmpresa, http().post(caminho).send(corpo)).expect(201))
        .body as { id: string }
    ).id;

  it('deve guardar a entrada e a saída da diária, e recusar só uma das duas', async () => {
    const corpo = {
      nome: 'Hospedagem',
      descricao: 'Diária com passeios',
      categoria: 'HOSPEDAGEM',
      preco: 100,
      duracaoMinutos: 30,
    };
    const meia = await como(
      tokenEmpresa,
      http()
        .post(`/v1/empresas/${empresaId}/servicos`)
        .send({ ...corpo, horaEntrada: '14:00' }),
    ).expect(422);
    expect(JSON.stringify(meia.body)).toContain('entrada e a saída');
    const criado = await como(
      tokenEmpresa,
      http()
        .post(`/v1/empresas/${empresaId}/servicos`)
        .send({ ...corpo, horaEntrada: '14:00', horaSaida: '12:00' }),
    ).expect(201);
    expect(criado.body).toMatchObject({
      cobranca: 'POR_DIARIA',
      horaEntrada: '14:00',
      horaSaida: '12:00',
    });
  });

  it('deve pedir a hospedagem só pelo dia: entra a partir das 14:00 e sai até as 12:00', async () => {
    const hotel = (
      (
        await como(
          tokenEmpresa,
          http().get(`/v1/empresas/${empresaId}/servicos`),
        ).expect(200)
      ).body as { id: string; nome: string }[]
    ).find((s) => s.nome === 'Hospedagem')!.id;
    await criar(`/v1/empresas/${empresaId}/recursos`, {
      nome: 'Quarto 1',
      tipo: 'BAIA',
    });
    // Um só "horário" no dia: a entrada (14:00 em Brasília = 17:00 UTC).
    const horarios = await como(
      tokenAna,
      http().get(
        `/v1/servicos/${hotel}/horarios-disponiveis?data=${quarta}&diarias=2`,
      ),
    ).expect(200);
    expect(horarios.body).toEqual([`${quarta}T17:00:00.000Z`]);

    // O tutor manda qualquer hora do dia; vale o dia e a entrada.
    const pedido = (
      await como(
        tokenAna,
        http()
          .post('/v1/solicitacoes')
          .send({
            servicoId: hotel,
            petId: thor,
            dataHoraDesejada: `${quarta}T12:00:00.000Z`,
            diarias: 2,
          }),
      ).expect(201)
    ).body as { id: string; dataHoraDesejada: string };
    expect(pedido.dataHoraDesejada).toBe(`${quarta}T17:00:00.000Z`);
    const aceito = (
      await como(
        tokenEmpresa,
        http().post(`/v1/solicitacoes/${pedido.id}/aceite`).send({}),
      ).expect(200)
    ).body as { dataHoraInicio: string; dataHoraFim: string; diarias: number };
    const saida = new Date(
      Date.parse(`${quarta}T15:00:00.000Z`) + 2 * 86_400_000,
    );
    expect(aceito).toMatchObject({
      dataHoraInicio: `${quarta}T17:00:00.000Z`,
      dataHoraFim: saida.toISOString(),
      diarias: 2,
    });
  });

  it('deve usar o horário da turma do pet na creche, pôr o pet na turma e mostrar a turma no perfil', async () => {
    const turma = await criar(`/v1/empresas/${empresaId}/recursos`, {
      nome: 'Turma dos pequenos',
      tipo: 'TURMA',
      capacidade: 2,
    });
    await criar(`/v1/empresas/${empresaId}/horarios-atuacao`, {
      diaSemana: 'QUARTA',
      horaInicio: '07:00',
      horaFim: '19:00',
      recursoId: turma,
    });
    const diaria = await criar(`/v1/empresas/${empresaId}/servicos`, {
      nome: 'Diária da creche',
      descricao: 'Dia de recreação',
      categoria: 'CRECHE',
      preco: 75,
      duracaoMinutos: 600,
      horaEntrada: '08:00',
      horaSaida: '18:00',
    });
    await como(
      tokenEmpresa,
      http()
        .put(`/v1/empresas/${empresaId}/pets/${pipoca}/turma`)
        .send({ recursoId: turma }),
    ).expect(200);
    const pets = await como(
      tokenEmpresa,
      http().get(`/v1/recursos/${turma}/pets`),
    ).expect(200);
    expect(pets.body).toEqual([
      expect.objectContaining({ petId: pipoca, nome: 'Jorginho' }),
    ]);
    const perfil = await como(
      tokenEmpresa,
      http().get(`/v1/empresas/${empresaId}/pets/${pipoca}/perfil`),
    ).expect(200);
    expect(perfil.body).toMatchObject({
      turma: { id: turma, nome: 'Turma dos pequenos' },
    });

    // Com a turma: das 07:00 (10:00 UTC) na quarta; na quinta a turma não funciona.
    const naQuarta = await como(
      tokenAna,
      http().get(
        `/v1/servicos/${diaria}/horarios-disponiveis?data=${quarta}&petId=${pipoca}`,
      ),
    ).expect(200);
    expect(naQuarta.body).toEqual([`${quarta}T10:00:00.000Z`]);
    const naQuinta = await como(
      tokenAna,
      http().get(
        `/v1/servicos/${diaria}/horarios-disponiveis?data=${quinta}&petId=${pipoca}`,
      ),
    ).expect(200);
    expect(naQuinta.body).toEqual([]);
    await como(
      tokenAna,
      http()
        .post('/v1/solicitacoes')
        .send({
          servicoId: diaria,
          petId: pipoca,
          dataHoraDesejada: `${quinta}T12:00:00.000Z`,
          diarias: 1,
        }),
    ).expect(422);
    // Sem turma (a Julieta), vale a janela do serviço: das 08:00 (11:00 UTC).
    const doThor = await como(
      tokenAna,
      http().get(
        `/v1/servicos/${diaria}/horarios-disponiveis?data=${quinta}&petId=${thor}`,
      ),
    ).expect(200);
    expect(doThor.body).toEqual([`${quinta}T11:00:00.000Z`]);

    // Aceito sem escolher a vaga: entra na turma do pet, das 07:00 às 19:00.
    const pedido = (
      await como(
        tokenAna,
        http()
          .post('/v1/solicitacoes')
          .send({
            servicoId: diaria,
            petId: pipoca,
            dataHoraDesejada: `${quarta}T15:00:00.000Z`,
            diarias: 1,
          }),
      ).expect(201)
    ).body as { id: string };
    const aceito = await como(
      tokenEmpresa,
      http().post(`/v1/solicitacoes/${pedido.id}/aceite`).send({}),
    ).expect(200);
    expect(aceito.body).toMatchObject({
      recursoId: turma,
      dataHoraInicio: `${quarta}T10:00:00.000Z`,
      dataHoraFim: `${quarta}T22:00:00.000Z`,
    });

    // Durante a diária, o Jorginho pode ter banho na própria creche; outra estadia no dia, não.
    const banho = await criar(`/v1/empresas/${empresaId}/servicos`, {
      nome: 'Banho na creche',
      descricao: 'Banho durante a diária',
      categoria: 'BANHO_TOSA',
      preco: 55,
      duracaoMinutos: 60,
    });
    await como(
      tokenEmpresa,
      http()
        .post('/v1/agendamentos')
        .send({
          servicoId: banho,
          petId: pipoca,
          dataHoraInicio: `${quarta}T17:00:00.000Z`,
        }),
    ).expect(201);
    const outraEstadia = await como(
      tokenEmpresa,
      http()
        .post('/v1/agendamentos')
        .send({
          servicoId: diaria,
          petId: pipoca,
          dataHoraInicio: `${quarta}T12:00:00.000Z`,
          diarias: 1,
        }),
    ).expect(409);
    expect((outraEstadia.body as { codigo: string }).codigo).toBe(
      'RN14_CONFLITO_PET',
    );

    // Tirar da turma.
    await como(
      tokenEmpresa,
      http()
        .put(`/v1/empresas/${empresaId}/pets/${pipoca}/turma`)
        .send({ recursoId: null }),
    ).expect(200);
    expect(
      (
        await como(
          tokenEmpresa,
          http().get(`/v1/recursos/${turma}/pets`),
        ).expect(200)
      ).body,
    ).toEqual([]);
  });

  it('deve marcar mais de um profissional e mais recursos, e barrar o profissional a mais em outro horário', async () => {
    const consulta = await criar(`/v1/empresas/${empresaId}/servicos`, {
      nome: 'Avaliação de comportamento',
      descricao: 'Com a monitora e o adestrador',
      categoria: 'OUTRO',
      preco: 0,
      duracaoMinutos: 60,
    });
    const tapete = await criar(`/v1/empresas/${empresaId}/recursos`, {
      nome: 'Tapete de agility',
      tipo: 'EQUIPAMENTO',
    });
    // A Julieta está hospedada de quarta a sexta: aqui entram o Jorginho e a Lili.
    const tutora = await prisma.tutor.findFirstOrThrow({
      where: { nome: 'Ana' },
    });
    const mel = await criarPet(prisma, tutora.id, 'Lili');
    await compartilhar(prisma, mel, empresaId, ['PERFIL_BASICO']);
    const inicio = `${quinta}T13:00:00.000Z`;
    const criado = (
      await como(
        tokenEmpresa,
        http()
          .post('/v1/agendamentos')
          .send({
            servicoId: consulta,
            petId: pipoca,
            dataHoraInicio: inicio,
            profissionalId: julia,
            profissionaisExtras: [paulo],
            recursosExtras: [tapete],
          }),
      ).expect(201)
    ).body as { id: string };
    expect(
      await prisma.agendamentoProfissional.count({
        where: { agendamentoId: criado.id, funcionarioId: paulo },
      }),
    ).toBe(1);

    // Na agenda do Paulo (como profissional a mais), com os nomes de quem e do que entra junto.
    const semana = `${quinta}`;
    const agenda = await como(
      tokenEmpresa,
      http().get(
        `/v1/empresas/${empresaId}/agenda?semana=${semana}&profissionalId=${paulo}`,
      ),
    ).expect(200);
    const doPaulo = (
      agenda.body as { agendamentos: { id: string; outrosNomes: string[] }[] }
    ).agendamentos;
    expect(doPaulo.map((a) => a.id)).toEqual([criado.id]);
    expect(doPaulo[0].outrosNomes).toEqual(['Paulo', 'Tapete de agility']);

    // O Paulo já está nesse horário: não dá para marcar outro atendimento com ele.
    const conflito = await como(
      tokenEmpresa,
      http().post('/v1/agendamentos').send({
        servicoId: consulta,
        petId: mel,
        dataHoraInicio: inicio,
        profissionalId: paulo,
      }),
    ).expect(409);
    expect((conflito.body as { codigo: string }).codigo).toBe(
      'RN29_CONFLITO_PROFISSIONAL',
    );
  });

  it('deve pedir o banho junto com a diária e a empresa marcar o horário dele dentro da estadia', async () => {
    const servicos = (
      await como(
        tokenEmpresa,
        http().get(`/v1/empresas/${empresaId}/servicos`),
      ).expect(200)
    ).body as { id: string; nome: string }[];
    const diaria = servicos.find((s) => s.nome === 'Diária da creche')!.id;
    const banho = servicos.find((s) => s.nome === 'Banho na creche')!.id;
    const bia = await criarTutor(prisma, 'bia.creche@exemplo.com', 'Bia');
    const tokenBia = await entrar(app, 'bia.creche@exemplo.com');
    const mel = await criarPet(prisma, bia, 'Lili');
    await compartilhar(prisma, mel, empresaId, ['PERFIL_BASICO']);

    // O tutor pede a diária e o banho; não escolhe a hora do banho. O valor já soma os dois.
    const pedido = (
      await como(
        tokenBia,
        http()
          .post('/v1/solicitacoes')
          .send({
            servicoId: diaria,
            petId: mel,
            dataHoraDesejada: `${quinta}T15:00:00.000Z`,
            diarias: 1,
            adicionais: [banho],
          }),
      ).expect(201)
    ).body as {
      id: string;
      valorEstimado: number;
      adicionais: { nome: string; preco: number }[];
    };
    expect(pedido.valorEstimado).toBe(130);
    expect(pedido.adicionais).toEqual([
      expect.objectContaining({ nome: 'Banho na creche', preco: 55 }),
    ]);

    // A empresa precisa escolher o horário do banho, entre a entrada (08:00) e a saída (18:00).
    await como(
      tokenEmpresa,
      http().post(`/v1/solicitacoes/${pedido.id}/aceite`).send({}),
    ).expect(422);
    await como(
      tokenEmpresa,
      http()
        .post(`/v1/solicitacoes/${pedido.id}/aceite`)
        .send({ adicionais: [{ dataHora: `${quinta}T10:00:00.000Z` }] }),
    ).expect(422);
    const aceito = (
      await como(
        tokenEmpresa,
        http()
          .post(`/v1/solicitacoes/${pedido.id}/aceite`)
          .send({
            adicionais: [
              { profissionalId: julia, dataHora: `${quinta}T16:00:00.000Z` },
            ],
          }),
      ).expect(200)
    ).body as { id: string; dataHoraInicio: string; dataHoraFim: string };
    // A diária ocupa o dia inteiro; o banho entra na agenda da Júlia às 13:00, ligado à estadia.
    expect(aceito).toMatchObject({
      dataHoraInicio: `${quinta}T11:00:00.000Z`,
      dataHoraFim: `${quinta}T21:00:00.000Z`,
    });
    const estadia = await prisma.agendamento.findUniqueOrThrow({
      where: { id: aceito.id },
    });
    const banhoMarcado = await prisma.agendamento.findFirstOrThrow({
      where: { petId: mel, servicoId: banho },
    });
    expect(banhoMarcado).toMatchObject({
      profissionalId: julia,
      estadia: false,
      dataHoraInicio: new Date(`${quinta}T16:00:00.000Z`),
      dataHoraFim: new Date(`${quinta}T17:00:00.000Z`),
    });
    expect(banhoMarcado.visitaId).not.toBeNull();
    expect(banhoMarcado.visitaId).toBe(estadia.visitaId);
  });
});
