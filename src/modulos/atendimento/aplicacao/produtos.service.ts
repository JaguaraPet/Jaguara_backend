import { garantirPodeMudarPreco } from '../../../compartilhado/auth/preco';
import { Injectable, Optional } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Armazenamento } from '../../../compartilhado/arquivos/armazenamento';
import { garantirMesmaEmpresa } from '../../../compartilhado/auth/escopo-empresa';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import { Erros } from '../../../compartilhado/erros/erro-negocio';
import { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import { problemaNaFoto } from '../../pet/dominio/pet';
import { movimentarEstoque } from './estoque';
import type { TipoMovimento } from './estoque';

export type CategoriaProduto =
  | 'ALIMENTACAO'
  | 'PETISCO'
  | 'HIGIENE'
  | 'ACESSORIO'
  | 'BRINQUEDO'
  | 'MEDICAMENTO'
  | 'OUTRO';

export interface ProdutoEntrada {
  nome: string;
  descricao?: string;
  categoria: CategoriaProduto;
  preco: number;
  /**
   * Sem número, a empresa não controla o estoque pelo Jaguara. No cadastro, é o saldo inicial;
   * depois, as mudanças entram pela movimentação (entrada, saída ou contagem), com histórico.
   */
  estoque?: number | null;
  /** Com o estoque neste número ou abaixo, aparece como "estoque baixo". */
  estoqueMinimo?: number | null;
  ativo?: boolean;
}

/** Movimentação à mão pela equipe: entrada (compra), saída (perda, uso) ou contagem. */
export interface MovimentoManual {
  tipo: 'ENTRADA' | 'SAIDA' | 'CONTAGEM';
  /** Entrada e saída: quantas unidades. Contagem: quantas há na prateleira. */
  quantidade: number;
  motivo?: string;
}

export interface MovimentoDoHistorico {
  id: string;
  tipo: TipoMovimento;
  quantidade: number;
  saldo: number;
  motivo?: string;
  quem?: string;
  criadoEm: string;
  /** Código do pedido da reserva, venda no balcão ou devolução. */
  pedido?: string;
  /** Agendamento do atendimento em que foi vendido (abre o atendimento). */
  agendamentoId?: string;
}

export interface EstoqueDoProduto {
  produtoId: string;
  nome: string;
  /** Vazio: o produto não tem controle de estoque. */
  saldo?: number;
  estoqueMinimo?: number;
  movimentos: MovimentoDoHistorico[];
}

export interface Produto {
  id: string;
  empresaId: string;
  empresa?: string;
  nome: string;
  descricao?: string;
  categoria: CategoriaProduto;
  preco: number;
  estoque?: number;
  /** Só para a própria empresa: o mínimo e se o saldo chegou nele. */
  estoqueMinimo?: number;
  estoqueBaixo?: boolean;
  /** Com estoque controlado e zerado, o app mostra "esgotado" e não deixa reservar. */
  disponivel: boolean;
  ativo: boolean;
  fotoUrl?: string;
}

/** Validade das fotos dos produtos nas listas (o app guarda a lista por um tempo). */
const VALIDADE_FOTO = 6 * 3600;

/**
 * Produtos da empresa (pet shop, e também a clínica que vende medicamento ou o banho e tosa com
 * acessórios). Não é marketplace: cada loja tem o próprio catálogo, sem carrinho entre lojas, e a
 * entrega, quando existe, é sempre da própria loja.
 */
@Injectable()
export class ProdutosService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly armazenamento?: Armazenamento,
  ) {}

  /** A própria empresa vê tudo (inclusive inativos); o tutor vê só os ativos de empresas verificadas. */
  async listarDaEmpresa(
    usuario: UsuarioAutenticado,
    empresaId: string,
  ): Promise<Produto[]> {
    const daEmpresa = usuario.empresaId === empresaId;
    const produtos = await this.prisma.produto.findMany({
      where: {
        empresaId,
        excluidoEm: null,
        ...(daEmpresa
          ? {}
          : { ativo: true, empresa: { verificacao: 'VERIFICADA' } }),
      },
      include: { empresa: { select: { nomeFantasia: true } } },
      orderBy: [{ categoria: 'asc' }, { nome: 'asc' }],
    });
    return produtos.map((p) => this.resposta(p, daEmpresa));
  }

  /**
   * Produtos para o app do tutor: das empresas em que ele é cliente (ou de uma empresa escolhida),
   * com busca por nome e filtro por categoria. A loja de cada produto aparece junto.
   */
  async listarParaTutor(
    usuario: UsuarioAutenticado,
    filtro: {
      empresaId?: string;
      busca?: string;
      categoria?: CategoriaProduto;
    },
  ): Promise<Produto[]> {
    let empresas: string[];
    if (filtro.empresaId) {
      empresas = [filtro.empresaId];
    } else {
      const clientes = await this.prisma.cliente.findMany({
        where: { tutorId: usuario.sub, ativo: true },
        select: { empresaId: true },
      });
      empresas = [...new Set(clientes.map((c) => c.empresaId))];
    }
    const termo = filtro.busca?.trim();
    const produtos = await this.prisma.produto.findMany({
      where: {
        empresaId: { in: empresas },
        excluidoEm: null,
        ativo: true,
        empresa: { verificacao: 'VERIFICADA' },
        ...(filtro.categoria ? { categoria: filtro.categoria } : {}),
        ...(termo
          ? {
              OR: [
                { nome: { contains: termo, mode: 'insensitive' as const } },
                {
                  descricao: { contains: termo, mode: 'insensitive' as const },
                },
              ],
            }
          : {}),
      },
      include: { empresa: { select: { nomeFantasia: true } } },
      orderBy: [{ nome: 'asc' }],
      take: 300,
    });
    return produtos.map((p) => this.resposta(p));
  }

  async criar(
    usuario: UsuarioAutenticado,
    empresaId: string,
    dados: ProdutoEntrada,
  ): Promise<Produto> {
    garantirMesmaEmpresa(usuario, empresaId);
    this.validar(dados);
    garantirPodeMudarPreco(usuario, null, dados.preco);
    const criado = await this.prisma.$transaction(async (tx) => {
      const novo = await tx.produto.create({
        data: {
          empresaId,
          nome: dados.nome.trim(),
          descricao: dados.descricao?.trim() || null,
          categoria: dados.categoria,
          preco: dados.preco,
          estoque: dados.estoque ?? null,
          estoqueMinimo: dados.estoqueMinimo ?? null,
          ativo: dados.ativo ?? true,
        },
        include: { empresa: { select: { nomeFantasia: true } } },
      });
      // O saldo inicial abre o histórico.
      if (novo.estoque !== null) {
        await tx.movimentoEstoque.create({
          data: {
            produtoId: novo.id,
            tipo: 'CONTAGEM',
            quantidade: novo.estoque,
            saldo: novo.estoque,
            motivo: 'Estoque inicial no cadastro',
            usuarioId: usuario.sub,
          },
        });
      }
      return novo;
    });
    return this.resposta(criado, true);
  }

  async alterar(
    usuario: UsuarioAutenticado,
    produtoId: string,
    dados: ProdutoEntrada,
  ): Promise<Produto> {
    const atual = await this.buscar(usuario, produtoId);
    this.validar(dados);
    garantirPodeMudarPreco(usuario, atual.preco.toNumber(), dados.preco);
    const novoEstoque =
      dados.estoque === undefined ? atual.estoque : dados.estoque;
    const alterado = await this.prisma.$transaction(async (tx) => {
      await tx.produto.update({
        where: { id: atual.id },
        data: {
          nome: dados.nome.trim(),
          descricao: dados.descricao?.trim() || null,
          categoria: dados.categoria,
          preco: dados.preco,
          estoqueMinimo:
            dados.estoqueMinimo === undefined
              ? atual.estoqueMinimo
              : dados.estoqueMinimo,
          ativo: dados.ativo ?? atual.ativo,
          // Desligar o controle esvazia o campo; o histórico fica guardado.
          ...(novoEstoque === null ? { estoque: null } : {}),
        },
      });
      if (novoEstoque !== null && novoEstoque !== atual.estoque) {
        if (atual.estoque === null) {
          // Ligou o controle agora: começa com o saldo informado.
          await tx.produto.update({
            where: { id: atual.id },
            data: { estoque: novoEstoque },
          });
          await tx.movimentoEstoque.create({
            data: {
              produtoId: atual.id,
              tipo: 'CONTAGEM',
              quantidade: novoEstoque,
              saldo: novoEstoque,
              motivo: 'Controle de estoque ligado',
              usuarioId: usuario.sub,
            },
          });
        } else {
          await movimentarEstoque(tx, {
            produtoId: atual.id,
            tipo: 'CONTAGEM',
            quantidade: novoEstoque,
            motivo: 'Ajuste no cadastro do produto',
            usuarioId: usuario.sub,
          });
        }
      }
      return tx.produto.findUniqueOrThrow({
        where: { id: atual.id },
        include: { empresa: { select: { nomeFantasia: true } } },
      });
    });
    return this.resposta(alterado, true);
  }

  /** Saldo, mínimo e as últimas 200 movimentações do produto, da mais nova à mais antiga. */
  async estoque(
    usuario: UsuarioAutenticado,
    produtoId: string,
  ): Promise<EstoqueDoProduto> {
    const atual = await this.buscar(usuario, produtoId);
    const movimentos = await this.prisma.movimentoEstoque.findMany({
      where: { produtoId: atual.id },
      orderBy: { criadoEm: 'desc' },
      take: 200,
      include: {
        usuario: {
          select: {
            email: true,
            tutor: { select: { nome: true } },
            funcionarioEnterprise: { select: { nome: true } },
            empresaEnterprise: { select: { nomeFantasia: true } },
          },
        },
        pedido: { select: { codigo: true } },
        atendimento: { select: { agendamentoId: true } },
      },
    });
    return {
      produtoId: atual.id,
      nome: atual.nome,
      saldo: atual.estoque ?? undefined,
      estoqueMinimo: atual.estoqueMinimo ?? undefined,
      movimentos: movimentos.map((m) => ({
        id: m.id,
        tipo: m.tipo,
        quantidade: m.quantidade,
        saldo: m.saldo,
        motivo: m.motivo ?? undefined,
        quem: m.usuario
          ? (m.usuario.funcionarioEnterprise?.nome ??
            m.usuario.empresaEnterprise?.nomeFantasia ??
            m.usuario.tutor?.nome ??
            m.usuario.email)
          : undefined,
        criadoEm: m.criadoEm.toISOString(),
        pedido: m.pedido?.codigo,
        agendamentoId: m.atendimento?.agendamentoId ?? undefined,
      })),
    };
  }

  /** Entrada (compra do fornecedor), saída (perda, validade, uso) ou contagem da prateleira. */
  async movimentar(
    usuario: UsuarioAutenticado,
    produtoId: string,
    dados: MovimentoManual,
  ): Promise<EstoqueDoProduto> {
    const atual = await this.buscar(usuario, produtoId);
    if (atual.estoque === null) {
      throw Erros.dadosInvalidos(
        'tipo',
        'Este produto não tem controle de estoque. Ligue o controle no cadastro do produto.',
      );
    }
    if (dados.tipo !== 'CONTAGEM' && !(dados.quantidade > 0)) {
      throw Erros.dadosInvalidos('quantidade', 'Informe quantas unidades.');
    }
    if (dados.tipo === 'SAIDA' && !dados.motivo?.trim()) {
      throw Erros.dadosInvalidos(
        'motivo',
        'Diga o motivo da saída (perda, validade, uso na clínica...).',
      );
    }
    await this.prisma.$transaction((tx) =>
      movimentarEstoque(tx, {
        produtoId: atual.id,
        tipo: dados.tipo,
        quantidade:
          dados.tipo === 'SAIDA' ? -dados.quantidade : dados.quantidade,
        motivo:
          dados.motivo?.trim() ||
          (dados.tipo === 'ENTRADA'
            ? 'Entrada de mercadoria'
            : 'Contagem do estoque'),
        usuarioId: usuario.sub,
      }),
    );
    return this.estoque(usuario, produtoId);
  }

  /** Sai do catálogo; continua nos pedidos e atendimentos antigos. Reserva em aberto impede. */
  async excluir(usuario: UsuarioAutenticado, produtoId: string): Promise<void> {
    const atual = await this.buscar(usuario, produtoId);
    const emAberto = await this.prisma.itemPedido.count({
      where: {
        produtoId: atual.id,
        pedido: { status: { in: ['RESERVADO', 'SEPARADO'] } },
      },
    });
    if (emAberto > 0) {
      throw Erros.conflito(
        'PRODUTO_EM_PEDIDO',
        'Este produto está num pedido em aberto. Entregue ou cancele o pedido antes.',
      );
    }
    await this.prisma.produto.update({
      where: { id: atual.id },
      data: { excluidoEm: new Date(), ativo: false },
    });
  }

  /** URL para enviar a foto do produto (PUT); a foto anterior deixa de aparecer. */
  async enviarFoto(
    usuario: UsuarioAutenticado,
    produtoId: string,
    arquivo: { nomeArquivo: string; tamanhoBytes: number },
  ): Promise<{ urlEnvio: string }> {
    const atual = await this.buscar(usuario, produtoId);
    const problema = problemaNaFoto(arquivo.nomeArquivo, arquivo.tamanhoBytes);
    if (problema) throw Erros.dadosInvalidos('nomeArquivo', problema);
    if (!this.armazenamento) {
      throw Erros.dadosInvalidos(
        'nomeArquivo',
        'Envio de arquivos indisponível.',
      );
    }
    const extensao = arquivo.nomeArquivo.split('.').pop()!.toLowerCase();
    const chave = `empresas/${atual.empresaId}/produtos/${atual.id}-${randomUUID()}.${extensao}`;
    await this.prisma.produto.update({
      where: { id: atual.id },
      data: { fotoUrl: chave },
    });
    return { urlEnvio: this.armazenamento.urlEnvio(chave) };
  }

  private validar(dados: ProdutoEntrada) {
    if (!dados.nome?.trim())
      throw Erros.dadosInvalidos('nome', 'Informe o nome');
    if (!(dados.preco >= 0))
      throw Erros.dadosInvalidos('preco', 'Informe o preço');
    if (
      dados.estoque !== undefined &&
      dados.estoque !== null &&
      dados.estoque < 0
    )
      throw Erros.dadosInvalidos('estoque', 'O estoque não pode ser negativo.');
    if (
      dados.estoqueMinimo !== undefined &&
      dados.estoqueMinimo !== null &&
      dados.estoqueMinimo < 0
    )
      throw Erros.dadosInvalidos(
        'estoqueMinimo',
        'O estoque mínimo não pode ser negativo.',
      );
  }

  private async buscar(usuario: UsuarioAutenticado, produtoId: string) {
    const atual = await this.prisma.produto.findUnique({
      where: { id: produtoId },
    });
    if (!atual || atual.excluidoEm)
      throw Erros.naoEncontrado('Produto não encontrado');
    garantirMesmaEmpresa(usuario, atual.empresaId);
    return atual;
  }

  resposta(
    p: {
      id: string;
      empresaId: string;
      nome: string;
      descricao: string | null;
      categoria: CategoriaProduto;
      preco: { toNumber(): number };
      estoque: number | null;
      estoqueMinimo?: number | null;
      ativo: boolean;
      fotoUrl: string | null;
      empresa?: { nomeFantasia: string };
    },
    daEmpresa = false,
  ): Produto {
    const minimo = p.estoqueMinimo ?? null;
    return {
      ...(daEmpresa && minimo !== null
        ? {
            estoqueMinimo: minimo,
            estoqueBaixo: p.estoque !== null && p.estoque <= minimo,
          }
        : {}),
      id: p.id,
      empresaId: p.empresaId,
      empresa: p.empresa?.nomeFantasia,
      nome: p.nome,
      descricao: p.descricao ?? undefined,
      categoria: p.categoria,
      preco: p.preco.toNumber(),
      estoque: p.estoque ?? undefined,
      disponivel: p.ativo && (p.estoque === null || p.estoque > 0),
      ativo: p.ativo,
      fotoUrl:
        p.fotoUrl && this.armazenamento
          ? this.armazenamento.urlLeitura(p.fotoUrl, new Date(), VALIDADE_FOTO)
          : undefined,
    };
  }
}
