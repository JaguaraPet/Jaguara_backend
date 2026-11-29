import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import type { Ambiente } from '../../../compartilhado/config/ambiente';
import { Erros } from '../../../compartilhado/erros/erro-negocio';
import { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import { assinaturaVigente } from '../../comunicacao/dominio/conversa';
import { hojeBrasilia } from '../../notificacao/dominio/lembretes';
import { fimDoPeriodo, inicioDoNovoPeriodo } from '../dominio/assinatura';
import { emailDoPagador } from '../dominio/pagador';
import { GatewayAssinaturas } from '../infra/gateway-assinaturas';
import { GatewayIndisponivel } from '../infra/gateway-mercado-pago';
import { PrecosPlataformaService } from './precos-plataforma.service';

export type StatusAssinatura = 'PENDENTE' | 'ATIVA' | 'CANCELADA' | 'EXPIRADA';

export interface Assinatura {
  id: string;
  plano: 'GRATUITO' | 'PANTERA';
  status: StatusAssinatura;
  dataInicio: string;
  dataFim?: string;
  precoMensal: number;
  /** Renova sozinha todo mês no cartão (assinatura recorrente no Mercado Pago). */
  renovacaoAutomatica: boolean;
}

export interface SituacaoPlano {
  plano: 'GRATUITO' | 'PANTERA';
  vigente: boolean;
  /** Assinatura vigente ou, sem ela, a pendente de pagamento. */
  assinatura?: Assinatura;
  precoMensal: number;
}

const dia = (d: Date) => d.toISOString().slice(0, 10);

/** Assinatura mensal do PANTERA, que libera o assistente virtual (ADR-010, RN25). */
@Injectable()
export class AssinaturasService {
  private readonly log = new Logger(AssinaturasService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Ambiente, true>,
    @Optional() private readonly gateway?: GatewayAssinaturas,
    @Optional() private readonly precos?: PrecosPlataformaService,
  ) {}

  /**
   * Renovação automática no cartão: abre a assinatura recorrente na conta do Jaguara; o tutor
   * autoriza no Mercado Pago e a cobrança passa a ser feita sozinha todo mês.
   */
  async assinarAutomatico(
    usuario: UsuarioAutenticado,
  ): Promise<{ urlAutorizacao?: string; ativa: boolean }> {
    if (!this.gateway) throw Erros.gatewayIndisponivel();
    const atual = await this.prisma.assinatura.findFirst({
      where: {
        tutorId: usuario.sub,
        plano: 'PANTERA',
        gatewayId: { not: null },
        status: { in: ['PENDENTE', 'ATIVA'] },
      },
    });
    if (atual?.status === 'ATIVA') {
      throw Erros.conflito(
        'RENOVACAO_JA_AUTOMATICA',
        'A renovação automática já está ligada.',
      );
    }
    const pendente = await this.assinar(usuario);
    const conta = await this.prisma.usuario.findUniqueOrThrow({
      where: { id: usuario.sub },
      select: { email: true },
    });
    const web = this.config
      .get('URL_WEB', { infer: true })
      .split(',')[0]
      .trim();
    const criada = await this.gateway
      .criar({
        referencia: `pantera:${pendente.id}`,
        descricao: 'Jaguara · plano PANTERA',
        valorMensal: await this.precoMensal(),
        emailPagador: emailDoPagador(
          conta.email,
          this.config.get('MP_PAGADOR_TESTE', { infer: true }),
        ),
        urlRetorno: `${web.replace(/\/$/, '')}/`,
      })
      .catch((erro: unknown) => {
        if (erro instanceof GatewayIndisponivel)
          throw Erros.gatewayIndisponivel();
        throw erro;
      });
    await this.prisma.assinatura.update({
      where: { id: pendente.id },
      data: { gatewayId: criada.id },
    });
    if (criada.status === 'ATIVA') {
      await this.ativar(pendente.id);
      return { ativa: true };
    }
    return { urlAutorizacao: criada.urlPagamento, ativa: false };
  }

  /**
   * Aviso do Mercado Pago sobre a renovação automática: cada cobrança aprovada empurra o fim do
   * período; o cancelamento mantém o acesso até o fim do mês pago. False quando não é do PANTERA.
   */
  async sincronizar(gatewayId: string): Promise<boolean> {
    const a = await this.prisma.assinatura.findUnique({ where: { gatewayId } });
    if (!a) return false;
    const situacao = await this.gateway?.consultar(gatewayId);
    if (!situacao?.status) return true;
    if (situacao.status === 'ATIVA') {
      if (a.status === 'PENDENTE') await this.ativar(a.id);
      if (situacao.proximaCobranca) {
        await this.prisma.assinatura.update({
          where: { id: a.id },
          data: {
            status: 'ATIVA',
            dataFim: new Date(situacao.proximaCobranca.slice(0, 10)),
          },
        });
      }
    } else if (situacao.status === 'CANCELADA' && a.status !== 'PENDENTE') {
      await this.prisma.assinatura.update({
        where: { id: a.id },
        data: { status: 'CANCELADA' },
      });
    }
    return true;
  }

  /** De hora em hora (worker): confere as renovações automáticas pendentes ou perto do fim. */
  async reconciliar(agora = new Date()): Promise<number> {
    const lista = await this.prisma.assinatura.findMany({
      where: {
        gatewayId: { not: null },
        OR: [
          { status: 'PENDENTE' },
          {
            status: 'ATIVA',
            dataFim: { lte: new Date(agora.getTime() + 86_400_000) },
          },
        ],
      },
      select: { gatewayId: true },
    });
    for (const a of lista) {
      await this.sincronizar(a.gatewayId!).catch((erro: unknown) => {
        this.log.warn(
          `Renovação ${a.gatewayId} não conferida: ${String(erro)}`,
        );
      });
    }
    return lista.length;
  }

  /** Preço mensal do PANTERA: o da administração ou, sem ele, o padrão do servidor. */
  async precoMensal(): Promise<number> {
    return this.precos
      ? this.precos.pantera()
      : this.config.get('PANTERA_PRECO_MENSAL', { infer: true });
  }

  /** Plano atual do tutor: PANTERA vigente ou gratuito. */
  async situacao(usuario: UsuarioAutenticado): Promise<SituacaoPlano> {
    const assinaturas = await this.prisma.assinatura.findMany({
      where: { tutorId: usuario.sub, plano: 'PANTERA' },
      orderBy: { criadoEm: 'desc' },
    });
    const hoje = new Date();
    const vigente = assinaturas.find((a) => assinaturaVigente(a, hoje));
    const pendente = assinaturas.find((a) => a.status === 'PENDENTE');
    const mostrar = vigente ?? pendente;
    return {
      plano: vigente ? 'PANTERA' : 'GRATUITO',
      vigente: !!vigente,
      assinatura: mostrar ? await this.resposta(mostrar) : undefined,
      precoMensal: await this.precoMensal(),
    };
  }

  /**
   * UC-43, FA1 ("Tornar-se membro"): cria a assinatura PENDENTE de um mês, que vira ATIVA
   * só com o pagamento confirmado (RN39). Reaproveita a pendente que já existe.
   */
  async assinar(usuario: UsuarioAutenticado): Promise<Assinatura> {
    const pendente = await this.prisma.assinatura.findFirst({
      where: { tutorId: usuario.sub, plano: 'PANTERA', status: 'PENDENTE' },
    });
    if (pendente) return await this.resposta(pendente);
    const hoje = hojeBrasilia();
    const criada = await this.prisma.assinatura.create({
      data: {
        tutorId: usuario.sub,
        plano: 'PANTERA',
        status: 'PENDENTE',
        dataInicio: new Date(hoje),
      },
    });
    return await this.resposta(criada);
  }

  /** O cancelamento mantém o acesso até o fim do período já pago. */
  async cancelar(usuario: UsuarioAutenticado): Promise<Assinatura> {
    const ativa = await this.prisma.assinatura.findFirst({
      where: { tutorId: usuario.sub, plano: 'PANTERA', status: 'ATIVA' },
      orderBy: { criadoEm: 'desc' },
    });
    if (!ativa) {
      throw Erros.conflito(
        'ASSINATURA_INEXISTENTE',
        'Você não tem assinatura PANTERA ativa.',
      );
    }
    if (ativa.gatewayId) {
      await this.gateway?.cancelar(ativa.gatewayId).catch((erro: unknown) => {
        this.log.warn(
          `Renovação ${ativa.gatewayId} não cancelada: ${String(erro)}`,
        );
      });
    }
    const cancelada = await this.prisma.assinatura.update({
      where: { id: ativa.id },
      data: { status: 'CANCELADA' },
    });
    return await this.resposta(cancelada);
  }

  /** Assinatura pendente do tutor, que o pagamento vai ativar (UC-44). */
  async pendenteDoTutor(tutorId: string, assinaturaId: string) {
    const assinatura = await this.prisma.assinatura.findUnique({
      where: { id: assinaturaId },
    });
    if (!assinatura || assinatura.tutorId !== tutorId)
      throw Erros.naoEncontrado('Assinatura não encontrada');
    if (assinatura.status !== 'PENDENTE') {
      throw Erros.conflito(
        'ASSINATURA_JA_PAGA',
        'Esta assinatura não está aguardando pagamento.',
      );
    }
    return assinatura;
  }

  /**
   * Pagamento confirmado: ativa a assinatura por um mês, emendando no fim do período em
   * vigor quando o tutor renova antes de acabar.
   */
  async ativar(assinaturaId: string): Promise<void> {
    const assinatura = await this.prisma.assinatura.findUnique({
      where: { id: assinaturaId },
    });
    if (!assinatura || assinatura.status !== 'PENDENTE') return;
    const anterior = await this.prisma.assinatura.findFirst({
      where: {
        tutorId: assinatura.tutorId,
        plano: 'PANTERA',
        status: { in: ['ATIVA', 'CANCELADA'] },
        id: { not: assinaturaId },
      },
      orderBy: { dataFim: 'desc' },
    });
    const inicio = inicioDoNovoPeriodo(
      hojeBrasilia(),
      anterior?.dataFim ? dia(anterior.dataFim) : null,
    );
    await this.prisma.assinatura.update({
      where: { id: assinaturaId },
      data: {
        status: 'ATIVA',
        dataInicio: new Date(inicio),
        dataFim: new Date(fimDoPeriodo(inicio)),
      },
    });
  }

  private async resposta(a: {
    id: string;
    plano: 'GRATUITO' | 'PANTERA';
    status: StatusAssinatura;
    dataInicio: Date;
    dataFim: Date | null;
    gatewayId?: string | null;
  }): Promise<Assinatura> {
    return {
      id: a.id,
      plano: a.plano,
      status: a.status,
      dataInicio: dia(a.dataInicio),
      dataFim: a.dataFim ? dia(a.dataFim) : undefined,
      precoMensal: await this.precoMensal(),
      renovacaoAutomatica: !!a.gatewayId && a.status === 'ATIVA',
    };
  }
}
