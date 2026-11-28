import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { verify } from '@node-rs/argon2';
import { AuditoriaService } from '../../../compartilhado/auditoria/auditoria.service';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import type { Ambiente } from '../../../compartilhado/config/ambiente';
import { Erros } from '../../../compartilhado/erros/erro-negocio';
import { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import { FilaEmailService } from '../../notificacao/aplicacao/fila-email.service';
import {
  dataDaExclusao,
  emailAnonimo,
  nomeConfere,
} from '../dominio/privacidade';

export interface ExclusaoAgendada {
  id: string;
  solicitadaEm: string;
  executarEm: string;
}

/**
 * Exclusão da conta da empresa (UC-46, FA2) com prazo de arrependimento: o pedido marca a
 * exclusão para daqui a 30 dias, avisa por e-mail e pode ser desfeito até lá. Uma rotina diária
 * do worker encerra as contas vencidas, guardando o que a lei manda guardar.
 */
@Injectable()
export class ExclusaoEmpresaService {
  private readonly logger = new Logger(ExclusaoEmpresaService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
    private readonly fila: FilaEmailService,
    private readonly config: ConfigService<Ambiente, true>,
  ) {}

  /** Pedido confirmado com a senha e o nome da empresa digitado. */
  async agendar(
    usuario: UsuarioAutenticado,
    senha: string | undefined,
    confirmacao: string | undefined,
    ip: string,
    agora = new Date(),
  ): Promise<ExclusaoAgendada> {
    const empresaId = usuario.sub;
    const conta = await this.prisma.usuario.findUniqueOrThrow({
      where: { id: empresaId },
      select: {
        email: true,
        senhaHash: true,
        empresaEnterprise: { select: { nomeFantasia: true } },
      },
    });
    if (!senha) {
      throw Erros.dadosInvalidos('senha', 'Digite a sua senha para confirmar.');
    }
    if (!conta.senhaHash || !(await verify(conta.senhaHash, senha))) {
      throw Erros.dadosInvalidos('senha', 'Senha incorreta.');
    }
    const nome = conta.empresaEnterprise?.nomeFantasia ?? '';
    if (!nomeConfere(confirmacao ?? '', nome)) {
      throw Erros.dadosInvalidos(
        'confirmacao',
        `Digite o nome da empresa (${nome}) para confirmar.`,
      );
    }
    const pendente = await this.pendente(empresaId);
    if (pendente) return pendente;

    const executarEm = dataDaExclusao(agora);
    const criada = await this.prisma.solicitacaoPrivacidade.create({
      data: {
        usuarioId: empresaId,
        tipo: 'EXCLUSAO_DADOS',
        dataSolicitacao: agora,
        status: 'ABERTA',
        executarEm,
      },
    });
    await this.auditoria.registrar({
      acao: 'PRIVACIDADE_EXCLUSAO_AGENDADA',
      entidade: 'SolicitacaoPrivacidade',
      entidadeId: criada.id,
      nivel: 'CRITICO',
      autorId: empresaId,
      ip,
    });
    await this.fila.enviar('EXCLUSAO_AGENDADA', conta.email, {
      empresa: nome,
      data: executarEm.toLocaleDateString('pt-BR', {
        timeZone: 'America/Sao_Paulo',
      }),
      link: `${this.urlWeb()}/configuracoes?aba=privacidade`,
    });
    return this.resposta(criada);
  }

  /** Exclusão marcada e ainda não feita, se houver. */
  async situacao(
    usuario: UsuarioAutenticado,
  ): Promise<ExclusaoAgendada | null> {
    return this.pendente(usuario.sub);
  }

  /** Arrependimento: desfaz a exclusão marcada antes do prazo. */
  async desistir(usuario: UsuarioAutenticado, ip: string): Promise<void> {
    const pendente = await this.pendente(usuario.sub);
    if (!pendente) {
      throw Erros.naoEncontrado('Nenhuma exclusão marcada');
    }
    await this.prisma.solicitacaoPrivacidade.update({
      where: { id: pendente.id },
      data: { status: 'CANCELADA', dataConclusao: new Date() },
    });
    await this.auditoria.registrar({
      acao: 'PRIVACIDADE_EXCLUSAO_DESFEITA',
      entidade: 'SolicitacaoPrivacidade',
      entidadeId: pendente.id,
      nivel: 'ALERTA',
      autorId: usuario.sub,
      ip,
    });
  }

  /** Rotina diária: encerra as contas cujo prazo de arrependimento acabou. */
  async encerrarVencidas(agora = new Date()): Promise<number> {
    const vencidas = await this.prisma.solicitacaoPrivacidade.findMany({
      where: {
        tipo: 'EXCLUSAO_DADOS',
        status: 'ABERTA',
        executarEm: { lte: agora },
        usuario: { empresaEnterprise: { isNot: null } },
      },
      select: { id: true, usuarioId: true },
    });
    for (const v of vencidas) {
      await this.encerrar(v.usuarioId, agora);
      await this.prisma.solicitacaoPrivacidade.update({
        where: { id: v.id },
        data: { status: 'CONCLUIDA', dataConclusao: agora },
      });
      this.logger.log(`Conta da empresa ${v.usuarioId} encerrada`);
    }
    return vencidas.length;
  }

  /**
   * Encerra a conta: some da busca e do app, agendamentos futuros e pedidos em aberto são
   * cancelados, a equipe perde o acesso e os dados de contato são anonimizados. Atendimentos,
   * pagamentos e o CNPJ ficam guardados pelo prazo da lei.
   */
  async encerrar(empresaId: string, agora = new Date()): Promise<void> {
    const funcionarios = await this.prisma.funcionarioEnterprise.findMany({
      where: { empresaId },
      select: { id: true },
    });
    const equipe = [empresaId, ...funcionarios.map((f) => f.id)];
    const agendamentos = await this.prisma.agendamento.findMany({
      where: {
        status: 'AGENDADO',
        dataHoraInicio: { gt: agora },
        servico: { empresaId },
      },
      select: { id: true },
    });
    const idsAgendamentos = agendamentos.map((a) => a.id);
    await this.prisma.$transaction(async (tx) => {
      await tx.agendamento.updateMany({
        where: { id: { in: idsAgendamentos } },
        data: { status: 'CANCELADO' },
      });
      await tx.notificacao.updateMany({
        where: {
          origemTipo: 'AGENDAMENTO',
          origemId: { in: idsAgendamentos },
          status: 'AGENDADA',
        },
        data: { status: 'CANCELADA' },
      });
      await tx.solicitacaoServico.updateMany({
        where: { servico: { empresaId }, status: 'PENDENTE' },
        data: { status: 'CANCELADA' },
      });
      await tx.servico.updateMany({
        where: { empresaId },
        data: { ativo: false },
      });
      await tx.recurso.updateMany({
        where: { empresaId },
        data: { ativo: false },
      });
      await tx.compartilhamentoPet.updateMany({
        where: { empresaId, status: 'ATIVO' },
        data: { status: 'REVOGADO' },
      });
      await tx.funcionarioEnterprise.updateMany({
        where: { empresaId },
        data: { ativo: false },
      });
      await tx.empresaEnterprise.update({
        where: { id: empresaId },
        data: {
          nomeFantasia: 'Empresa encerrada',
          logoUrl: null,
          slug: null,
          descricao: null,
          telefonePublico: null,
          whatsapp: null,
          instagram: null,
          horarioFuncionamento: null,
          politicaCancelamento: null,
          responsavelNome: null,
        },
      });
      for (const id of equipe) {
        await tx.usuario.update({
          where: { id },
          data: {
            email: emailAnonimo(id),
            senhaHash: null,
            telefone: null,
            status: 'INATIVA',
          },
        });
      }
      await tx.sessao.deleteMany({ where: { usuarioId: { in: equipe } } });
    });
  }

  private async pendente(empresaId: string): Promise<ExclusaoAgendada | null> {
    const s = await this.prisma.solicitacaoPrivacidade.findFirst({
      where: {
        usuarioId: empresaId,
        tipo: 'EXCLUSAO_DADOS',
        status: 'ABERTA',
        executarEm: { not: null },
      },
      orderBy: { dataSolicitacao: 'desc' },
    });
    return s ? this.resposta(s) : null;
  }

  private resposta(s: {
    id: string;
    dataSolicitacao: Date;
    executarEm: Date | null;
  }): ExclusaoAgendada {
    return {
      id: s.id,
      solicitadaEm: s.dataSolicitacao.toISOString(),
      executarEm: (s.executarEm ?? s.dataSolicitacao).toISOString(),
    };
  }

  private urlWeb(): string {
    return this.config.get('URL_WEB', { infer: true }).split(',')[0];
  }
}
