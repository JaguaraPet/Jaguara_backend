import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { PrismaClient } from '../src/generated/prisma/client';
import { criarAppTeste } from './utils/app';
import { criarPrismaTeste, limparBanco } from './utils/banco';
import { criarEmpresa, criarPet, criarTutor, entrar } from './utils/cenario';

interface Racao {
  lojas: { empresaId: string; nome: string }[];
  lojaSugerida?: string;
  consumoDiarioGramas?: number;
  origemDoConsumo?: string;
  estoque?: { acabaEm?: string; empresaId?: string; lojaNome?: string };
}

describe('Quando a ração acaba (API)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaClient;
  let tokenAna: string;
  let petId: string;
  let lojaId: string;
  let outraId: string;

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
    lojaId = await criarEmpresa(
      app,
      prisma,
      'loja@exemplo.com',
      'Pet Shop Bom Pelo',
    );
    outraId = await criarEmpresa(
      app,
      prisma,
      'outra@exemplo.com',
      'Outra Loja',
    );
    // Ana é cliente só da primeira, que vende ração.
    await prisma.cliente.create({
      data: {
        empresaId: lojaId,
        tutorId: ana,
        nome: 'Ana Ribeiro',
        codigo: 'C1',
        dataVinculo: new Date(),
        ativo: true,
      },
    });
    for (const empresaId of [lojaId, outraId])
      await prisma.produto.create({
        data: {
          empresaId,
          nome: 'Ração 10 kg',
          categoria: 'ALIMENTACAO',
          preco: 180,
          ativo: true,
        },
      });
    await prisma.planoAlimentar.create({
      data: {
        petId,
        alimento: 'Ração',
        metaDiariaGramas: 250,
        refeicoesPorDia: 2,
        dataInicio: new Date('2026-11-01T00:00:00Z'),
        ativo: true,
      },
    });
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('deve listar só as lojas onde o tutor é cliente e que vendem ração', async () => {
    const r = await como(
      tokenAna,
      http().get(`/v1/pets/${petId}/racao`),
    ).expect(200);
    const racao = r.body as Racao;
    expect(racao.lojas).toEqual([
      { empresaId: lojaId, nome: 'Pet Shop Bom Pelo' },
    ]);
    expect(racao).toMatchObject({
      consumoDiarioGramas: 250,
      origemDoConsumo: 'PLANO',
    });
    expect(racao).not.toHaveProperty('estoque');
  });

  it('deve acompanhar o pacote com a loja padrão, agendar o lembrete e recusar loja de fora', async () => {
    await como(tokenAna, http().put(`/v1/pets/${petId}/racao`))
      .send({ pacoteKg: 10, empresaId: outraId })
      .expect(422);
    const r = await como(tokenAna, http().put(`/v1/pets/${petId}/racao`))
      .send({ pacoteKg: 10, empresaId: lojaId })
      .expect(200);
    expect((r.body as Racao).estoque).toMatchObject({
      empresaId: lojaId,
      lojaNome: 'Pet Shop Bom Pelo',
    });
    const lembretes = await prisma.notificacao.findMany({
      where: { origemTipo: 'RACAO', status: 'AGENDADA' },
    });
    expect(lembretes).toHaveLength(1);
    expect(lembretes[0].mensagem).toContain('Reserve na Pet Shop Bom Pelo');
  });

  it('deve recomeçar com o pacote novo, só avisar sem loja e parar de acompanhar', async () => {
    await como(
      tokenAna,
      http().post(`/v1/pets/${petId}/racao/pacote-novo`),
    ).expect(201);
    const soAviso = await como(tokenAna, http().put(`/v1/pets/${petId}/racao`))
      .send({ pacoteKg: 3, empresaId: null })
      .expect(200);
    expect((soAviso.body as Racao).estoque).not.toHaveProperty('empresaId');
    const lembretes = await prisma.notificacao.findMany({
      where: { origemTipo: 'RACAO', status: 'AGENDADA' },
    });
    expect(lembretes).toHaveLength(1);
    expect(lembretes[0].mensagem).not.toContain('Reserve');
    await como(tokenAna, http().delete(`/v1/pets/${petId}/racao`)).expect(204);
    expect(
      await prisma.notificacao.count({
        where: { origemTipo: 'RACAO', status: 'AGENDADA' },
      }),
    ).toBe(0);
  });
});
