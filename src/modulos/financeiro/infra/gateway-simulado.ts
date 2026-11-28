import { randomInt } from 'node:crypto';
import {
  GatewayPagamento,
  NovoCheckout,
  SituacaoPagamentoGateway,
} from '../dominio/pagamento';

/**
 * Gateway sem conta Mercado Pago configurada (desenvolvimento, testes e demonstração): o
 * pagamento é aprovado na hora, como PIX, e nenhum dinheiro de verdade circula.
 */
export class GatewaySimulado implements GatewayPagamento {
  readonly nome = 'simulado';
  private readonly pagamentos = new Map<string, SituacaoPagamentoGateway>();
  /** Nos testes do webhook, a cobrança fica aberta até `pagar`, como se o tutor pagasse depois. */
  aprovarNaHora = true;

  criarCheckout(c: NovoCheckout) {
    const situacao: SituacaoPagamentoGateway = {
      codigoTransacao: String(randomInt(1_000_000_000, 9_999_999_999)),
      referencia: c.pagamentoId,
      status: this.aprovarNaHora ? 'ACEITO' : 'PENDENTE',
      metodo: 'PIX',
      detalhe: this.aprovarNaHora ? 'accredited' : 'pending_waiting_transfer',
    };
    this.pagamentos.set(situacao.codigoTransacao, situacao);
    return Promise.resolve(
      this.aprovarNaHora
        ? { aprovado: situacao }
        : {
            urlPagamento: `https://pagamento.simulado.invalid/${situacao.codigoTransacao}`,
          },
    );
  }

  consultar(codigoTransacao: string) {
    return Promise.resolve(this.pagamentos.get(codigoTransacao) ?? null);
  }

  buscarPorReferencia(pagamentoId: string) {
    const lista = [...this.pagamentos.values()].filter(
      (p) => p.referencia === pagamentoId,
    );
    return Promise.resolve(
      lista.find((p) => p.status === 'ACEITO') ?? lista.at(-1) ?? null,
    );
  }

  /** Sem dinheiro de verdade: o pagamento simulado só passa a constar como devolvido. */
  estornar(codigoTransacao: string) {
    const p = this.pagamentos.get(codigoTransacao);
    if (p) {
      p.status = 'CANCELADO';
      p.detalhe = 'refunded';
    }
    return Promise.resolve();
  }

  /** Simula o tutor pagando (ou tendo o cartão recusado) na página; devolve o id do pagamento. */
  pagar(
    pagamentoId: string,
    status: 'ACEITO' | 'RECUSADO' = 'ACEITO',
  ): string | undefined {
    const p = [...this.pagamentos.values()]
      .reverse()
      .find((x) => x.referencia === pagamentoId);
    if (!p) return undefined;
    p.status = status;
    p.metodo = status === 'ACEITO' ? 'PIX' : 'CARTAO_CREDITO';
    p.detalhe =
      status === 'ACEITO' ? 'accredited' : 'cc_rejected_insufficient_amount';
    return p.codigoTransacao;
  }
}
