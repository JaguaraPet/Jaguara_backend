import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { PrismaClient } from '../src/generated/prisma/client';
import { hojeBrasilia } from '../src/modulos/notificacao/dominio/lembretes';
import { criarAppTeste } from './utils/app';
import { criarPrismaTeste, limparBanco } from './utils/banco';
import { criarPet, criarTutor, entrar } from './utils/cenario';

interface Resumo {
  pet: { nome: string; sexo: string };
  peso?: { atualKg: number; antesKg?: number };
  alergias: { descricao: string }[];
  sintomas: { titulo: string }[];
  cio?: { emAndamento: boolean; ultimoInicio: string };
}

describe('Cio e resumo para a consulta (API)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaClient;
  let tokenAna: string;
  let luna: string;
  let thor: string;

  const http = () => request(app.getHttpServer());
  const como = (t: string, r: request.Test) =>
    r.set('Authorization', `Bearer ${t}`);
  const diasAtras = (n: number) =>
    new Date(Date.parse(hojeBrasilia()) - n * 86_400_000)
      .toISOString()
      .slice(0, 10);

  beforeAll(async () => {
    prisma = criarPrismaTeste();
    await limparBanco(prisma);
    app = await criarAppTeste();
    const ana = await criarTutor(prisma, 'ana@exemplo.com', 'Ana Ribeiro');
    tokenAna = await entrar(app, 'ana@exemplo.com');
    thor = await criarPet(prisma, ana, 'Thor');
    luna = await criarPet(prisma, ana, 'Luna');
    await prisma.pet.update({
      where: { id: luna },
      data: { sexo: 'FEMEA', castrado: false },
    });
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('deve registrar os ciclos do cio, marcar o fim e mostrar a média', async () => {
    await como(tokenAna, http().post(`/v1/pets/${thor}/cios`))
      .send({ inicio: diasAtras(10) })
      .expect(422);
    await como(tokenAna, http().post(`/v1/pets/${luna}/cios`))
      .send({ inicio: diasAtras(200), fim: diasAtras(190) })
      .expect(201);
    const atual = await como(tokenAna, http().post(`/v1/pets/${luna}/cios`))
      .send({ inicio: diasAtras(5) })
      .expect(201);
    // Só um em andamento por vez.
    await como(tokenAna, http().post(`/v1/pets/${luna}/cios`))
      .send({ inicio: diasAtras(1) })
      .expect(422);
    await como(
      tokenAna,
      http().patch(
        `/v1/pets/${luna}/cios/${(atual.body as { id: string }).id}`,
      ),
    )
      .send({ fim: hojeBrasilia() })
      .expect(200);
    const lista = await como(
      tokenAna,
      http().get(`/v1/pets/${luna}/cios`),
    ).expect(200);
    expect(lista.body).toMatchObject({
      resumo: {
        emAndamento: false,
        mediaDuracaoDias: 9,
        mediaIntervaloDias: 195,
      },
    });
  });

  it('deve juntar no resumo para a consulta o peso, as alergias, os sintomas e o cio', async () => {
    await como(tokenAna, http().post(`/v1/pets/${luna}/pesos`))
      .send({ pesoKg: 12, data: diasAtras(40) })
      .expect(201);
    await como(tokenAna, http().post(`/v1/pets/${luna}/pesos`))
      .send({ pesoKg: 12.4 })
      .expect(201);
    await como(tokenAna, http().post(`/v1/pets/${luna}/sintomas`))
      .send({ tipo: 'COCEIRA', intensidade: 'MODERADA' })
      .expect(201);
    await prisma.alergiaRestricao.create({
      data: {
        petId: luna,
        tipo: 'RESTRICAO_MEDICAMENTOSA',
        descricao: 'Dipirona',
        gravidade: 'GRAVE',
      },
    });
    const r = await como(
      tokenAna,
      http().get(`/v1/pets/${luna}/resumo-consulta`),
    ).expect(200);
    const resumo = r.body as Resumo;
    expect(resumo.pet).toMatchObject({ nome: 'Luna', sexo: 'FEMEA' });
    expect(resumo.peso).toMatchObject({ atualKg: 12.4, antesKg: 12 });
    expect(resumo.alergias.map((a) => a.descricao)).toEqual(['Dipirona']);
    expect(resumo.sintomas.map((s) => s.titulo)).toEqual([
      'Coceira (moderada)',
    ]);
    expect(resumo.cio).toMatchObject({
      emAndamento: false,
      ultimoInicio: diasAtras(5),
    });
    // O resumo de Thor (macho) não fala de cio.
    const thorResumo = await como(
      tokenAna,
      http().get(`/v1/pets/${thor}/resumo-consulta`),
    ).expect(200);
    expect(thorResumo.body).not.toHaveProperty('cio');
  });
});
