import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { PrismaClient } from '../src/generated/prisma/client';
import { criarAppTeste } from './utils/app';
import { criarPrismaTeste, limparBanco } from './utils/banco';
import { criarPet, criarTutor, entrar } from './utils/cenario';

interface Configuracao {
  tipoEvento: string;
  canais: string[];
  antecedencias: number[];
  ativa: boolean;
}

describe('UC-31 · Preferências e agendamento das notificações (API)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaClient;
  let token: string;
  let petId: string;

  const http = () => request(app.getHttpServer());
  const como = (r: request.Test) => r.set('Authorization', `Bearer ${token}`);
  const amanha = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);

  beforeAll(async () => {
    prisma = criarPrismaTeste();
    await limparBanco(prisma);
    app = await criarAppTeste();
    const anaId = await criarTutor(prisma, 'ana@exemplo.com', 'Ana');
    token = await entrar(app, 'ana@exemplo.com');
    petId = await criarPet(prisma, anaId);
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('deve mostrar uma configuração padrão por tipo de compromisso', async () => {
    const resposta = await como(
      http().get('/v1/notificacoes/configuracoes'),
    ).expect(200);
    const lista = resposta.body as Configuracao[];
    expect(lista).toHaveLength(9);
    expect(lista).toContainEqual({
      tipoEvento: 'MEDICAMENTO',
      canais: ['PUSH'],
      antecedencias: [0],
      ativa: true,
    });
  });

  it('CT-31-01: deve avisar a dose das 20h às 19h30 com 30 minutos de antecedência', async () => {
    await como(
      http()
        .put('/v1/notificacoes/configuracoes/MEDICAMENTO')
        .send({ canais: ['PUSH'], antecedencias: [30], ativa: true }),
    ).expect(200);
    const tratamento = await como(
      http().post(`/v1/pets/${petId}/tratamentos`).send({
        medicamento: 'Amoxicilina',
        dosagem: '1 comprimido',
        viaAdministracao: 'Oral',
        intervaloHoras: 24,
        dataInicio: amanha,
        dataFim: amanha,
        horaPrimeiraDose: '20:00',
      }),
    ).expect(201);
    const lembrete = await prisma.notificacao.findFirstOrThrow({
      where: { origemId: (tratamento.body as { id: string }).id },
    });
    expect(lembrete.dataProgramada.toISOString()).toBe(
      new Date(`${amanha}T19:30:00-03:00`).toISOString(),
    );
    const caixa = await como(http().get('/v1/notificacoes')).expect(200);
    expect(caixa.body).toEqual([
      expect.objectContaining({
        titulo: 'Hora do remédio de Thor',
        status: 'AGENDADA',
      }),
    ]);
  });

  it('não deve agendar quando o tipo está desligado e deve recusar valores inválidos', async () => {
    await como(
      http()
        .put('/v1/notificacoes/configuracoes/CONSULTA')
        .send({ canais: ['EMAIL'], antecedencias: [60], ativa: false }),
    ).expect(200);
    const evento = await como(
      http()
        .post(`/v1/pets/${petId}/eventos`)
        .send({
          titulo: 'Consulta',
          tipo: 'CONSULTA',
          dataHoraInicio: new Date(Date.now() + 3 * 86_400_000).toISOString(),
        }),
    ).expect(201);
    expect(
      await prisma.notificacao.count({
        where: { origemId: (evento.body as { id: string }).id },
      }),
    ).toBe(0);
    await como(
      http()
        .put('/v1/notificacoes/configuracoes/CONSULTA')
        .send({ canais: ['SMS'], antecedencias: [60], ativa: true }),
    ).expect(422);
    await como(
      http()
        .put('/v1/notificacoes/configuracoes/CONSULTA')
        .send({ canais: ['PUSH'], antecedencias: [], ativa: true }),
    ).expect(422);
    await como(
      http()
        .put('/v1/notificacoes/configuracoes/INEXISTENTE')
        .send({ canais: ['PUSH'], antecedencias: [60], ativa: true }),
    ).expect(400);
  });

  it('deve avisar no celular e por e-mail, 1 dia antes e na hora, e adiar o aviso recebido', async () => {
    await como(
      http()
        .put('/v1/notificacoes/configuracoes/EXAME')
        .send({
          canais: ['PUSH', 'EMAIL'],
          antecedencias: [0, 1440],
          ativa: true,
        }),
    ).expect(200);
    const exame = await como(
      http()
        .post(`/v1/pets/${petId}/eventos`)
        .send({
          titulo: 'Ultrassom',
          tipo: 'EXAME',
          dataHoraInicio: new Date(Date.now() + 4 * 86_400_000).toISOString(),
        }),
    ).expect(201);
    const avisos = await prisma.notificacao.findMany({
      where: { origemId: (exame.body as { id: string }).id },
    });
    expect(avisos.map((a) => a.canal).sort()).toEqual([
      'EMAIL',
      'EMAIL',
      'PUSH',
      'PUSH',
    ]);

    // Chegou o aviso: "lembrar daqui a 15 min" agenda de novo pelo mesmo canal.
    const recebido = avisos.find((a) => a.canal === 'PUSH')!;
    await prisma.notificacao.update({
      where: { id: recebido.id },
      data: { status: 'ENVIADA', dataEnvio: new Date() },
    });
    const antes = Date.now();
    const adiado = await como(
      http()
        .post(`/v1/notificacoes/${recebido.id}/adiamento`)
        .send({ minutos: 15 }),
    ).expect(201);
    const novo = adiado.body as { status: string; dataProgramada: string };
    expect(novo.status).toBe('AGENDADA');
    const atraso = new Date(novo.dataProgramada).getTime() - antes;
    expect(atraso).toBeGreaterThanOrEqual(15 * 60_000 - 1000);
    expect(atraso).toBeLessThan(16 * 60_000);
    // Aviso ainda não entregue não se adia; menos de 5 minutos também não.
    const pendente = avisos.find((a) => a.canal === 'EMAIL')!;
    await como(
      http()
        .post(`/v1/notificacoes/${pendente.id}/adiamento`)
        .send({ minutos: 15 }),
    ).expect(409);
    await como(
      http()
        .post(`/v1/notificacoes/${recebido.id}/adiamento`)
        .send({ minutos: 1 }),
    ).expect(422);
  });
});
