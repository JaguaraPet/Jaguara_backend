import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { PrismaClient } from '../src/generated/prisma/client';
import { garantirTermosPadrao } from '../src/modulos/privacidade/aplicacao/termos-padrao.service';
import { criarAppTeste } from './utils/app';
import { criarPrismaTeste, limparBanco } from './utils/banco';
import { criarAdministrador, criarTutor, entrar } from './utils/cenario';

/** CNPJ válido com a raiz escolhida (a consulta simulada decide a situação pela raiz). */
function cnpjComRaiz(raiz: string, filial = '0001'): string {
  const base = `${raiz}${filial}`;
  const dig = (b: string) => {
    const pesos =
      b.length === 12
        ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
        : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const r = [...b].reduce((t, d, i) => t + Number(d) * pesos[i], 0) % 11;
    return r < 2 ? 0 : 11 - r;
  };
  const d1 = dig(base);
  return `${base}${d1}${dig(base + d1)}`;
}

const empresa = (cnpj: string, email: string, responsavelNome?: string) => ({
  cnpj,
  razaoSocial: 'Pet Feliz Ltda.',
  nomeFantasia: 'Pet Feliz',
  tipo: 'PET_SHOP',
  email,
  senha: 'senhaForte1',
  responsavelNome,
  aceiteTermos: true,
  endereco: {
    cep: '01001000',
    logradouro: 'Praça da Sé',
    numero: '1',
    bairro: 'Sé',
    cidade: 'São Paulo',
    uf: 'SP',
  },
});

describe('Cadastro seguro da empresa (API)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaClient;
  let tokenAdmin: string;
  let tokenTutor: string;
  let emVerificacao: string;

  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    prisma = criarPrismaTeste();
    await limparBanco(prisma);
    app = await criarAppTeste();
    await garantirTermosPadrao(prisma);
    await criarAdministrador(prisma, 'admin@exemplo.com');
    tokenAdmin = await entrar(app, 'admin@exemplo.com');
    await criarTutor(prisma, 'ana@exemplo.com');
    tokenTutor = await entrar(app, 'ana@exemplo.com');
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('deve preencher os dados do CNPJ e recusar CNPJ baixado ou de outro ramo', async () => {
    const consulta = await http()
      .get(`/v1/publico/cnpj/${cnpjComRaiz('33333333')}`)
      .expect(200);
    expect(consulta.body).toMatchObject({
      encontrado: true,
      elegivel: true,
      atividade: 'Atividades veterinárias',
      endereco: { cidade: 'São Paulo' },
    });
    const baixado = await http()
      .post('/v1/auth/cadastro/empresa')
      .send(empresa(cnpjComRaiz('11111111'), 'baixada@exemplo.com'))
      .expect(422);
    expect(JSON.stringify(baixado.body)).toContain('baixada');
    await http()
      .post('/v1/auth/cadastro/empresa')
      .send(empresa(cnpjComRaiz('22222222'), 'padaria@exemplo.com'))
      .expect(422);
  });

  it('deve verificar na hora o sócio e deixar em verificação quem não é', async () => {
    const socio = await http()
      .post('/v1/auth/cadastro/empresa')
      .send(
        empresa(
          cnpjComRaiz('44444444'),
          'socia@exemplo.com',
          'Responsável Teste',
        ),
      )
      .expect(201);
    const outro = await http()
      .post('/v1/auth/cadastro/empresa')
      .send(empresa(cnpjComRaiz('55555555'), 'gerente@exemplo.com', 'Gerente'))
      .expect(201);
    emVerificacao = (outro.body as { id: string }).id;
    const situacao = await prisma.empresaEnterprise.findMany({
      where: { id: { in: [(socio.body as { id: string }).id, emVerificacao] } },
      select: { id: true, verificacao: true, cnae: true },
    });
    expect(situacao).toEqual(
      expect.arrayContaining([
        {
          id: (socio.body as { id: string }).id,
          verificacao: 'VERIFICADA',
          cnae: '7500100',
        },
        { id: emVerificacao, verificacao: 'EM_VERIFICACAO', cnae: '7500100' },
      ]),
    );
  });

  it('deve receber a contestação do CNPJ já cadastrado e mostrar ao administrador', async () => {
    const consulta = await http()
      .get(`/v1/publico/cnpj/${cnpjComRaiz('55555555')}`)
      .expect(200);
    expect(consulta.body).toMatchObject({
      jaCadastrado: true,
      elegivel: false,
    });
    await http()
      .post(`/v1/publico/cnpj/${cnpjComRaiz('55555555')}/contestacao`)
      .send({
        nome: 'Dona Verdadeira',
        email: 'dona@exemplo.com',
        mensagem: 'Sou a sócia e não fiz este cadastro.',
      })
      .expect(201);
    await http()
      .post(`/v1/publico/cnpj/${cnpjComRaiz('66666666')}/contestacao`)
      .send({ nome: 'X', email: 'x@exemplo.com', mensagem: 'Teste' })
      .expect(409);
    const painel = await http()
      .get('/v1/admin/verificacoes')
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .expect(200);
    expect(painel.body).toMatchObject({
      empresas: [{ id: emVerificacao, responsavelNome: 'Gerente' }],
      contestacoes: [{ nome: 'Dona Verdadeira' }],
    });
    await http()
      .get('/v1/admin/verificacoes')
      .set('Authorization', `Bearer ${tokenTutor}`)
      .expect(403);
  });

  it('deve aprovar a empresa e exigir o motivo para recusar', async () => {
    await http()
      .post(`/v1/admin/verificacoes/empresas/${emVerificacao}`)
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .send({ aprovada: false })
      .expect(422);
    await http()
      .post(`/v1/admin/verificacoes/empresas/${emVerificacao}`)
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .send({ aprovada: true })
      .expect(204);
    const empresaAprovada = await prisma.empresaEnterprise.findUniqueOrThrow({
      where: { id: emVerificacao },
    });
    expect(empresaAprovada.verificacao).toBe('VERIFICADA');
  });
});
