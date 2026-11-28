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

describe('Passeios com trajeto (API)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaClient;
  let tokenAna: string;
  let tokenVet: string;
  let empresaId: string;
  let petId: string;
  let rotinaId: string;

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
    await compartilhar(prisma, petId, empresaId, ['PERFIL_BASICO', 'ROTINAS']);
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

  it('deve salvar o passeio com a distância pelo trajeto, descartar saltos do GPS e marcar a rotina', async () => {
    const fim = new Date();
    const inicio = new Date(fim.getTime() - 20 * 60_000);
    const salvo = await como(
      tokenAna,
      http().post(`/v1/pets/${petId}/passeios`),
    )
      .send({
        inicio: inicio.toISOString(),
        fim: fim.toISOString(),
        duracaoSegundos: 1100,
        // ~111 m para o norte, um salto de ~11 km (erro do GPS) e mais ~111 m.
        trajeto: [
          [-23.5, -46.6],
          [-23.499, -46.6],
          [-23.4, -46.6],
          [-23.498, -46.6],
        ],
        marcas: [
          { tipo: 'XIXI', lat: -23.499, lng: -46.6, em: fim.toISOString() },
        ],
        observacao: 'Encontrou outro cão',
      })
      .expect(201);
    expect(salvo.body).toMatchObject({
      duracaoSegundos: 1100,
      quem: 'Ana',
      marcas: [{ tipo: 'XIXI' }],
    });
    const corpo = salvo.body as { distanciaMetros: number; trajeto: unknown[] };
    expect(corpo.trajeto).toHaveLength(3);
    expect(corpo.distanciaMetros).toBeGreaterThan(200);
    expect(corpo.distanciaMetros).toBeLessThan(250);
    const feitos = await prisma.registroRotina.count({ where: { rotinaId } });
    expect(feitos).toBe(1);
    const lista = await como(
      tokenAna,
      http().get(`/v1/pets/${petId}/passeios`),
    ).expect(200);
    expect(lista.body).toMatchObject({
      semana: { passeios: 1, segundos: 1100 },
    });
  });

  it('deve recusar passeio que termina no futuro', async () => {
    const amanha = new Date(Date.now() + 86_400_000);
    await como(tokenAna, http().post(`/v1/pets/${petId}/passeios`))
      .send({
        inicio: new Date().toISOString(),
        fim: amanha.toISOString(),
        trajeto: [],
      })
      .expect(422);
  });

  it('deve mostrar à clínica (escopo Rotinas) só o resumo da semana, sem o trajeto', async () => {
    const perfil = await como(
      tokenVet,
      http().get(`/v1/empresas/${empresaId}/pets/${petId}/perfil`),
    ).expect(200);
    expect(perfil.body).toMatchObject({
      passeiosDaSemana: { passeios: 1, segundos: 1100 },
    });
    expect(JSON.stringify(perfil.body)).not.toContain('trajeto');
    await como(tokenVet, http().get(`/v1/pets/${petId}/passeios`)).expect(403);
  });

  it('deve aceitar xixi e cocô sem GPS (só contam) e descartar marca com meio lugar', async () => {
    const fim = new Date();
    const inicio = new Date(fim.getTime() - 15 * 60_000);
    const salvo = await como(
      tokenAna,
      http().post(`/v1/pets/${petId}/passeios`),
    )
      .send({
        inicio: inicio.toISOString(),
        fim: fim.toISOString(),
        trajeto: [],
        marcas: [
          { tipo: 'COCO', em: fim.toISOString() },
          { tipo: 'XIXI', lat: -23.5, em: fim.toISOString() },
        ],
      })
      .expect(201);
    expect((salvo.body as { marcas: object[] }).marcas).toEqual([
      { tipo: 'COCO', em: fim.toISOString() },
    ]);
  });

  it('deve trazer cada passeio do ano no histórico completo da clínica, ainda sem o trajeto', async () => {
    const perfil = await como(
      tokenVet,
      http().get(
        `/v1/empresas/${empresaId}/pets/${petId}/perfil?historico=completo`,
      ),
    ).expect(200);
    const corpo = perfil.body as {
      passeios: { duracaoSegundos: number }[];
      passeiosDaSemana: { passeios: number };
    };
    expect(corpo.passeios).toHaveLength(2);
    expect(corpo.passeiosDaSemana.passeios).toBe(2);
    expect(JSON.stringify(perfil.body)).not.toContain('trajeto');
    // Sem o histórico completo, a lista de passeios não vem.
    const curto = await como(
      tokenVet,
      http().get(`/v1/empresas/${empresaId}/pets/${petId}/perfil`),
    ).expect(200);
    expect((curto.body as { passeios?: unknown }).passeios).toBeUndefined();
  });
});
