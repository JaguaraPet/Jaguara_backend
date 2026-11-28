import { Inject, Injectable, Optional } from '@nestjs/common';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import { Erros } from '../../../compartilhado/erros/erro-negocio';
import { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import { FilaEmailService } from '../../notificacao/aplicacao/fila-email.service';
import {
  intervaloDoFiltro,
  motivoSemReembolso,
} from '../dominio/consulta-pagamentos';
import { GATEWAY_PAGAMENTO } from '../dominio/pagamento';
import type { GatewayPagamento } from '../dominio/pagamento';
import { RecebimentosService } from './recebimentos.service';

export interface PagamentoDetalhado {
  id: string;
  codigoTransacao: string;
  valor: number;
  dataHora: string;
  metodo: string;
  status: string;
  dataConfirmacao?: string;
  descricao: string;
  /** Empresa (para o tutor) ou tutor (para a empresa). */
  contraparte: string;
  pet?: string;
  reembolso?: {
    status: string;
    motivo: string;
    dataSolicitacao: string;
    /** Resposta da empresa (sempre que nega) e quando analisou. */
    resposta?: string;
    dataAnalise?: string;
  };
  /** Para a empresa: o pedido de reembolso espera a resposta dela. */
  podeResponderReembolso?: boolean;
  podeReembolsar: boolean;
  /** Recebido no local pela equipe, com quem marcou e o comprovante ou a justificativa. */
  noLocal: boolean;
  registradoPor?: string;
  justificativa?: string;
  temComprovante: boolean;
}

export interface FiltroPagamentos {
  status?: string;
  de?: string;
  ate?: string;
  /** Só os recebidos no local (relatório de recebimentos manuais). */
  noLocal?: boolean;
}

const incluir = {
  agendamento: {
    select: {
      dataHoraInicio: true,
      servico: { select: { nome: true } },
      pet: {
        select: {
          nome: true,
          clientePet: { select: { cliente: { select: { nome: true } } } },
        },
      },
    },
  },
  pedido: {
    select: {
      codigo: true,
      cliente: { select: { nome: true } },
      pet: { select: { nome: true } },
    },
  },
  pacote: {
    select: {
      diariasTotal: true,
      servico: { select: { nome: true } },
      pet: { select: { nome: true } },
    },
  },
  registradoPor: {
    select: {
      email: true,
      funcionarioEnterprise: { select: { nome: true } },
      empresaEnterprise: { select: { nomeFantasia: true } },
    },
  },
  recebedor: { select: { nomeFantasia: true } },
  pagador: { select: { nome: true } },
  solicitacaoReembolso: { orderBy: { dataSolicitacao: 'desc' as const } },
} as const;

/** Pagamentos realizados (tutor) e recebidos (empresa), com o pedido de reembolso (UC-45, RN39). */
@Injectable()
export class ConsultaPagamentosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly fila: FilaEmailService,
    @Optional()
    @Inject(GATEWAY_PAGAMENTO)
    private readonly gateway?: GatewayPagamento,
    @Optional() private readonly recebimentos?: RecebimentosService,
  ) {}

  /** CT-45-01: lista do mais recente para o mais antigo, com filtro de status e período. */
  async listar(
    usuario: UsuarioAutenticado,
    filtro: FiltroPagamentos,
  ): Promise<PagamentoDetalhado[]> {
    const dono = this.dono(usuario);
    const pagamentos = await this.prisma.pagamento.findMany({
      where: {
        ...dono,
        ...(filtro.status ? { status: filtro.status as never } : {}),
        ...(filtro.noLocal ? { noLocal: true } : {}),
        ...(intervaloDoFiltro(filtro.de, filtro.ate)
          ? { dataHora: intervaloDoFiltro(filtro.de, filtro.ate) }
          : {}),
      },
      include: incluir,
      orderBy: { dataHora: 'desc' },
      take: 200,
    });
    const agora = new Date();
    return pagamentos.map((p) => this.detalhe(p, usuario, agora));
  }

  async detalhar(
    usuario: UsuarioAutenticado,
    pagamentoId: string,
  ): Promise<PagamentoDetalhado> {
    const p = await this.buscar(usuario, pagamentoId);
    return this.detalhe(p, usuario, new Date());
  }

  /** CT-45-02: só pagamento confirmado, sem outro pedido e no prazo; a empresa é avisada. */
  async solicitarReembolso(
    usuario: UsuarioAutenticado,
    pagamentoId: string,
    motivo: string,
  ): Promise<PagamentoDetalhado> {
    if (usuario.tipo !== 'TUTOR') {
      throw Erros.semPermissao('Só quem pagou pede o reembolso.');
    }
    const texto = motivo.trim();
    if (texto.length < 10) {
      throw Erros.dadosInvalidos(
        'motivo',
        'Conte o motivo em pelo menos 10 caracteres.',
      );
    }
    const p = await this.buscar(usuario, pagamentoId);
    const agora = new Date();
    const recusa = motivoSemReembolso(
      {
        status: p.status,
        dataConfirmacao: p.dataConfirmacao,
        reembolsos: p.solicitacaoReembolso,
      },
      agora,
    );
    if (recusa) throw Erros.conflito('RN39_REEMBOLSO_INDISPONIVEL', recusa);
    await this.prisma.solicitacaoReembolso.create({
      data: {
        pagamentoId: p.id,
        motivo: texto,
        valor: p.valor,
        dataSolicitacao: agora,
        status: 'EM_ANALISE',
      },
    });
    if (p.recebedorId) {
      const empresa = await this.prisma.usuario.findUnique({
        where: { id: p.recebedorId },
        select: { email: true },
      });
      if (empresa) {
        await this.fila.enviar('NOTIFICACAO', empresa.email, {
          titulo: 'Pedido de reembolso',
          mensagem: `${p.pagador?.nome ?? 'O tutor'} pediu o reembolso de R$ ${p.valor.toFixed(2).replace('.', ',')} (${this.descricao(p)}). Motivo: ${texto}`,
        });
      }
    }
    return this.detalhar(usuario, pagamentoId);
  }

  /**
   * A empresa responde ao pedido de reembolso (RN39). Aprovar devolve o valor: pelo Mercado Pago,
   * na conta da empresa, quando foi pago pelo app; no local, a equipe devolve e fica registrado.
   * Negar exige a resposta. O tutor é avisado no app e por e-mail.
   */
  async responderReembolso(
    usuario: UsuarioAutenticado,
    pagamentoId: string,
    dados: { aprovar: boolean; resposta?: string },
  ): Promise<PagamentoDetalhado> {
    if (usuario.tipo === 'TUTOR' || !usuario.empresaId)
      throw Erros.semPermissao();
    if (!usuario.permissoes.includes('pagamento:registrar')) {
      throw Erros.semPermissao(
        'Seu perfil não pode responder a reembolsos. Peça ao responsável pela empresa.',
      );
    }
    const resposta = dados.resposta?.trim() ?? '';
    if (!dados.aprovar && resposta.length < 10) {
      throw Erros.dadosInvalidos(
        'resposta',
        'Explique ao tutor por que o reembolso foi negado (pelo menos 10 letras).',
      );
    }
    const p = await this.buscar(usuario, pagamentoId);
    const pedido = p.solicitacaoReembolso[0];
    if (!pedido || pedido.status !== 'EM_ANALISE') {
      throw Erros.conflito(
        'REEMBOLSO_SEM_PEDIDO',
        'Não há pedido de reembolso esperando resposta neste pagamento.',
      );
    }
    const pagoPeloApp = !p.noLocal && p.metodo !== 'DINHEIRO';
    if (dados.aprovar && pagoPeloApp && this.gateway) {
      const token = p.recebedorId
        ? await this.recebimentos?.tokenDaEmpresa(p.recebedorId)
        : undefined;
      try {
        await this.gateway.estornar(p.codigoTransacao, token);
      } catch {
        throw Erros.conflito(
          'ESTORNO_INDISPONIVEL',
          'O Mercado Pago não confirmou a devolução agora. Tente de novo em alguns minutos; o pedido continua em análise.',
        );
      }
    }
    const agora = new Date();
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.solicitacaoReembolso.updateMany({
        where: { id: pedido.id, status: 'EM_ANALISE' },
        data: {
          status: dados.aprovar ? 'APROVADO' : 'NEGADO',
          dataAnalise: agora,
          resposta: resposta || null,
          analisadoPorId: usuario.sub,
        },
      });
      if (count === 0) {
        throw Erros.conflito(
          'REEMBOLSO_RESPONDIDO',
          'Este pedido de reembolso já foi respondido.',
        );
      }
      // Devolvido: o pagamento deixa de contar como recebido (a conta volta a ter saldo).
      if (dados.aprovar) {
        await tx.pagamento.update({
          where: { id: p.id },
          data: { status: 'CANCELADO' },
        });
      }
      if (p.pagadorId) {
        await tx.notificacao.create({
          data: {
            destinatarioId: p.pagadorId,
            titulo: dados.aprovar ? 'Reembolso aprovado' : 'Reembolso negado',
            mensagem: this.textoDaResposta(
              p,
              dados.aprovar,
              resposta,
              pagoPeloApp,
            ),
            canal: 'PUSH',
            dataProgramada: agora,
            status: 'AGENDADA',
            tentativas: 0,
            origemTipo: 'PAGAMENTO',
            origemId: p.id,
          },
        });
      }
    });
    if (p.pagadorId) {
      const tutor = await this.prisma.usuario.findUnique({
        where: { id: p.pagadorId },
        select: { email: true },
      });
      if (tutor) {
        await this.fila.enviar('NOTIFICACAO', tutor.email, {
          titulo: dados.aprovar ? 'Reembolso aprovado' : 'Reembolso negado',
          mensagem: this.textoDaResposta(
            p,
            dados.aprovar,
            resposta,
            pagoPeloApp,
          ),
        });
      }
    }
    return this.detalhar(usuario, pagamentoId);
  }

  private textoDaResposta(
    p: Awaited<ReturnType<ConsultaPagamentosService['buscar']>>,
    aprovado: boolean,
    resposta: string,
    pagoPeloApp: boolean,
  ): string {
    const quem = p.recebedor?.nomeFantasia ?? 'A empresa';
    const valor = `R$ ${p.valor.toFixed(2).replace('.', ',')}`;
    const base = aprovado
      ? pagoPeloApp
        ? `${quem} aprovou o reembolso de ${valor} (${this.descricao(p)}). O Mercado Pago devolve no mesmo meio do pagamento: no Pix, na hora; no cartão, na próxima fatura ou na seguinte.`
        : `${quem} aprovou o reembolso de ${valor} (${this.descricao(p)}). Como o pagamento foi no local, a devolução é feita lá.`
      : `${quem} negou o reembolso de ${valor} (${this.descricao(p)}).`;
    return resposta ? `${base} Resposta: ${resposta}` : base;
  }

  /** Tutor vê os que pagou; empresa vê os que recebeu (RN22). */
  private dono(usuario: UsuarioAutenticado) {
    if (usuario.tipo === 'TUTOR') return { pagadorId: usuario.sub };
    if (usuario.empresaId && usuario.permissoes.includes('financeiro:ler')) {
      return { recebedorId: usuario.empresaId };
    }
    throw Erros.semPermissao();
  }

  private async buscar(usuario: UsuarioAutenticado, pagamentoId: string) {
    const dono = this.dono(usuario);
    const p = await this.prisma.pagamento.findFirst({
      where: { id: pagamentoId, ...dono },
      include: incluir,
    });
    if (!p) throw Erros.naoEncontrado('Pagamento não encontrado');
    return p;
  }

  /** Link de leitura do comprovante de um recebimento no local (só para a empresa). */
  async comprovante(
    usuario: UsuarioAutenticado,
    pagamentoId: string,
    urlLeitura: (chave: string) => string,
  ): Promise<{ url: string }> {
    if (usuario.tipo === 'TUTOR') throw Erros.semPermissao();
    const p = await this.buscar(usuario, pagamentoId);
    if (!p.comprovanteUrl)
      throw Erros.naoEncontrado('Este recebimento não tem comprovante.');
    return { url: urlLeitura(p.comprovanteUrl) };
  }

  private descricao(p: {
    assinaturaId: string | null;
    agendamento: { servico: { nome: string } } | null;
    pedido: { codigo: string } | null;
    pacote: { diariasTotal: number; servico: { nome: string } } | null;
  }): string {
    if (p.assinaturaId) return 'Assinatura PANTERA';
    if (p.pedido) return `Pedido de produtos ${p.pedido.codigo}`;
    if (p.pacote)
      return `Pacote de ${p.pacote.diariasTotal} diárias · ${p.pacote.servico.nome}`;
    return p.agendamento?.servico.nome ?? 'Pagamento';
  }

  private detalhe(
    p: Awaited<ReturnType<ConsultaPagamentosService['buscar']>>,
    usuario: UsuarioAutenticado,
    agora: Date,
  ): PagamentoDetalhado {
    const ultimo = p.solicitacaoReembolso[0];
    return {
      id: p.id,
      codigoTransacao: p.codigoTransacao,
      valor: p.valor.toNumber(),
      dataHora: p.dataHora.toISOString(),
      metodo: p.metodo,
      status: p.status,
      dataConfirmacao: p.dataConfirmacao?.toISOString(),
      descricao: this.descricao(p),
      contraparte:
        usuario.tipo === 'TUTOR'
          ? (p.recebedor?.nomeFantasia ?? 'Jaguara')
          : (p.pagador?.nome ??
            p.pedido?.cliente?.nome ??
            p.agendamento?.pet.clientePet[0]?.cliente.nome ??
            'Cliente sem app'),
      pet: p.agendamento?.pet.nome ?? p.pedido?.pet?.nome ?? p.pacote?.pet.nome,
      noLocal: p.noLocal,
      registradoPor: p.registradoPor
        ? (p.registradoPor.funcionarioEnterprise?.nome ??
          p.registradoPor.empresaEnterprise?.nomeFantasia ??
          p.registradoPor.email)
        : undefined,
      justificativa: p.justificativa ?? undefined,
      temComprovante: !!p.comprovanteUrl,
      reembolso: ultimo
        ? {
            status: ultimo.status,
            motivo: ultimo.motivo,
            dataSolicitacao: ultimo.dataSolicitacao.toISOString(),
            resposta: ultimo.resposta ?? undefined,
            dataAnalise: ultimo.dataAnalise?.toISOString(),
          }
        : undefined,
      podeResponderReembolso:
        usuario.tipo !== 'TUTOR' &&
        ultimo?.status === 'EM_ANALISE' &&
        usuario.permissoes.includes('pagamento:registrar'),
      podeReembolsar:
        usuario.tipo === 'TUTOR' &&
        motivoSemReembolso(
          {
            status: p.status,
            dataConfirmacao: p.dataConfirmacao,
            reembolsos: p.solicitacaoReembolso,
          },
          agora,
        ) === null,
    };
  }
}
