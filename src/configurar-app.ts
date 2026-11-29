import {
  INestApplication,
  UnprocessableEntityException,
  ValidationPipe,
} from '@nestjs/common';
import helmet from 'helmet';
import { ProblemaFilter } from './compartilhado/erros/problema.filter';
import { publicarSwagger } from './compartilhado/http/swagger';
import { CABECALHO_CODIGO_2FA } from './compartilhado/auth/dois-fatores.guard';

/**
 * Configuração HTTP comum à API e aos testes: prefixo da versão (OpenAPI: /v1),
 * validação dos DTOs e erros no formato application/problem+json.
 */
export function configurarApp(app: INestApplication): INestApplication {
  // A API roda atrás do proxy do CapRover (nginx). Sem confiar nesse salto, todo mundo
  // aparece com o IP do proxy: os limites por IP viram um limite único para todos os
  // usuários e a auditoria e o consentimento (LGPD) guardam o IP errado.
  (
    app.getHttpAdapter().getInstance() as {
      set(nome: string, valor: unknown): void;
    }
  ).set('trust proxy', 1);
  // Cabeçalhos de segurança e CORS só para a web Enterprise (ADR-012, passo 1).
  // Fora de produção o CSP fica desligado para o Swagger UI carregar.
  app.use(
    helmet({
      contentSecurityPolicy:
        process.env.NODE_ENV === 'production' ? undefined : false,
    }),
  );
  app.enableCors({
    origin: (process.env.URL_WEB ?? '').split(',').filter(Boolean),
    // O código da verificação em duas etapas pedido na hora (conta do Mercado Pago) vai num
    // cabeçalho próprio: sem ele aqui, o navegador barrava o pedido e a tela ficava carregando.
    allowedHeaders: [
      'Authorization',
      'Content-Type',
      'X-Request-Id',
      CABECALHO_CODIGO_2FA,
    ],
    exposedHeaders: ['X-Request-Id'],
  });
  app.setGlobalPrefix('v1');
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      exceptionFactory: (erros) =>
        // Dados inválidos respondem 422, como no contrato OpenAPI (resposta Validacao).
        new UnprocessableEntityException({
          campos: erros.flatMap((erro) =>
            Object.values(erro.constraints ?? {}).map((mensagem) => ({
              campo: erro.property,
              mensagem,
            })),
          ),
        }),
    }),
  );
  app.useGlobalFilters(new ProblemaFilter());
  publicarSwagger(app);
  return app;
}
