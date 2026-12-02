import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { PrismaClient } from '../src/generated/prisma/client';
import {
  assinaturaWebhook,
  GATEWAY_PAGAMENTO,
} from '../src/modulos/financeiro/dominio/pagamento';
import type { GatewayRoteado } from '../src/modulos/financeiro/infra/gateway.provider';
import type { GatewaySimulado } from '../src/modulos/financeiro/infra/gateway-simulado';
import { FilaEmailService } from '../src/modulos/notificacao/aplicacao/fila-email.service';
import { criarAppTeste } from './utils/app';
import { criarPrismaTeste, limparBanco } from './utils/banco';
import {
  criarEmpresa,
  criarPet,
  criarProfissional,
  criarTutor,
  entrar,
} from './utils/cenario';

// O mesmo segredo que test/setup/variaveis.ts define antes de a configuração da API carregar.
const SEGREDO = 'segredo-webhook-teste';

/** Próxima segunda-feira depois de hoje, no formato AAAA-MM-DD. */
function proximaSegunda(): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + 1);
  while (d.getUTCDay() !== 1) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

interface Detalhe {
  status: string;
  agendamento?: {
    id: string;
    precoContratado: number;
    status: string;
    pagamento?: string;
  };
  historico: { statusNovo: string }[];
}

/**
 * Integração dos módulos de agendamento, atendimento e pagamento (JAG-203): o mesmo pedido passa
 * pela solicitação do tutor (DS-02), o aceite da empresa (DS-03), o pagamento confirmado por
 * webhook (DS-05) e o registro do atendimento (DS-04), conferindo o que cada módulo grava.
 */
describe('Integração · agendamento, atendimento e pagamento (API)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaClient;
  let gateway: GatewaySimulado;
  let empresaId: string;
  let profissionalId: string;
  let tokenEmpresa: string;
  let tokenAna: string;
  let tokenBia: string;
  let petAna: string;
  let petBia: string;
  let banho: string;
  let hidratacao: string;
  let solicitacaoAna: string;
  let solicitacaoBia: string;
  let agendamentoId: string;
  const emails: string[] = [];
  const dia = proximaSegunda();
  const as15h = new Date(`${dia}T15:00:00-03:00`).toISOString();

  const http = () => request(app.getHttpServer());
  const como = (token: string, r: request.Test) =>
    r.set('Authorization', `Bearer ${token}`);
  const servico = (nome: string, preco: number) => ({
    nome,
    descricao: `${nome} com produtos neutros`,
    categoria: 'BANHO_TOSA',
    preco,
    duracaoMinutos: 60,
    ativo: true,
  });
  const webhook = (dataId: string) => {
    const ts = String(Date.now());
    const requestId = `req-${ts}`;
    const v1 = assinaturaWebhook(SEGREDO, { dataId, requestId, ts });
    return http()
      .post(`/v1/webhooks/pagamentos?data.id=${dataId}&type=payment`)
      .set('x-signature', `ts=${ts},v1=${v1}`)
      .set('x-request-id', requestId)
      .send({
        type: 'payment',
        action: 'payment.updated',
        data: { id: dataId },
      });
  };
  const detalhe = async (token: string, id: string) =>
    (await como(token, http().get(`/v1/solicitacoes/${id}`)).expect(200))
      .body as Detalhe;

  beforeAll(async () => {
    delete process.env.MP_ACCESS_TOKEN;
    prisma = criarPrismaTeste();
    await limparBanco(prisma);
    app = await criarAppTeste();
    gateway = app.get<GatewayRoteado>(GATEWAY_PAGAMENTO).simulado;
    gateway.aprovarNaHora = false;
    jest
      .spyOn(app.get(FilaEmailService), 'enviar')
      .mockImplementation((tipo) => {
        emails.push(tipo);
        return Promise.resolve();
      });

    empresaId = await criarEmpresa(app, prisma, 'cheiroso@exemplo.com');
    tokenEmpresa = await entrar(app, 'cheiroso@exemplo.com');
    profissionalId = await criarProfissional(
      prisma,
      empresaId,
      'tosador@exemplo.com',
      'Léo',
    );
    await prisma.horarioAtuacao.create({
      data: {
        diaSemana: 'SEGUNDA',
        horaInicio: new Date('1970-01-01T14:00:00Z'),
        horaFim: new Date('1970-01-01T18:00:00Z'),
        funcionarioId: profissionalId,
      },
    });
    petAna = await criarPet(
      prisma,
      await criarTutor(prisma, 'ana@exemplo.com', 'Ana'),
      'Julieta',
    );
    petBia = await criarPet(
      prisma,
      await criarTutor(prisma, 'bia@exemplo.com', 'Bia'),
      'Jorginho',
    );
    tokenAna = await entrar(app, 'ana@exemplo.com');
    tokenBia = await entrar(app, 'bia@exemplo.com');
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('a empresa monta o catálogo e o tutor vê o horário livre (UC-38, RN40)', async () => {
    banho = (
      (
        await como(
          tokenEmpresa,
          http()
            .post(`/v1/empresas/${empresaId}/servicos`)
            .send(servico('Banho', 60)),
        ).expect(201)
      ).body as { id: string }
    ).id;
    hidratacao = (
      (
        await como(
          tokenEmpresa,
          http()
            .post(`/v1/empresas/${empresaId}/servicos`)
            .send(servico('Hidratação', 25)),
        ).expect(201)
      ).body as { id: string }
    ).id;
    const livres = await como(
      tokenAna,
      http().get(`/v1/servicos/${banho}/horarios-disponiveis?data=${dia}`),
    ).expect(200);
    expect(livres.body as string[]).toContain(as15h);
  });

  it('DS-02: dois tutores pedem o mesmo horário e os pedidos ficam pendentes', async () => {
    solicitacaoAna = (
      (
        await como(
          tokenAna,
          http().post('/v1/solicitacoes').send({
            servicoId: banho,
            petId: petAna,
            dataHoraDesejada: as15h,
            observacoes: 'Tem medo de secador',
          }),
        ).expect(201)
      ).body as { id: string }
    ).id;
    solicitacaoBia = (
      (
        await como(
          tokenBia,
          http().post('/v1/solicitacoes').send({
            servicoId: banho,
            petId: petBia,
            dataHoraDesejada: as15h,
          }),
        ).expect(201)
      ).body as { id: string }
    ).id;
    const pendentes = await como(
      tokenEmpresa,
      http().get('/v1/solicitacoes?status=PENDENTE'),
    ).expect(200);
    expect(
      (pendentes.body as { pet: string }[]).map((s) => s.pet).sort(),
    ).toEqual(['Jorginho', 'Julieta']);
  });

  it('DS-03 e RN27: o aceite cria o agendamento pelo preço vigente, que não muda depois', async () => {
    await como(
      tokenEmpresa,
      http().patch(`/v1/servicos/${banho}`).send(servico('Banho', 70)),
    ).expect(200);
    const aceito = await como(
      tokenEmpresa,
      http()
        .post(`/v1/solicitacoes/${solicitacaoAna}/aceite`)
        .send({ profissionalId }),
    ).expect(200);
    agendamentoId = (aceito.body as { id: string }).id;
    expect(aceito.body).toMatchObject({
      status: 'AGENDADO',
      precoContratado: 70,
      profissionalId,
    });
    await como(
      tokenEmpresa,
      http().patch(`/v1/servicos/${banho}`).send(servico('Banho', 90)),
    ).expect(200);

    const visto = await detalhe(tokenAna, solicitacaoAna);
    expect(visto.status).toBe('ACEITA');
    expect(visto.agendamento).toMatchObject({
      id: agendamentoId,
      precoContratado: 70,
    });
    expect(emails).toContain('SOLICITACAO_RESPONDIDA');
  });

  it('RN14 e RN29: o mesmo profissional no mesmo horário é recusado e o pedido segue pendente', async () => {
    await como(
      tokenEmpresa,
      http()
        .post(`/v1/solicitacoes/${solicitacaoBia}/aceite`)
        .send({ profissionalId }),
    ).expect(409);
    expect((await detalhe(tokenBia, solicitacaoBia)).status).toBe('PENDENTE');
    await como(
      tokenEmpresa,
      http()
        .post(`/v1/solicitacoes/${solicitacaoBia}/recusa`)
        .send({ motivo: 'Horário ocupado; temos vaga às 16h.' }),
    ).expect(204);
    expect((await detalhe(tokenBia, solicitacaoBia)).status).toBe('RECUSADA');
  });

  it('DS-05: o pagamento na página do Mercado Pago só vale depois do webhook e aparece para o tutor e para a empresa', async () => {
    const cobranca = await como(
      tokenAna,
      http().post('/v1/pagamentos').send({ agendamentoId }),
    ).expect(201);
    const pix = cobranca.body as {
      id: string;
      codigoTransacao: string;
      valor: number;
      status: string;
    };
    expect(pix).toMatchObject({ status: 'PENDENTE', valor: 70 });
    expect(
      (await detalhe(tokenAna, solicitacaoAna)).agendamento?.pagamento,
    ).toBe('PENDENTE');

    await webhook(gateway.pagar(pix.id)!).expect(200);

    expect(
      (await detalhe(tokenAna, solicitacaoAna)).agendamento?.pagamento,
    ).toBe('ACEITO');
    const recebidos = await como(
      tokenEmpresa,
      http().get('/v1/pagamentos?status=ACEITO'),
    ).expect(200);
    expect(recebidos.body).toEqual([
      expect.objectContaining({ id: pix.id, valor: 70, status: 'ACEITO' }),
    ]);
    expect(emails).toContain('PAGAMENTO_CONFIRMADO');
  });

  it('DS-04: o atendimento cobra o contratado mais o extra e conclui o agendamento', async () => {
    // O atendimento só é registrado depois do horário: o teste leva o agendamento para ontem.
    const ontem = new Date(Date.now() - 86_400_000);
    await prisma.agendamento.update({
      where: { id: agendamentoId },
      data: {
        dataHoraInicio: ontem,
        dataHoraFim: new Date(ontem.getTime() + 3_600_000),
      },
    });
    const registro = await como(
      tokenEmpresa,
      http()
        .post(`/v1/agendamentos/${agendamentoId}/atendimento`)
        .send({
          procedimentosRealizados: 'Banho e secagem com toalha',
          observacoesClinicas: 'Pele sem alterações',
          itens: [
            { servicoId: banho, quantidade: 1 },
            {
              servicoId: hidratacao,
              quantidade: 1,
              observacao: 'Pelo ressecado',
            },
          ],
        }),
    ).expect(201);
    expect(registro.body).toMatchObject({ status: 'FINALIZADO', total: 95 });
    expect(
      (
        registro.body as {
          itens: { servicoId: string; valorUnitario: number }[];
        }
      ).itens,
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ servicoId: banho, valorUnitario: 70 }),
        expect.objectContaining({ servicoId: hidratacao, valorUnitario: 25 }),
      ]),
    );
    const agendamento = await prisma.agendamento.findUniqueOrThrow({
      where: { id: agendamentoId },
    });
    expect(agendamento.status).toBe('REALIZADO');
    const linha = await como(
      tokenAna,
      http().get(`/v1/pets/${petAna}/linha-do-tempo`),
    ).expect(200);
    expect(
      (linha.body as { tipo: string }[]).some((i) => i.tipo === 'ATENDIMENTO'),
    ).toBe(true);
  });
});
