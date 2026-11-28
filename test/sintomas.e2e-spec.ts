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

describe('Diário de sintomas (API)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaClient;
  let tokenAna: string;
  let tokenVet: string;
  let empresaId: string;
  let petId: string;

  const http = () => request(app.getHttpServer());
  const como = (t: string, r: request.Test) =>
    r.set('Authorization', `Bearer ${t}`);

  beforeAll(async () => {
    prisma = criarPrismaTeste();
    await limparBanco(prisma);
    app = await criarAppTeste();
    const ana = await criarTutor(prisma, 'ana@exemplo.com', 'Ana Ribeiro');
    tokenAna = await entrar(app, 'ana@exemplo.com');
    petId = await criarPet(prisma, ana, 'Thor');
    empresaId = await criarEmpresa(app, prisma, 'clinica@exemplo.com');
    await criarProfissional(prisma, empresaId, 'vet@exemplo.com');
    tokenVet = await entrar(app, 'vet@exemplo.com');
    await compartilhar(prisma, petId, empresaId, ['PERFIL_BASICO', 'VACINAS']);
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('deve anotar o sintoma com foto, listar e mostrar na linha do tempo da família', async () => {
    const criado = await como(
      tokenAna,
      http().post(`/v1/pets/${petId}/sintomas`),
    )
      .send({
        tipo: 'VOMITO',
        intensidade: 'FORTE',
        descricao: 'Depois do almoço',
        foto: { nomeArquivo: 'vomito.jpg', tamanhoBytes: 2048 },
      })
      .expect(201);
    expect(criado.body).toMatchObject({
      tipo: 'VOMITO',
      intensidade: 'FORTE',
      quem: 'Ana',
    });
    expect((criado.body as { urlEnvio: string }).urlEnvio).toContain(
      'sintomas/',
    );
    await como(tokenAna, http().post(`/v1/pets/${petId}/sintomas`))
      .send({ tipo: 'OUTRO', intensidade: 'LEVE' })
      .expect(422);
    const lista = await como(
      tokenAna,
      http().get(`/v1/pets/${petId}/sintomas`),
    ).expect(200);
    expect(lista.body).toHaveLength(1);
    const linha = await como(
      tokenAna,
      http().get(`/v1/pets/${petId}/linha-do-tempo`),
    ).expect(200);
    expect(
      (linha.body as { tipo: string; titulo: string }[]).find(
        (i) => i.tipo === 'SINTOMA',
      )?.titulo,
    ).toBe('Sintoma: Vômito (forte)');
  });

  it('deve mostrar os sintomas à clínica só com o escopo SINTOMAS', async () => {
    const antes = await como(
      tokenVet,
      http().get(`/v1/empresas/${empresaId}/pets/${petId}/perfil`),
    ).expect(200);
    expect(antes.body).not.toHaveProperty('sintomas');
    await prisma.compartilhamentoPet.updateMany({
      where: { petId, empresaId },
      data: { escopos: { push: ['SINTOMAS'] } },
    });
    const depois = await como(
      tokenVet,
      http().get(`/v1/empresas/${empresaId}/pets/${petId}/perfil`),
    ).expect(200);
    expect(depois.body).toMatchObject({
      sintomas: [
        expect.objectContaining({
          titulo: 'Vômito (forte)',
          descricao: 'Depois do almoço',
        }),
      ],
    });
    // A clínica só lê pelo perfil: o diário é da família.
    await como(tokenVet, http().get(`/v1/pets/${petId}/sintomas`)).expect(403);
  });

  it('deve excluir o sintoma', async () => {
    const lista = await como(
      tokenAna,
      http().get(`/v1/pets/${petId}/sintomas`),
    ).expect(200);
    const id = (lista.body as { id: string }[])[0].id;
    await como(
      tokenAna,
      http().delete(`/v1/pets/${petId}/sintomas/${id}`),
    ).expect(204);
    const vazio = await como(
      tokenAna,
      http().get(`/v1/pets/${petId}/sintomas`),
    ).expect(200);
    expect(vazio.body).toHaveLength(0);
  });
});
