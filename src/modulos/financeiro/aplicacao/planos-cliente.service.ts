import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { garantirMesmaEmpresa } from '../../../compartilhado/auth/escopo-empresa';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import type { Ambiente } from '../../../compartilhado/config/ambiente';
import { Erros } from '../../../compartilhado/erros/erro-negocio';
import { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import { PoliticaAcessoPet } from '../../pet/aplicacao/politica-acesso-pet';
import { emailDoPagador } from '../dominio/pagador';
import {
  janelaDoMes,
  saldoNoMes,
  statusDoGatewayCliente,
  umMesDepois,
  type StatusAssinaturaCliente,
} from '../dominio/plano-cliente';
import {
  GatewayAssinaturas,
  GatewayAssinaturasMercadoPago,
} from '../infra/gateway-assinaturas';
import { CredenciaisPagamentoService } from './credenciais-pagamento.service';
import { GatewayIndisponivel } from '../infra/gateway-mercado-pago';
import { RecebimentosService } from './recebimentos.service';

export interface ItemPlano {
  servicoId: string;
  servico: string;
  quantidadeMes: number;
}

export interface PlanoCliente {
  id: string;
  empresaId: string;
  nome: string;
  descricao?: string;
  valorMensal: number;
  ativo: boolean;
  itens: ItemPlano[];
  /** A empresa recebe pelo Mercado Pago: o tutor pode assinar com cobrança automática no cartão. */
  cobrancaAutomatica: boolean;
  /** Só para a empresa: quantos pets assinam (ativos ou atrasados). */
  assinantes?: number;
}

export interface PlanoEntrada {
  nome: string;
  descricao?: string;
  valorMensal: number;
  ativo?: boolean;
  itens: { servicoId: string; quantidadeMes: number }[];
}

export interface AssinaturaCliente {
  id: string;
  planoId: string;
  plano: string;
  empresaId: string;
  empresa: string;
  petId: string;
  pet: string;
  status: StatusAssinaturaCliente;
  /** Cobrança automática no cartão (assinatura na conta Mercado Pago da empresa). */
  automatica: boolean;
  /** Onde o tutor autoriza a cobrança automática, enquanto estiver pendente. */
  urlAutorizacao?: string;
  valorMensal: number;
  periodoAte?: string;
  criadoEm: string;
  /** O que o plano dá e o que já foi marcado no mês de cobrança atual. */
  usos: { servicoId: string; servico: string; total: number; usados: number }[];
}

const INCLUIR_PLANO = {
  itens: { include: { servico: { select: { nome: true } } } },
} as const;

/**
 * Planos mensais da empresa para os clientes (ex.: 4 banhos por mês). Com a conta Mercado Pago
 * conectada, o tutor assina com cobrança automática no cartão, que cai direto na conta da empresa;
 * sem ela, a mensalidade aparece em "A pagar" e é paga no app ou no local.
 */
@Injectable()
export class PlanosClienteService {
  private readonly log = new Logger(PlanosClienteService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly politica: PoliticaAcessoPet,
    private readonly gateway: GatewayAssinaturas,
    private readonly recebimentos: RecebimentosService,
    private readonly credenciais: CredenciaisPagamentoService,
    @Optional() private readonly config?: ConfigService<Ambiente, true>,
  ) {}

  async listar(
    usuario: UsuarioAutenticado,
    empresaId: string,
  ): Promise<PlanoCliente[]> {
    const daEmpresa = usuario.empresaId === empresaId;
    const planos = await this.prisma.planoCliente.findMany({
      where: { empresaId, ...(daEmpresa ? {} : { ativo: true }) },
      include: {
        ...INCLUIR_PLANO,
        ...(daEmpresa
          ? {
              _count: {
                select: {
                  assinaturas: {
                    where: { status: { in: ['ATIVA', 'ATRASADA'] } },
                  },
                },
              },
            }
          : {}),
      },
      orderBy: { valorMensal: 'asc' },
    });
    const automatica = await this.cobrancaAutomatica(empresaId);
    return planos.map((p) => ({
      ...this.plano(p, automatica),
      ...(daEmpresa
        ? {
            assinantes:
              (p as { _count?: { assinaturas: number } })._count?.assinaturas ??
              0,
          }
        : {}),
    }));
  }

  async criar(
    usuario: UsuarioAutenticado,
    empresaId: string,
    dados: PlanoEntrada,
  ) {
    garantirMesmaEmpresa(usuario, empresaId);
    await this.garantirServicos(empresaId, dados.itens);
    const criado = await this.prisma.planoCliente.create({
      data: {
        empresaId,
        nome: dados.nome.trim(),
        descricao: dados.descricao?.trim() || null,
        valorMensal: dados.valorMensal,
        ativo: dados.ativo ?? true,
        itens: { create: dados.itens },
      },
      include: INCLUIR_PLANO,
    });
    return this.plano(criado, await this.cobrancaAutomatica(empresaId));
  }

  /** Mudar o plano vale para os próximos meses; quem já assina continua com o mesmo plano. */
  async alterar(
    usuario: UsuarioAutenticado,
    planoId: string,
    dados: PlanoEntrada,
  ) {
    const atual = await this.prisma.planoCliente.findUnique({
      where: { id: planoId },
    });
    if (!atual) throw Erros.naoEncontrado('Plano não encontrado');
    garantirMesmaEmpresa(usuario, atual.empresaId);
    await this.garantirServicos(atual.empresaId, dados.itens);
    const alterado = await this.prisma.planoCliente.update({
      where: { id: planoId },
      data: {
        nome: dados.nome.trim(),
        descricao: dados.descricao?.trim() || null,
        valorMensal: dados.valorMensal,
        ativo: dados.ativo ?? atual.ativo,
        itens: { deleteMany: {}, create: dados.itens },
      },
      include: INCLUIR_PLANO,
    });
    return this.plano(alterado, await this.cobrancaAutomatica(atual.empresaId));
  }

  /**
   * Assina o plano para um pet. O tutor escolhe a cobrança automática no cartão (quando a
   * empresa recebe pelo Mercado Pago) e autoriza no Mercado Pago; a empresa só registra a
   * assinatura, com a mensalidade paga no app ou no local.
   */
  async assinar(
    usuario: UsuarioAutenticado,
    dados: { planoId: string; petId: string; automatica?: boolean },
  ): Promise<AssinaturaCliente> {
    const plano = await this.prisma.planoCliente.findUnique({
      where: { id: dados.planoId },
      include: { empresa: { select: { nomeFantasia: true } } },
    });
    if (!plano || !plano.ativo)
      throw Erros.naoEncontrado('Plano não encontrado');
    const nivel = await this.politica.nivel(usuario, dados.petId);
    const tutor = usuario.tipo === 'TUTOR';
    if (tutor && nivel !== 'RESPONSAVEL_PRINCIPAL' && nivel !== 'RESPONSAVEL')
      throw Erros.semPermissao('Escolha um dos seus pets.');
    if (!tutor) {
      garantirMesmaEmpresa(usuario, plano.empresaId);
      if (!usuario.permissoes.includes('agenda:editar'))
        throw Erros.semPermissao();
      if (nivel !== 'EMPRESA')
        throw Erros.semPermissao('O pet precisa ser de um cliente da empresa.');
    }
    const repetida = await this.prisma.assinaturaCliente.count({
      where: {
        planoId: plano.id,
        petId: dados.petId,
        status: { in: ['PENDENTE', 'ATIVA', 'ATRASADA'] },
      },
    });
    if (repetida > 0) {
      throw Erros.conflito('PLANO_JA_ASSINADO', 'Este pet já tem este plano.');
    }
    const tutorId = tutor
      ? usuario.sub
      : ((
          await this.prisma.responsavelPet.findFirst({
            where: { petId: dados.petId, tipo: 'PRINCIPAL', ativo: true },
            select: { tutorId: true },
          })
        )?.tutorId ?? null);
    const criada = await this.prisma.assinaturaCliente.create({
      data: {
        planoId: plano.id,
        petId: dados.petId,
        tutorId,
        status: 'PENDENTE',
      },
    });

    if (tutor && dados.automatica) {
      const gateway = await this.gatewayDaEmpresa(plano.empresaId);
      if (!gateway) {
        await this.prisma.assinaturaCliente.delete({
          where: { id: criada.id },
        });
        throw Erros.conflito(
          'SEM_COBRANCA_AUTOMATICA',
          'Esta empresa ainda não recebe pelo cartão automático. Assine e pague a mensalidade no app.',
        );
      }
      const conta = await this.prisma.usuario.findUniqueOrThrow({
        where: { id: usuario.sub },
        select: { email: true },
      });
      const web = (this.config?.get('URL_WEB', { infer: true }) ?? '')
        .split(',')[0]
        .trim();
      const situacao = await gateway
        .criar({
          referencia: `plano:${criada.id}`,
          descricao: `${plano.empresa.nomeFantasia} · plano ${plano.nome}`,
          valorMensal: plano.valorMensal.toNumber(),
          emailPagador: emailDoPagador(
            conta.email,
            this.config?.get('MP_PAGADOR_TESTE', { infer: true }),
          ),
          urlRetorno: `${web.replace(/\/$/, '')}/`,
        })
        .catch(async (erro: unknown) => {
          await this.prisma.assinaturaCliente.delete({
            where: { id: criada.id },
          });
          if (erro instanceof GatewayIndisponivel)
            throw Erros.gatewayIndisponivel();
          throw erro;
        });
      const ativa = situacao.status === 'ATIVA';
      const agora = new Date();
      await this.prisma.assinaturaCliente.update({
        where: { id: criada.id },
        data: {
          gatewayId: situacao.id,
          urlAutorizacao: ativa ? null : (situacao.urlPagamento ?? null),
          ...(ativa
            ? {
                status: 'ATIVA',
                periodoInicio: agora,
                periodoAte: umMesDepois(agora),
              }
            : {}),
        },
      });
    }
    return this.detalhe(criada.id);
  }

  /** Planos assinados: o tutor vê os dos pets dele; a empresa, os dos clientes. */
  async assinaturas(
    usuario: UsuarioAutenticado,
    filtro: { petId?: string } = {},
  ): Promise<AssinaturaCliente[]> {
    let where: object;
    if (usuario.tipo === 'TUTOR') {
      const pets = await this.prisma.responsavelPet.findMany({
        where: { tutorId: usuario.sub, ativo: true },
        select: { petId: true },
      });
      where = { petId: { in: pets.map((p) => p.petId) } };
    } else if (
      usuario.empresaId &&
      (usuario.permissoes.includes('agenda:ler') ||
        usuario.permissoes.includes('financeiro:ler'))
    ) {
      where = { plano: { empresaId: usuario.empresaId } };
    } else {
      throw Erros.semPermissao();
    }
    const lista = await this.prisma.assinaturaCliente.findMany({
      where: { ...where, ...(filtro.petId ? { petId: filtro.petId } : {}) },
      orderBy: { criadoEm: 'desc' },
      select: { id: true },
      take: 200,
    });
    return Promise.all(lista.map((a) => this.detalhe(a.id)));
  }

  /** Cancelar: nada mais é cobrado e o plano vale até o fim do mês já pago. */
  async cancelar(
    usuario: UsuarioAutenticado,
    assinaturaId: string,
  ): Promise<AssinaturaCliente> {
    const a = await this.prisma.assinaturaCliente.findUnique({
      where: { id: assinaturaId },
      include: { plano: { select: { empresaId: true } } },
    });
    if (!a) throw Erros.naoEncontrado('Plano não encontrado');
    if (usuario.tipo === 'TUTOR') {
      const nivel = await this.politica.nivel(usuario, a.petId);
      if (nivel !== 'RESPONSAVEL_PRINCIPAL' && nivel !== 'RESPONSAVEL')
        throw Erros.semPermissao();
    } else {
      garantirMesmaEmpresa(usuario, a.plano.empresaId);
      if (!usuario.permissoes.includes('agenda:editar'))
        throw Erros.semPermissao();
    }
    if (a.status === 'CANCELADA') return this.detalhe(a.id);
    if (a.gatewayId) {
      const gateway = await this.gatewayDaEmpresa(a.plano.empresaId);
      await gateway?.cancelar(a.gatewayId).catch((erro: unknown) => {
        this.log.warn(
          `Plano ${a.id} não cancelado no gateway: ${String(erro)}`,
        );
      });
    }
    await this.prisma.assinaturaCliente.update({
      where: { id: a.id },
      data: {
        status: 'CANCELADA',
        canceladaEm: new Date(),
        urlAutorizacao: null,
      },
    });
    return this.detalhe(a.id);
  }

  /**
   * Aviso do Mercado Pago sobre a assinatura de um plano (autorizada, cobrada, pausada por falta
   * de pagamento ou cancelada). Devolve false quando o id não é de um plano de cliente.
   */
  async sincronizar(gatewayId: string): Promise<boolean> {
    const a = await this.prisma.assinaturaCliente.findUnique({
      where: { gatewayId },
      include: { plano: { select: { empresaId: true } } },
    });
    if (!a) return false;
    const gateway = await this.gatewayDaEmpresa(a.plano.empresaId);
    const situacao = await gateway?.consultar(gatewayId);
    const status = statusDoGatewayCliente(situacao?.status ?? null);
    if (!situacao || !status) return true;
    const agora = new Date();
    await this.prisma.assinaturaCliente.update({
      where: { id: a.id },
      data: {
        status: a.status === 'CANCELADA' ? 'CANCELADA' : status,
        ...(status === 'ATIVA'
          ? {
              urlAutorizacao: null,
              periodoInicio: a.periodoInicio ?? agora,
              periodoAte: situacao.proximaCobranca
                ? new Date(situacao.proximaCobranca)
                : umMesDepois(agora),
            }
          : {}),
      },
    });
    return true;
  }

  /**
   * De hora em hora (worker): mensalidade não paga no fim do mês vira atrasada (e aparece em
   * "A pagar"); as automáticas pendentes ou perto de vencer são conferidas no gateway.
   */
  async reconciliar(agora = new Date()): Promise<number> {
    const { count } = await this.prisma.assinaturaCliente.updateMany({
      where: { status: 'ATIVA', gatewayId: null, periodoAte: { lte: agora } },
      data: { status: 'ATRASADA' },
    });
    const automaticas = await this.prisma.assinaturaCliente.findMany({
      where: {
        gatewayId: { not: null },
        OR: [
          { status: { in: ['PENDENTE', 'ATRASADA'] } },
          {
            status: 'ATIVA',
            periodoAte: { lte: new Date(agora.getTime() + 86_400_000) },
          },
        ],
      },
      select: { gatewayId: true },
    });
    for (const a of automaticas) {
      await this.sincronizar(a.gatewayId!).catch((erro: unknown) => {
        this.log.warn(`Plano ${a.gatewayId} não conferido: ${String(erro)}`);
      });
    }
    return count + automaticas.length;
  }

  private async detalhe(id: string): Promise<AssinaturaCliente> {
    const a = await this.prisma.assinaturaCliente.findUniqueOrThrow({
      where: { id },
      include: {
        pet: { select: { nome: true } },
        plano: {
          include: {
            ...INCLUIR_PLANO,
            empresa: { select: { nomeFantasia: true } },
          },
        },
      },
    });
    const agora = new Date();
    const mes = a.periodoAte ? janelaDoMes(a.periodoAte, agora) : null;
    const usos = await Promise.all(
      a.plano.itens.map(async (i) => {
        const usados = mes
          ? await this.prisma.agendamento.count({
              where: {
                assinaturaClienteId: a.id,
                servicoId: i.servicoId,
                status: { not: 'CANCELADO' },
                dataHoraInicio: { gte: mes.inicio, lt: mes.fim },
              },
            })
          : 0;
        return {
          servicoId: i.servicoId,
          servico: i.servico.nome,
          total: i.quantidadeMes,
          usados: i.quantidadeMes - saldoNoMes(i.quantidadeMes, usados),
        };
      }),
    );
    return {
      id: a.id,
      planoId: a.planoId,
      plano: a.plano.nome,
      empresaId: a.plano.empresaId,
      empresa: a.plano.empresa.nomeFantasia,
      petId: a.petId,
      pet: a.pet.nome,
      status: a.status,
      automatica: !!a.gatewayId,
      urlAutorizacao:
        a.status === 'PENDENTE' ? (a.urlAutorizacao ?? undefined) : undefined,
      valorMensal: a.plano.valorMensal.toNumber(),
      periodoAte: a.periodoAte?.toISOString(),
      criadoEm: a.criadoEm.toISOString(),
      usos,
    };
  }

  /** Simulado (sem Mercado Pago no servidor) ou a conta conectada da empresa; senão, nenhum. */
  private async gatewayDaEmpresa(
    empresaId: string,
  ): Promise<GatewayAssinaturas | null> {
    if (await this.credenciais.simulado()) return this.gateway;
    const token = await this.recebimentos.tokenDaEmpresa(empresaId);
    return token ? new GatewayAssinaturasMercadoPago(token) : null;
  }

  private async cobrancaAutomatica(empresaId: string): Promise<boolean> {
    return this.recebimentos.recebePeloApp(empresaId);
  }

  private async garantirServicos(
    empresaId: string,
    itens: { servicoId: string; quantidadeMes: number }[],
  ) {
    const ids = itens.map((i) => i.servicoId);
    if (ids.length === 0 || new Set(ids).size !== ids.length) {
      throw Erros.dadosInvalidos(
        'itens',
        'Escolha os serviços do plano, sem repetir.',
      );
    }
    const achados = await this.prisma.servico.count({
      where: {
        id: { in: ids },
        empresaId,
        excluidoEm: null,
        cobranca: 'POR_ATENDIMENTO',
      },
    });
    if (achados !== ids.length) {
      throw Erros.dadosInvalidos(
        'itens',
        'Escolha serviços por atendimento da sua empresa (diárias ficam nos pacotes).',
      );
    }
  }

  private plano(
    p: {
      id: string;
      empresaId: string;
      nome: string;
      descricao: string | null;
      valorMensal: { toNumber(): number };
      ativo: boolean;
      itens: {
        servicoId: string;
        quantidadeMes: number;
        servico: { nome: string };
      }[];
    },
    cobrancaAutomatica: boolean,
  ): PlanoCliente {
    return {
      id: p.id,
      empresaId: p.empresaId,
      nome: p.nome,
      descricao: p.descricao ?? undefined,
      valorMensal: p.valorMensal.toNumber(),
      ativo: p.ativo,
      itens: p.itens.map((i) => ({
        servicoId: i.servicoId,
        servico: i.servico.nome,
        quantidadeMes: i.quantidadeMes,
      })),
      cobrancaAutomatica,
    };
  }
}
