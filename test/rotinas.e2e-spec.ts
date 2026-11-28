import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { PrismaClient } from '../src/generated/prisma/client';
import { hojeBrasilia } from '../src/modulos/notificacao/dominio/lembretes';
import { criarAppTeste } from './utils/app';
import { criarPrismaTeste, limparBanco } from './utils/banco';
import { criarPet, criarTutor, entrar } from './utils/cenario';

interface Hoje {
  pets: {
    id: string;
    itens: {
      tipo: string;
      id: string;
      horario: string | null;
      previstaPara: string | null;
      feito: boolean;
      feitoPor: string | null;
    }[];
  }[];
}

describe('Criador de rotinas e tela Hoje do tutor (API)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaClient;
  let tokenAna: string;
  let tokenBia: string;
  let petId: string;
  let rotinaId: string;

  const http = () => request(app.getHttpServer());
  const como = (token: string, r: request.Test) =>
    r.set('Authorization', `Bearer ${token}`);

  beforeAll(async () => {
    prisma = criarPrismaTeste();
    await limparBanco(prisma);
    app = await criarAppTeste();
    const ana = await criarTutor(prisma, 'ana@exemplo.com', 'Ana Ribeiro');
    tokenAna = await entrar(app, 'ana@exemplo.com');
    await criarTutor(prisma, 'bia@exemplo.com', 'Bia');
    tokenBia = await entrar(app, 'bia@exemplo.com');
    petId = await criarPet(prisma, ana);
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('deve oferecer os modelos prontos, sem recomendação veterinária', async () => {
    const modelos = await como(
      tokenAna,
      http().get('/v1/rotinas/modelos'),
    ).expect(200);
    expect((modelos.body as { tipo: string }[]).map((m) => m.tipo)).toContain(
      'PASSEIO',
    );
  });

  it('deve mostrar a rotina de pesagem no dia com a ação de pesar', async () => {
    const modelos = await como(
      tokenAna,
      http().get('/v1/rotinas/modelos'),
    ).expect(200);
    expect((modelos.body as { tipo: string }[]).map((m) => m.tipo)).toContain(
      'PESAGEM',
    );
    const criada = await como(
      tokenAna,
      http().post(`/v1/pets/${petId}/rotinas`),
    )
      .send({ titulo: 'Pesar o pet', tipo: 'PESAGEM', frequencia: 'DIARIA' })
      .expect(201);
    const id = (criada.body as { id: string }).id;
    const hoje = await como(tokenAna, http().get('/v1/tutor/hoje')).expect(200);
    const item = (
      hoje.body as { pets: { itens: { id: string; acao?: string }[] }[] }
    ).pets[0].itens.find((i) => i.id === id);
    expect(item?.acao).toBe('PESAR');
    await como(tokenAna, http().delete(`/v1/rotinas/${id}`)).expect(204);
  });

  it('deve criar a rotina, programar os lembretes e recusar regra incompleta', async () => {
    await como(tokenAna, http().post(`/v1/pets/${petId}/rotinas`))
      .send({ titulo: 'Escovar', tipo: 'ESCOVACAO', frequencia: 'SEMANAL' })
      .expect(422);
    const criada = await como(
      tokenAna,
      http().post(`/v1/pets/${petId}/rotinas`),
    )
      .send({
        titulo: 'Passeio',
        tipo: 'PASSEIO',
        frequencia: 'DIARIA',
        horarios: ['23:59', '07:00'],
      })
      .expect(201);
    rotinaId = (criada.body as { id: string }).id;
    expect(criada.body).toMatchObject({
      horarios: ['07:00', '23:59'],
      dataInicio: hojeBrasilia(),
    });
    const lembretes = await prisma.notificacao.count({
      where: { origemTipo: 'ROTINA', origemId: rotinaId },
    });
    expect(lembretes).toBeGreaterThan(0);
  });

  it('deve negar a rotina do pet a quem não é responsável', async () => {
    await como(tokenBia, http().get(`/v1/pets/${petId}/rotinas`)).expect(404);
  });

  it('deve mostrar a rotina no dia e quem marcou como feito', async () => {
    await como(tokenAna, http().post(`/v1/rotinas/${rotinaId}/feitos`))
      .send({ horario: '07:00' })
      .expect(201);
    const hoje = await como(tokenAna, http().get('/v1/tutor/hoje')).expect(200);
    const itens = (hoje.body as Hoje).pets[0].itens.filter(
      (i) => i.id === rotinaId,
    );
    expect(itens).toEqual([
      expect.objectContaining({
        horario: '07:00',
        feito: true,
        feitoPor: 'Ana',
      }),
      expect.objectContaining({ horario: '23:59', feito: false }),
    ]);
  });

  it('deve registrar a dose do remédio de hoje e mostrar quem deu', async () => {
    const hoje = hojeBrasilia();
    const registro = await prisma.registroClinico.create({
      data: {
        petId,
        registradoPorId: (
          await prisma.usuario.findFirstOrThrow({
            where: { email: 'ana@exemplo.com' },
          })
        ).id,
        dataRegistro: new Date(),
        valido: true,
        tratamentoMedicamentoso: {
          create: {
            medicamento: 'Amoxicilina',
            dosagem: '1 comprimido',
            viaAdministracao: 'Oral',
            intervaloHoras: 12,
            horaPrimeiraDose: '00:30',
            dataInicio: new Date(hoje),
            status: 'ATIVO',
          },
        },
      },
    });
    const antes = await como(tokenAna, http().get('/v1/tutor/hoje')).expect(
      200,
    );
    const doses = (antes.body as Hoje).pets[0].itens.filter(
      (i) => i.tipo === 'REMEDIO',
    );
    expect(doses.map((d) => d.horario)).toEqual(['00:30', '12:30']);

    await como(tokenAna, http().post(`/v1/tratamentos/${registro.id}/doses`))
      .send({ previstaPara: doses[0].previstaPara })
      .expect(201);
    const depois = await como(tokenAna, http().get('/v1/tutor/hoje')).expect(
      200,
    );
    const dada = (depois.body as Hoje).pets[0].itens.find(
      (i) => i.tipo === 'REMEDIO' && i.horario === '00:30',
    );
    expect(dada).toMatchObject({ feito: true, feitoPor: 'Ana' });
    await como(tokenBia, http().post(`/v1/tratamentos/${registro.id}/doses`))
      .send({ previstaPara: doses[1].previstaPara })
      .expect(404);
  });

  it('deve encerrar a rotina e cancelar os lembretes pendentes', async () => {
    await como(tokenAna, http().delete(`/v1/rotinas/${rotinaId}`)).expect(204);
    const pendentes = await prisma.notificacao.count({
      where: { origemTipo: 'ROTINA', origemId: rotinaId, status: 'AGENDADA' },
    });
    expect(pendentes).toBe(0);
  });

  it('deve definir quem cuida hoje entre os responsáveis e recusar quem não é', async () => {
    const bia = await prisma.usuario.findUniqueOrThrow({
      where: { email: 'bia@exemplo.com' },
    });
    await como(tokenAna, http().put(`/v1/pets/${petId}/cuidador-hoje`))
      .send({ tutorId: bia.id })
      .expect(422);
    await prisma.responsavelPet.create({
      data: {
        petId,
        tutorId: bia.id,
        tipo: 'ADICIONAL',
        ativo: true,
        dataVinculo: new Date(),
      },
    });
    const definido = await como(
      tokenAna,
      http().put(`/v1/pets/${petId}/cuidador-hoje`),
    )
      .send({ tutorId: bia.id })
      .expect(200);
    expect(definido.body).toEqual({
      tutorId: bia.id,
      nome: 'Bia',
      souEu: false,
    });
    const hoje = await como(tokenBia, http().get('/v1/tutor/hoje')).expect(200);
    expect(
      (
        hoje.body as {
          pets: { cuidadorHoje: unknown; responsaveis: unknown[] }[];
        }
      ).pets[0],
    ).toMatchObject({
      cuidadorHoje: { nome: 'Bia', souEu: true },
    });
    const responsaveis = (
      hoje.body as { pets: { responsaveis: { nome: string }[] }[] }
    ).pets[0].responsaveis.map((r) => r.nome);
    expect(responsaveis).toContain('Ana');
  });

  it('deve escolher quem da família faz uma tarefa de hoje e avisar a pessoa', async () => {
    const bia = await prisma.tutor.findFirstOrThrow({ where: { nome: 'Bia' } });
    const passeio = await como(
      tokenAna,
      http().post(`/v1/pets/${petId}/rotinas`),
    )
      .send({
        titulo: 'Passeio da noite',
        tipo: 'PASSEIO',
        frequencia: 'DIARIA',
        horarios: ['23:30'],
      })
      .expect(201);
    type Item = {
      id: string;
      chave: string;
      responsavel: { nome: string; souEu: boolean } | null;
    };
    const itensDe = async (token: string) =>
      (
        (await como(token, http().get('/v1/tutor/hoje')).expect(200)).body as {
          pets: { itens: Item[] }[];
        }
      ).pets[0].itens;
    const item = (await itensDe(tokenAna)).find(
      (i) => i.id === (passeio.body as { id: string }).id,
    )!;
    expect(item.responsavel).toBeNull();

    await como(tokenAna, http().put(`/v1/pets/${petId}/tarefas-do-dia`))
      .send({ chave: item.chave, tutorId: bia.id })
      .expect(200);
    const daBia = (await itensDe(tokenBia)).find(
      (i) => i.chave === item.chave,
    )!;
    expect(daBia.responsavel).toMatchObject({ nome: 'Bia', souEu: true });
    expect(
      await prisma.notificacao.count({
        where: { destinatarioId: bia.id, titulo: 'Uma tarefa para você' },
      }),
    ).toBe(1);

    // Devolver: a tarefa volta a ser de quem cuida do dia.
    await como(tokenBia, http().put(`/v1/pets/${petId}/tarefas-do-dia`))
      .send({ chave: item.chave, limpar: true })
      .expect(200);
    expect(
      (await itensDe(tokenAna)).find((i) => i.chave === item.chave)!
        .responsavel,
    ).toBeNull();
    await como(tokenAna, http().put(`/v1/pets/${petId}/tarefas-do-dia`))
      .send({ chave: 'qualquer coisa' })
      .expect(422);
  });

  it('deve mostrar a foto de perfil de cada pessoa da família no dia', async () => {
    const envio = await como(tokenBia, http().post('/v1/conta/foto'))
      .send({ nomeArquivo: 'bia.png', tamanhoBytes: 2048 })
      .expect(201);
    expect((envio.body as { urlEnvio: string }).urlEnvio).toContain('contas/');
    const hoje = await como(tokenAna, http().get('/v1/tutor/hoje')).expect(200);
    const responsaveis = (
      hoje.body as {
        pets: { responsaveis: { nome: string; fotoUrl: string | null }[] }[];
      }
    ).pets[0].responsaveis;
    expect(responsaveis.find((r) => r.nome === 'Bia')?.fotoUrl).toContain(
      'contas/',
    );
    expect(responsaveis.find((r) => r.nome === 'Ana')?.fotoUrl).toBeNull();
    await como(tokenBia, http().delete('/v1/conta/foto')).expect(204);
    const conta = await como(tokenBia, http().get('/v1/conta')).expect(200);
    expect((conta.body as { fotoUrl?: string }).fotoUrl).toBeUndefined();
  });

  it('deve guardar a curva de peso, um peso por dia, e levar o último ao cadastro do pet', async () => {
    const hoje = hojeBrasilia();
    const antes = new Date(Date.parse(hoje) - 30 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    await como(tokenAna, http().post(`/v1/pets/${petId}/pesos`))
      .send({ pesoKg: 4, data: antes })
      .expect(201);
    await como(tokenAna, http().post(`/v1/pets/${petId}/pesos`))
      .send({ pesoKg: 4.3 })
      .expect(201);
    // Pesar de novo no mesmo dia troca o peso daquele dia.
    const hojeSalvo = await como(
      tokenAna,
      http().post(`/v1/pets/${petId}/pesos`),
    )
      .send({ pesoKg: 4.4, observacao: 'depois do banho' })
      .expect(201);
    expect(hojeSalvo.body).toMatchObject({
      data: hoje,
      pesoKg: 4.4,
      quem: 'Ana',
    });
    const lista = await como(
      tokenAna,
      http().get(`/v1/pets/${petId}/pesos`),
    ).expect(200);
    const pesos = (lista.body as { pesos: { data: string; pesoKg: number }[] })
      .pesos;
    expect(pesos.map((p) => [p.data, p.pesoKg])).toEqual([
      [antes, 4],
      [hoje, 4.4],
    ]);
    const pet = await prisma.pet.findUniqueOrThrow({ where: { id: petId } });
    expect(pet.pesoKg?.toNumber()).toBe(4.4);
    await como(tokenAna, http().post(`/v1/pets/${petId}/pesos`))
      .send({ pesoKg: 4, data: '2999-01-01' })
      .expect(422);
    await como(
      tokenAna,
      http().delete(
        `/v1/pets/${petId}/pesos/${(hojeSalvo.body as { id: string }).id}`,
      ),
    ).expect(204);
    const depois = await prisma.pet.findUniqueOrThrow({ where: { id: petId } });
    expect(depois.pesoKg?.toNumber()).toBe(4);
  });
});
