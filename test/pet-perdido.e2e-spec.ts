import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { PrismaClient } from '../src/generated/prisma/client';
import { criarAppTeste } from './utils/app';
import { criarPrismaTeste, limparBanco } from './utils/banco';
import { criarPet, criarTutor, entrar } from './utils/cenario';

interface Situacao {
  perdido: boolean;
  codigo?: string;
  url?: string;
}

describe('Pet perdido com página pública (API)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaClient;
  let tokenAna: string;
  let tokenBia: string;
  let petId: string;
  let codigo: string;

  const http = () => request(app.getHttpServer());
  const como = (t: string, r: request.Test) =>
    r.set('Authorization', `Bearer ${t}`);

  beforeAll(async () => {
    prisma = criarPrismaTeste();
    await limparBanco(prisma);
    app = await criarAppTeste();
    const ana = await criarTutor(prisma, 'ana@exemplo.com', 'Ana');
    tokenAna = await entrar(app, 'ana@exemplo.com');
    await criarTutor(prisma, 'bia@exemplo.com', 'Bia');
    tokenBia = await entrar(app, 'bia@exemplo.com');
    petId = await criarPet(prisma, ana, 'Thor');
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('deve avisar que o pet se perdeu e abrir a página pública', async () => {
    await como(tokenBia, http().post(`/v1/pets/${petId}/perdido`))
      .send({ local: 'Praça da Sé', telefone: '(11) 98888-0000' })
      .expect(403);
    await como(tokenAna, http().post(`/v1/pets/${petId}/perdido`))
      .send({ local: 'Praça da Sé', telefone: 'abc' })
      .expect(422);
    const aviso = await como(tokenAna, http().post(`/v1/pets/${petId}/perdido`))
      .send({
        local: 'Praça da Sé, perto do metrô',
        telefone: '(11) 98888-0000',
        mensagem: 'Usa coleira azul. Tem medo de moto.',
      })
      .expect(201);
    const situacao = aviso.body as Situacao;
    expect(situacao.perdido).toBe(true);
    codigo = situacao.codigo!;
    expect(situacao.url).toMatch(new RegExp(`/perdido/${codigo}$`));
    const pagina = await http()
      .get(`/v1/publico/perdidos/${codigo}`)
      .expect(200);
    expect(pagina.body).toMatchObject({
      nome: 'Thor',
      especie: 'Cachorro',
      local: 'Praça da Sé, perto do metrô',
      telefone: '(11) 98888-0000',
    });
  });

  it('deve tirar a página do ar quando o pet é encontrado', async () => {
    await como(tokenAna, http().delete(`/v1/pets/${petId}/perdido`)).expect(
      204,
    );
    await http().get(`/v1/publico/perdidos/${codigo}`).expect(404);
    const situacao = await como(
      tokenAna,
      http().get(`/v1/pets/${petId}/perdido`),
    ).expect(200);
    expect(situacao.body).toEqual({ perdido: false });
  });
});
