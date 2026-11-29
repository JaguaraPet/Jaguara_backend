import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cifragem } from '../../../compartilhado/cripto/cifragem';
import type { Ambiente } from '../../../compartilhado/config/ambiente';
import { PrismaService } from '../../../compartilhado/prisma/prisma.service';

export interface CredenciaisPagamento {
  /** Token de acesso da conta Mercado Pago do Jaguara; sem ele, tudo roda simulado. */
  accessToken?: string;
  webhookSegredo?: string;
  /** Aplicativo do Mercado Pago que as empresas autorizam para receber (OAuth). */
  clientId?: string;
  clientSecret?: string;
  /** Percentual que o Jaguara retém de cada pagamento de tutor para empresa. */
  taxaPlataforma: number;
  /** Onde estão: na administração, nas variáveis do servidor ou em lugar nenhum (simulado). */
  origem: 'ADMINISTRACAO' | 'SERVIDOR' | 'NENHUMA';
  contaNome?: string;
}

const VALIDADE_MS = 60_000;

/**
 * Credenciais do Mercado Pago do Jaguara: as salvas pela administração valem primeiro; sem elas,
 * as variáveis do servidor (MP_*). Lidas com cache curto, para a troca valer em até um minuto
 * em todas as instâncias (API e worker).
 */
@Injectable()
export class CredenciaisPagamentoService {
  private readonly cifragem: Cifragem;
  private cache?: { valor: CredenciaisPagamento; ate: number };

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Ambiente, true>,
  ) {
    this.cifragem = new Cifragem(
      config.get('CHAVE_CRIPTOGRAFIA', { infer: true }),
    );
  }

  async atual(): Promise<CredenciaisPagamento> {
    if (this.cache && this.cache.ate > Date.now()) return this.cache.valor;
    const salvo = await this.prisma.configuracaoPagamento.findUnique({
      where: { id: 1 },
    });
    const abrir = (b: Uint8Array | null | undefined) =>
      b ? this.cifragem.decifrar(b) : undefined;
    let valor: CredenciaisPagamento;
    if (salvo?.accessTokenCifrado) {
      valor = {
        accessToken: abrir(salvo.accessTokenCifrado),
        webhookSegredo: abrir(salvo.webhookSegredoCifrado),
        clientId: salvo.clientId ?? undefined,
        clientSecret: abrir(salvo.clientSecretCifrado),
        taxaPlataforma: salvo.taxaPlataforma.toNumber(),
        origem: 'ADMINISTRACAO',
        contaNome: salvo.contaNome ?? undefined,
      };
    } else {
      const token = this.config.get('MP_ACCESS_TOKEN', { infer: true });
      valor = {
        accessToken: token,
        webhookSegredo: this.config.get('MP_WEBHOOK_SEGREDO', { infer: true }),
        clientId: this.config.get('MP_CLIENT_ID', { infer: true }),
        clientSecret: this.config.get('MP_CLIENT_SECRET', { infer: true }),
        taxaPlataforma: salvo
          ? salvo.taxaPlataforma.toNumber()
          : this.config.get('MP_TAXA_PLATAFORMA', { infer: true }),
        origem: token ? 'SERVIDOR' : 'NENHUMA',
      };
    }
    this.cache = { valor, ate: Date.now() + VALIDADE_MS };
    return valor;
  }

  /**
   * Sem token: pagamentos e assinaturas simulados (aprovados na hora, sem dinheiro real). Só fora
   * da produção ou na demonstração: na produção, sem a conta do Mercado Pago, nada é aprovado.
   */
  async simulado(): Promise<boolean> {
    return !(await this.atual()).accessToken && this.podeSimular();
  }

  /**
   * Desenvolvimento, testes e a demonstração (prévia) simulam. A produção não: lá, sem a conta
   * configurada, o pagamento fica indisponível em vez de ser aprovado sem dinheiro de verdade.
   */
  podeSimular(): boolean {
    return (
      this.config.get('NODE_ENV', { infer: true }) !== 'production' ||
      !!this.config.get('DEMONSTRACAO_HABILITADA', { infer: true })
    );
  }

  /** A administração salvou ou trocou: a próxima leitura busca de novo. */
  esquecer(): void {
    this.cache = undefined;
  }

  cifrar(texto: string): Uint8Array<ArrayBuffer> {
    return this.cifragem.cifrar(texto);
  }
}
