import { podeVerValores } from '../../../compartilhado/auth/preco';
import { RecebimentosService } from './recebimentos.service';
import { Injectable, Optional } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Armazenamento } from '../../../compartilhado/arquivos/armazenamento';
import { AuditoriaService } from '../../../compartilhado/auditoria/auditoria.service';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import { Erros } from '../../../compartilhado/erros/erro-negocio';
import { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import { proximoPeriodo } from '../dominio/plano-cliente';
import {
  problemaNoRecebimento,
  resumoDaConta,
  TIPOS_COMPROVANTE,
} from '../dominio/conta';
import type {
  MetodoNoLocal,
  ResumoConta,
  SituacaoConta,
} from '../dominio/conta';

export type TipoConta = 'ATENDIMENTO' | 'PEDIDO' | 'PACOTE' | 'PLANO';

/** Uma cobrança em aberto ou paga: atendimento, pedido de produtos ou pacote de diárias. */
export interface Conta extends ResumoConta {
  tipo: TipoConta;
  /** Id do agendamento, do pedido ou do pacote. */
  id: string;
  descricao: string;
  empresa: string;
  empresaId: string;
  cliente?: string;
  pet?: string;
  data: string;
  /** O tutor paga pelo app (a empresa recebe pelo Mercado Pago); senão, paga no local. */
  pagavelNoApp: boolean;
}

export interface RecebimentoNoLocal {
  agendamentoId?: string;
  pedidoId?: string;
  pacoteId?: string;
  assinaturaClienteId?: string;
  valor: number;
  metodo: MetodoNoLocal;
  justificativa?: string;
  /** Tipo do arquivo do comprovante, quando a equipe vai enviar um (foto ou PDF). */
  comprovante?: string;
}

/** Quanto tempo para trás a lista "a receber" procura atendimentos sem pagamento. */
const DIAS_A_RECEBER = 180;

const PAGOS = { where: { status: 'ACEITO' as const }, select: { valor: true } };

/**
 * Contas da empresa e do tutor: o total de cada atendimento (os itens registrados ou o preço
 * contratado), pedido e pacote, o que já foi pago pelo app ou no local e o que falta. O
 * recebimento no local guarda quem marcou e o comprovante ou a justificativa, e vai para a
 * auditoria, para não virar "recebi na clínica" sem controle.
 */
@Injectable()
export class ContasService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly auditoria?: AuditoriaService,
    @Optional() private readonly armazenamento?: Armazenamento,
    @Optional() private readonly recebimentos?: RecebimentosService,
  ) {}

  /** Situação de pagamento de vários agendamentos de uma vez (agenda, Hoje, app). */
  async resumosDeAgendamentos(
    ids: string[],
  ): Promise<Map<string, ResumoConta>> {
    if (ids.length === 0) return new Map();
    const agendamentos = await this.prisma.agendamento.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        precoContratado: true,
        atendimento: {
          select: {
            itemAtendimento: {
              select: { quantidade: true, valorUnitario: true },
            },
          },
        },
        pagamento: PAGOS,
      },
    });
    return new Map(
      agendamentos.map((a) => [
        a.id,
        resumoDaConta(
          this.totalDoAgendamento(a),
          a.pagamento.map((p) => p.valor.toNumber()),
        ),
      ]),
    );
  }

  /** Saldo de uma cobrança, para o pagamento pelo app não cobrar a mais. */
  async saldo(alvo: {
    agendamentoId?: string;
    pedidoId?: string;
    pacoteId?: string;
    assinaturaClienteId?: string;
  }): Promise<ResumoConta> {
    if (alvo.assinaturaClienteId) {
      const m = await this.mensalidadeEmAberto(alvo.assinaturaClienteId);
      return resumoDaConta(m.valor, m.pagos);
    }
    if (alvo.agendamentoId) {
      const resumo = (
        await this.resumosDeAgendamentos([alvo.agendamentoId])
      ).get(alvo.agendamentoId);
      if (!resumo) throw Erros.naoEncontrado('Agendamento não encontrado');
      return resumo;
    }
    if (alvo.pedidoId) {
      const pedido = await this.prisma.pedido.findUnique({
        where: { id: alvo.pedidoId },
        select: { total: true, pagamento: PAGOS },
      });
      if (!pedido) throw Erros.naoEncontrado('Pedido não encontrado');
      return resumoDaConta(
        pedido.total.toNumber(),
        pedido.pagamento.map((p) => p.valor.toNumber()),
      );
    }
    const pacote = await this.prisma.pacoteDiarias.findUnique({
      where: { id: alvo.pacoteId },
      select: { valor: true, pagamento: PAGOS },
    });
    if (!pacote) throw Erros.naoEncontrado('Pacote não encontrado');
    return resumoDaConta(
      pacote.valor.toNumber(),
      pacote.pagamento.map((p) => p.valor.toNumber()),
    );
  }

  /**
   * A equipe marca que recebeu no local (dinheiro, Pix, maquininha). Exige a permissão
   * pagamento:registrar e o comprovante ou a justificativa; a ação vai para a auditoria.
   */
  async registrarNoLocal(
    usuario: UsuarioAutenticado,
    dados: RecebimentoNoLocal,
  ): Promise<{ id: string; urlEnvioComprovante?: string }> {
    const alvos = [
      dados.agendamentoId,
      dados.pedidoId,
      dados.pacoteId,
      dados.assinaturaClienteId,
    ].filter(Boolean);
    if (alvos.length !== 1) {
      throw Erros.dadosInvalidos(
        'agendamentoId',
        'Escolha o atendimento, o pedido, o pacote ou o plano que foi pago.',
      );
    }
    const empresaId = usuario.empresaId;
    if (!empresaId) throw Erros.semPermissao();
    const dono = await this.donoDaCobranca(dados);
    if (dono.empresaId !== empresaId) throw Erros.semPermissao();
    if (dono.cancelada) {
      throw Erros.conflito(
        'COBRANCA_CANCELADA',
        'Esta cobrança foi cancelada e não recebe pagamento.',
      );
    }
    const resumo = await this.saldo(dados);
    if (resumo.saldo <= 0) {
      throw Erros.conflito(
        'PAGAMENTO_JA_REALIZADO',
        'Esta conta já está paga.',
      );
    }
    const problema = problemaNoRecebimento({
      valor: dados.valor,
      saldo: resumo.saldo,
      comprovante: dados.comprovante,
      justificativa: dados.justificativa,
    });
    if (problema) throw Erros.dadosInvalidos(problema.campo, problema.mensagem);
    if (dados.comprovante && !this.armazenamento) {
      throw Erros.dadosInvalidos(
        'comprovante',
        'Envio de arquivos indisponível. Escreva a justificativa.',
      );
    }

    const id = randomUUID();
    const chave = dados.comprovante
      ? `empresas/${empresaId}/comprovantes/${id}.${TIPOS_COMPROVANTE[dados.comprovante]}`
      : null;
    const agora = new Date();
    await this.prisma.pagamento.create({
      data: {
        id,
        codigoTransacao: `local-${id}`,
        valor: dados.valor,
        dataHora: agora,
        metodo: dados.metodo,
        status: 'ACEITO',
        dataConfirmacao: agora,
        pagadorId: dono.tutorId,
        recebedorId: empresaId,
        agendamentoId: dados.agendamentoId ?? null,
        pedidoId: dados.pedidoId ?? null,
        pacoteId: dados.pacoteId ?? null,
        assinaturaClienteId: dados.assinaturaClienteId ?? null,
        noLocal: true,
        registradoPorId: usuario.sub,
        comprovanteUrl: chave,
        justificativa: dados.justificativa?.trim() || null,
      },
    });
    await this.auditoria?.registrar({
      acao: 'PAGAMENTO_NO_LOCAL',
      entidade: 'Pagamento',
      entidadeId: id,
      nivel: 'ALERTA',
      autorId: usuario.sub,
      detalhes: JSON.stringify({
        valor: dados.valor,
        metodo: dados.metodo,
        alvo: dados.agendamentoId
          ? { agendamentoId: dados.agendamentoId }
          : dados.pedidoId
            ? { pedidoId: dados.pedidoId }
            : dados.pacoteId
              ? { pacoteId: dados.pacoteId }
              : { assinaturaClienteId: dados.assinaturaClienteId },
        comComprovante: !!chave,
        justificativa: dados.justificativa?.trim() || undefined,
      }),
    });
    if (dados.assinaturaClienteId)
      await this.renovarPlanoSePago(dados.assinaturaClienteId);
    return {
      id,
      ...(chave && this.armazenamento
        ? { urlEnvioComprovante: this.armazenamento.urlEnvio(chave) }
        : {}),
    };
  }

  /**
   * Contas para a tela de pagamentos: a empresa vê o que tem a receber (ou tudo, com `todas`);
   * o tutor vê o que tem a pagar dos pets dele, dos pedidos e dos pacotes.
   */
  async listar(
    usuario: UsuarioAutenticado,
    opcoes: { todas?: boolean } = {},
  ): Promise<Conta[]> {
    const desde = new Date(Date.now() - DIAS_A_RECEBER * 86_400_000);
    let doEmpresa: object;
    let petsDoTutor: string[] = [];
    if (usuario.tipo === 'TUTOR') {
      const responsavel = await this.prisma.responsavelPet.findMany({
        where: { tutorId: usuario.sub, ativo: true },
        select: { petId: true },
      });
      petsDoTutor = responsavel.map((r) => r.petId);
      doEmpresa = {};
    } else if (usuario.empresaId && podeVerValores(usuario)) {
      doEmpresa = { empresaId: usuario.empresaId };
    } else {
      throw Erros.semPermissao();
    }
    const tutor = usuario.tipo === 'TUTOR';

    const [agendamentos, pedidos, pacotes, planos] = await Promise.all([
      this.prisma.agendamento.findMany({
        where: {
          dataHoraInicio: { gte: desde },
          ...(tutor
            ? {
                petId: { in: petsDoTutor },
                status: { in: ['AGENDADO', 'REALIZADO'] },
              }
            : { servico: doEmpresa, status: 'REALIZADO' }),
        },
        select: {
          id: true,
          dataHoraInicio: true,
          precoContratado: true,
          servico: {
            select: {
              nome: true,
              empresaId: true,
              empresa: { select: { nomeFantasia: true } },
            },
          },
          pet: {
            select: {
              nome: true,
              clientePet: {
                select: {
                  cliente: { select: { nome: true, empresaId: true } },
                },
              },
            },
          },
          atendimento: {
            select: {
              itemAtendimento: {
                select: { quantidade: true, valorUnitario: true },
              },
            },
          },
          pagamento: PAGOS,
        },
        orderBy: { dataHoraInicio: 'desc' },
        take: 400,
      }),
      this.prisma.pedido.findMany({
        where: {
          status: { not: 'CANCELADO' },
          ...(tutor ? { tutorId: usuario.sub } : doEmpresa),
        },
        select: {
          id: true,
          codigo: true,
          criadoEm: true,
          total: true,
          empresaId: true,
          empresa: { select: { nomeFantasia: true } },
          cliente: { select: { nome: true } },
          tutor: { select: { nome: true } },
          pet: { select: { nome: true } },
          pagamento: PAGOS,
        },
        orderBy: { criadoEm: 'desc' },
        take: 200,
      }),
      this.prisma.pacoteDiarias.findMany({
        where: {
          canceladoEm: null,
          ...(tutor ? { petId: { in: petsDoTutor } } : doEmpresa),
        },
        select: {
          id: true,
          criadoEm: true,
          valor: true,
          diariasTotal: true,
          empresaId: true,
          empresa: { select: { nomeFantasia: true } },
          servico: { select: { nome: true } },
          pet: {
            select: {
              nome: true,
              clientePet: {
                select: {
                  cliente: { select: { nome: true, empresaId: true } },
                },
              },
            },
          },
          pagamento: PAGOS,
        },
        orderBy: { criadoEm: 'desc' },
        take: 200,
      }),
      // Mensalidade sem cobrança automática: em aberto até ser paga no app ou no local.
      this.prisma.assinaturaCliente.findMany({
        where: {
          status: { in: ['PENDENTE', 'ATRASADA'] },
          gatewayId: null,
          ...(tutor
            ? { OR: [{ petId: { in: petsDoTutor } }, { tutorId: usuario.sub }] }
            : { plano: doEmpresa }),
        },
        select: { id: true },
        take: 200,
      }),
    ]);
    const mensalidades = await Promise.all(
      planos.map((p) => this.mensalidadeEmAberto(p.id)),
    );

    const clienteDaEmpresa = (
      pet: { clientePet: { cliente: { nome: string; empresaId: string } }[] },
      empresaId: string,
    ) =>
      pet.clientePet.find((c) => c.cliente.empresaId === empresaId)?.cliente
        .nome;

    const contas: Omit<Conta, 'pagavelNoApp'>[] = [
      ...agendamentos.map((a) => ({
        tipo: 'ATENDIMENTO' as const,
        id: a.id,
        descricao: a.servico.nome,
        empresa: a.servico.empresa.nomeFantasia,
        empresaId: a.servico.empresaId,
        cliente: clienteDaEmpresa(a.pet, a.servico.empresaId),
        pet: a.pet.nome,
        data: a.dataHoraInicio.toISOString(),
        ...resumoDaConta(
          this.totalDoAgendamento(a),
          a.pagamento.map((p) => p.valor.toNumber()),
        ),
      })),
      ...pedidos.map((p) => ({
        tipo: 'PEDIDO' as const,
        id: p.id,
        descricao: `Pedido ${p.codigo}`,
        empresa: p.empresa.nomeFantasia,
        empresaId: p.empresaId,
        cliente: p.cliente?.nome ?? p.tutor?.nome,
        pet: p.pet?.nome,
        data: p.criadoEm.toISOString(),
        ...resumoDaConta(
          p.total.toNumber(),
          p.pagamento.map((x) => x.valor.toNumber()),
        ),
      })),
      ...mensalidades.map((m) => ({
        tipo: 'PLANO' as const,
        id: m.id,
        descricao: `Plano ${m.plano} · mensalidade`,
        empresa: m.empresa,
        empresaId: m.empresaId,
        cliente: m.cliente,
        pet: m.pet,
        data: m.desde.toISOString(),
        ...resumoDaConta(m.valor, m.pagos),
      })),
      ...pacotes.map((p) => ({
        tipo: 'PACOTE' as const,
        id: p.id,
        descricao: `Pacote de ${p.diariasTotal} diárias · ${p.servico.nome}`,
        empresa: p.empresa.nomeFantasia,
        empresaId: p.empresaId,
        cliente: clienteDaEmpresa(p.pet, p.empresaId),
        pet: p.pet.nome,
        data: p.criadoEm.toISOString(),
        ...resumoDaConta(
          p.valor.toNumber(),
          p.pagamento.map((x) => x.valor.toNumber()),
        ),
      })),
    ];
    const abertas = (situacao: SituacaoConta) =>
      situacao === 'A_PAGAR' || situacao === 'PARCIAL';
    const lista = contas
      .filter((c) => opcoes.todas || abertas(c.situacao))
      .sort((a, b) => b.data.localeCompare(a.data));
    // Dinheiro de empresa só cai na conta dela: sem Mercado Pago conectado, paga no local.
    const recebe = new Map<string, boolean>();
    for (const empresaId of new Set(lista.map((c) => c.empresaId))) {
      recebe.set(
        empresaId,
        (await this.recebimentos?.recebePeloApp(empresaId)) ?? false,
      );
    }
    return lista.map((c) => ({
      ...c,
      pagavelNoApp: recebe.get(c.empresaId) ?? false,
    }));
  }

  /** Atendimento registrado vale pelos itens (serviços e produtos); senão, o preço contratado. */
  private totalDoAgendamento(a: {
    precoContratado: { toNumber(): number };
    atendimento: {
      itemAtendimento: {
        quantidade: number;
        valorUnitario: { toNumber(): number };
      }[];
    } | null;
  }): number {
    if (!a.atendimento || a.atendimento.itemAtendimento.length === 0)
      return a.precoContratado.toNumber();
    return (
      a.atendimento.itemAtendimento.reduce(
        (soma, i) =>
          soma + Math.round(i.valorUnitario.toNumber() * 100) * i.quantidade,
        0,
      ) / 100
    );
  }

  /** Empresa, tutor pagador (quando há) e se a cobrança foi cancelada. */
  private async donoDaCobranca(alvo: {
    agendamentoId?: string;
    pedidoId?: string;
    pacoteId?: string;
    assinaturaClienteId?: string;
  }): Promise<{
    empresaId: string;
    tutorId: string | null;
    cancelada: boolean;
  }> {
    const principal = (petId: string) =>
      this.prisma.responsavelPet
        .findFirst({
          where: { petId, ativo: true, tipo: 'PRINCIPAL' },
          select: { tutorId: true },
        })
        .then((r) => r?.tutorId ?? null);
    if (alvo.agendamentoId) {
      const a = await this.prisma.agendamento.findUnique({
        where: { id: alvo.agendamentoId },
        select: {
          status: true,
          petId: true,
          servico: { select: { empresaId: true } },
        },
      });
      if (!a) throw Erros.naoEncontrado('Agendamento não encontrado');
      return {
        empresaId: a.servico.empresaId,
        tutorId: await principal(a.petId),
        cancelada: a.status === 'CANCELADO',
      };
    }
    if (alvo.pedidoId) {
      const p = await this.prisma.pedido.findUnique({
        where: { id: alvo.pedidoId },
        select: { empresaId: true, tutorId: true, status: true },
      });
      if (!p) throw Erros.naoEncontrado('Pedido não encontrado');
      return {
        empresaId: p.empresaId,
        tutorId: p.tutorId,
        cancelada: p.status === 'CANCELADO',
      };
    }
    if (alvo.assinaturaClienteId) {
      const a = await this.prisma.assinaturaCliente.findUnique({
        where: { id: alvo.assinaturaClienteId },
        select: {
          status: true,
          petId: true,
          tutorId: true,
          plano: { select: { empresaId: true } },
        },
      });
      if (!a) throw Erros.naoEncontrado('Plano não encontrado');
      return {
        empresaId: a.plano.empresaId,
        tutorId: a.tutorId ?? (await principal(a.petId)),
        cancelada: a.status === 'CANCELADA',
      };
    }
    const p = await this.prisma.pacoteDiarias.findUnique({
      where: { id: alvo.pacoteId },
      select: { empresaId: true, petId: true, canceladoEm: true },
    });
    if (!p) throw Erros.naoEncontrado('Pacote não encontrado');
    return {
      empresaId: p.empresaId,
      tutorId: await principal(p.petId),
      cancelada: !!p.canceladoEm,
    };
  }

  /**
   * A mensalidade do plano em aberto: desde a criação (primeiro mês) ou desde o fim do mês pago
   * (atrasada), com o que já foi pago desde então.
   */
  async mensalidadeEmAberto(assinaturaClienteId: string) {
    const a = await this.prisma.assinaturaCliente.findUnique({
      where: { id: assinaturaClienteId },
      select: {
        id: true,
        status: true,
        criadoEm: true,
        periodoAte: true,
        pet: {
          select: {
            nome: true,
            clientePet: {
              select: { cliente: { select: { nome: true, empresaId: true } } },
            },
          },
        },
        plano: {
          select: {
            nome: true,
            valorMensal: true,
            empresaId: true,
            empresa: { select: { nomeFantasia: true } },
          },
        },
      },
    });
    if (!a) throw Erros.naoEncontrado('Plano não encontrado');
    const desde =
      a.status === 'ATRASADA' && a.periodoAte ? a.periodoAte : a.criadoEm;
    const pagos = await this.prisma.pagamento.findMany({
      where: {
        assinaturaClienteId,
        status: 'ACEITO',
        dataConfirmacao: { gte: desde },
      },
      select: { valor: true },
    });
    return {
      id: a.id,
      desde,
      valor:
        a.status === 'ATIVA' || a.status === 'CANCELADA'
          ? 0
          : a.plano.valorMensal.toNumber(),
      pagos: pagos.map((x) => x.valor.toNumber()),
      plano: a.plano.nome,
      empresa: a.plano.empresa.nomeFantasia,
      empresaId: a.plano.empresaId,
      pet: a.pet.nome,
      cliente: a.pet.clientePet.find(
        (c) => c.cliente.empresaId === a.plano.empresaId,
      )?.cliente.nome,
    };
  }

  /** Mensalidade quitada (app ou no local): o plano vale por mais um mês. */
  async renovarPlanoSePago(assinaturaClienteId: string): Promise<boolean> {
    const m = await this.mensalidadeEmAberto(assinaturaClienteId);
    if (m.valor === 0 || resumoDaConta(m.valor, m.pagos).saldo > 0)
      return false;
    const a = await this.prisma.assinaturaCliente.findUniqueOrThrow({
      where: { id: assinaturaClienteId },
      select: { periodoAte: true },
    });
    const periodo = proximoPeriodo(a.periodoAte, new Date());
    await this.prisma.assinaturaCliente.update({
      where: { id: assinaturaClienteId },
      data: {
        status: 'ATIVA',
        periodoInicio: periodo.inicio,
        periodoAte: periodo.fim,
      },
    });
    return true;
  }
}
