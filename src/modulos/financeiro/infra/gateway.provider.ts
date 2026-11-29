import { Provider } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Ambiente } from '../../../compartilhado/config/ambiente';
import { CredenciaisPagamentoService } from '../aplicacao/credenciais-pagamento.service';
import {
  GATEWAY_PAGAMENTO,
  GatewayPagamento,
  NovoCheckout,
} from '../dominio/pagamento';
import {
  GatewayIndisponivel,
  GatewayMercadoPago,
} from './gateway-mercado-pago';
import { GatewaySimulado } from './gateway-simulado';

/**
 * Escolhe o gateway a cada chamada: com a conta do Jaguara configurada (na administração ou no
 * servidor), o Mercado Pago; sem ela, o simulado (ARQ-03, seção 3.1).
 */
export class GatewayRoteado implements GatewayPagamento {
  readonly nome = 'roteado';
  /** Usado sem conta configurada; público para os testes do webhook. */
  readonly simulado = new GatewaySimulado();
  private real?: { token: string; gateway: GatewayMercadoPago };

  constructor(
    private readonly credenciais: CredenciaisPagamentoService,
    private readonly urlNotificacao: string | undefined,
  ) {}

  private async gateway(): Promise<GatewayPagamento> {
    const { accessToken } = await this.credenciais.atual();
    if (!accessToken) {
      // Produção sem a conta do Mercado Pago: indisponível, nunca aprovado de mentira.
      if (!this.credenciais.podeSimular()) throw new GatewayIndisponivel();
      return this.simulado;
    }
    if (this.real?.token !== accessToken) {
      this.real = {
        token: accessToken,
        gateway: new GatewayMercadoPago(accessToken, this.urlNotificacao),
      };
    }
    return this.real.gateway;
  }

  async criarCheckout(c: NovoCheckout) {
    return (await this.gateway()).criarCheckout(c);
  }

  async consultar(codigoTransacao: string, tokenVendedor?: string) {
    return (await this.gateway()).consultar(codigoTransacao, tokenVendedor);
  }

  async buscarPorReferencia(pagamentoId: string, tokenVendedor?: string) {
    return (await this.gateway()).buscarPorReferencia(
      pagamentoId,
      tokenVendedor,
    );
  }

  async estornar(codigoTransacao: string, tokenVendedor?: string) {
    return (await this.gateway()).estornar(codigoTransacao, tokenVendedor);
  }
}

export const provedorGateway: Provider = {
  provide: GATEWAY_PAGAMENTO,
  inject: [CredenciaisPagamentoService, ConfigService],
  useFactory: (
    credenciais: CredenciaisPagamentoService,
    config: ConfigService<Ambiente, true>,
  ) => {
    const urlApi = config.get('URL_API_PUBLICA', { infer: true });
    return new GatewayRoteado(
      credenciais,
      urlApi
        ? `${urlApi.replace(/\/$/, '')}/v1/webhooks/pagamentos`
        : undefined,
    );
  },
};
