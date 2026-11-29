import { Test } from '@nestjs/testing';
import request from 'supertest';
import { configurarApp } from './configurar-app';

describe('configurarApp (CORS)', () => {
  const urlWeb = process.env.URL_WEB;
  afterAll(() => {
    process.env.URL_WEB = urlWeb;
  });

  it('libera o cabeçalho do código da verificação em duas etapas, que a tela manda ao salvar a conta do Mercado Pago', async () => {
    process.env.URL_WEB = 'https://app.exemplo.com';
    const modulo = await Test.createTestingModule({}).compile();
    const app = configurarApp(modulo.createNestApplication());
    await app.init();
    const resposta = await request(app.getHttpServer())
      .options('/v1/admin/pagamentos/configuracao')
      .set('Origin', 'https://app.exemplo.com')
      .set('Access-Control-Request-Method', 'PUT')
      .set(
        'Access-Control-Request-Headers',
        'authorization,content-type,x-codigo-2fa',
      );
    expect(
      resposta.headers['access-control-allow-headers']?.toLowerCase(),
    ).toContain('x-codigo-2fa');
    await app.close();
  });
});
