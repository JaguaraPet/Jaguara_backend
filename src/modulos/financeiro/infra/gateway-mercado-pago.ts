import { Logger } from '@nestjs/common';
import {
  GatewayPagamento,
  MetodoPagamento,
  PagadorBoleto,
  SituacaoCobranca,
  StatusPagamento,
  Vendedor,
} from '../dominio/pagamento';

/** Falha de comunicação com o gateway: o pagamento fica PENDENTE (ARQ-03, seção 3.1). */
export class GatewayIndisponivel extends Error {}

interface PagamentoDaOrdem {
  id?: string;
  status?: string;
  status_detail?: string;
  date_of_expiration?: string;
  payment_method?: {
    qr_code?: string;
    ticket_url?: string;
    digitable_line?: string;
    barcode_content?: string;
  };
}

interface OrdemMercadoPago {
  id: string;
  status: string;
  status_detail?: string;
  transactions?: { payments?: PagamentoDaOrdem[] };
}

const URL_PADRAO = 'https://api.mercadopago.com';
const reais = (v: number) => v.toFixed(2);

/** Status da ordem (API de Orders) para o do Jaguara. */
export function statusDaOrdem(
  status: string,
  detalhe?: string,
): StatusPagamento {
  if (status === 'processed') return 'ACEITO';
  if (status === 'failed') return 'RECUSADO';
  if (status === 'canceled' || status === 'expired' || status === 'refunded')
    return 'CANCELADO';
  if (
    status === 'action_required' ||
    status === 'processing' ||
    status === 'created'
  )
    return 'PENDENTE';
  // Desconhecido: só detalhe de recusa conta como recusa; o resto espera nova consulta.
  return detalhe?.startsWith('rejected') ? 'RECUSADO' : 'PENDENTE';
}

/**
 * Gateway Mercado Pago pela API de Orders (a de Payments será descontinuada). Com a conta da
 * empresa conectada (marketplace), a ordem é criada com o token dela e o dinheiro cai direto
 * na empresa, com a taxa da plataforma em marketplace_fee. O cartão chega já tokenizado.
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

  async criarCobranca(pedido: {
    pagamentoId: string;
    valor: number;
    metodo: MetodoPagamento;
    descricao: string;
    emailPagador: string;
    cartao?: { token: string; bandeira: string; parcelas: number };
    pagador?: PagadorBoleto;
    vendedor?: Vendedor;
  }): Promise<SituacaoCobranca> {
    const taxa = pedido.vendedor?.taxa ?? 0;
    const corpo = {
      type: 'online',
      processing_mode: 'automatic',
      external_reference: pedido.pagamentoId,
      description: pedido.descricao.slice(0, 150),
      total_amount: reais(pedido.valor),
      ...(taxa > 0 ? { marketplace_fee: reais(taxa) } : {}),
      payer: this.pagador(pedido),
      transactions: {
        payments: [
          {
            amount: reais(pedido.valor),
            ...this.meio(pedido),
          },
        ],
      },
    };
    const resposta = await this.chamar(
      '/v1/orders',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          // O id do pagamento é a chave de idempotência (ARQ-03, seção 3.1).
          'X-Idempotency-Key': pedido.pagamentoId,
        },
        body: JSON.stringify(corpo),
      },
      pedido.vendedor?.token,
    );
    if (!resposta) throw new GatewayIndisponivel();
    return this.situacao(resposta);
  }

  private pagador(pedido: {
    emailPagador: string;
    metodo: MetodoPagamento;
    pagador?: PagadorBoleto;
  }) {
    if (pedido.metodo !== 'BOLETO' || !pedido.pagador)
      return { email: pedido.emailPagador };
    const p = pedido.pagador;
    const [primeiro, ...resto] = p.nome.trim().split(/\s+/);
    return {
      email: pedido.emailPagador,
      first_name: primeiro,
      last_name: resto.join(' ') || primeiro,
      identification: { type: 'CPF', number: p.cpf },
      address: {
        zip_code: p.endereco.cep,
        street_name: p.endereco.logradouro,
        street_number: p.endereco.numero || 'S/N',
        neighborhood: p.endereco.bairro,
        city: p.endereco.cidade,
        state: p.endereco.uf,
      },
    };
  }

  /** Meio de pagamento: PIX (30 min a 30 dias), boleto (3 dias) ou cartão tokenizado. */
  private meio(pedido: {
    metodo: MetodoPagamento;
    cartao?: { token: string; bandeira: string; parcelas: number };
  }) {
    if (pedido.metodo === 'PIX') {
      return {
        payment_method: { id: 'pix', type: 'bank_transfer' },
        expiration_time: 'P1D',
      };
    }
    if (pedido.metodo === 'BOLETO') {
      return {
        payment_method: { id: 'boleto', type: 'ticket' },
        expiration_time: 'P3D',
      };
    }
    return {
      payment_method: {
        id: pedido.cartao?.bandeira,
        type: pedido.metodo === 'CARTAO_DEBITO' ? 'debit_card' : 'credit_card',
        token: pedido.cartao?.token,
        installments: pedido.cartao?.parcelas ?? 1,
      },
    };
  }

  async consultar(
    codigoTransacao: string,
    tokenVendedor?: string,
  ): Promise<SituacaoCobranca | null> {
    if (!/^[A-Za-z0-9_-]+$/.test(codigoTransacao)) return null;
    const resposta = await this.chamar(
      `/v1/orders/${codigoTransacao}`,
      { method: 'GET' },
      tokenVendedor,
    );
    return resposta ? this.situacao(resposta) : null;
  }

  private situacao(o: OrdemMercadoPago): SituacaoCobranca {
    const pagamento = o.transactions?.payments?.[0];
    const metodo = pagamento?.payment_method;
    const detalhe = pagamento?.status_detail ?? o.status_detail;
    return {
      codigoTransacao: o.id,
      status: statusDaOrdem(o.status, detalhe),
      detalhe,
      qrCode: metodo?.qr_code,
      boleto:
        metodo?.digitable_line || (metodo?.ticket_url && !metodo.qr_code)
          ? {
              url: metodo.ticket_url ?? '',
              linhaDigitavel:
                metodo.digitable_line ?? metodo.barcode_content ?? '',
              vencimento: pagamento?.date_of_expiration ?? '',
            }
          : undefined,
    };
  }

  /** Devolve a ordem, null quando não existe (404) ou lança se o gateway falhar. */
  private async chamar(
    caminho: string,
    opcoes: RequestInit,
    tokenVendedor?: string,
  ): Promise<OrdemMercadoPago | null> {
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
    // 402: a ordem foi criada, mas a transação falhou (ex.: cartão recusado).
    if (!resposta.ok && resposta.status !== 402) {
      this.log.error(
        `Gateway respondeu ${resposta.status}: ${(await resposta.text()).slice(0, 300)}`,
      );
      throw new GatewayIndisponivel();
    }
    const corpo = (await resposta.json()) as OrdemMercadoPago & {
      data?: OrdemMercadoPago;
    };
    return corpo.id ? corpo : (corpo.data ?? null);
  }
}
