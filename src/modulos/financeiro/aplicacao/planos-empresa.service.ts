import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { garantirMesmaEmpresa } from '../../../compartilhado/auth/escopo-empresa';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import type { Ambiente } from '../../../compartilhado/config/ambiente';
import { Erros } from '../../../compartilhado/erros/erro-negocio';
import { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import {
  definicao,
  diasRestantes,
  emDia,
  PLANOS,
  precisaConferirNoGateway,
  type PlanoEmpresa,
} from '../dominio/plano-empresa';
import { emailDoPagador } from '../dominio/pagador';
import { GatewayAssinaturas } from '../infra/gateway-assinaturas';
import { GatewayIndisponivel } from '../infra/gateway-mercado-pago';
import { assinaturaDaEmpresa, usuariosEmUso } from './limites-plano';
import { PrecosPlataformaService } from './precos-plataforma.service';

/**
 * Planos do Jaguara Enterprise: teste grátis de 14 dias, assinatura mensal pelo Mercado Pago
 * (cobrança recorrente) e a situação que a web mostra na página Plano.
 */
@Injectable()
export class PlanosEmpresaService {
  private readonly log = new Logger(PlanosEmpresaService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: GatewayAssinaturas,
    private readonly config: ConfigService<Ambiente, true>,
    @Optional() private readonly precos?: PrecosPlataformaService,
  ) {}

  async ler(usuario: UsuarioAutenticado, empresaId: string) {
    garantirMesmaEmpresa(usuario, empresaId);
    // Na volta do pagamento (e sempre que algo espera confirmação), confere direto no gateway.
    await this.conferir(empresaId);
    const a = await assinaturaDaEmpresa(this.prisma, empresaId);
    const agora = new Date();
    const plano = definicao(a.plano);
    return {
      plano: a.plano,
      status: a.status,
      emDia: emDia(a, agora),
      testeAte: a.testeAte.toISOString(),
      diasDeTeste: a.status === 'TESTE' ? diasRestantes(a.testeAte, agora) : 0,
      periodoAte: a.periodoAte?.toISOString(),
      limites: { usuarios: plano.usuarios },
      uso: { usuarios: await usuariosEmUso(this.prisma, empresaId) },
      planos: (await this.precos?.planos()) ?? PLANOS,
    };
  }

  /** Abre a assinatura mensal no gateway; a web leva a empresa à página de autorização. */
  async assinar(
    usuario: UsuarioAutenticado,
    empresaId: string,
    plano: PlanoEmpresa,
  ) {
    garantirMesmaEmpresa(usuario, empresaId);
    const escolhido = (await this.precos?.plano(plano)) ?? definicao(plano);
    if (!escolhido) throw Erros.dadosInvalidos('plano', 'Escolha um plano.');
    const atual = await assinaturaDaEmpresa(this.prisma, empresaId);
    const uso = await usuariosEmUso(this.prisma, empresaId);
    if (uso > escolhido.usuarios) {
      throw Erros.conflito(
        'LIMITE_DO_PLANO',
        `A empresa tem ${uso} usuários e o plano ${escolhido.nome} permite ${escolhido.usuarios}. Desative funcionários ou escolha um plano maior.`,
      );
    }
    const conta = await this.prisma.usuario.findUniqueOrThrow({
      where: { id: empresaId },
      select: { email: true },
    });
    if (atual.gatewayId) {
      await this.gateway.cancelar(atual.gatewayId).catch((erro: unknown) => {
        this.log.warn(`Assinatura anterior não cancelada: ${String(erro)}`);
      });
    }
    const web = this.config
      .get('URL_WEB', { infer: true })
      .split(',')[0]
      .trim();
    const criada = await this.gateway
      .criar({
        referencia: empresaId,
        descricao: `Jaguara Enterprise · plano ${escolhido.nome}`,
        valorMensal: escolhido.precoMensal,
        emailPagador: emailDoPagador(
          conta.email,
          this.config.get('MP_PAGADOR_TESTE', { infer: true }),
        ),
        urlRetorno: `${web.replace(/\/$/, '')}/plano?assinatura=retorno`,
      })
      .catch((erro: unknown) => {
        if (erro instanceof GatewayIndisponivel)
          throw Erros.gatewayIndisponivel();
        throw erro;
      });
    const ativa = criada.status === 'ATIVA';
    await this.prisma.assinaturaEmpresa.update({
      where: { empresaId },
      data: {
        plano,
        gatewayId: criada.id,
        status: ativa
          ? 'ATIVA'
          : atual.status === 'ATIVA'
            ? 'ATIVA'
            : 'PENDENTE',
        ...(ativa
          ? { periodoAte: new Date(Date.now() + 31 * 86_400_000) }
          : {}),
      },
    });
    return { urlPagamento: criada.urlPagamento, ativa };
  }

  /** Aviso do gateway sobre a assinatura (autorizada, pausada por falta de pagamento, cancelada). */
  /** Confere a assinatura da empresa no gateway quando ela precisa; uma falha só fica no log. */
  private async conferir(empresaId: string): Promise<void> {
    const a = await this.prisma.assinaturaEmpresa.findUnique({
      where: { empresaId },
      select: { gatewayId: true, status: true, periodoAte: true },
    });
    if (!a?.gatewayId || !precisaConferirNoGateway(a, new Date())) return;
    await this.sincronizar(a.gatewayId).catch((erro: unknown) => {
      this.log.warn(`Assinatura ${a.gatewayId} não conferida: ${String(erro)}`);
    });
  }

  /**
   * De hora em hora (worker): confere no gateway as assinaturas que esperam confirmação ou
   * vencem em 1 dia, caso o aviso dele se perca. Devolve quantas mudaram.
   */
  async reconciliar(agora = new Date()): Promise<number> {
    const lista = await this.prisma.assinaturaEmpresa.findMany({
      where: {
        gatewayId: { not: null },
        status: { in: ['PENDENTE', 'ATRASADA', 'ATIVA'] },
      },
      select: { gatewayId: true, status: true, periodoAte: true },
    });
    let alteradas = 0;
    for (const a of lista) {
      if (!a.gatewayId || !precisaConferirNoGateway(a, agora)) continue;
      try {
        if (await this.sincronizar(a.gatewayId)) alteradas += 1;
      } catch (erro) {
        this.log.warn(
          `Assinatura ${a.gatewayId} não conferida: ${String(erro)}`,
        );
      }
    }
    return alteradas;
  }

  /** Atualiza a assinatura pelo gateway; devolve se o status ou o período mudou. */
  async sincronizar(gatewayId: string): Promise<boolean> {
    const situacao = await this.gateway.consultar(gatewayId);
    if (!situacao?.status) return false;
    const assinatura = await this.prisma.assinaturaEmpresa.findFirst({
      where: {
        OR: [
          { gatewayId },
          ...(situacao.referencia ? [{ empresaId: situacao.referencia }] : []),
        ],
      },
    });
    if (!assinatura) return false;
    const atualizada = await this.prisma.assinaturaEmpresa.update({
      where: { id: assinatura.id },
      data: {
        status: situacao.status,
        gatewayId,
        ...(situacao.status === 'ATIVA'
          ? {
              periodoAte: situacao.proximaCobranca
                ? new Date(situacao.proximaCobranca)
                : new Date(Date.now() + 31 * 86_400_000),
            }
          : {}),
      },
    });
    return (
      atualizada.status !== assinatura.status ||
      atualizada.periodoAte?.getTime() !== assinatura.periodoAte?.getTime()
    );
  }
}
