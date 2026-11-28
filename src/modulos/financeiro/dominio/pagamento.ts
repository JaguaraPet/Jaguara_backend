import { createHmac, timingSafeEqual } from 'node:crypto';

/** Pagamento de serviço (UC-44) e regras de integridade das transações (RN39). */

export type StatusPagamento = 'PENDENTE' | 'ACEITO' | 'CANCELADO' | 'RECUSADO';
export type MetodoPagamento =
  | 'CARTAO_CREDITO'
  | 'CARTAO_DEBITO'
  | 'PIX'
  | 'BOLETO'
  /** Só no recebimento no local, registrado pela equipe. */
  | 'DINHEIRO'
  /** Escolhido pelo tutor na página do Mercado Pago; vira o meio real na confirmação. */
  | 'MERCADO_PAGO';

/** Pagamento consultado no gateway, já no vocabulário do Jaguara. */
export interface SituacaoPagamentoGateway {
  /** Id do pagamento no Mercado Pago. */
  codigoTransacao: string;
  /** O nosso pagamento (external_reference). */
  referencia?: string;
  status: StatusPagamento;
  /** Meio que o tutor usou na página do Mercado Pago. */
  metodo?: MetodoPagamento;
  /** Código do provedor que explica a recusa (ex.: cc_rejected_insufficient_amount). */
  detalhe?: string;
}

export interface NovoCheckout {
  pagamentoId: string;
  valor: number;
  descricao: string;
  emailPagador: string;
  /** Para onde o Mercado Pago devolve o tutor depois de pagar. */
  urlRetorno: string;
  /** Conta da empresa conectada: o dinheiro cai nela, com a taxa da plataforma. */
  vendedor?: Vendedor;
}

/**
 * O tutor paga na página do Mercado Pago (Checkout Pro): PIX, cartão, boleto ou saldo, com a
 * segurança e os comprovantes do próprio Mercado Pago. O status chega pelo webhook.
 */
export interface GatewayPagamento {
  readonly nome: string;
  /** Abre a cobrança; o simulado aprova na hora, sem página. */
  criarCheckout(
    c: NovoCheckout,
  ): Promise<{ urlPagamento?: string; aprovado?: SituacaoPagamentoGateway }>;
  /** Pagamento pelo id do Mercado Pago (aviso do webhook). */
  consultar(
    codigoTransacao: string,
    tokenVendedor?: string,
  ): Promise<SituacaoPagamentoGateway | null>;
  /** O último pagamento feito para o nosso (webhook perdido). */
  buscarPorReferencia(
    pagamentoId: string,
    tokenVendedor?: string,
  ): Promise<SituacaoPagamentoGateway | null>;
  /** Devolve o valor inteiro ao pagador (reembolso aprovado pela empresa). */
  estornar(codigoTransacao: string, tokenVendedor?: string): Promise<void>;
}

/** Empresa que recebe direto pelo marketplace do gateway. */
export interface Vendedor {
  /** Token de acesso da conta da empresa (OAuth). */
  token: string;
  /** Taxa da plataforma em reais. */
  taxa: number;
}

/** Taxa da plataforma sobre o valor, em reais com duas casas. */
export function taxaDaPlataforma(valor: number, percentual: number): number {
  return Math.round(valor * percentual) / 100;
}

/** Meio usado no Mercado Pago (payment_type_id) para o do Jaguara. */
export function metodoDoGateway(tipo?: string): MetodoPagamento {
  if (tipo === 'credit_card') return 'CARTAO_CREDITO';
  if (tipo === 'debit_card' || tipo === 'prepaid_card') return 'CARTAO_DEBITO';
  if (tipo === 'ticket') return 'BOLETO';
  if (tipo === 'bank_transfer') return 'PIX';
  return 'MERCADO_PAGO';
}

export const GATEWAY_PAGAMENTO = Symbol('GATEWAY_PAGAMENTO');

/** Prefixo do código provisório, antes de o gateway devolver o código da transação. */
export const PREFIXO_PROVISORIO = 'aguardando-';

/** Mapeamento do status do Mercado Pago para o status do Jaguara (ARQ-03, seção 3.1). */
export function statusDoGateway(status: string): StatusPagamento {
  switch (status) {
    case 'approved':
      return 'ACEITO';
    case 'rejected':
      return 'RECUSADO';
    case 'cancelled':
    case 'expired':
    case 'refunded':
    case 'charged_back':
      return 'CANCELADO';
    default:
      // pending, in_process, authorized, in_mediation
      return 'PENDENTE';
  }
}

/**
 * RN39: estados finais não voltam. PENDENTE pode ir para qualquer estado; ACEITO só sai para
 * CANCELADO (estorno ou chargeback); RECUSADO e CANCELADO não mudam mais.
 */
export function podeMudar(
  atual: StatusPagamento,
  novo: StatusPagamento,
): boolean {
  if (atual === novo) return false;
  if (atual === 'PENDENTE') return true;
  return atual === 'ACEITO' && novo === 'CANCELADO';
}

/**
 * Assinatura do webhook do Mercado Pago (RN36): `x-signature: ts=...,v1=...`, HMAC-SHA256
 * de `id:<data.id>;request-id:<x-request-id>;ts:<ts>;` com o segredo do webhook.
 */
export function assinaturaWebhook(
  segredo: string,
  dados: { dataId: string; requestId: string; ts: string },
): string {
  const manifesto = `id:${dados.dataId.toLowerCase()};request-id:${dados.requestId};ts:${dados.ts};`;
  return createHmac('sha256', segredo).update(manifesto).digest('hex');
}

/** Confere a assinatura em tempo constante; recusa cabeçalho ausente ou malformado. */
export function assinaturaValida(
  segredo: string | undefined,
  cabecalhos: { assinatura?: string; requestId?: string },
  dataId: string | undefined,
): boolean {
  if (!segredo || !cabecalhos.assinatura || !cabecalhos.requestId || !dataId)
    return false;
  const partes = Object.fromEntries(
    cabecalhos.assinatura.split(',').map((parte) => {
      const [chave, ...valor] = parte.trim().split('=');
      return [chave, valor.join('=')];
    }),
  );
  const ts = partes.ts;
  const v1 = partes.v1;
  if (!ts || !v1 || !/^[0-9a-f]{64}$/i.test(v1)) return false;
  const esperado = assinaturaWebhook(segredo, {
    dataId,
    requestId: cabecalhos.requestId,
    ts,
  });
  return timingSafeEqual(Buffer.from(esperado), Buffer.from(v1.toLowerCase()));
}
