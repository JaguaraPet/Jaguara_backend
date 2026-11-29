import { Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Ambiente } from '../../../compartilhado/config/ambiente';
import { Erros } from '../../../compartilhado/erros/erro-negocio';
import { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import { assinaturaVigente } from '../../comunicacao/dominio/conversa';
import { PLANOS } from '../dominio/plano-empresa';
import { CredenciaisPagamentoService } from './credenciais-pagamento.service';
import { PrecosPlataformaService } from './precos-plataforma.service';

export interface AssinaturaPlataforma {
  tipo: 'PANTERA' | 'ENTERPRISE';
  id: string;
  nome: string;
  email: string;
  plano: string;
  status: string;
  valorMensal: number;
  renovacaoAutomatica: boolean;
  fimPeriodo?: string;
  desde: string;
}

export interface FinanceiroPlataforma {
  /** SIMULADO: sem credenciais do Mercado Pago no servidor, nada é cobrado de verdade. */
  modo: 'SIMULADO' | 'REAL';
  mes: string;
  pantera: {
    precoMensal: number;
    ativos: number;
    automaticos: number;
    receitaMes: number;
  };
  enterprise: {
    planos: {
      plano: string;
      nome: string;
      precoMensal: number;
      ativas: number;
      emTeste: number;
      atrasadas: number;
    }[];
    receitaMensalPrevista: number;
  };
  empresas: {
    recebidoPeloApp: number;
    taxaPercentual: number;
    taxaEstimada: number;
  };
  assinaturas: AssinaturaPlataforma[];
}

const centavos = (v: number) => Math.round(v * 100) / 100;

/**
 * O que o Jaguara recebe: PANTERA dos tutores, plano Enterprise das empresas e a taxa sobre os
 * pagamentos que os tutores fazem às empresas pelo app (UC-25 ampliado, administração).
 */
@Injectable()
export class FinanceiroAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Ambiente, true>,
    private readonly credenciais: CredenciaisPagamentoService,
    @Optional() private readonly precos?: PrecosPlataformaService,
  ) {}

  async resumo(mes?: string): Promise<FinanceiroPlataforma> {
    const agora = new Date();
    const referencia = mes ?? agora.toISOString().slice(0, 7);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(referencia)) {
      throw Erros.dadosInvalidos('mes', 'Escolha o mês no formato AAAA-MM.');
    }
    const [ano, m] = referencia.split('-').map(Number);
    const inicio = new Date(Date.UTC(ano, m - 1, 1, 3));
    const fim = new Date(Date.UTC(ano, m, 1, 3));
    const precoPantera: number = this.precos
      ? await this.precos.pantera()
      : this.config.get('PANTERA_PRECO_MENSAL', { infer: true });
    const planosAtuais = (await this.precos?.planos()) ?? PLANOS;
    const credenciais = await this.credenciais.atual();
    const taxa = credenciais.taxaPlataforma;

    const [pantera, enterprise, receitaPantera, recebidoEmpresas] =
      await Promise.all([
        this.prisma.assinatura.findMany({
          where: { plano: 'PANTERA', status: { in: ['ATIVA', 'CANCELADA'] } },
          include: {
            tutor: {
              select: { nome: true, usuario: { select: { email: true } } },
            },
          },
          orderBy: { criadoEm: 'desc' },
          take: 500,
        }),
        this.prisma.assinaturaEmpresa.findMany({
          include: {
            empresa: {
              select: {
                nomeFantasia: true,
                usuario: { select: { email: true } },
              },
            },
          },
          orderBy: { criadoEm: 'desc' },
          take: 500,
        }),
        this.prisma.pagamento.aggregate({
          where: {
            assinaturaId: { not: null },
            status: 'ACEITO',
            dataConfirmacao: { gte: inicio, lt: fim },
          },
          _sum: { valor: true },
        }),
        this.prisma.pagamento.aggregate({
          where: {
            recebedorId: { not: null },
            noLocal: false,
            status: 'ACEITO',
            dataConfirmacao: { gte: inicio, lt: fim },
          },
          _sum: { valor: true },
        }),
      ]);

    const vigentes = pantera.filter((a) => assinaturaVigente(a, agora));
    const nomeDoPlano = (p: string) => planosAtuais.find((x) => x.plano === p);
    const planos = planosAtuais.map((d) => {
      const doPlano = enterprise.filter((e) => e.plano === d.plano);
      return {
        plano: d.plano,
        nome: d.nome,
        precoMensal: d.precoMensal,
        ativas: doPlano.filter((e) => e.status === 'ATIVA').length,
        emTeste: doPlano.filter((e) => e.status === 'TESTE').length,
        atrasadas: doPlano.filter((e) => e.status === 'ATRASADA').length,
      };
    });
    const recebido = recebidoEmpresas._sum.valor?.toNumber() ?? 0;

    return {
      modo: credenciais.accessToken ? 'REAL' : 'SIMULADO',
      mes: referencia,
      pantera: {
        precoMensal: precoPantera,
        ativos: vigentes.length,
        automaticos: vigentes.filter((a) => a.gatewayId && a.status === 'ATIVA')
          .length,
        receitaMes: receitaPantera._sum.valor?.toNumber() ?? 0,
      },
      enterprise: {
        planos,
        receitaMensalPrevista: centavos(
          planos.reduce((total, p) => total + p.ativas * p.precoMensal, 0),
        ),
      },
      empresas: {
        recebidoPeloApp: recebido,
        taxaPercentual: taxa,
        taxaEstimada: centavos((recebido * taxa) / 100),
      },
      assinaturas: [
        ...vigentes.map((a) => ({
          tipo: 'PANTERA' as const,
          id: a.id,
          nome: a.tutor.nome,
          email: a.tutor.usuario.email,
          plano: 'PANTERA',
          status: a.status,
          valorMensal: precoPantera,
          renovacaoAutomatica: !!a.gatewayId && a.status === 'ATIVA',
          fimPeriodo: a.dataFim?.toISOString().slice(0, 10),
          desde: a.dataInicio.toISOString().slice(0, 10),
        })),
        ...enterprise.map((e) => ({
          tipo: 'ENTERPRISE' as const,
          id: e.id,
          nome: e.empresa.nomeFantasia,
          email: e.empresa.usuario.email,
          plano: nomeDoPlano(e.plano)?.nome ?? e.plano,
          status: e.status,
          valorMensal: nomeDoPlano(e.plano)?.precoMensal ?? 0,
          renovacaoAutomatica: !!e.gatewayId,
          fimPeriodo: (e.status === 'TESTE' ? e.testeAte : e.periodoAte)
            ?.toISOString()
            .slice(0, 10),
          desde: e.criadoEm.toISOString().slice(0, 10),
        })),
      ],
    };
  }
}
