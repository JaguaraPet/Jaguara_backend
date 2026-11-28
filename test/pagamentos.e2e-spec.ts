import { INestApplication } from '@nestjs/common';
import { io, Socket } from 'socket.io-client';
import request from 'supertest';
import { App } from 'supertest/types';
import { PrismaClient } from '../src/generated/prisma/client';
import {
  assinaturaWebhook,
  GATEWAY_PAGAMENTO,
} from '../src/modulos/financeiro/dominio/pagamento';
import type { GatewayRoteado } from '../src/modulos/financeiro/infra/gateway.provider';
import { PagamentosService } from '../src/modulos/financeiro/aplicacao/pagamentos.service';
import type { GatewaySimulado } from '../src/modulos/financeiro/infra/gateway-simulado';
import { FilaEmailService } from '../src/modulos/notificacao/aplicacao/fila-email.service';
import { criarAppTeste } from './utils/app';
import { criarPrismaTeste, limparBanco } from './utils/banco';
import { criarEmpresa, criarTutor, entrar } from './utils/cenario';

interface Pagamento {
  id: string;
  codigoTransacao: string;
  status: string;
  valor: number;
  metodo: string;
  urlPagamento?: string;
}

const SEGREDO = 'segredo-webhook-teste';

describe('UC-44 · Pagamento na página do Mercado Pago com webhook (API)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaClient;
  let gateway: GatewaySimulado;
  let tokenAna: string;
  let tokenEmpresa: string;
  let empresa: Socket;
  let banho: string;
  let tosa: string;
  let vacina: string;
  const emails: string[] = [];

  const http = () => request(app.getHttpServer());
  const pagar = (corpo: object, token = tokenAna) =>
    http()
      .post('/v1/pagamentos')
      .set('Authorization', `Bearer ${token}`)
      .send(corpo);

  /** Webhook como o Mercado Pago manda: data.id na URL e assinatura no cabeçalho. */
  const webhook = (dataId: string, segredo = SEGREDO) => {
    const ts = String(Date.now());
    const requestId = `req-${ts}`;
    const v1 = assinaturaWebhook(segredo, { dataId, requestId, ts });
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

  beforeAll(async () => {
    delete process.env.MP_ACCESS_TOKEN;
    process.env.MP_WEBHOOK_SEGREDO = SEGREDO;
    prisma = criarPrismaTeste();
    await limparBanco(prisma);
    app = await criarAppTeste();
    await app.listen(0);
    gateway = app.get<GatewayRoteado>(GATEWAY_PAGAMENTO).simulado;
    // A cobrança fica aberta até o tutor "pagar" na página simulada.
    gateway.aprovarNaHora = false;
    jest
      .spyOn(app.get(FilaEmailService), 'enviar')
      .mockImplementation((tipo) => {
        emails.push(tipo);
        return Promise.resolve();
      });

    const empresaId = await criarEmpresa(app, prisma, 'petshop@exemplo.com');
    tokenEmpresa = await entrar(app, 'petshop@exemplo.com');
    const anaId = await criarTutor(prisma, 'ana@exemplo.com', 'Ana');
    tokenAna = await entrar(app, 'ana@exemplo.com');
    const especie = await prisma.especie.create({ data: { nome: 'Cachorro' } });
    const raca = await prisma.raca.create({
      data: { nome: 'SRD', especieId: especie.id },
    });
    const pet = await prisma.pet.create({
      data: {
        nome: 'Thor',
        racaId: raca.id,
        sexo: 'MACHO',
        castrado: true,
        status: 'ATIVO',
        responsavelPet: {
          create: {
            tutorId: anaId,
            tipo: 'PRINCIPAL',
            ativo: true,
            dataVinculo: new Date(),
          },
        },
      },
    });
    const agendar = async (nome: string, preco: number, horas: number) => {
      const servico = await prisma.servico.create({
        data: {
          empresaId,
          nome,
          descricao: nome,
          categoria: 'BANHO_TOSA',
          preco,
          duracaoMinutos: 60,
          ativo: true,
        },
      });
      const inicio = new Date(Date.now() + horas * 3_600_000);
      const agendamento = await prisma.agendamento.create({
        data: {
          servicoId: servico.id,
          petId: pet.id,
          dataHoraInicio: inicio,
          dataHoraFim: new Date(inicio.getTime() + 3_600_000),
          precoContratado: preco,
          status: 'AGENDADO',
          criadoEm: new Date(),
        },
      });
      return agendamento.id;
    };
    banho = await agendar('Banho', 60, 48);
    tosa = await agendar('Tosa', 80, 72);
    vacina = await agendar('Vacina', 120, 96);

    const url = (await app.getUrl()).replace('[::1]', 'localhost');
    empresa = io(`${url}/tempo-real`, {
      auth: { token: tokenEmpresa },
      transports: ['websocket'],
      reconnection: false,
    });
    await new Promise((resolve) => empresa.once('conectado', resolve));
  });

  afterAll(async () => {
    empresa.disconnect();
    await app.close();
    await prisma.$disconnect();
  });

  it('CT-44-01: deve abrir a página e aceitar só depois do aviso assinado do Mercado Pago', async () => {
    const criado = await pagar({ agendamentoId: banho }).expect(201);
    const cobranca = criado.body as Pagamento;
    expect(cobranca).toMatchObject({
      status: 'PENDENTE',
      valor: 60,
      metodo: 'MERCADO_PAGO',
    });
    expect(cobranca.urlPagamento).toContain('pagamento.simulado.invalid');

    // Abrir de novo reaproveita a mesma cobrança.
    const deNovo = (await pagar({ agendamentoId: banho }).expect(201))
      .body as Pagamento;
    expect(deNovo.id).toBe(cobranca.id);

    // O tutor paga na página; o aviso com assinatura errada é recusado.
    const pago = gateway.pagar(cobranca.id)!;
    await webhook(pago, 'segredo-errado').expect(401);
    expect(
      (await prisma.pagamento.findUniqueOrThrow({ where: { id: cobranca.id } }))
        .status,
    ).toBe('PENDENTE');
    const avisoEmpresa = new Promise((resolve) =>
      empresa.once('pagamento:atualizado', resolve),
    );
    await webhook(pago).expect(200);
    await expect(avisoEmpresa).resolves.toMatchObject({
      status: 'ACEITO',
      metodo: 'PIX',
    });
    const gravado = await prisma.pagamento.findUniqueOrThrow({
      where: { id: cobranca.id },
    });
    expect(gravado).toMatchObject({
      status: 'ACEITO',
      metodo: 'PIX',
      codigoTransacao: pago,
    });
    expect(gravado.dataConfirmacao).not.toBeNull();

    // Aviso repetido: idempotente, sem novo e-mail; e não cobra duas vezes.
    await webhook(pago).expect(200);
    expect(emails.filter((e) => e === 'PAGAMENTO_CONFIRMADO')).toHaveLength(1);
    const repetido = await pagar({ agendamentoId: banho }).expect(409);
    expect(repetido.body).toMatchObject({ codigo: 'PAGAMENTO_JA_REALIZADO' });
  });

  it('CT-44-02: o cartão recusado na página deixa tentar de novo', async () => {
    const primeira = (await pagar({ agendamentoId: tosa }).expect(201))
      .body as Pagamento;
    await webhook(gateway.pagar(primeira.id, 'RECUSADO')!).expect(200);
    expect(
      (await prisma.pagamento.findUniqueOrThrow({ where: { id: primeira.id } }))
        .status,
    ).toBe('RECUSADO');
    const segunda = (await pagar({ agendamentoId: tosa }).expect(201))
      .body as Pagamento;
    expect(segunda.id).not.toBe(primeira.id);
    await webhook(gateway.pagar(segunda.id)!).expect(200);
    expect(
      (await prisma.pagamento.findUniqueOrThrow({ where: { id: segunda.id } }))
        .status,
    ).toBe('ACEITO');
  });

  it('deve confirmar pela conferência de hora em hora quando o aviso se perde', async () => {
    const cobranca = (await pagar({ agendamentoId: vacina }).expect(201))
      .body as Pagamento;
    gateway.pagar(cobranca.id);
    // Passou o tempo de espera do webhook.
    await prisma.pagamento.update({
      where: { id: cobranca.id },
      data: { dataHora: new Date(Date.now() - 20 * 60_000) },
    });
    expect(
      await app.get(PagamentosService).reconciliar(),
    ).toBeGreaterThanOrEqual(1);
    expect(
      (await prisma.pagamento.findUniqueOrThrow({ where: { id: cobranca.id } }))
        .status,
    ).toBe('ACEITO');
  });

  it('deve recusar pedido sem o que pagar, de quem não é tutor e sem login', async () => {
    await pagar({}).expect(422);
    await pagar({ agendamentoId: banho }, tokenEmpresa).expect(403);
    await http()
      .post('/v1/pagamentos')
      .send({ agendamentoId: banho })
      .expect(401);
  });
});
