import { Logger } from '@nestjs/common';
import { GatewayIndisponivel } from './gateway-mercado-pago';

export interface CredenciaisVendedor {
  tokenAcesso: string;
  tokenRenovacao?: string;
  contaId: string;
  expiraEm: Date;
}

interface RespostaToken {
  access_token: string;
  refresh_token?: string;
  user_id: number | string;
  expires_in?: number;
}

/**
 * OAuth do Mercado Pago para o marketplace: a empresa autoriza a plataforma a cobrar em nome
 * dela. O token vale 180 dias e é renovado com o refresh token.
 */
export class OAuthMercadoPago {
  private readonly log = new Logger(OAuthMercadoPago.name);

  constructor(
    private readonly clientId: string,
    private readonly clientSecret: string,
    private readonly urlRetorno: string,
    private readonly buscar: typeof fetch = (e, o) => globalThis.fetch(e, o),
    private readonly urlApi = 'https://api.mercadopago.com',
    private readonly urlAutorizacao = 'https://auth.mercadopago.com/authorization',
  ) {}

  enderecoDeAutorizacao(estado: string): string {
    const p = new URLSearchParams({
      client_id: this.clientId,
      response_type: 'code',
      platform_id: 'mp',
      state: estado,
      redirect_uri: this.urlRetorno,
    });
    return `${this.urlAutorizacao}?${p.toString()}`;
  }

  trocarCodigo(codigo: string): Promise<CredenciaisVendedor> {
    return this.token({
      grant_type: 'authorization_code',
      code: codigo,
      redirect_uri: this.urlRetorno,
    });
  }

  renovar(tokenRenovacao: string): Promise<CredenciaisVendedor> {
    return this.token({
      grant_type: 'refresh_token',
      refresh_token: tokenRenovacao,
    });
  }

  private async token(
    campos: Record<string, string>,
  ): Promise<CredenciaisVendedor> {
    let r: Response;
    try {
      r = await this.buscar(`${this.urlApi}/oauth/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_id: this.clientId,
          client_secret: this.clientSecret,
          ...campos,
        }),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (erro) {
      this.log.error(`OAuth sem resposta: ${String(erro)}`);
      throw new GatewayIndisponivel();
    }
    if (!r.ok) {
      this.log.error(
        `OAuth respondeu ${r.status}: ${(await r.text()).slice(0, 300)}`,
      );
      throw new GatewayIndisponivel();
    }
    const t = (await r.json()) as RespostaToken;
    return {
      tokenAcesso: t.access_token,
      tokenRenovacao: t.refresh_token,
      contaId: String(t.user_id),
      expiraEm: new Date(Date.now() + (t.expires_in ?? 180 * 86_400) * 1000),
    };
  }
}
