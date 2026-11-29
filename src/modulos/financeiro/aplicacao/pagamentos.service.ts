import { RecebimentosService } from './recebimentos.service';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import type { Ambiente } from '../../../compartilhado/config/ambiente';
import { Erros } from '../../../compartilhado/erros/erro-negocio';
import { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import { PublicadorWebhook } from '../../../compartilhado/webhooks/publicador-webhook';
import { CanalTempoReal } from '../../comunicacao/aplicacao/canal-tempo-real';
import { salaEmpresa, salaUsuario } from '../../comunicacao/dominio/conversa';
import { FilaEmailService } from '../../notificacao/aplicacao/fila-email.service';
import { PoliticaAcessoPet } from '../../pet/aplicacao/politica-acesso-pet';
import {
  GATEWAY_PAGAMENTO,
  podeMudar,
  PREFIXO_PROVISORIO,
} from '../dominio/pagamento';
import { emailDoPagador } from '../dominio/pagador';
import type {
  GatewayPagamento,
  MetodoPagamento,
  SituacaoPagamentoGateway,
  StatusPagamento,
} from '../dominio/pagamento';
import { GatewayIndisponivel } from '../infra/gateway-mercado-pago';
import { AssinaturasService } from './assinaturas.service';
import { ContasService } from './contas.service';

export interface Pagamento {
  id: string;
  codigoTransacao: string;
  valor: number;
  dataHora: string;
  metodo: MetodoPagamento;
  status: StatusPagamento;
  dataConfirmacao?: string;
  /** Página do Mercado Pago onde o tutor paga (PIX, cartão, boleto ou saldo). */
  urlPagamento?: string;
}

/** Evento do Socket.IO quando o status de um pagamento muda (ADR-011). */
export const EVENTO_PAGAMENTO = 'pagamento:atualizado';

/** Pagamentos pendentes mais novos que isso esperam o webhook antes da reconciliação. */
const ESPERA_RECONCILIACAO_MS = 10 * 60_000;

/** Sem pagamento no Mercado Pago depois disso, a cobrança aberta expira (a página vale 3 dias). */
const VALIDADE_CHECKOUT_MS = 4 * 86_400_000;

/** Realizar pagamento (UC-44, DS-05) com confirmação só pelo gateway (RN39). */
@Injectable()
export class PagamentosService {
  private readonly log = new Logger(PagamentosService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly politicaPet: PoliticaAcessoPet,
    private readonly fila: FilaEmailService,
    private readonly canal: CanalTempoReal,
    @Inject(GATEWAY_PAGAMENTO) private readonly gateway: GatewayPagamento,
    private readonly assinaturas: AssinaturasService,
    private readonly webhooks: PublicadorWebhook,
    private readonly config: ConfigService<Ambiente, true>,
    private readonly recebimentos?: RecebimentosService,
    private readonly contas?: ContasService,
  ) {
    this.pagadorTeste = config.get('MP_PAGADOR_TESTE', { infer: true });
  }

  /** E-mail da compradora de teste, só no ambiente de teste do Mercado Pago. */
  private readonly pagadorTeste?: string;

  /**
   * UC-44, CT-44-01: grava o pagamento PENDENTE com o que falta pagar e abre a página do
   * Mercado Pago, onde o tutor escolhe PIX, cartão, boleto ou saldo. O dinheiro de um serviço,
   * pedido, pacote ou plano cai na conta da empresa (com a taxa do Jaguara); o do PANTERA, na
   * do Jaguara. O status final vem só do Mercado Pago (webhook ou conferência), nunca do app.
   */
  async iniciar(
    usuario: UsuarioAutenticado,
    pedido: {
      agendamentoId?: string;
      assinaturaId?: string;
      pedidoId?: string;
      pacoteId?: string;
      assinaturaClienteId?: string;
    },
  ): Promise<Pagamento> {
    const alvos = [
      pedido.agendamentoId,
      pedido.assinaturaId,
      pedido.pedidoId,
      pedido.pacoteId,
      pedido.assinaturaClienteId,
    ].filter(Boolean);
    if (alvos.length !== 1) {
      throw Erros.dadosInvalidos(
        'agendamentoId',
        'Escolha o que você vai pagar: o serviço, o pedido, o pacote, o plano ou a assinatura.',
      );
    }
    const cobravel = pedido.agendamentoId
      ? await this.agendamentoCobravel(usuario, pedido.agendamentoId)
      : pedido.pedidoId
        ? await this.pedidoCobravel(usuario, pedido.pedidoId)
        : pedido.pacoteId
          ? await this.pacoteCobravel(usuario, pedido.pacoteId)
          : pedido.assinaturaClienteId
            ? await this.planoCobravel(usuario, pedido.assinaturaClienteId)
            : await this.assinaturaCobravel(usuario, pedido.assinaturaId!);
    const alvo = pedido.agendamentoId
      ? { agendamentoId: pedido.agendamentoId }
      : pedido.pedidoId
        ? { pedidoId: pedido.pedidoId }
        : pedido.pacoteId
          ? { pacoteId: pedido.pacoteId }
          : pedido.assinaturaClienteId
            ? { assinaturaClienteId: pedido.assinaturaClienteId }
            : { assinaturaId: pedido.assinaturaId };
    // Conta de serviço, pedido, pacote ou plano: cobra só o que falta (parte pode ter sido paga no local).
    let valor = cobravel.valor;
    if (!pedido.assinaturaId && this.contas) {
      const resumo = await this.contas.saldo(alvo);
      if (resumo.saldo <= 0) {
        throw Erros.conflito(
          'PAGAMENTO_JA_REALIZADO',
          'Esta conta já foi paga.',
        );
      }
      valor = resumo.saldo;
    } else {
      const pago = await this.prisma.pagamento.count({
        where: { ...alvo, status: 'ACEITO' },
      });
      if (pago > 0) {
        throw Erros.conflito(
          'PAGAMENTO_JA_REALIZADO',
          'Esta assinatura já foi paga.',
        );
      }
    }
    // Empresa sem conta conectada não recebe pelo app (o tutor paga no local).
    const vendedor = cobravel.recebedorId
      ? await this.recebimentos?.vendedor(cobravel.recebedorId, valor)
      : null;

    // A mesma cobrança aberta é reaproveitada: o Mercado Pago liga tudo pelo id do pagamento.
    const aberto = await this.prisma.pagamento.findFirst({
      where: {
        ...alvo,
        pagadorId: usuario.sub,
        status: 'PENDENTE',
        noLocal: false,
      },
      orderBy: { dataHora: 'desc' },
    });
    const pagamento = aberto
      ? await this.prisma.pagamento.update({
          where: { id: aberto.id },
          data: { valor, dataHora: new Date(), metodo: 'MERCADO_PAGO' },
        })
      : await this.prisma.pagamento.create({
          data: (() => {
            const id = randomUUID();
            return {
              id,
              codigoTransacao: `${PREFIXO_PROVISORIO}${id}`,
              valor,
              dataHora: new Date(),
              metodo: 'MERCADO_PAGO' as const,
              status: 'PENDENTE' as const,
              pagadorId: usuario.sub,
              recebedorId: cobravel.recebedorId,
              ...alvo,
            };
          })(),
        });

    const { email } = await this.prisma.usuario.findUniqueOrThrow({
      where: { id: usuario.sub },
      select: { email: true },
    });
    const web = this.config
      .get('URL_WEB', { infer: true })
      .split(',')[0]
      .trim()
      .replace(/\/$/, '');
    let checkout: Awaited<ReturnType<GatewayPagamento['criarCheckout']>>;
    try {
      checkout = await this.gateway.criarCheckout({
        pagamentoId: pagamento.id,
        valor,
        descricao: cobravel.descricao,
        emailPagador: emailDoPagador(email, this.pagadorTeste),
        urlRetorno: `${web}/pagamento-concluido`,
        ...(vendedor ? { vendedor } : {}),
      });
    } catch (erro) {
      if (erro instanceof GatewayIndisponivel)
        throw Erros.gatewayIndisponivel();
      throw erro;
    }
    // Simulado: aprovado na hora, pelo mesmo caminho do aviso do Mercado Pago.
    if (checkout.aprovado) await this.aplicar(pagamento.id, checkout.aprovado);
    const atual = await this.prisma.pagamento.findUniqueOrThrow({
      where: { id: pagamento.id },
    });
    return {
      ...this.resposta(atual),
      urlPagamento:
        atual.status === 'PENDENTE' ? checkout.urlPagamento : undefined,
    };
  }

  private async agendamentoCobravel(
    usuario: UsuarioAutenticado,
    agendamentoId: string,
  ) {
    const agendamento = await this.prisma.agendamento.findUnique({
      where: { id: agendamentoId },
      include: {
        servico: { select: { nome: true, empresaId: true } },
        pet: { select: { nome: true } },
      },
    });
    if (!agendamento) throw Erros.naoEncontrado('Agendamento não encontrado');
    const nivel = await this.politicaPet.nivel(usuario, agendamento.petId);
    if (nivel !== 'RESPONSAVEL_PRINCIPAL' && nivel !== 'RESPONSAVEL')
      throw Erros.semPermissao('Só o responsável pelo pet paga o serviço.');
    if (agendamento.status === 'CANCELADO') {
      throw Erros.conflito(
        'AGENDAMENTO_INATIVO',
        'Este agendamento foi cancelado.',
      );
    }
    return {
      valor: agendamento.precoContratado.toNumber(),
      descricao: `${agendamento.servico.nome} - ${agendamento.pet.nome}`,
      recebedorId: agendamento.servico.empresaId as string | null,
    };
  }

  /** Pedido de produtos feito pelo próprio tutor, pago à loja. */
  private async pedidoCobravel(usuario: UsuarioAutenticado, pedidoId: string) {
    const p = await this.prisma.pedido.findUnique({
      where: { id: pedidoId },
      select: {
        tutorId: true,
        status: true,
        codigo: true,
        total: true,
        empresaId: true,
      },
    });
    if (!p || p.tutorId !== usuario.sub)
      throw Erros.naoEncontrado('Pedido não encontrado');
    if (p.status === 'CANCELADO') {
      throw Erros.conflito('PEDIDO_CANCELADO', 'Este pedido foi cancelado.');
    }
    return {
      valor: p.total.toNumber(),
      descricao: `Pedido de produtos ${p.codigo}`,
      recebedorId: p.empresaId as string | null,
    };
  }

  /** Pacote de diárias de um pet do tutor, pago à empresa. */
  private async pacoteCobravel(usuario: UsuarioAutenticado, pacoteId: string) {
    const p = await this.prisma.pacoteDiarias.findUnique({
      where: { id: pacoteId },
      include: {
        servico: { select: { nome: true } },
        pet: { select: { nome: true } },
      },
    });
    if (!p) throw Erros.naoEncontrado('Pacote não encontrado');
    const nivel = await this.politicaPet.nivel(usuario, p.petId);
    if (nivel !== 'RESPONSAVEL_PRINCIPAL' && nivel !== 'RESPONSAVEL')
      throw Erros.semPermissao('Só o responsável pelo pet paga o pacote.');
    if (p.canceladoEm) {
      throw Erros.conflito('PACOTE_CANCELADO', 'Este pacote foi cancelado.');
    }
    return {
      valor: p.valor.toNumber(),
      descricao: `Pacote de ${p.diariasTotal} diárias - ${p.servico.nome} - ${p.pet.nome}`,
      recebedorId: p.empresaId as string | null,
    };
  }

  /** Mensalidade do plano da empresa para um pet do tutor (sem cobrança automática). */
  private async planoCobravel(
    usuario: UsuarioAutenticado,
    assinaturaClienteId: string,
  ) {
    const a = await this.prisma.assinaturaCliente.findUnique({
      where: { id: assinaturaClienteId },
      include: {
        plano: { select: { nome: true, valorMensal: true, empresaId: true } },
        pet: { select: { nome: true } },
      },
    });
    if (!a) throw Erros.naoEncontrado('Plano não encontrado');
    const nivel = await this.politicaPet.nivel(usuario, a.petId);
    if (nivel !== 'RESPONSAVEL_PRINCIPAL' && nivel !== 'RESPONSAVEL')
      throw Erros.semPermissao('Só o responsável pelo pet paga o plano.');
    if (a.status === 'CANCELADA') {
      throw Erros.conflito('PLANO_CANCELADO', 'Este plano foi cancelado.');
    }
    if (a.gatewayId) {
      throw Erros.conflito(
        'PLANO_AUTOMATICO',
        'Este plano é cobrado sozinho no cartão todo mês.',
      );
    }
    return {
      valor: a.plano.valorMensal.toNumber(),
      descricao: `Plano ${a.plano.nome} - ${a.pet.nome} - 1 mês`,
      recebedorId: a.plano.empresaId as string | null,
    };
  }

  /** Assinatura PANTERA pendente do próprio tutor, paga à plataforma. */
  private async assinaturaCobravel(
    usuario: UsuarioAutenticado,
    assinaturaId: string,
  ) {
    await this.assinaturas.pendenteDoTutor(usuario.sub, assinaturaId);
    return {
      valor: await this.assinaturas.precoMensal(),
      descricao: 'Assinatura PANTERA - 1 mês',
      recebedorId: null as string | null,
    };
  }

  /**
   * Aviso do Mercado Pago (webhook): consulta o pagamento com o token da conta que recebeu (a
   * empresa conectada ou o Jaguara) e aplica pelo nosso id, que volta no external_reference.
   */
  async aplicarAviso(
    codigoTransacao: string,
    contaGatewayId?: string,
  ): Promise<StatusPagamento | null> {
    const token = contaGatewayId
      ? await this.recebimentos?.tokenDaConta(contaGatewayId)
      : undefined;
    const situacao = await this.gateway.consultar(codigoTransacao, token);
    if (!situacao?.referencia) return null;
    return this.aplicar(situacao.referencia, situacao);
  }

  /**
   * Aplica a situação do gateway uma única vez, mesmo com avisos repetidos ou fora de ordem
   * (idempotente, RN39), e dispara o que depende da confirmação.
   */
  async aplicar(
    pagamentoId: string,
    situacao: SituacaoPagamentoGateway,
  ): Promise<StatusPagamento | null> {
    const pagamento = await this.prisma.pagamento.findUnique({
      where: { id: pagamentoId },
      include: {
        agendamento: {
          include: {
            servico: { select: { nome: true } },
            pet: { select: { nome: true } },
          },
        },
        pagador: { include: { usuario: { select: { email: true } } } },
      },
    });
    if (!pagamento) return null;
    if (!podeMudar(pagamento.status, situacao.status)) return pagamento.status;

    const confirmadoEm = situacao.status === 'ACEITO' ? new Date() : undefined;
    const metodo: MetodoPagamento =
      situacao.metodo && situacao.metodo !== 'MERCADO_PAGO'
        ? situacao.metodo
        : pagamento.metodo;
    const { count } = await this.prisma.pagamento.updateMany({
      where: { id: pagamento.id, status: pagamento.status },
      data: {
        status: situacao.status,
        dataConfirmacao: confirmadoEm,
        codigoTransacao: situacao.codigoTransacao,
        metodo,
      },
    });
    if (count === 0) return pagamento.status; // outro aviso já aplicou a mudança

    const salas = pagamento.pagadorId ? [salaUsuario(pagamento.pagadorId)] : [];
    if (pagamento.recebedorId && situacao.status === 'ACEITO')
      salas.push(salaEmpresa(pagamento.recebedorId));
    this.canal.emitir(
      salas,
      EVENTO_PAGAMENTO,
      this.resposta({
        ...pagamento,
        codigoTransacao: situacao.codigoTransacao,
        metodo,
        status: situacao.status,
        dataConfirmacao: confirmadoEm ?? pagamento.dataConfirmacao,
      }),
    );
    if (situacao.status === 'ACEITO' && pagamento.recebedorId) {
      await this.webhooks.publicar('pagamento.confirmado', {
        pagamentoId: pagamento.id,
        agendamentoId: pagamento.agendamentoId,
        empresaId: pagamento.recebedorId,
        valor: pagamento.valor.toNumber(),
        metodo,
        dataConfirmacao: confirmadoEm?.toISOString(),
      });
    }
    if (situacao.status === 'ACEITO' && pagamento.assinaturaId) {
      await this.assinaturas.ativar(pagamento.assinaturaId);
    }
    if (situacao.status === 'ACEITO' && pagamento.assinaturaClienteId) {
      await this.contas?.renovarPlanoSePago(pagamento.assinaturaClienteId);
    }
    if (
      situacao.status === 'ACEITO' &&
      pagamento.agendamento &&
      pagamento.pagador
    ) {
      await this.fila.enviar(
        'PAGAMENTO_CONFIRMADO',
        pagamento.pagador.usuario.email,
        {
          nome: pagamento.pagador.nome,
          servico: pagamento.agendamento.servico.nome,
          pet: pagamento.agendamento.pet.nome,
          valor: pagamento.valor.toNumber().toLocaleString('pt-BR', {
            style: 'currency',
            currency: 'BRL',
          }),
        },
      );
    }
    this.log.log(
      `Pagamento ${pagamento.id}: ${pagamento.status} -> ${situacao.status}`,
    );
    return situacao.status;
  }

  /**
   * Webhook perdido: de hora em hora, procura no Mercado Pago o pagamento de cada cobrança
   * aberta (pelo nosso id); a que passou da validade sem pagamento é cancelada.
   */
  async reconciliar(): Promise<number> {
    const agora = Date.now();
    const pendentes = await this.prisma.pagamento.findMany({
      where: {
        status: 'PENDENTE',
        noLocal: false,
        dataHora: {
          lt: new Date(agora - ESPERA_RECONCILIACAO_MS),
          gt: new Date(agora - 30 * 86_400_000),
        },
      },
      select: { id: true, recebedorId: true, dataHora: true },
      take: 200,
    });
    let alterados = 0;
    for (const p of pendentes) {
      try {
        const token = p.recebedorId
          ? await this.recebimentos?.tokenDaEmpresa(p.recebedorId)
          : undefined;
        const situacao = await this.gateway.buscarPorReferencia(p.id, token);
        const status = situacao
          ? await this.aplicar(p.id, situacao)
          : p.dataHora.getTime() < agora - VALIDADE_CHECKOUT_MS
            ? await this.aplicar(p.id, {
                codigoTransacao: `expirado-${p.id}`,
                status: 'CANCELADO',
                detalhe: 'expired',
              })
            : 'PENDENTE';
        if (status && status !== 'PENDENTE') alterados += 1;
      } catch (erro) {
        this.log.warn(`Reconciliação de ${p.id} falhou: ${String(erro)}`);
      }
    }
    return alterados;
  }

  private resposta(p: {
    id: string;
    codigoTransacao: string;
    valor: { toNumber(): number };
    dataHora: Date;
    metodo: MetodoPagamento;
    status: StatusPagamento;
    dataConfirmacao: Date | null;
  }): Pagamento {
    return {
      id: p.id,
      codigoTransacao: p.codigoTransacao,
      valor: p.valor.toNumber(),
      dataHora: p.dataHora.toISOString(),
      metodo: p.metodo,
      status: p.status,
      dataConfirmacao: p.dataConfirmacao?.toISOString(),
    };
  }
}
