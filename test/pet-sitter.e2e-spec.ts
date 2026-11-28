import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { PrismaClient } from '../src/generated/prisma/client';
import { hojeBrasilia } from '../src/modulos/notificacao/dominio/lembretes';
import { criarAppTeste } from './utils/app';
import { criarPrismaTeste, limparBanco } from './utils/banco';
import { criarPet, criarTutor, entrar } from './utils/cenario';

interface Cuidado {
  id: string;
  status: string;
  emAndamento: boolean;
}

describe('Pet sitter por um período (API)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaClient;
  let tokenAna: string;
  let tokenJulia: string;
  let petId: string;
  let rotinaId: string;
  let cuidadoId: string;

  const http = () => request(app.getHttpServer());
  const como = (t: string, r: request.Test) =>
    r.set('Authorization', `Bearer ${t}`);
  const daqui = (n: number) =>
    new Date(Date.parse(hojeBrasilia()) + n * 86_400_000)
      .toISOString()
      .slice(0, 10);

  beforeAll(async () => {
    prisma = criarPrismaTeste();
    await limparBanco(prisma);
    app = await criarAppTeste();
    const ana = await criarTutor(prisma, 'ana@exemplo.com', 'Ana Ribeiro');
    tokenAna = await entrar(app, 'ana@exemplo.com');
    await criarTutor(prisma, 'julia@exemplo.com', 'Júlia Souza');
    tokenJulia = await entrar(app, 'julia@exemplo.com');
    petId = await criarPet(prisma, ana, 'Thor');
    const rotina = await como(
      tokenAna,
      http().post(`/v1/pets/${petId}/rotinas`),
    )
      .send({ titulo: 'Passeio', tipo: 'PASSEIO', frequencia: 'DIARIA' })
      .expect(201);
    rotinaId = (rotina.body as { id: string }).id;
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('deve convidar pelo e-mail e não dar acesso antes do aceite', async () => {
    await como(tokenAna, http().post(`/v1/pets/${petId}/cuidadores`))
      .send({
        email: 'ninguem@exemplo.com',
        inicio: daqui(0),
        fim: daqui(3),
        escopos: [],
      })
      .expect(404);
    await como(tokenAna, http().post(`/v1/pets/${petId}/cuidadores`))
      .send({
        email: 'julia@exemplo.com',
        inicio: daqui(0),
        fim: daqui(90),
        escopos: [],
      })
      .expect(422);
    const convite = await como(
      tokenAna,
      http().post(`/v1/pets/${petId}/cuidadores`),
    )
      .send({
        email: 'julia@exemplo.com',
        inicio: daqui(0),
        fim: daqui(3),
        escopos: ['PESO'],
      })
      .expect(201);
    cuidadoId = (convite.body as Cuidado).id;
    expect(convite.body).toMatchObject({
      status: 'PENDENTE',
      sitterNome: 'Júlia',
    });
    const avisos = await prisma.notificacao.count({
      where: { origemTipo: 'CUIDADO', origemId: cuidadoId },
    });
    expect(avisos).toBe(2);
    // Sem aceite, nada muda.
    await como(tokenJulia, http().get(`/v1/pets/${petId}/rotinas`)).expect(404);
    const meus = await como(tokenJulia, http().get('/v1/cuidados')).expect(200);
    expect((meus.body as Cuidado[]).map((c) => c.status)).toEqual(['PENDENTE']);
  });

  it('deve, depois do aceite, deixar o sitter cuidar só do que foi liberado', async () => {
    const aceito = await como(
      tokenJulia,
      http().post(`/v1/cuidados/${cuidadoId}/resposta`),
    )
      .send({ aceitar: true })
      .expect(201);
    expect(aceito.body).toMatchObject({ status: 'ACEITO', emAndamento: true });
    // O pet aparece no Início do sitter, com até quando cuida.
    const hoje = await como(tokenJulia, http().get('/v1/tutor/hoje')).expect(
      200,
    );
    expect(
      (hoje.body as { pets: { id: string; cuidandoAte?: string }[] }).pets,
    ).toEqual([expect.objectContaining({ id: petId, cuidandoAte: daqui(3) })]);
    // Marca a rotina e registra o peso (liberado); a família vê quem fez.
    await como(tokenJulia, http().post(`/v1/rotinas/${rotinaId}/feitos`))
      .send({})
      .expect(201);
    await como(tokenJulia, http().post(`/v1/pets/${petId}/pesos`))
      .send({ pesoKg: 30 })
      .expect(201);
    const familia = await como(
      tokenAna,
      http().get(`/v1/pets/${petId}/pesos`),
    ).expect(200);
    expect(familia.body).toMatchObject({ pesos: [{ quem: 'Júlia' }] });
    // O que não foi liberado ou é da família, não.
    await como(tokenJulia, http().get(`/v1/pets/${petId}/refeicoes`)).expect(
      404,
    );
    await como(tokenJulia, http().get(`/v1/pets/${petId}/vacinacoes`)).expect(
      403,
    );
    await como(tokenJulia, http().post(`/v1/pets/${petId}/rotinas`))
      .send({ titulo: 'Banho', tipo: 'BANHO', frequencia: 'DIARIA' })
      .expect(404);
    await como(tokenJulia, http().get(`/v1/pets/${petId}/responsaveis`)).expect(
      404,
    );
    const pet = await como(tokenJulia, http().get(`/v1/pets/${petId}`)).expect(
      200,
    );
    expect(pet.body).toMatchObject({
      cuidado: { fim: daqui(3), escopos: ['PESO'] },
    });
  });

  it('deve encerrar antes e tirar o acesso na hora', async () => {
    await como(
      tokenJulia,
      http().delete(`/v1/pets/${petId}/cuidadores/${cuidadoId}`),
    ).expect(403);
    await como(
      tokenAna,
      http().delete(`/v1/pets/${petId}/cuidadores/${cuidadoId}`),
    ).expect(204);
    await como(tokenJulia, http().get(`/v1/pets/${petId}/rotinas`)).expect(404);
    const lista = await como(
      tokenAna,
      http().get(`/v1/pets/${petId}/cuidadores`),
    ).expect(200);
    expect((lista.body as Cuidado[])[0].status).toBe('ENCERRADO');
  });
});
