import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { PrismaClient } from '../src/generated/prisma/client';
import { criarAppTeste } from './utils/app';
import { criarPrismaTeste, limparBanco } from './utils/banco';
import { criarPet, criarTutor, entrar } from './utils/cenario';

describe('Álbum do pet e comemorações (API)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaClient;
  let tokenAna: string;
  let tokenBia: string;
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
    await criarTutor(prisma, 'bia@exemplo.com', 'Bia');
    tokenBia = await entrar(app, 'bia@exemplo.com');
    petId = await criarPet(prisma, ana, 'Thor');
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('deve guardar a foto no álbum e mostrá-la na linha do tempo', async () => {
    const envio = await como(tokenAna, http().post(`/v1/pets/${petId}/album`))
      .send({
        nomeArquivo: 'praia.jpg',
        tamanhoBytes: 2048,
        legenda: 'Primeira vez na praia',
        tiradaEm: '2026-01-15',
      })
      .expect(201);
    expect((envio.body as { urlEnvio: string }).urlEnvio).toContain(
      'X-Amz-Signature',
    );
    const album = await como(
      tokenAna,
      http().get(`/v1/pets/${petId}/album`),
    ).expect(200);
    expect(album.body).toEqual([
      expect.objectContaining({
        legenda: 'Primeira vez na praia',
        tiradaEm: '2026-01-15',
        enviadaPor: 'Ana',
      }),
    ]);
    const linha = await como(
      tokenAna,
      http().get(`/v1/pets/${petId}/linha-do-tempo`),
    ).expect(200);
    expect(linha.body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          tipo: 'FOTO',
          titulo: 'Primeira vez na praia',
        }),
      ]),
    );
  });

  it('deve recusar quem não é da família e foto com data futura', async () => {
    await como(tokenBia, http().get(`/v1/pets/${petId}/album`)).expect(403);
    await como(tokenAna, http().post(`/v1/pets/${petId}/album`))
      .send({ nomeArquivo: 'x.jpg', tamanhoBytes: 10, tiradaEm: '2999-01-01' })
      .expect(422);
  });

  it('deve comemorar o aniversário do pet na tela Hoje', async () => {
    const hoje = new Date(Date.now() - 3 * 3_600_000)
      .toISOString()
      .slice(5, 10);
    await prisma.pet.update({
      where: { id: petId },
      data: { dataNascimento: new Date(`2020-${hoje}T00:00:00Z`) },
    });
    const resposta = await como(tokenAna, http().get('/v1/tutor/hoje')).expect(
      200,
    );
    expect(resposta.body).toMatchObject({
      celebracoes: [{ petNome: 'Thor', tipo: 'ANIVERSARIO' }],
    });
  });
});
