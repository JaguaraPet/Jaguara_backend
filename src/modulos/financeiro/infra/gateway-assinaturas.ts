import { Logger, Provider } from '@nestjs/common';
import { CredenciaisPagamentoService } from '../aplicacao/credenciais-pagamento.service';
import {
  statusDaAssinaturaGateway,
  type StatusAssinaturaEmpresa,
} from '../dominio/plano-empresa';
import { GatewayIndisponivel } from './gateway-mercado-pago';

export interface NovaAssinatura {
  referencia: string;
  descricao: string;
  valorMensal: number;
  emailPagador: string;
  urlRetorno: string;
}

export interface SituacaoAssinaturaGateway {
  id: string;
  status: StatusAssinaturaEmpresa | null;
  /** Onde a empresa autoriza a cobrança recorrente. */
  urlPagamento?: string;
  referencia?: string;
  proximaCobranca?: string;
}

/** Porta da cobrança recorrente dos planos da empresa. */
export abstract class GatewayAssinaturas {
  abstract criar(a: NovaAssinatura): Promise<SituacaoAssinaturaGateway>;
  abstract consultar(id: string): Promise<SituacaoAssinaturaGateway | null>;
  abstract cancelar(id: string): Promise<void>;
}

interface Preapproval {
  id: string;
  status: string;
  init_point?: string;
  external_reference?: string;
  next_payment_date?: string;
}

/** Assinaturas sem plano associado do Mercado Pago (POST /preapproval). */
export class GatewayAssinaturasMercadoPago extends GatewayAssinaturas {
  private readonly log = new Logger(GatewayAssinaturasMercadoPago.name);

  constructor(
    private readonly token: string,
    private readonly buscar: typeof fetch = (e, o) => globalThis.fetch(e, o),
    private readonly urlBase = 'https://api.mercadopago.com',
  ) {
    super();
  }

  async criar(a: NovaAssinatura): Promise<SituacaoAssinaturaGateway> {
    const p = await this.chamar('/preapproval', {
      method: 'POST',
      body: JSON.stringify({
        reason: a.descricao,
        external_reference: a.referencia,
        payer_email: a.emailPagador,
        back_url: a.urlRetorno,
        status: 'pending',
        auto_recurring: {
          frequency: 1,
          frequency_type: 'months',
          transaction_amount: a.valorMensal,
          currency_id: 'BRL',
        },
      }),
    });
    if (!p) throw new GatewayIndisponivel();
    return this.situacao(p);
  }

  async consultar(id: string): Promise<SituacaoAssinaturaGateway | null> {
    const p = await this.chamar(`/preapproval/${encodeURIComponent(id)}`, {
      method: 'GET',
    });
    return p ? this.situacao(p) : null;
  }

  async cancelar(id: string): Promise<void> {
    await this.chamar(`/preapproval/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify({ status: 'cancelled' }),
    });
  }

  private situacao(p: Preapproval): SituacaoAssinaturaGateway {
    return {
      id: p.id,
      status: statusDaAssinaturaGateway(p.status),
      urlPagamento: p.init_point,
      referencia: p.external_reference,
      proximaCobranca: p.next_payment_date,
    };
  }

  private async chamar(
    caminho: string,
    opcoes: RequestInit,
  ): Promise<Preapproval | null> {
    let r: Response;
    try {
      r = await this.buscar(`${this.urlBase}${caminho}`, {
        ...opcoes,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.token}`,
        },
        signal: AbortSignal.timeout(15_000),
      });
    } catch (erro) {
      this.log.error(`Assinaturas sem resposta: ${String(erro)}`);
      throw new GatewayIndisponivel();
    }
    if (r.status === 404) return null;
    if (!r.ok) {
      this.log.error(
        `Assinaturas respondeu ${r.status}: ${(await r.text()).slice(0, 300)}`,
      );
      throw new GatewayIndisponivel();
    }
    return (await r.json()) as Preapproval;
  }
}

/** Sem token do Mercado Pago: a assinatura fica ativa na hora (desenvolvimento, testes e demonstração). */
export class GatewayAssinaturasSimulado extends GatewayAssinaturas {
  private readonly referencias = new Map<string, string>();

  criar(a: NovaAssinatura): Promise<SituacaoAssinaturaGateway> {
    const id = `simulada-${a.referencia}`;
    this.referencias.set(id, a.referencia);
    return Promise.resolve({
      id,
      status: 'ATIVA',
      urlPagamento: a.urlRetorno,
      referencia: a.referencia,
    });
  }

  consultar(id: string): Promise<SituacaoAssinaturaGateway | null> {
    return Promise.resolve({
      id,
      status: 'ATIVA',
      referencia: this.referencias.get(id),
    });
  }

  cancelar(): Promise<void> {
    return Promise.resolve();
  }
}

/** Escolhe a cada chamada: conta do Jaguara configurada (Mercado Pago) ou simulado. */
export class GatewayAssinaturasRoteado extends GatewayAssinaturas {
  private readonly simuladoInterno = new GatewayAssinaturasSimulado();
  private real?: { token: string; gateway: GatewayAssinaturasMercadoPago };

  constructor(private readonly credenciais: CredenciaisPagamentoService) {
    super();
  }

  /** Sem conta configurada, as assinaturas ficam ativas na hora (demonstração). */
  async simulado(): Promise<boolean> {
    return this.credenciais.simulado();
  }

  private async gateway(): Promise<GatewayAssinaturas> {
    const { accessToken } = await this.credenciais.atual();
    if (!accessToken) {
      // Produção sem a conta do Mercado Pago: indisponível, nunca ativada sem pagamento.
      if (!this.credenciais.podeSimular()) throw new GatewayIndisponivel();
      return this.simuladoInterno;
    }
    if (this.real?.token !== accessToken) {
      this.real = {
        token: accessToken,
        gateway: new GatewayAssinaturasMercadoPago(accessToken),
      };
    }
    return this.real.gateway;
  }

  async criar(a: NovaAssinatura) {
    return (await this.gateway()).criar(a);
  }

  async consultar(id: string) {
    return (await this.gateway()).consultar(id);
  }

  async cancelar(id: string) {
    return (await this.gateway()).cancelar(id);
  }
}

export const provedorGatewayAssinaturas: Provider = {
  provide: GatewayAssinaturas,
  inject: [CredenciaisPagamentoService],
  useFactory: (credenciais: CredenciaisPagamentoService) =>
    new GatewayAssinaturasRoteado(credenciais),
};
