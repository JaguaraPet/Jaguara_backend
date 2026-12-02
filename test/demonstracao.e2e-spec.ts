import { createHash, randomBytes } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import request from 'supertest';
import { App } from 'supertest/types';
import { Cifragem } from '../src/compartilhado/cripto/cifragem';
import { PrismaClient } from '../src/generated/prisma/client';
import { criarClinicaDemonstracao } from '../src/modulos/demonstracao/aplicacao/clinica-demonstracao';
import { DemonstracaoService } from '../src/modulos/demonstracao/aplicacao/demonstracao.service';
import { criarAppTeste } from './utils/app';
import { criarPrismaTeste, limparBanco } from './utils/banco';

describe('Demonstração pública (integração)', () => {
  let prisma: PrismaClient;
  let app: INestApplication<App>;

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

  it('deve ter atendimentos no dia mesmo quando a demonstração abre num domingo', async () => {
    // Domingo, 22/11/2026, 8h em Brasília: antes do plantão começar.
    const domingo = new Date('2026-11-22T11:00:00Z');
    const { empresaId } = await prisma.$transaction(
      (tx) =>
        criarClinicaDemonstracao(tx, {
          agora: domingo,
          sufixo: 'domingo',
          cifragem: new Cifragem(randomBytes(32).toString('base64')),
          senhaHash: null,
        }),
      { timeout: 60_000 },
    );

    const doDia = await prisma.agendamento.findMany({
      where: {
        servico: { empresaId },
        dataHoraInicio: {
          gte: new Date('2026-11-22T03:00:00Z'),
          lt: new Date('2026-11-23T03:00:00Z'),
        },
      },
    });
    expect(doDia).toHaveLength(3);
    expect(doDia.every((a) => a.status === 'AGENDADO')).toBe(true);

    // O perfil público avisa do plantão.
    const empresa = await prisma.empresaEnterprise.findUniqueOrThrow({
      where: { id: empresaId },
    });
    expect(empresa.horarioFuncionamento).toMatch(/Domingo, plantão/);

    // A atividade da equipe já mostra quem aceitou os pedidos e registrou os atendimentos.
    const atividade = await prisma.logAuditoria.findMany({
      where: { empresaId, dataHora: { lte: domingo } },
      select: { acao: true },
    });
    expect(atividade.map((a) => a.acao)).toEqual(
      expect.arrayContaining([
        'POST /solicitacoes/:solicitacaoId/aceite',
        'POST /agendamentos/:agendamentoId/atendimento',
      ]),
    );
    expect(
      await prisma.logAuditoria.count({
        where: { empresaId, dataHora: { gt: domingo } },
      }),
    ).toBe(0);

    // A tutora da demonstração tem o PANTERA para ver o assistente virtual.
    const pantera = await prisma.assinatura.findMany({
      where: { plano: 'PANTERA', status: 'ATIVA' },
    });
    expect(pantera).toHaveLength(1);
    expect(pantera[0].dataFim?.toISOString().slice(0, 10)).toBe('2026-11-24');
  });

  it('deve montar cada tipo de estabelecimento com uma base coerente', async () => {
    const agora = new Date('2026-11-25T15:00:00Z');
    const criar = (
      tipo:
        | 'PET_SHOP'
        | 'HOTEL_PET'
        | 'CRECHE'
        | 'CASA_DE_CUIDADO'
        | 'CLINICA_VETERINARIA',
    ) =>
      prisma.$transaction(
        (tx) =>
          criarClinicaDemonstracao(tx, {
            agora,
            sufixo: `tipo-${tipo.toLowerCase()}`,
            cifragem: new Cifragem(randomBytes(32).toString('base64')),
            senhaHash: null,
            tipo,
          }),
        { timeout: 60_000 },
      );

    // Pet shop: produtos, pedidos em várias situações e um recebimento no local com justificativa.
    const petShop = await criar('PET_SHOP');
    const empresaPetShop = await prisma.empresaEnterprise.findUniqueOrThrow({
      where: { id: petShop.empresaId },
    });
    expect(empresaPetShop.tipo).toBe('PET_SHOP');
    expect(empresaPetShop.fazEntrega).toBe(true);
    expect(
      await prisma.produto.count({ where: { empresaId: petShop.empresaId } }),
    ).toBeGreaterThan(10);
    const pedidos = await prisma.pedido.findMany({
      where: { empresaId: petShop.empresaId },
    });
    expect(new Set(pedidos.map((p) => p.status))).toEqual(
      new Set(['RESERVADO', 'SEPARADO', 'ENTREGUE']),
    );
    expect(
      await prisma.pagamento.count({
        where: {
          recebedorId: petShop.empresaId,
          noLocal: true,
          justificativa: { not: null },
        },
      }),
    ).toBeGreaterThan(0);

    // Hotel e creche: estadias (uma hospedada agora, com diário) e o pacote de diárias em uso.
    for (const tipo of ['HOTEL_PET', 'CRECHE'] as const) {
      const { empresaId } = await criar(tipo);
      const estadias = await prisma.agendamento.findMany({
        where: { servico: { empresaId }, estadia: true },
        include: { registroEstadia: true },
      });
      expect(estadias.length).toBeGreaterThan(4);
      expect(
        estadias.some(
          (e) => e.entradaEm && !e.saidaEm && e.registroEstadia.length > 0,
        ),
      ).toBe(true);
      const pacote = await prisma.pacoteDiarias.findFirstOrThrow({
        where: { empresaId },
      });
      expect(pacote.diariasUsadas).toBeGreaterThan(0);
      expect(
        estadias
          .filter((e) => e.pacoteId === pacote.id)
          .every((e) => e.precoContratado.toNumber() === 0),
      ).toBe(true);
    }

    // Clínica: cada pet toma cada vacina uma vez na quinzena, e a dose aplicada está na carteira.
    const clinica = await criar('CLINICA_VETERINARIA');
    const vacinas = await prisma.agendamento.findMany({
      where: {
        servico: { empresaId: clinica.empresaId, categoria: 'VACINACAO' },
      },
      include: { servico: { select: { nome: true } } },
    });
    const chaves = vacinas.map((a) => `${a.petId}:${a.servico.nome}`);
    expect(new Set(chaves).size).toBe(chaves.length);
    for (const a of vacinas.filter((v) => v.status === 'REALIZADO')) {
      expect(
        await prisma.vacinacao.count({
          where: {
            nomeVacina: a.servico.nome,
            registroClinico: { petId: a.petId },
          },
        }),
      ).toBeGreaterThan(0);
    }
  });

  it('CT-47-02: deve desativar as contas da demonstração vencida e não abrir a sessão de novo', async () => {
    const { empresaId, tutorId } = await prisma.$transaction(
      (tx) =>
        criarClinicaDemonstracao(tx, {
          agora: new Date(),
          sufixo: 'vencida',
          cifragem: new Cifragem(randomBytes(32).toString('base64')),
          senhaHash: null,
        }),
      { timeout: 60_000 },
    );
    const codigo = 'codigo-da-demonstracao-vencida';
    await prisma.demonstracao.create({
      data: {
        empresaId,
        tutorId,
        codigoTutor: createHash('sha256').update(codigo).digest('hex'),
        expiraEm: new Date(Date.now() - 3_600_000),
      },
    });

    // Passou o prazo (48 horas por padrão): as contas ficam inativas e os dados, sem acesso.
    await expect(app.get(DemonstracaoService).expirarAntigas()).resolves.toBe(
      1,
    );
    const contas = await prisma.usuario.findMany({
      where: { id: { in: [empresaId, tutorId] } },
      select: { status: true },
    });
    expect(contas.map((c) => c.status)).toEqual(['INATIVA', 'INATIVA']);

    // O "Ver como tutor" da demonstração vencida não abre a sessão.
    const config =
      app.get<ConfigService<Record<string, unknown>>>(ConfigService);
    const real = config.get.bind(config);
    const original = (chave: string): unknown => real(chave);
    jest
      .spyOn(config, 'get')
      .mockImplementation((chave: string) =>
        chave === 'DEMONSTRACAO_HABILITADA' ? true : original(chave),
      );
    const resposta = await request(app.getHttpServer())
      .post('/v1/demonstracao/tutor')
      .send({ codigo })
      .expect(410);
    expect(resposta.body).toMatchObject({ title: 'Esta demonstração expirou' });
    jest.restoreAllMocks();
  });

  it('deve pôr a tutora da demonstração do tutor como cliente de uma empresa de cada tipo', async () => {
    const config =
      app.get<ConfigService<Record<string, unknown>>>(ConfigService);
    const real = config.get.bind(config);
    jest
      .spyOn(config, 'get')
      .mockImplementation((chave: string) =>
        chave === 'DEMONSTRACAO_HABILITADA' ? true : real(chave),
      );
    const inicio = Date.now();
    const criada = await app
      .get(DemonstracaoService)
      .criar('127.0.0.1', 'CLINICA_VETERINARIA', true);
    jest.restoreAllMocks();
    // Cinco empresas montadas na hora: precisa caber na espera de quem clica.
    expect(Date.now() - inicio).toBeLessThan(45_000);

    const registros = await prisma.demonstracao.findMany({
      where: { empresa: { slug: { not: { startsWith: 'tipo-' } } } },
      orderBy: { criadoEm: 'asc' },
      include: { empresa: { select: { tipo: true } } },
    });
    const daTutora = registros.filter(
      (r) => r.tutorId === registros[registros.length - 1].tutorId,
    );
    expect(daTutora.map((r) => r.empresa.tipo).sort()).toEqual([
      'CASA_DE_CUIDADO',
      'CLINICA_VETERINARIA',
      'CRECHE',
      'HOTEL_PET',
      'PET_SHOP',
    ]);
    const tutorId = daTutora[0].tutorId;
    expect(await prisma.cliente.count({ where: { tutorId } })).toBe(5);

    // Os pets são os mesmos em todas: carteira, PANTERA e termos não se repetem.
    const pets = await prisma.responsavelPet.findMany({
      where: { tutorId },
      include: { pet: { select: { nome: true } } },
    });
    expect(pets.map((p) => p.pet.nome).sort()).toEqual([
      'Afrodite',
      'Bolota',
      'Doce',
      'Messi',
    ]);
    const bento = pets.find((p) => p.pet.nome === 'Messi')!.petId;
    expect(
      await prisma.vacinacao.count({
        where: { registroClinico: { petId: bento } },
      }),
    ).toBe(2);
    expect(await prisma.assinatura.count({ where: { tutorId } })).toBe(1);
    expect(await prisma.clientePet.count({ where: { petId: bento } })).toBe(5);

    // O Messi só se hospeda no hotel, e fora dele não tem horário enquanto está lá.
    const doBento = await prisma.agendamento.findMany({
      where: { petId: bento, status: { not: 'CANCELADO' } },
      include: { servico: { select: { empresa: { select: { tipo: true } } } } },
    });
    const noHotel = doBento.filter((a) => a.estadia);
    expect(noHotel.length).toBeGreaterThan(0);
    expect(noHotel.every((a) => a.servico.empresa.tipo === 'HOTEL_PET')).toBe(
      true,
    );
    const foraDoHotel = doBento.filter(
      (a) => a.servico.empresa.tipo !== 'HOTEL_PET',
    );
    for (const a of foraDoHotel) {
      for (const h of noHotel) {
        expect(
          a.dataHoraInicio < h.dataHoraFim && a.dataHoraFim > h.dataHoraInicio,
        ).toBe(false);
      }
    }

    // Só a primeira entra pelo código; as outras expiram junto.
    expect(criada.codigoTutor).toBeTruthy();
    await prisma.demonstracao.updateMany({
      where: { tutorId },
      data: { expiraEm: new Date(Date.now() - 1000) },
    });
    await expect(app.get(DemonstracaoService).expirarAntigas()).resolves.toBe(
      5,
    );
  });
});
