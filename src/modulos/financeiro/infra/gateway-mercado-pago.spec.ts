import {
  GatewayIndisponivel,
  GatewayMercadoPago,
} from './gateway-mercado-pago';
import { GatewaySimulado } from './gateway-simulado';

describe('gateways de pagamento (Checkout Pro)', () => {
  const resposta = (status: number, corpo: unknown) =>
    new Response(JSON.stringify(corpo), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  const gatewayCom = (buscar: jest.Mock) =>
    new GatewayMercadoPago(
      'TEST-token',
      'https://api.exemplo/v1/webhooks/pagamentos',
      'https://mp.exemplo',
      buscar,
    );
  const checkout = {
    pagamentoId: 'p1',
    valor: 60,
    descricao: 'Banho - Thor',
    emailPagador: 'ana@exemplo.com',
    urlRetorno: 'https://jaguara.exemplo/pagamento-concluido',
  };

  it('CT-44-01: deve abrir a página do Mercado Pago com o nosso id e o aviso de volta', async () => {
    const buscar = jest
      .fn()
      .mockResolvedValue(
        resposta(201, { id: 'PREF1', init_point: 'https://mp/checkout/PREF1' }),
      );
    await expect(gatewayCom(buscar).criarCheckout(checkout)).resolves.toEqual({
      urlPagamento: 'https://mp/checkout/PREF1',
    });
    const [url, opcoes] = buscar.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://mp.exemplo/checkout/preferences');
    expect((opcoes.headers as Record<string, string>).Authorization).toBe(
      'Bearer TEST-token',
    );
    const corpo = JSON.parse(opcoes.body as string) as Record<string, unknown>;
    expect(corpo).toMatchObject({
      external_reference: 'p1',
      notification_url: 'https://api.exemplo/v1/webhooks/pagamentos',
      items: [expect.objectContaining({ unit_price: 60, quantity: 1 })],
    });
    expect(corpo).not.toHaveProperty('marketplace_fee');
  });

  it('deve cobrar em nome da empresa conectada, com a taxa do Jaguara', async () => {
    const buscar = jest
      .fn()
      .mockResolvedValue(
        resposta(201, { id: 'PREF2', init_point: 'https://mp/checkout/PREF2' }),
      );
    await gatewayCom(buscar).criarCheckout({
      ...checkout,
      vendedor: { token: 'TOKEN-EMPRESA', taxa: 3 },
    });
    const [, opcoes] = buscar.mock.calls[0] as [string, RequestInit];
    expect((opcoes.headers as Record<string, string>).Authorization).toBe(
      'Bearer TOKEN-EMPRESA',
    );
    expect(JSON.parse(opcoes.body as string)).toMatchObject({
      marketplace_fee: 3,
    });
  });

  it('deve consultar o pagamento do aviso e devolver o meio usado e o nosso id', async () => {
    const buscar = jest.fn().mockResolvedValue(
      resposta(200, {
        id: 123,
        status: 'approved',
        status_detail: 'accredited',
        external_reference: 'p1',
        payment_type_id: 'bank_transfer',
      }),
    );
    await expect(gatewayCom(buscar).consultar('123')).resolves.toEqual({
      codigoTransacao: '123',
      referencia: 'p1',
      status: 'ACEITO',
      metodo: 'PIX',
      detalhe: 'accredited',
    });
    // Id que não é do Mercado Pago nem chega a ser consultado.
    await expect(
      gatewayCom(buscar).consultar('aguardando-x'),
    ).resolves.toBeNull();
  });

  it('deve preferir o pagamento aprovado entre as tentativas da mesma cobrança', async () => {
    const buscar = jest.fn().mockResolvedValue(
      resposta(200, {
        results: [
          {
            id: 2,
            status: 'rejected',
            external_reference: 'p1',
            payment_type_id: 'credit_card',
          },
          {
            id: 1,
            status: 'approved',
            external_reference: 'p1',
            payment_type_id: 'credit_card',
          },
        ],
      }),
    );
    const achado = await gatewayCom(buscar).buscarPorReferencia(
      'p1',
      'TOKEN-EMPRESA',
    );
    expect(achado).toEqual(
      expect.objectContaining({
        codigoTransacao: '1',
        status: 'ACEITO',
        metodo: 'CARTAO_CREDITO',
      }),
    );
    const [url] = buscar.mock.calls[0] as [string];
    expect(url).toContain('external_reference=p1');
  });

  it('deve avisar quando o Mercado Pago falha ou não responde', async () => {
    await expect(
      gatewayCom(jest.fn().mockResolvedValue(resposta(500, {}))).criarCheckout(
        checkout,
      ),
    ).rejects.toBeInstanceOf(GatewayIndisponivel);
    await expect(
      gatewayCom(jest.fn().mockRejectedValue(new Error('rede'))).consultar('1'),
    ).rejects.toBeInstanceOf(GatewayIndisponivel);
    await expect(
      gatewayCom(jest.fn().mockResolvedValue(resposta(404, {}))).consultar('1'),
    ).resolves.toBeNull();
  });

  it('deve aprovar na hora no modo simulado, sem página', async () => {
    const simulado = new GatewaySimulado();
    const resultado = await simulado.criarCheckout(checkout);
    const aprovado = resultado.aprovado;
    expect('urlPagamento' in resultado).toBe(false);
    expect(aprovado).toEqual(
      expect.objectContaining({ referencia: 'p1', status: 'ACEITO' }),
    );
    await expect(simulado.buscarPorReferencia('p1')).resolves.toEqual(aprovado);
    await expect(
      simulado.consultar(aprovado!.codigoTransacao),
    ).resolves.toEqual(aprovado);
  });
});
