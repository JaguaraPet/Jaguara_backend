import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { PrismaClient } from '../src/generated/prisma/client';
import { ExclusaoEmpresaService } from '../src/modulos/privacidade/aplicacao/exclusao-empresa.service';
import { FilaEmailService } from '../src/modulos/notificacao/aplicacao/fila-email.service';
import { criarAppTeste } from './utils/app';
import { criarPrismaTeste, limparBanco } from './utils/banco';
import {
  criarEmpresa,
  criarProfissional,
  entrar,
  SENHA_TESTE,
} from './utils/cenario';

interface Exclusao {
  executarEm: string;
}

describe('UC-46 FA2 · Exclusão da conta da empresa com prazo de arrependimento (API)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaClient;
  let empresaId: string;
  let token: string;
  const emails: string[] = [];

  const http = () => request(app.getHttpServer());
  const como = (r: request.Test) => r.set('Authorization', `Bearer ${token}`);

  beforeAll(async () => {
    prisma = criarPrismaTeste();
    await limparBanco(prisma);
    app = await criarAppTeste();
    jest
      .spyOn(app.get(FilaEmailService), 'enviar')
      .mockImplementation((tipo) => {
        emails.push(tipo);
        return Promise.resolve();
      });
    empresaId = await criarEmpresa(
      app,
      prisma,
      'encerrar@exemplo.com',
      'Clínica Onça Pintada',
    );
    token = await entrar(app, 'encerrar@exemplo.com');
    await criarProfissional(prisma, empresaId, 'vet@exemplo.com');
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('CT-46-04: deve marcar a exclusão para 30 dias só com a senha e o nome da empresa, e deixar desistir', async () => {
    await como(
      http().post('/v1/privacidade/solicitacoes').send({
        tipo: 'EXCLUSAO_DADOS',
        senha: SENHA_TESTE,
        confirmacao: 'Outra',
      }),
    ).expect(422);
    await como(
      http().post('/v1/privacidade/solicitacoes').send({
        tipo: 'EXCLUSAO_DADOS',
        senha: 'errada',
        confirmacao: 'Clínica Onça Pintada',
      }),
    ).expect(422);
    const marcada = await como(
      http().post('/v1/privacidade/solicitacoes').send({
        tipo: 'EXCLUSAO_DADOS',
        senha: SENHA_TESTE,
        confirmacao: 'clinica onca pintada',
      }),
    ).expect(202);
    const dias =
      (new Date((marcada.body as Exclusao).executarEm).getTime() - Date.now()) /
      86_400_000;
    expect(Math.round(dias)).toBe(30);
    expect(emails).toContain('EXCLUSAO_AGENDADA');

    const situacao = await como(http().get('/v1/privacidade/exclusao')).expect(
      200,
    );
    expect(situacao.body).toMatchObject({
      executarEm: (marcada.body as Exclusao).executarEm,
    });
    await como(http().delete('/v1/privacidade/exclusao')).expect(204);
    await como(http().get('/v1/privacidade/exclusao')).expect(204);
    await como(http().delete('/v1/privacidade/exclusao')).expect(404);
  });

  it('CT-46-05: deve encerrar a conta quando o prazo acaba, guardando o histórico', async () => {
    await como(
      http().post('/v1/privacidade/solicitacoes').send({
        tipo: 'EXCLUSAO_DADOS',
        senha: SENHA_TESTE,
        confirmacao: 'Clínica Onça Pintada',
      }),
    ).expect(202);
    const exclusoes = app.get(ExclusaoEmpresaService);
    expect(await exclusoes.encerrarVencidas(new Date())).toBe(0);
    const depois = new Date(Date.now() + 31 * 86_400_000);
    expect(await exclusoes.encerrarVencidas(depois)).toBe(1);

    const conta = await prisma.usuario.findUniqueOrThrow({
      where: { id: empresaId },
      include: { empresaEnterprise: true },
    });
    expect(conta.status).toBe('INATIVA');
    expect(conta.email).toBe(`excluido-${empresaId}@anonimo.jaguara`);
    expect(conta.empresaEnterprise?.nomeFantasia).toBe('Empresa encerrada');
    const equipe = await prisma.funcionarioEnterprise.findMany({
      where: { empresaId },
    });
    expect(equipe.every((f) => !f.ativo)).toBe(true);
    expect(await prisma.sessao.count({ where: { usuarioId: empresaId } })).toBe(
      0,
    );
  });
});
