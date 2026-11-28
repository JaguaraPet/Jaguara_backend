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
import { GatewayAssinaturasMercadoPago } from '../infra/gateway-assinaturas';
import { OAuthMercadoPago } from '../infra/oauth-mercado-pago';
import { CredenciaisPagamentoService } from './credenciais-pagamento.service';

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
  private readonly chave: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Ambiente, true>,
    private readonly credenciais: CredenciaisPagamentoService,
  ) {
    this.chave = config.get('CHAVE_CRIPTOGRAFIA', { infer: true });
    this.cifragem = new Cifragem(this.chave);
  }

  /** O aplicativo do Mercado Pago do Jaguara, que as empresas autorizam (configurado na administração). */
  private async oauth(): Promise<OAuthMercadoPago | null> {
    const { clientId, clientSecret } = await this.credenciais.atual();
    const api = this.config.get('URL_API_PUBLICA', { infer: true });
    return clientId && clientSecret && api
      ? new OAuthMercadoPago(
          clientId,
          clientSecret,
          `${api.replace(/\/$/, '')}/v1/recebimentos/mercado-pago/retorno`,
        )
      : null;
  }

  private async percentual(): Promise<number> {
    return (await this.credenciais.atual()).taxaPlataforma;
  }

  async situacao(usuario: UsuarioAutenticado, empresaId: string) {
    garantirMesmaEmpresa(usuario, empresaId);
    const conta = await this.prisma.contaRecebimento.findUnique({
      where: { empresaId },
      select: { contaGatewayId: true, conectadaEm: true },
    });
    const simulado = await this.credenciais.simulado();
    return {
      disponivel: simulado || (await this.oauth()) !== null,
      simulado,
      conectada: !!conta,
      contaGatewayId: conta?.contaGatewayId,
      conectadaEm: conta?.conectadaEm.toISOString(),
      taxaPercentual: await this.percentual(),
      planosAutomaticos: await this.prisma.assinaturaCliente.count({
        where: {
          gatewayId: { not: null },
          plano: { empresaId },
          status: { not: 'CANCELADA' },
        },
      }),
    };
  }

  async conectar(usuario: UsuarioAutenticado, empresaId: string) {
    garantirMesmaEmpresa(usuario, empresaId);
    const oauth = await this.oauth();
    if (!oauth) {
      throw Erros.conflito(
        'RECEBIMENTO_INDISPONIVEL',
        'O recebimento direto ainda não está disponível neste ambiente.',
      );
    }
    return {
      urlAutorizacao: oauth.enderecoDeAutorizacao(this.estado(empresaId)),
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
    const oauth = await this.oauth();
    if (!oauth || !codigo || !empresaId) {
      return `${web}/pagamentos?recebimento=erro`;
    }
    try {
      const c = await oauth.trocarCodigo(codigo);
      const dados = {
        contaGatewayId: c.contaId,
        tokenCifrado: this.cifragem.cifrar(c.tokenAcesso),
        renovacaoCifrada: c.tokenRenovacao
          ? this.cifragem.cifrar(c.tokenRenovacao)
          : null,
        expiraEm: c.expiraEm,
      };
      // Trocou de conta: as cobranças automáticas dos planos ficavam na conta antiga.
      const anterior = await this.prisma.contaRecebimento.findUnique({
        where: { empresaId },
      });
      if (anterior && anterior.contaGatewayId !== c.contaId) {
        await this.desfazerPlanosAutomaticos(
          empresaId,
          this.cifragem.decifrar(anterior.tokenCifrado),
        );
      }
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
    const conta = await this.prisma.contaRecebimento.findUnique({
      where: { empresaId },
    });
    if (conta) {
      await this.desfazerPlanosAutomaticos(
        empresaId,
        this.cifragem.decifrar(conta.tokenCifrado),
      );
    }
    await this.prisma.contaRecebimento.deleteMany({ where: { empresaId } });
  }

  /**
   * Conta trocada ou desconectada: as cobranças automáticas dos planos são canceladas na conta
   * antiga e os planos passam a ser pagos mês a mês (o mês já pago continua valendo).
   */
  private async desfazerPlanosAutomaticos(
    empresaId: string,
    tokenAntigo: string,
  ) {
    const automaticas = await this.prisma.assinaturaCliente.findMany({
      where: { gatewayId: { not: null }, plano: { empresaId } },
      select: { id: true, gatewayId: true, status: true },
    });
    const antigo = new GatewayAssinaturasMercadoPago(tokenAntigo);
    for (const a of automaticas) {
      await antigo.cancelar(a.gatewayId!).catch((erro: unknown) => {
        this.log.warn(
          `Plano ${a.id} não cancelado na conta antiga: ${String(erro)}`,
        );
      });
      await this.prisma.assinaturaCliente.update({
        where: { id: a.id },
        // Nunca autorizada (pendente): vira mensalidade a pagar no app ou no local.
        data: { gatewayId: null, urlAutorizacao: null },
      });
    }
  }

  /**
   * Para cobrar o serviço de uma empresa: a conta dela (renovando o token perto de vencer) e a
   * taxa. O dinheiro de uma empresa nunca cai na conta do Jaguara: sem a conta dela conectada,
   * o tutor paga no local. No modo simulado, null (aprovado na hora, sem dinheiro real).
   */
  async vendedor(empresaId: string, valor: number): Promise<Vendedor | null> {
    if (await this.credenciais.simulado()) return null;
    const conta = await this.prisma.contaRecebimento.findUnique({
      where: { empresaId },
    });
    if (!conta) {
      throw Erros.conflito(
        'EMPRESA_SEM_RECEBIMENTO',
        'Esta empresa ainda não recebe pelo app. Pague no local.',
      );
    }
    return {
      token: await this.tokenValido(conta),
      taxa: taxaDaPlataforma(valor, await this.percentual()),
    };
  }

  /** O tutor pode pagar esta empresa pelo app? (simulado, ou conta dela conectada) */
  async recebePeloApp(empresaId: string): Promise<boolean> {
    if (await this.credenciais.simulado()) return true;
    return (
      (await this.prisma.contaRecebimento.count({ where: { empresaId } })) > 0
    );
  }

  /** Token da empresa dona de uma conta do Mercado Pago (o aviso do webhook traz o user_id). */
  async tokenDaConta(contaGatewayId: string): Promise<string | undefined> {
    const conta = await this.prisma.contaRecebimento.findFirst({
      where: { contaGatewayId },
    });
    return conta ? this.tokenValido(conta) : undefined;
  }

  /** Token da empresa para consultar a ordem dela; null se ela não estiver conectada. */
  async tokenDaEmpresa(empresaId: string): Promise<string | undefined> {
    if (await this.credenciais.simulado()) return undefined;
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
    const oauth = await this.oauth();
    if (
      !oauth ||
      !conta.renovacaoCifrada ||
      conta.expiraEm.getTime() - Date.now() > RENOVAR_ANTES_MS
    ) {
      return atual;
    }
    try {
      const nova = await oauth.renovar(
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
