import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { garantirMesmaEmpresa } from '../../../compartilhado/auth/escopo-empresa';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import type { Ambiente } from '../../../compartilhado/config/ambiente';
import { Cifragem } from '../../../compartilhado/cripto/cifragem';
import { Erros } from '../../../compartilhado/erros/erro-negocio';
import { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import { taxaDaPlataforma, type Vendedor } from '../dominio/pagamento';
import { OAuthMercadoPago } from '../infra/oauth-mercado-pago';

const VALIDADE_ESTADO_MS = 15 * 60_000;
const RENOVAR_ANTES_MS = 15 * 86_400_000;

/**
 * Recebimento direto: a empresa conecta a própria conta do Mercado Pago (OAuth) e os
 * pagamentos dos tutores caem nela, com a taxa da plataforma retida na hora.
 */
@Injectable()
export class RecebimentosService {
  private readonly log = new Logger(RecebimentosService.name);
  private readonly cifragem: Cifragem;
  private readonly oauth: OAuthMercadoPago | null;
  private readonly chave: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Ambiente, true>,
  ) {
    this.chave = config.get('CHAVE_CRIPTOGRAFIA', { infer: true });
    this.cifragem = new Cifragem(this.chave);
    const id = config.get('MP_CLIENT_ID', { infer: true });
    const segredo = config.get('MP_CLIENT_SECRET', { infer: true });
    const api = config.get('URL_API_PUBLICA', { infer: true });
    this.oauth =
      id && segredo && api
        ? new OAuthMercadoPago(
            id,
            segredo,
            `${api.replace(/\/$/, '')}/v1/recebimentos/mercado-pago/retorno`,
          )
        : null;
  }

  /** Com o app de marketplace configurado, a empresa precisa conectar a conta para receber pelo app. */
  get marketplaceAtivo(): boolean {
    return this.oauth !== null;
  }

  private get percentual(): number {
    return this.config.get('MP_TAXA_PLATAFORMA', { infer: true });
  }

  async situacao(usuario: UsuarioAutenticado, empresaId: string) {
    garantirMesmaEmpresa(usuario, empresaId);
    const conta = await this.prisma.contaRecebimento.findUnique({
      where: { empresaId },
      select: { contaGatewayId: true, conectadaEm: true },
    });
    return {
      disponivel: this.marketplaceAtivo,
      conectada: !!conta,
      contaGatewayId: conta?.contaGatewayId,
      conectadaEm: conta?.conectadaEm.toISOString(),
      taxaPercentual: this.percentual,
    };
  }

  conectar(usuario: UsuarioAutenticado, empresaId: string) {
    garantirMesmaEmpresa(usuario, empresaId);
    if (!this.oauth) {
      throw Erros.conflito(
        'RECEBIMENTO_INDISPONIVEL',
        'O recebimento direto ainda não está disponível neste ambiente.',
      );
    }
    return {
      urlAutorizacao: this.oauth.enderecoDeAutorizacao(this.estado(empresaId)),
    };
  }

  /** Volta do Mercado Pago: troca o código pelo token da empresa e devolve o endereço da web. */
  async retorno(codigo?: string, estado?: string): Promise<string> {
    const web = this.config
      .get('URL_WEB', { infer: true })
      .split(',')[0]
      .trim()
      .replace(/\/$/, '');
    const empresaId = estado ? this.conferirEstado(estado) : null;
    if (!this.oauth || !codigo || !empresaId) {
      return `${web}/pagamentos?recebimento=erro`;
    }
    try {
      const c = await this.oauth.trocarCodigo(codigo);
      const dados = {
        contaGatewayId: c.contaId,
        tokenCifrado: this.cifragem.cifrar(c.tokenAcesso),
        renovacaoCifrada: c.tokenRenovacao
          ? this.cifragem.cifrar(c.tokenRenovacao)
          : null,
        expiraEm: c.expiraEm,
      };
      await this.prisma.contaRecebimento.upsert({
        where: { empresaId },
        create: { empresaId, ...dados },
        update: { ...dados, conectadaEm: new Date() },
      });
      return `${web}/pagamentos?recebimento=conectado`;
    } catch (erro) {
      this.log.error(`Conexão do Mercado Pago falhou: ${String(erro)}`);
      return `${web}/pagamentos?recebimento=erro`;
    }
  }

  async desconectar(usuario: UsuarioAutenticado, empresaId: string) {
    garantirMesmaEmpresa(usuario, empresaId);
    await this.prisma.contaRecebimento.deleteMany({ where: { empresaId } });
  }

  /**
   * Para cobrar o serviço de uma empresa: a conta dela (renovando o token perto de vencer) e a
   * taxa. Sem marketplace configurado, null (a cobrança segue na conta da plataforma).
   */
  async vendedor(empresaId: string, valor: number): Promise<Vendedor | null> {
    if (!this.oauth) return null;
    const conta = await this.prisma.contaRecebimento.findUnique({
      where: { empresaId },
    });
    if (!conta) {
      throw Erros.conflito(
        'EMPRESA_SEM_RECEBIMENTO',
        'Esta empresa ainda não recebe pelo app. Combine o pagamento direto com ela.',
      );
    }
    return {
      token: await this.tokenValido(conta),
      taxa: taxaDaPlataforma(valor, this.percentual),
    };
  }

  /** Token da empresa para consultar a ordem dela; null se ela não estiver conectada. */
  async tokenDaEmpresa(empresaId: string): Promise<string | undefined> {
    if (!this.oauth) return undefined;
    const conta = await this.prisma.contaRecebimento.findUnique({
      where: { empresaId },
    });
    return conta ? this.tokenValido(conta) : undefined;
  }

  private async tokenValido(conta: {
    id: string;
    tokenCifrado: Uint8Array<ArrayBuffer>;
    renovacaoCifrada: Uint8Array<ArrayBuffer> | null;
    expiraEm: Date;
  }): Promise<string> {
    const atual = this.cifragem.decifrar(conta.tokenCifrado);
    if (
      !this.oauth ||
      !conta.renovacaoCifrada ||
      conta.expiraEm.getTime() - Date.now() > RENOVAR_ANTES_MS
    ) {
      return atual;
    }
    try {
      const nova = await this.oauth.renovar(
        this.cifragem.decifrar(conta.renovacaoCifrada),
      );
      await this.prisma.contaRecebimento.update({
        where: { id: conta.id },
        data: {
          tokenCifrado: this.cifragem.cifrar(nova.tokenAcesso),
          renovacaoCifrada: nova.tokenRenovacao
            ? this.cifragem.cifrar(nova.tokenRenovacao)
            : conta.renovacaoCifrada,
          expiraEm: nova.expiraEm,
        },
      });
      return nova.tokenAcesso;
    } catch {
      return atual;
    }
  }

  /** Estado do OAuth: empresa e validade assinados, para ninguém conectar a conta de outra empresa. */
  private estado(empresaId: string): string {
    const corpo = `${empresaId}.${Date.now() + VALIDADE_ESTADO_MS}`;
    return `${Buffer.from(corpo).toString('base64url')}.${this.assinar(corpo)}`;
  }

  private conferirEstado(estado: string): string | null {
    const [codificado, assinatura] = estado.split('.');
    if (!codificado || !assinatura) return null;
    const corpo = Buffer.from(codificado, 'base64url').toString();
    const esperada = Buffer.from(this.assinar(corpo));
    const recebida = Buffer.from(assinatura);
    if (
      esperada.length !== recebida.length ||
      !timingSafeEqual(esperada, recebida)
    )
      return null;
    const [empresaId, validade] = corpo.split('.');
    return Number(validade) > Date.now() ? empresaId : null;
  }

  private assinar(corpo: string): string {
    return createHmac('sha256', this.chave).update(corpo).digest('base64url');
  }
}
