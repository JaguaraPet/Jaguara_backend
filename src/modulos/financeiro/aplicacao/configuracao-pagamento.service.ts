import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import type { Ambiente } from '../../../compartilhado/config/ambiente';
import { Erros } from '../../../compartilhado/erros/erro-negocio';
import { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import { GatewayAssinaturasMercadoPago } from '../infra/gateway-assinaturas';
import { CredenciaisPagamentoService } from './credenciais-pagamento.service';

export interface ConfiguracaoPagamento {
  /** ADMINISTRACAO: salva aqui; SERVIDOR: variáveis do servidor; NENHUMA: simulado. */
  origem: 'ADMINISTRACAO' | 'SERVIDOR' | 'NENHUMA';
  simulado: boolean;
  contaNome?: string;
  contaId?: string;
  temAccessToken: boolean;
  temWebhookSegredo: boolean;
  clientId?: string;
  temClientSecret: boolean;
  taxaPlataforma: number;
  /** Endereços para cadastrar no painel do Mercado Pago (Webhooks e Redirect URL do OAuth). */
  urlWebhook?: string;
  urlRetornoEmpresas?: string;
  /** Assinaturas automáticas que ficam na conta atual e são desfeitas numa troca de conta. */
  assinaturasNaConta: { pantera: number; enterprise: number };
  atualizadoEm?: string;
  configuradaPor?: string;
}

export interface ConfiguracaoPagamentoEntrada {
  accessToken?: string;
  webhookSegredo?: string;
  clientId?: string;
  clientSecret?: string;
  taxaPlataforma: number;
}

/**
 * Conta Mercado Pago do Jaguara, configurada e trocada pela administração: recebe o PANTERA e o
 * plano Enterprise e é o aplicativo que as empresas autorizam para receber dos tutores.
 */
@Injectable()
export class ConfiguracaoPagamentoService {
  private readonly log = new Logger(ConfiguracaoPagamentoService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly credenciais: CredenciaisPagamentoService,
    private readonly config: ConfigService<Ambiente, true>,
  ) {}

  /** Chamada HTTP ao Mercado Pago (trocada nos testes). */
  buscar: typeof fetch = (e, o) => globalThis.fetch(e, o);

  async ler(): Promise<ConfiguracaoPagamento> {
    const c = await this.credenciais.atual();
    const salvo = await this.prisma.configuracaoPagamento.findUnique({
      where: { id: 1 },
      include: { configuradaPor: { select: { email: true } } },
    });
    const api = this.config
      .get('URL_API_PUBLICA', { infer: true })
      ?.replace(/\/$/, '');
    const [pantera, enterprise] = await Promise.all([
      this.prisma.assinatura.count({
        where: {
          gatewayId: { not: null },
          status: { in: ['PENDENTE', 'ATIVA'] },
        },
      }),
      this.prisma.assinaturaEmpresa.count({
        where: {
          gatewayId: { not: null },
          status: { in: ['PENDENTE', 'ATIVA', 'ATRASADA'] },
        },
      }),
    ]);
    return {
      origem: c.origem,
      simulado: !c.accessToken,
      contaNome: salvo?.contaNome ?? undefined,
      contaId: salvo?.contaId ?? undefined,
      temAccessToken: !!c.accessToken,
      temWebhookSegredo: !!c.webhookSegredo,
      clientId: c.clientId,
      temClientSecret: !!c.clientSecret,
      taxaPlataforma: c.taxaPlataforma,
      urlWebhook: api ? `${api}/v1/webhooks/pagamentos` : undefined,
      urlRetornoEmpresas: api
        ? `${api}/v1/recebimentos/mercado-pago/retorno`
        : undefined,
      assinaturasNaConta: { pantera, enterprise },
      atualizadoEm: salvo?.atualizadoEm.toISOString(),
      configuradaPor: salvo?.configuradaPor?.email,
    };
  }

  /**
   * Salva ou troca a conta. O token é conferido no Mercado Pago antes de valer; campo em branco
   * mantém o que já estava. Trocando de conta, as assinaturas automáticas da conta antiga são
   * canceladas lá e seguem válidas até o fim do período pago, para a renovação ser refeita.
   */
  async salvar(
    usuario: UsuarioAutenticado,
    dados: ConfiguracaoPagamentoEntrada,
  ): Promise<ConfiguracaoPagamento> {
    const antes = await this.credenciais.atual();
    const salvo = await this.prisma.configuracaoPagamento.findUnique({
      where: { id: 1 },
    });
    const novoToken = dados.accessToken?.trim();
    const conta = novoToken ? await this.conferir(novoToken) : null;
    const trocouDeConta =
      !!conta &&
      !!antes.accessToken &&
      !!salvo?.contaId &&
      salvo.contaId !== conta.id;
    if (trocouDeConta) await this.desfazerAssinaturas(antes.accessToken!);

    const cifrar = (v?: string) =>
      v?.trim() ? this.credenciais.cifrar(v.trim()) : undefined;
    const dadosSalvos = {
      ...(novoToken
        ? {
            accessTokenCifrado: cifrar(novoToken),
            contaNome: conta!.nome,
            contaId: conta!.id,
          }
        : {}),
      ...(dados.webhookSegredo?.trim()
        ? { webhookSegredoCifrado: cifrar(dados.webhookSegredo) }
        : {}),
      ...(dados.clientId !== undefined
        ? { clientId: dados.clientId.trim() || null }
        : {}),
      ...(dados.clientSecret?.trim()
        ? { clientSecretCifrado: cifrar(dados.clientSecret) }
        : {}),
      taxaPlataforma: dados.taxaPlataforma,
      configuradaPorId: usuario.sub,
    };
    if (!salvo?.accessTokenCifrado && !novoToken) {
      throw Erros.dadosInvalidos(
        'accessToken',
        'Informe o Access Token da conta do Jaguara.',
      );
    }
    await this.prisma.configuracaoPagamento.upsert({
      where: { id: 1 },
      create: { id: 1, ...dadosSalvos },
      update: dadosSalvos,
    });
    this.credenciais.esquecer();
    return this.ler();
  }

  /** Testa a conta configurada agora (a da administração ou a do servidor). */
  async testar(): Promise<{
    ok: boolean;
    contaNome?: string;
    mensagem: string;
  }> {
    const { accessToken } = await this.credenciais.atual();
    if (!accessToken) {
      return {
        ok: false,
        mensagem: 'Nenhuma conta configurada: os pagamentos estão simulados.',
      };
    }
    try {
      const conta = await this.conferir(accessToken);
      return {
        ok: true,
        contaNome: conta.nome,
        mensagem: `Conectado à conta ${conta.nome}.`,
      };
    } catch {
      return {
        ok: false,
        mensagem: 'O Mercado Pago recusou o token. Confira e salve de novo.',
      };
    }
  }

  /** Remove a conta salva aqui: volta para a do servidor ou para o modo simulado. */
  async remover(): Promise<ConfiguracaoPagamento> {
    const { accessToken } = await this.credenciais.atual();
    if (accessToken) await this.desfazerAssinaturas(accessToken);
    await this.prisma.configuracaoPagamento.deleteMany({ where: { id: 1 } });
    this.credenciais.esquecer();
    return this.ler();
  }

  /** O token vale? Devolve a conta (apelido e id) que ele representa. */
  private async conferir(token: string): Promise<{ id: string; nome: string }> {
    let r: Response;
    try {
      r = await this.buscar('https://api.mercadopago.com/users/me', {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw Erros.gatewayIndisponivel();
    }
    if (!r.ok) {
      throw Erros.dadosInvalidos(
        'accessToken',
        'O Mercado Pago recusou este Access Token.',
      );
    }
    const c = (await r.json()) as {
      id: number | string;
      nickname?: string;
      email?: string;
    };
    return { id: String(c.id), nome: c.nickname ?? c.email ?? String(c.id) };
  }

  /** Cancela na conta antiga as renovações automáticas; o período já pago continua valendo. */
  private async desfazerAssinaturas(tokenAntigo: string): Promise<void> {
    const antigo = new GatewayAssinaturasMercadoPago(tokenAntigo);
    const [pantera, enterprise] = await Promise.all([
      this.prisma.assinatura.findMany({
        where: { gatewayId: { not: null } },
        select: { id: true, gatewayId: true, status: true },
      }),
      this.prisma.assinaturaEmpresa.findMany({
        where: { gatewayId: { not: null } },
        select: { id: true, gatewayId: true },
      }),
    ]);
    for (const a of [...pantera, ...enterprise]) {
      await antigo.cancelar(a.gatewayId!).catch((erro: unknown) => {
        this.log.warn(
          `Renovação ${a.gatewayId} não cancelada na conta antiga: ${String(erro)}`,
        );
      });
    }
    await this.prisma.assinatura.updateMany({
      where: { gatewayId: { not: null } },
      data: { gatewayId: null },
    });
    await this.prisma.assinatura.deleteMany({
      where: { status: 'PENDENTE', gatewayId: null, pagamento: { none: {} } },
    });
    await this.prisma.assinaturaEmpresa.updateMany({
      where: { gatewayId: { not: null } },
      data: { gatewayId: null },
    });
  }
}
