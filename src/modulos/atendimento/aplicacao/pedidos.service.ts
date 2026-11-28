import { movimentarEstoque } from './estoque';
import { Injectable, Optional } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { garantirMesmaEmpresa } from '../../../compartilhado/auth/escopo-empresa';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import { Erros } from '../../../compartilhado/erros/erro-negocio';
import { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import { ContasService } from '../../financeiro/aplicacao/contas.service';
import type { SituacaoConta } from '../../financeiro/dominio/conta';
import { PoliticaAcessoPet } from '../../pet/aplicacao/politica-acesso-pet';
import { ProdutosService } from './produtos.service';

export type StatusPedido = 'RESERVADO' | 'SEPARADO' | 'ENTREGUE' | 'CANCELADO';
export type EntregaPedido = 'RETIRADA' | 'ENTREGA_DA_LOJA';

export interface ItemDoPedido {
  produtoId: string;
  nome: string;
  quantidade: number;
  valorUnitario: number;
  fotoUrl?: string;
}

export interface Pedido {
  id: string;
  codigo: string;
  status: StatusPedido;
  entrega: EntregaPedido;
  enderecoEntrega?: string;
  observacao?: string;
  total: number;
  criadoEm: string;
  empresaId: string;
  empresa: string;
  /** Quem pediu (tutor do app ou cliente da venda no balcão). */
  cliente?: string;
  pet?: string;
  itens: ItemDoPedido[];
  pago: number;
  saldo: number;
  situacaoPagamento: SituacaoConta;
}

export interface NovoPedido {
  empresaId: string;
  itens: { produtoId: string; quantidade: number }[];
  entrega?: EntregaPedido;
  enderecoEntrega?: string;
  observacao?: string;
  petId?: string;
}

const incluir = {
  empresa: { select: { nomeFantasia: true } },
  cliente: { select: { nome: true } },
  tutor: { select: { nome: true } },
  pet: { select: { nome: true } },
  itens: { include: { produto: true } },
} as const;

/** Mudanças que a empresa pode fazer em cada situação do pedido. */
const PROXIMOS: Record<StatusPedido, StatusPedido[]> = {
  RESERVADO: ['SEPARADO', 'ENTREGUE', 'CANCELADO'],
  SEPARADO: ['ENTREGUE', 'CANCELADO'],
  ENTREGUE: [],
  CANCELADO: [],
};

/**
 * Pedidos de produtos: o tutor reserva numa loja para retirar ou para a própria loja entregar
 * (nunca o Jaguara), e a empresa separa, entrega ou cancela. A venda no balcão também vira um
 * pedido, já entregue. O estoque controlado sai na reserva e volta no cancelamento.
 */
@Injectable()
export class PedidosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly produtos: ProdutosService,
    private readonly politicaPet: PoliticaAcessoPet,
    @Optional() private readonly contas?: ContasService,
  ) {}

  /** O tutor reserva produtos de uma loja (UC novo, sem carrinho entre lojas). */
  async reservar(
    usuario: UsuarioAutenticado,
    dados: NovoPedido,
  ): Promise<Pedido> {
    if (usuario.tipo !== 'TUTOR') throw Erros.semPermissao();
    const empresa = await this.prisma.empresaEnterprise.findUnique({
      where: { id: dados.empresaId },
      select: { fazEntrega: true, verificacao: true },
    });
    if (!empresa || empresa.verificacao !== 'VERIFICADA')
      throw Erros.naoEncontrado('Loja não encontrada');
    const entrega = dados.entrega ?? 'RETIRADA';
    if (entrega === 'ENTREGA_DA_LOJA') {
      if (!empresa.fazEntrega) {
        throw Erros.dadosInvalidos(
          'entrega',
          'Esta loja não entrega. Escolha retirar no local.',
        );
      }
      if (!dados.enderecoEntrega?.trim()) {
        throw Erros.dadosInvalidos(
          'enderecoEntrega',
          'Informe o endereço para a loja entregar.',
        );
      }
    }
    if (dados.petId) {
      const nivel = await this.politicaPet.nivel(usuario, dados.petId);
      if (nivel !== 'RESPONSAVEL_PRINCIPAL' && nivel !== 'RESPONSAVEL')
        throw Erros.semPermissao('Escolha um dos seus pets.');
    }
    const cliente = await this.prisma.cliente.findFirst({
      where: { empresaId: dados.empresaId, tutorId: usuario.sub },
      select: { id: true },
    });
    const pedido = await this.gravar({
      empresaId: dados.empresaId,
      itens: dados.itens,
      status: 'RESERVADO',
      entrega,
      enderecoEntrega:
        entrega === 'ENTREGA_DA_LOJA' ? dados.enderecoEntrega!.trim() : null,
      observacao: dados.observacao?.trim() || null,
      tutorId: usuario.sub,
      usuarioId: usuario.sub,
      clienteId: cliente?.id ?? null,
      petId: dados.petId ?? null,
    });
    await this.prisma.notificacao.create({
      data: {
        destinatarioId: dados.empresaId,
        titulo: `Pedido ${pedido.codigo}`,
        mensagem: `${pedido.cliente ?? 'Um tutor'} reservou ${pedido.itens.length === 1 ? '1 produto' : `${pedido.itens.length} produtos`} (${this.reais(pedido.total)}) para ${entrega === 'RETIRADA' ? 'retirar na loja' : 'a loja entregar'}.`,
        canal: 'EMAIL',
        dataProgramada: new Date(),
        status: 'AGENDADA',
        tentativas: 0,
        origemTipo: 'PEDIDO',
        origemId: pedido.id,
      },
    });
    return pedido;
  }

  /** Venda no balcão: a empresa lança os produtos para um cliente (ou sem cliente) e já entrega. */
  async venderNoBalcao(
    usuario: UsuarioAutenticado,
    dados: {
      itens: { produtoId: string; quantidade: number }[];
      clienteId?: string;
      observacao?: string;
    },
  ): Promise<Pedido> {
    const empresaId = usuario.empresaId;
    if (!empresaId) throw Erros.semPermissao();
    let tutorId: string | null = null;
    if (dados.clienteId) {
      const cliente = await this.prisma.cliente.findUnique({
        where: { id: dados.clienteId },
        select: { empresaId: true, tutorId: true },
      });
      if (!cliente || cliente.empresaId !== empresaId) {
        throw Erros.dadosInvalidos(
          'clienteId',
          'Escolha um cliente da sua empresa.',
        );
      }
      tutorId = cliente.tutorId;
    }
    return this.gravar({
      usuarioId: usuario.sub,
      empresaId,
      itens: dados.itens,
      status: 'ENTREGUE',
      entrega: 'RETIRADA',
      enderecoEntrega: null,
      observacao: dados.observacao?.trim() || null,
      tutorId,
      clienteId: dados.clienteId ?? null,
      petId: null,
    });
  }

  /** Tutor: os pedidos dele. Empresa: os pedidos da loja, do mais novo para o mais antigo. */
  async listar(
    usuario: UsuarioAutenticado,
    filtro: { status?: StatusPedido } = {},
  ): Promise<Pedido[]> {
    const dono =
      usuario.tipo === 'TUTOR'
        ? { tutorId: usuario.sub }
        : usuario.empresaId
          ? { empresaId: usuario.empresaId }
          : null;
    if (!dono) throw Erros.semPermissao();
    const pedidos = await this.prisma.pedido.findMany({
      where: { ...dono, ...(filtro.status ? { status: filtro.status } : {}) },
      include: incluir,
      orderBy: { criadoEm: 'desc' },
      take: 200,
    });
    return Promise.all(pedidos.map((p) => this.resposta(p)));
  }

  /** A empresa separa, entrega ou cancela; o tutor é avisado quando fica pronto ou é cancelado. */
  async mudarStatus(
    usuario: UsuarioAutenticado,
    pedidoId: string,
    status: StatusPedido,
    motivo?: string,
  ): Promise<Pedido> {
    const pedido = await this.prisma.pedido.findUnique({
      where: { id: pedidoId },
      include: incluir,
    });
    if (!pedido) throw Erros.naoEncontrado('Pedido não encontrado');
    garantirMesmaEmpresa(usuario, pedido.empresaId);
    if (!PROXIMOS[pedido.status].includes(status)) {
      throw Erros.conflito(
        'PEDIDO_STATUS_INVALIDO',
        `Um pedido ${this.rotulo(pedido.status)} não pode ficar ${this.rotulo(status)}.`,
      );
    }
    await this.aplicar(pedido, status, usuario.sub);
    if (pedido.tutorId && (status === 'SEPARADO' || status === 'CANCELADO')) {
      await this.prisma.notificacao.create({
        data: {
          destinatarioId: pedido.tutorId,
          titulo:
            status === 'SEPARADO'
              ? `Pedido ${pedido.codigo} pronto`
              : `Pedido ${pedido.codigo} cancelado`,
          mensagem:
            status === 'SEPARADO'
              ? pedido.entrega === 'RETIRADA'
                ? `${pedido.empresa.nomeFantasia} separou o seu pedido. Pode retirar na loja.`
                : `${pedido.empresa.nomeFantasia} separou o seu pedido e vai entregar.`
              : `${pedido.empresa.nomeFantasia} cancelou o pedido${motivo?.trim() ? `: ${motivo.trim()}` : '.'}`,
          canal: 'PUSH',
          dataProgramada: new Date(),
          status: 'AGENDADA',
          tentativas: 0,
          origemTipo: 'PEDIDO',
          origemId: pedido.id,
        },
      });
    }
    return this.buscarResposta(pedidoId);
  }

  /** O tutor desiste enquanto a loja ainda não separou. */
  async cancelarPeloTutor(
    usuario: UsuarioAutenticado,
    pedidoId: string,
  ): Promise<Pedido> {
    const pedido = await this.prisma.pedido.findUnique({
      where: { id: pedidoId },
      include: incluir,
    });
    if (!pedido || pedido.tutorId !== usuario.sub)
      throw Erros.naoEncontrado('Pedido não encontrado');
    if (pedido.status !== 'RESERVADO') {
      throw Erros.conflito(
        'PEDIDO_STATUS_INVALIDO',
        'A loja já separou o pedido. Fale com ela pelo chat para cancelar.',
      );
    }
    const pago = await this.prisma.pagamento.count({
      where: { pedidoId, status: 'ACEITO' },
    });
    if (pago > 0) {
      throw Erros.conflito(
        'PEDIDO_PAGO',
        'O pedido já foi pago. Fale com a loja pelo chat para cancelar e pedir o reembolso.',
      );
    }
    await this.aplicar(pedido, 'CANCELADO', usuario.sub);
    return this.buscarResposta(pedidoId);
  }

  private async aplicar(
    pedido: { id: string; itens: { produtoId: string; quantidade: number }[] },
    status: StatusPedido,
    usuarioId?: string,
  ) {
    await this.prisma.$transaction(async (tx) => {
      await tx.pedido.update({ where: { id: pedido.id }, data: { status } });
      // Cancelou: o estoque controlado volta, com o registro no histórico.
      if (status !== 'CANCELADO') return;
      for (const i of pedido.itens) {
        await movimentarEstoque(tx, {
          produtoId: i.produtoId,
          tipo: 'DEVOLUCAO',
          quantidade: i.quantidade,
          motivo: 'Pedido cancelado',
          usuarioId,
          pedidoId: pedido.id,
        });
      }
    });
  }

  private async gravar(dados: {
    empresaId: string;
    itens: { produtoId: string; quantidade: number }[];
    status: StatusPedido;
    entrega: EntregaPedido;
    enderecoEntrega: string | null;
    observacao: string | null;
    tutorId: string | null;
    clienteId: string | null;
    petId: string | null;
    /** Quem fez: entra no histórico do estoque. */
    usuarioId?: string;
  }): Promise<Pedido> {
    if (dados.itens.length === 0) {
      throw Erros.dadosInvalidos('itens', 'Escolha ao menos um produto.');
    }
    const ids = [...new Set(dados.itens.map((i) => i.produtoId))];
    const produtos = await this.prisma.produto.findMany({
      where: { id: { in: ids } },
    });
    const porId = new Map(produtos.map((p) => [p.id, p]));
    // Mesma loja, ativos e com estoque: nada de pedido que junta lojas diferentes.
    const quantidades = new Map<string, number>();
    for (const [indice, item] of dados.itens.entries()) {
      const produto = porId.get(item.produtoId);
      if (
        !produto ||
        produto.empresaId !== dados.empresaId ||
        produto.excluidoEm ||
        !produto.ativo
      ) {
        throw Erros.dadosInvalidos(
          `itens[${indice}].produtoId`,
          'Escolha produtos desta loja.',
        );
      }
      if (!(item.quantidade >= 1)) {
        throw Erros.dadosInvalidos(
          `itens[${indice}].quantidade`,
          'Escolha a quantidade.',
        );
      }
      quantidades.set(
        produto.id,
        (quantidades.get(produto.id) ?? 0) + item.quantidade,
      );
    }
    for (const [produtoId, quantidade] of quantidades) {
      const produto = porId.get(produtoId)!;
      if (produto.estoque !== null && produto.estoque < quantidade) {
        throw Erros.conflito(
          'PRODUTO_SEM_ESTOQUE',
          produto.estoque === 0
            ? `${produto.nome} está esgotado.`
            : `Só há ${produto.estoque} de ${produto.nome}.`,
        );
      }
    }
    const centavos = [...quantidades].reduce(
      (soma, [id, q]) =>
        soma + Math.round(porId.get(id)!.preco.toNumber() * 100) * q,
      0,
    );
    const criado = await this.prisma.$transaction(async (tx) => {
      const pedido = await tx.pedido.create({
        data: {
          codigo: this.codigo(),
          status: dados.status,
          entrega: dados.entrega,
          enderecoEntrega: dados.enderecoEntrega,
          observacao: dados.observacao,
          total: centavos / 100,
          empresaId: dados.empresaId,
          tutorId: dados.tutorId,
          clienteId: dados.clienteId,
          petId: dados.petId,
          itens: {
            create: [...quantidades].map(([produtoId, quantidade]) => ({
              produtoId,
              quantidade,
              valorUnitario: porId.get(produtoId)!.preco,
            })),
          },
        },
        select: { id: true },
      });
      // Reserva pelo app ou venda no balcão: o estoque controlado sai na hora, com o histórico.
      for (const [produtoId, quantidade] of quantidades) {
        await movimentarEstoque(tx, {
          produtoId,
          tipo: dados.status === 'ENTREGUE' ? 'VENDA' : 'RESERVA',
          quantidade: -quantidade,
          motivo:
            dados.status === 'ENTREGUE'
              ? 'Venda no balcão'
              : 'Reservado pelo app',
          usuarioId: dados.usuarioId,
          pedidoId: pedido.id,
        });
      }
      return pedido;
    });
    return this.buscarResposta(criado.id);
  }

  private async buscarResposta(pedidoId: string): Promise<Pedido> {
    const pedido = await this.prisma.pedido.findUniqueOrThrow({
      where: { id: pedidoId },
      include: incluir,
    });
    return this.resposta(pedido);
  }

  private async resposta(p: {
    id: string;
    codigo: string;
    status: StatusPedido;
    entrega: EntregaPedido;
    enderecoEntrega: string | null;
    observacao: string | null;
    total: { toNumber(): number };
    criadoEm: Date;
    empresaId: string;
    empresa: { nomeFantasia: string };
    cliente: { nome: string } | null;
    tutor: { nome: string } | null;
    pet: { nome: string } | null;
    itens: {
      produtoId: string;
      quantidade: number;
      valorUnitario: { toNumber(): number };
      produto: Parameters<ProdutosService['resposta']>[0];
    }[];
  }): Promise<Pedido> {
    const resumo = this.contas
      ? await this.contas.saldo({ pedidoId: p.id })
      : { pago: 0, saldo: p.total.toNumber(), situacao: 'A_PAGAR' as const };
    return {
      id: p.id,
      codigo: p.codigo,
      status: p.status,
      entrega: p.entrega,
      enderecoEntrega: p.enderecoEntrega ?? undefined,
      observacao: p.observacao ?? undefined,
      total: p.total.toNumber(),
      criadoEm: p.criadoEm.toISOString(),
      empresaId: p.empresaId,
      empresa: p.empresa.nomeFantasia,
      cliente: p.cliente?.nome ?? p.tutor?.nome,
      pet: p.pet?.nome,
      itens: p.itens.map((i) => ({
        produtoId: i.produtoId,
        nome: i.produto.nome,
        quantidade: i.quantidade,
        valorUnitario: i.valorUnitario.toNumber(),
        fotoUrl: this.produtos.resposta(i.produto).fotoUrl,
      })),
      pago: resumo.pago,
      saldo: resumo.saldo,
      situacaoPagamento: resumo.situacao,
    };
  }

  /** Código curto para falar no balcão (P-7K2Q9C), sem letras que se confundem. */
  private codigo(): string {
    const letras = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
    const bytes = randomBytes(6);
    return `P-${[...bytes].map((b) => letras[b % letras.length]).join('')}`;
  }

  private rotulo(status: StatusPedido): string {
    return {
      RESERVADO: 'reservado',
      SEPARADO: 'separado',
      ENTREGUE: 'entregue',
      CANCELADO: 'cancelado',
    }[status];
  }

  private reais(v: number): string {
    return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }
}
