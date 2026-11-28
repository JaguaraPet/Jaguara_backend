import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { PrismaClient } from '../src/generated/prisma/client';
import { codigoTotp } from '../src/modulos/acesso/dominio/totp';
import { criarAppTeste } from './utils/app';
import { criarPrismaTeste, limparBanco } from './utils/banco';
import { criarEmpresa, entrar, SENHA_TESTE } from './utils/cenario';

describe('Verificação em duas etapas (API)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaClient;
  let token: string;
  let segredo: string;
  let recuperacao: string[];

  const http = () => request(app.getHttpServer());
  const login = (codigo?: string) =>
    http()
      .post('/v1/auth/login')
      .send({ email: 'dona@exemplo.com', senha: SENHA_TESTE, codigo });

  beforeAll(async () => {
    prisma = criarPrismaTeste();
    await limparBanco(prisma);
    app = await criarAppTeste();
    await criarEmpresa(app, prisma, 'dona@exemplo.com');
    token = await entrar(app, 'dona@exemplo.com');
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('deve ligar a segunda etapa só depois de confirmar um código do aplicativo', async () => {
    const config = await http()
      .post('/v1/conta/dois-fatores/configuracao')
      .set('Authorization', `Bearer ${token}`)
      .expect(201);
    segredo = (config.body as { segredo: string }).segredo;
    expect((config.body as { urlOtpauth: string }).urlOtpauth).toContain(
      'otpauth://totp/Jaguara',
    );
    await http()
      .post('/v1/conta/dois-fatores/ativacao')
      .set('Authorization', `Bearer ${token}`)
      .send({ codigo: '000000' })
      .expect(422);
    const ativacao = await http()
      .post('/v1/conta/dois-fatores/ativacao')
      .set('Authorization', `Bearer ${token}`)
      .send({ codigo: codigoTotp(segredo, new Date()) })
      .expect(201);
    recuperacao = (ativacao.body as { codigosRecuperacao: string[] })
      .codigosRecuperacao;
    expect(recuperacao).toHaveLength(10);
    const situacao = await http()
      .get('/v1/conta/dois-fatores')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(situacao.body).toMatchObject({ ativo: true, codigosRestantes: 10 });
  });

  it('deve pedir o código no login e recusar código errado', async () => {
    const semCodigo = await login().expect(401);
    expect(semCodigo.body).toMatchObject({ codigo: 'DOIS_FATORES_NECESSARIO' });
    const errado = await login('123456').expect(401);
    expect(errado.body).toMatchObject({
      codigo: 'CODIGO_DOIS_FATORES_INVALIDO',
    });
    const certo = await login(codigoTotp(segredo, new Date())).expect(200);
    expect(certo.body).toHaveProperty('accessToken');
  });

  it('deve aceitar cada código de recuperação uma única vez e desligar com código válido', async () => {
    await login(recuperacao[0]).expect(200);
    await login(recuperacao[0]).expect(401);
    await http()
      .post('/v1/conta/dois-fatores/desativacao')
      .set('Authorization', `Bearer ${token}`)
      .send({ codigo: recuperacao[1] })
      .expect(204);
    await login().expect(200);
  });
});
