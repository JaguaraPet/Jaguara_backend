import { Logger } from '@nestjs/common';
import {
  GatewayPagamento,
  metodoDoGateway,
  NovoCheckout,
  SituacaoPagamentoGateway,
  statusDoGateway,
} from '../dominio/pagamento';

/** Falha de comunicação com o gateway: o pagamento fica PENDENTE (ARQ-03, seção 3.1). */
export class GatewayIndisponivel extends Error {}

interface PagamentoMercadoPago {
  id: number | string;
  status: string;
  status_detail?: string;
  external_reference?: string;
  payment_type_id?: string;
}

interface Preferencia {
  id: string;
  init_point: string;
}

const URL_PADRAO = 'https://api.mercadopago.com';
const reais = (v: number) => Math.round(v * 100) / 100;

/**
 * Mercado Pago pelo Checkout Pro: a preferência leva o tutor à página do Mercado Pago, onde ele
 * escolhe PIX, cartão, boleto ou saldo. Com a conta da empresa conectada (marketplace), a
 * preferência é criada com o token dela e o dinheiro cai direto na empresa, com a taxa da
 * plataforma em marketplace_fee.
 */
export class GatewayMercadoPago implements GatewayPagamento {
  readonly nome = 'mercado-pago';
  private readonly log = new Logger(GatewayMercadoPago.name);

  constructor(
    private readonly tokenAcesso: string,
    private readonly urlNotificacao: string | undefined,
    private readonly urlBase = URL_PADRAO,
    private readonly buscar: typeof fetch = (entrada, opcoes) =>
      globalThis.fetch(entrada, opcoes),
  ) {}

  async criarCheckout(c: NovoCheckout) {
    const taxa = c.vendedor?.taxa ?? 0;
    const preferencia = await this.chamar<Preferencia>(
      '/checkout/preferences',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Idempotency-Key': `${c.pagamentoId}-${reais(c.valor)}`,
        },
        body: JSON.stringify({
          external_reference: c.pagamentoId,
          items: [
            {
              id: c.pagamentoId,
              title: c.descricao.slice(0, 250),
              quantity: 1,
              currency_id: 'BRL',
              unit_price: reais(c.valor),
            },
          ],
          payer: { email: c.emailPagador },
          back_urls: {
            success: c.urlRetorno,
            pending: c.urlRetorno,
            failure: c.urlRetorno,
          },
          auto_return: 'approved',
          // Boleto e PIX vencem: o pagamento pendente é conferido de hora em hora.
          date_of_expiration: new Date(
            Date.now() + 3 * 86_400_000,
          ).toISOString(),
          ...(this.urlNotificacao
            ? { notification_url: this.urlNotificacao }
            : {}),
          ...(taxa > 0 ? { marketplace_fee: reais(taxa) } : {}),
          statement_descriptor: 'JAGUARA',
        }),
      },
      c.vendedor?.token,
    );
    if (!preferencia?.init_point) throw new GatewayIndisponivel();
    return { urlPagamento: preferencia.init_point };
  }

  async consultar(codigoTransacao: string, tokenVendedor?: string) {
    if (!/^\d+$/.test(codigoTransacao)) return null;
    const p = await this.chamar<PagamentoMercadoPago>(
      `/v1/payments/${codigoTransacao}`,
      { method: 'GET' },
      tokenVendedor,
    );
    return p ? this.situacao(p) : null;
  }

  async buscarPorReferencia(pagamentoId: string, tokenVendedor?: string) {
    const r = await this.chamar<{ results?: PagamentoMercadoPago[] }>(
      `/v1/payments/search?sort=date_created&criteria=desc&external_reference=${encodeURIComponent(pagamentoId)}`,
      { method: 'GET' },
      tokenVendedor,
    );
    // Um aprovado vale mais que as tentativas recusadas antes dele.
    const lista = r?.results ?? [];
    const melhor =
      lista.find((p) => p.status === 'approved') ??
      lista.find((p) => p.status === 'pending' || p.status === 'in_process') ??
      lista[0];
    return melhor ? this.situacao(melhor) : null;
  }

  /** Reembolso total (POST /v1/payments/{id}/refunds), na conta de quem recebeu. */
  async estornar(codigoTransacao: string, tokenVendedor?: string) {
    if (!/^\d+$/.test(codigoTransacao)) throw new GatewayIndisponivel();
    await this.chamar<unknown>(
      `/v1/payments/${codigoTransacao}/refunds`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Idempotency-Key': `estorno-${codigoTransacao}`,
        },
        body: '{}',
      },
      tokenVendedor,
    );
  }

  private situacao(p: PagamentoMercadoPago): SituacaoPagamentoGateway {
    return {
      codigoTransacao: String(p.id),
      referencia: p.external_reference,
      status: statusDoGateway(p.status),
      metodo: metodoDoGateway(p.payment_type_id),
      detalhe: p.status_detail,
    };
  }

  /** Devolve o corpo, null quando não existe (404) ou lança se o gateway falhar. */
  private async chamar<T>(
    caminho: string,
    opcoes: RequestInit,
    tokenVendedor?: string,
  ): Promise<T | null> {
    let resposta: Response;
    try {
      resposta = await this.buscar(`${this.urlBase}${caminho}`, {
        ...opcoes,
        headers: {
          ...(opcoes.headers as Record<string, string>),
          Authorization: `Bearer ${tokenVendedor ?? this.tokenAcesso}`,
        },
        signal: AbortSignal.timeout(15_000),
      });
    } catch (erro) {
      this.log.error(`Gateway sem resposta: ${String(erro)}`);
      throw new GatewayIndisponivel();
    }
    if (resposta.status === 404) return null;
    if (!resposta.ok) {
      this.log.error(
        `Gateway respondeu ${resposta.status}: ${(await resposta.text()).slice(0, 300)}`,
      );
      throw new GatewayIndisponivel();
    }
    return (await resposta.json()) as T;
  }
}
