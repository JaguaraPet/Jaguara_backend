import { randomBytes } from 'node:crypto';
import { Cifragem } from '../src/compartilhado/cripto/cifragem';
import { PrismaClient } from '../src/generated/prisma/client';
import { criarClinicaDemonstracao } from '../src/modulos/demonstracao/aplicacao/clinica-demonstracao';
import { INestApplication } from '@nestjs/common';
import { criarAppTeste } from './utils/app';
import { criarPrismaTeste, limparBanco } from './utils/banco';

describe('Demonstração com as fotos dos pets (integração)', () => {
  let prisma: PrismaClient;
  let app: INestApplication;

  beforeAll(async () => {
    prisma = criarPrismaTeste();
    await limparBanco(prisma);
    // A API cria os perfis e os termos de que a demonstração precisa.
    app = await criarAppTeste();
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('deve criar os pets com foto, as novas espécies e o álbum da família', async () => {
    await prisma.$transaction(
      (tx) =>
        criarClinicaDemonstracao(tx, {
          agora: new Date(),
          sufixo: 'fotos1',
          cifragem: new Cifragem(randomBytes(32).toString('base64')),
          senhaHash: null,
          comFotos: true,
        }),
      { timeout: 60_000 },
    );

    const pets = await prisma.pet.findMany({
      include: { raca: { include: { especie: true } } },
    });
    expect(
      pets.every((p) => p.fotoUrl?.startsWith('demonstracao/fotos/')),
    ).toBe(true);
    const porNome = Object.fromEntries(pets.map((p) => [p.nome, p]));
    expect(porNome['Messi'].raca?.nome).toBe('Lulu da Pomerânia');
    expect(porNome['Doce'].raca?.especie.nome).toBe('Ave');
    expect(porNome['Bolota'].raca?.nome).toBe('Axolote selvagem');
    expect(porNome['Jabuti'].raca?.nome).toBe('Jabuti-piranga');

    const album = await prisma.fotoPet.findMany({ include: { pet: true } });
    expect(album).toHaveLength(5);
    expect(album.map((f) => f.pet.nome)).toEqual(
      expect.arrayContaining(['Messi', 'Afrodite', 'Jorginho', 'Mimi']),
    );
  });

  it('deve criar a demonstração sem fotos quando o armazenamento não recebeu as imagens', async () => {
    await prisma.$transaction(
      (tx) =>
        criarClinicaDemonstracao(tx, {
          agora: new Date(),
          sufixo: 'fotos2',
          cifragem: new Cifragem(randomBytes(32).toString('base64')),
          senhaHash: null,
        }),
      { timeout: 60_000 },
    );
    const semFoto = await prisma.pet.count({ where: { fotoUrl: null } });
    expect(semFoto).toBeGreaterThan(0);
    expect(await prisma.fotoPet.count()).toBe(5);
  });
});
