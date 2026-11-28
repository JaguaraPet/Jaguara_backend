import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { PrismaClient } from '../src/generated/prisma/client';
import { PlanosEmpresaService } from '../src/modulos/financeiro/aplicacao/planos-empresa.service';
import { GatewayAssinaturas } from '../src/modulos/financeiro/infra/gateway-assinaturas';
import { GatewayIndisponivel } from '../src/modulos/financeiro/infra/gateway-mercado-pago';
import { criarAppTeste } from './utils/app';
import { criarPrismaTeste, limparBanco } from './utils/banco';
import { cpfTeste, criarEmpresa, entrar } from './utils/cenario';

interface Plano {
  plano: string;
  status: string;
  emDia: boolean;
  diasDeTeste: number;
  limites: { usuarios: number };
  uso: { usuarios: number };
  planos: { plano: string; precoMensal: number }[];
}

describe('Planos da empresa com limite de usuários (API)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaClient;
  let token: string;
  let empresaId: string;
  let perfilId: string;

  const http = () => request(app.getHttpServer());
  const como = (r: request.Test) => r.set('Authorization', `Bearer ${token}`);
  const convidar = (n: number) =>
    como(http().post(`/v1/empresas/${empresaId}/funcionarios`)).send({
      nome: `Pessoa ${n}`,
      cpf: cpfTeste(),
      email: `pessoa${n}@exemplo.com`,
      perfilId,
    });

  beforeAll(async () => {
    prisma = criarPrismaTeste();
    await limparBanco(prisma);
    app = await criarAppTeste();
    empresaId = await criarEmpresa(app, prisma, 'dona@exemplo.com');
    token = await entrar(app, 'dona@exemplo.com');
    perfilId = (
      await prisma.perfilAcesso.findFirstOrThrow({
        where: { empresaId, nome: 'Atendente' },
      })
    ).id;
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('deve abrir o teste grátis de 14 dias com os limites do plano Equipe', async () => {
    const resposta = await como(
      http().get(`/v1/empresas/${empresaId}/plano`),
    ).expect(200);
    expect(resposta.body).toMatchObject({
      plano: 'EQUIPE',
      status: 'TESTE',
      emDia: true,
      diasDeTeste: 14,
      limites: { usuarios: 10 },
      uso: { usuarios: 1 },
    });
    expect((resposta.body as Plano).planos.map((p) => p.precoMensal)).toEqual([
      59, 119, 229,
    ]);
  });

  it('deve barrar o convite acima do limite do plano e depois do teste vencido', async () => {
    await prisma.assinaturaEmpresa.update({
      where: { empresaId },
      data: { plano: 'ESSENCIAL' },
    });
    await convidar(1).expect(201);
    await convidar(2).expect(201);
    const acima = await convidar(3).expect(409);
    expect(acima.body).toMatchObject({ codigo: 'LIMITE_DO_PLANO' });

    await prisma.assinaturaEmpresa.update({
      where: { empresaId },
      data: { plano: 'EQUIPE', testeAte: new Date(Date.now() - 86_400_000) },
    });
    const vencido = await convidar(4).expect(409);
    expect(vencido.body).toMatchObject({ codigo: 'PLANO_INATIVO' });
  });

  it('deve recusar plano menor que a equipe e assinar o plano escolhido', async () => {
    await como(http().post(`/v1/empresas/${empresaId}/plano/assinatura`))
      .send({ plano: 'GRATIS' })
      .expect(422);
    await como(http().post(`/v1/empresas/${empresaId}/plano/assinatura`))
      .send({ plano: 'ESSENCIAL' })
      .expect(201);
    const assinatura = await como(
      http().post(`/v1/empresas/${empresaId}/plano/assinatura`),
    )
      .send({ plano: 'CLINICA' })
      .expect(201);
    // Sem token do Mercado Pago, o gateway simulado ativa na hora.
    expect(assinatura.body).toMatchObject({ ativa: true });
    const plano = await como(
      http().get(`/v1/empresas/${empresaId}/plano`),
    ).expect(200);
    expect(plano.body).toMatchObject({
      plano: 'CLINICA',
      status: 'ATIVA',
      emDia: true,
    });
    await convidar(5).expect(201);
  });
  it('deve responder 503 quando o gateway não cria a assinatura', async () => {
    jest
      .spyOn(app.get(GatewayAssinaturas), 'criar')
      .mockRejectedValueOnce(new GatewayIndisponivel());
    const resposta = await como(
      http().post(`/v1/empresas/${empresaId}/plano/assinatura`),
    )
      .send({ plano: 'EQUIPE' })
      .expect(503);
    expect(resposta.body).toMatchObject({ codigo: 'GATEWAY_INDISPONIVEL' });
  });

  it('deve confirmar no gateway a assinatura pendente ao abrir o plano e de hora em hora', async () => {
    const pendente = () =>
      prisma.assinaturaEmpresa.update({
        where: { empresaId },
        data: { status: 'PENDENTE', gatewayId: 'mp-pendente-1' },
      });
    const consultar = jest
      .spyOn(app.get(GatewayAssinaturas), 'consultar')
      .mockResolvedValue({
        id: 'mp-pendente-1',
        status: 'ATIVA',
        referencia: empresaId,
        proximaCobranca: '2026-12-22T19:17:20.000Z',
      });
    await pendente();
    const plano = await como(
      http().get(`/v1/empresas/${empresaId}/plano`),
    ).expect(200);
    expect(plano.body).toMatchObject({
      status: 'ATIVA',
      periodoAte: '2026-12-22T19:17:20.000Z',
    });

    await pendente();
    await expect(app.get(PlanosEmpresaService).reconciliar()).resolves.toBe(1);
    const depois = await prisma.assinaturaEmpresa.findUniqueOrThrow({
      where: { empresaId },
    });
    expect(depois.status).toBe('ATIVA');
    consultar.mockRestore();
  });
});
