import {
  GatewayIndisponivel,
  GatewayMercadoPago,
  statusDaOrdem,
} from './gateway-mercado-pago';
import { CARTAO_RECUSADO, GatewaySimulado } from './gateway-simulado';

describe('gateways de pagamento', () => {
  const resposta = (status: number, corpo: unknown) =>
    new Response(JSON.stringify(corpo), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  const gatewayCom = (buscar: jest.Mock) =>
    new GatewayMercadoPago(
      'TEST-token',
      undefined,
      'https://mp.exemplo',
      buscar,
    );

  it('deve criar a ordem PIX com chave de idempotência e devolver o copia e cola', async () => {
    const buscar = jest.fn().mockResolvedValue(
      resposta(201, {
        id: 'ORD01',
        status: 'action_required',
        status_detail: 'waiting_transfer',
        transactions: {
          payments: [
            {
              id: 'PAY01',
              status: 'action_required',
              status_detail: 'waiting_transfer',
              payment_method: { id: 'pix', qr_code: 'pix-copia-e-cola' },
            },
          ],
        },
      }),
    );
    await expect(
      gatewayCom(buscar).criarCobranca({
        pagamentoId: 'p1',
        valor: 60,
        metodo: 'PIX',
        descricao: 'Banho - Thor',
        emailPagador: 'ana@exemplo.com',
      }),
    ).resolves.toEqual({
      codigoTransacao: 'ORD01',
      status: 'PENDENTE',
      detalhe: 'waiting_transfer',
      qrCode: 'pix-copia-e-cola',
      boleto: undefined,
    });
    const [url, opcoes] = buscar.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://mp.exemplo/v1/orders');
    const cabecalhos = opcoes.headers as Record<string, string>;
    expect(cabecalhos['X-Idempotency-Key']).toBe('p1');
    expect(cabecalhos.Authorization).toBe('Bearer TEST-token');
    expect(JSON.parse(opcoes.body as string)).toMatchObject({
      type: 'online',
      processing_mode: 'automatic',
      total_amount: '60.00',
      external_reference: 'p1',
      payer: { email: 'ana@exemplo.com' },
      transactions: {
        payments: [
          {
            amount: '60.00',
            payment_method: { id: 'pix', type: 'bank_transfer' },
          },
        ],
      },
    });
  });

  it('deve emitir o boleto com CPF e endereço e cobrar em nome da empresa com a taxa', async () => {
    const buscar = jest.fn().mockResolvedValue(
      resposta(201, {
        id: 'ORD02',
        status: 'action_required',
        transactions: {
          payments: [
            {
              status_detail: 'waiting_payment',
              date_of_expiration: '2026-11-25T23:59:59-03:00',
              payment_method: {
                ticket_url: 'https://mp/boleto',
                digitable_line: '23790000',
              },
            },
          ],
        },
      }),
    );
    const situacao = await gatewayCom(buscar).criarCobranca({
      pagamentoId: 'p2',
      valor: 100,
      metodo: 'BOLETO',
      descricao: 'Consulta',
      emailPagador: 'ana@exemplo.com',
      pagador: {
        nome: 'Ana Maria Ribeiro',
        cpf: '52998224725',
        endereco: {
          cep: '01001000',
          logradouro: 'Praça da Sé',
          numero: '',
          bairro: 'Sé',
          cidade: 'São Paulo',
          uf: 'SP',
        },
      },
      vendedor: { token: 'TOKEN-DA-EMPRESA', taxa: 2.5 },
    });
    expect(situacao.boleto).toEqual({
      url: 'https://mp/boleto',
      linhaDigitavel: '23790000',
      vencimento: '2026-11-25T23:59:59-03:00',
    });
    const [, opcoes] = buscar.mock.calls[0] as [string, RequestInit];
    expect((opcoes.headers as Record<string, string>).Authorization).toBe(
      'Bearer TOKEN-DA-EMPRESA',
    );
    expect(JSON.parse(opcoes.body as string)).toMatchObject({
      marketplace_fee: '2.50',
      payer: {
        first_name: 'Ana',
        last_name: 'Maria Ribeiro',
        identification: { type: 'CPF', number: '52998224725' },
        address: { street_number: 'S/N', state: 'SP' },
      },
      transactions: {
        payments: [
          {
            payment_method: { id: 'boleto', type: 'ticket' },
            expiration_time: 'P3D',
          },
        ],
      },
    });
  });

  it('deve mandar só o token do cartão, aceitar a recusa (402) e consultar a ordem', async () => {
    const buscar = jest
      .fn()
      .mockResolvedValueOnce(
        resposta(402, {
          id: 'ORD03',
          status: 'failed',
          transactions: {
            payments: [
              {
                status: 'failed',
                status_detail: 'rejected_insufficient_amount',
              },
            ],
          },
        }),
      )
      .mockResolvedValueOnce(
        resposta(200, { id: 'ORD04', status: 'processed' }),
      );
    const gateway = gatewayCom(buscar);
    await expect(
      gateway.criarCobranca({
        pagamentoId: 'p3',
        valor: 50,
        metodo: 'CARTAO_CREDITO',
        descricao: 'Banho',
        emailPagador: 'a@b.c',
        cartao: { token: 'tok', bandeira: 'visa', parcelas: 2 },
      }),
    ).resolves.toMatchObject({
      status: 'RECUSADO',
      detalhe: 'rejected_insufficient_amount',
    });
    expect(
      (
        JSON.parse(
          (buscar.mock.calls[0] as [string, RequestInit])[1].body as string,
        ) as {
          transactions: { payments: { payment_method: unknown }[] };
        }
      ).transactions.payments[0].payment_method,
    ).toEqual({
      id: 'visa',
      type: 'credit_card',
      token: 'tok',
      installments: 2,
    });
    await expect(
      gateway.consultar('ORD04', 'TOKEN-DA-EMPRESA'),
    ).resolves.toMatchObject({
      status: 'ACEITO',
    });
    expect((buscar.mock.calls[1] as [string])[0]).toBe(
      'https://mp.exemplo/v1/orders/ORD04',
    );
    await expect(gateway.consultar('../x')).resolves.toBeNull();
  });

  it('deve traduzir os status da ordem', () => {
    expect(statusDaOrdem('processed')).toBe('ACEITO');
    expect(statusDaOrdem('action_required')).toBe('PENDENTE');
    expect(statusDaOrdem('failed')).toBe('RECUSADO');
    expect(statusDaOrdem('expired')).toBe('CANCELADO');
    expect(statusDaOrdem('outro', 'rejected_by_bank')).toBe('RECUSADO');
  });

  it('deve tratar erro e falta de resposta como gateway indisponível', async () => {
    const erro = gatewayCom(
      jest.fn().mockResolvedValue(resposta(500, { message: 'falhou' })),
    );
    await expect(erro.consultar('ORD1')).rejects.toBeInstanceOf(
      GatewayIndisponivel,
    );
    const rede = gatewayCom(
      jest.fn().mockRejectedValue(new Error('ECONNRESET')),
    );
    await expect(
      rede.criarCobranca({
        pagamentoId: 'p',
        valor: 1,
        metodo: 'PIX',
        descricao: 'x',
        emailPagador: 'a@b.c',
      }),
    ).rejects.toBeInstanceOf(GatewayIndisponivel);
  });

  it('deve simular PIX pendente até o pagamento e recusar o cartão de teste', async () => {
    const simulado = new GatewaySimulado();
    const pix = await simulado.criarCobranca({
      pagamentoId: 'p1',
      valor: 60,
      metodo: 'PIX',
    });
    expect(pix.status).toBe('PENDENTE');
    expect(pix.qrCode).toContain('SIMULADO');
    await expect(
      simulado.criarCobranca({ pagamentoId: 'p1', valor: 60, metodo: 'PIX' }),
    ).resolves.toBe(pix);
    simulado.pagarPix(pix.codigoTransacao);
    await expect(
      simulado.consultar(pix.codigoTransacao),
    ).resolves.toMatchObject({ status: 'ACEITO' });
    const recusado = await simulado.criarCobranca({
      pagamentoId: 'p2',
      valor: 60,
      metodo: 'CARTAO_CREDITO',
      cartao: { token: CARTAO_RECUSADO },
    });
    expect(recusado.status).toBe('RECUSADO');
    const boleto = await simulado.criarCobranca({
      pagamentoId: 'p3',
      valor: 60,
      metodo: 'BOLETO',
    });
    expect(boleto.status).toBe('PENDENTE');
    expect(boleto.boleto?.linhaDigitavel).toMatch(/^23790/);
    simulado.pagarPix(boleto.codigoTransacao);
    await expect(
      simulado.consultar(boleto.codigoTransacao),
    ).resolves.toMatchObject({ status: 'ACEITO' });
    await expect(simulado.consultar('0')).resolves.toBeNull();
  });
});
