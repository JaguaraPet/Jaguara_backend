import { garantirPodeMudarPreco } from '../../../compartilhado/auth/preco';
import { Injectable } from '@nestjs/common';
import { garantirMesmaEmpresa } from '../../../compartilhado/auth/escopo-empresa';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import { Erros } from '../../../compartilhado/erros/erro-negocio';
import { PrismaService } from '../../../compartilhado/prisma/prisma.service';

export type CategoriaServico =
  | 'CONSULTA'
  | 'EXAME'
  | 'CIRURGIA'
  | 'VACINACAO'
  | 'BANHO_TOSA'
  | 'HOSPEDAGEM'
  | 'PET_SITTER'
  | 'CRECHE'
  | 'OUTRO';

export type TipoRecurso =
  'SALA' | 'EQUIPAMENTO' | 'BAIA' | 'VEICULO' | 'OUTRO' | 'TURMA';

/** Por atendimento (consulta, banho) ou por diária (hospedagem e creche). */
export type CobrancaServico = 'POR_ATENDIMENTO' | 'POR_DIARIA';

export interface ServicoEntrada {
  nome: string;
  descricao: string;
  categoria: CategoriaServico;
  preco: number;
  duracaoMinutos: number;
  cobranca?: CobrancaServico;
  ativo?: boolean;
  /** Recursos ocupados ao mesmo tempo, além da sala escolhida (ex.: aparelho de anestesia). */
  recursosExigidos?: string[];
  /**
   * Diária: entrada a partir de e saída até ("HH:MM"). Saída depois da entrada é no mesmo dia
   * (creche); antes, no dia seguinte (hotel). Vazias (ou null): o tutor escolhe a hora.
   */
  horaEntrada?: string | null;
  horaSaida?: string | null;
}

export interface Servico extends Required<
  Omit<ServicoEntrada, 'horaEntrada' | 'horaSaida'>
> {
  id: string;
  empresaId: string;
  horaEntrada?: string;
  horaSaida?: string;
}

const paraTime = (hhmm: string) => new Date(`1970-01-01T${hhmm}:00Z`);
const deTime = (d: Date) => d.toISOString().slice(11, 16);

export interface RecursoEntrada {
  nome: string;
  tipo: TipoRecurso;
  capacidade?: number;
  ativo?: boolean;
}

export interface Recurso extends Required<RecursoEntrada> {
  id: string;
  empresaId: string;
}

/**
 * Catálogo de serviços e recursos da empresa (UC-38). O preço contratado fica gravado no
 * agendamento, por isso mudar o preço do serviço não altera o que já foi contratado (RN27).
 */
@Injectable()
export class CatalogoService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * A própria empresa vê todo o catálogo, inclusive serviços desativados. Tutores e outras
   * empresas veem só os ativos (UC-33).
   */
  async listarServicos(
    usuario: UsuarioAutenticado,
    empresaId: string,
  ): Promise<Servico[]> {
    await this.garantirEmpresa(empresaId);
    const daEmpresa = usuario.empresaId === empresaId;
    const servicos = await this.prisma.servico.findMany({
      where: {
        empresaId,
        excluidoEm: null,
        ...(daEmpresa ? {} : { ativo: true }),
      },
      orderBy: [{ categoria: 'asc' }, { nome: 'asc' }],
      include: { recursosExigidos: { select: { recursoId: true } } },
    });
    return servicos.map((s) => this.servico(s));
  }

  async criarServico(
    usuario: UsuarioAutenticado,
    empresaId: string,
    dados: ServicoEntrada,
  ): Promise<Servico> {
    garantirMesmaEmpresa(usuario, empresaId);
    garantirPodeMudarPreco(usuario, null, dados.preco);
    const exigidos = await this.recursosDaEmpresa(
      empresaId,
      dados.recursosExigidos,
    );
    const cobranca = dados.cobranca ?? this.cobrancaPadrao(dados.categoria);
    const criado = await this.prisma.servico.create({
      data: {
        empresaId,
        nome: dados.nome.trim(),
        descricao: dados.descricao.trim(),
        categoria: dados.categoria,
        preco: dados.preco,
        duracaoMinutos: dados.duracaoMinutos,
        cobranca,
        ...this.janela(dados, cobranca),
        ativo: dados.ativo ?? true,
        recursosExigidos: {
          create: exigidos.map((recursoId) => ({ recursoId })),
        },
      },
      include: { recursosExigidos: { select: { recursoId: true } } },
    });
    return this.servico(criado);
  }

  /** Editar ou desativar ("excluir" do catálogo ativo, FA2) um serviço. */
  async alterarServico(
    usuario: UsuarioAutenticado,
    servicoId: string,
    dados: ServicoEntrada,
  ): Promise<Servico> {
    const atual = await this.prisma.servico.findUnique({
      where: { id: servicoId },
    });
    if (!atual || atual.excluidoEm)
      throw Erros.naoEncontrado('Serviço não encontrado');
    garantirMesmaEmpresa(usuario, atual.empresaId);
    garantirPodeMudarPreco(usuario, atual.preco.toNumber(), dados.preco);
    const exigidos =
      dados.recursosExigidos === undefined
        ? undefined
        : await this.recursosDaEmpresa(atual.empresaId, dados.recursosExigidos);
    const alterado = await this.prisma.servico.update({
      where: { id: servicoId },
      data: {
        ...(exigidos
          ? {
              recursosExigidos: {
                deleteMany: {},
                create: exigidos.map((recursoId) => ({ recursoId })),
              },
            }
          : {}),
        nome: dados.nome.trim(),
        descricao: dados.descricao.trim(),
        categoria: dados.categoria,
        preco: dados.preco,
        duracaoMinutos: dados.duracaoMinutos,
        cobranca: dados.cobranca ?? atual.cobranca,
        ...this.janela(dados, dados.cobranca ?? atual.cobranca, atual),
        ativo: dados.ativo ?? atual.ativo,
      },
      include: { recursosExigidos: { select: { recursoId: true } } },
    });
    return this.servico(alterado);
  }

  async listarRecursos(
    usuario: UsuarioAutenticado,
    empresaId: string,
  ): Promise<Recurso[]> {
    garantirMesmaEmpresa(usuario, empresaId);
    const recursos = await this.prisma.recurso.findMany({
      where: { empresaId, excluidoEm: null },
      orderBy: [{ tipo: 'asc' }, { nome: 'asc' }],
    });
    return recursos.map((r) => this.recurso(r));
  }

  async criarRecurso(
    usuario: UsuarioAutenticado,
    empresaId: string,
    dados: RecursoEntrada,
  ): Promise<Recurso> {
    garantirMesmaEmpresa(usuario, empresaId);
    const criado = await this.prisma.recurso.create({
      data: {
        empresaId,
        nome: dados.nome.trim(),
        tipo: dados.tipo,
        capacidade: dados.capacidade ?? 1,
        ativo: dados.ativo ?? true,
      },
    });
    return this.recurso(criado);
  }

  async alterarRecurso(
    usuario: UsuarioAutenticado,
    recursoId: string,
    dados: RecursoEntrada,
  ): Promise<Recurso> {
    const atual = await this.prisma.recurso.findUnique({
      where: { id: recursoId },
    });
    if (!atual || atual.excluidoEm)
      throw Erros.naoEncontrado('Recurso não encontrado');
    garantirMesmaEmpresa(usuario, atual.empresaId);
    const alterado = await this.prisma.recurso.update({
      where: { id: recursoId },
      data: {
        nome: dados.nome.trim(),
        tipo: dados.tipo,
        capacidade: dados.capacidade ?? atual.capacidade,
        ativo: dados.ativo ?? atual.ativo,
      },
    });
    return this.recurso(alterado);
  }

  /**
   * UC-38 FA2: exclui o serviço. Com agendamento futuro ou pedido em aberto, recusa (a empresa
   * remarca, cancela ou só desativa). Sem nenhum histórico, apaga; com histórico, tira do
   * catálogo e mantém os agendamentos e atendimentos antigos.
   */
  async excluirServico(
    usuario: UsuarioAutenticado,
    servicoId: string,
  ): Promise<void> {
    const atual = await this.prisma.servico.findUnique({
      where: { id: servicoId },
    });
    if (!atual || atual.excluidoEm)
      throw Erros.naoEncontrado('Serviço não encontrado');
    garantirMesmaEmpresa(usuario, atual.empresaId);
    const agora = new Date();
    const [futuros, pedidos] = await Promise.all([
      this.prisma.agendamento.count({
        where: {
          servicoId,
          status: 'AGENDADO',
          dataHoraInicio: { gte: agora },
        },
      }),
      this.prisma.solicitacaoServico.count({
        where: { servicoId, status: 'PENDENTE' },
      }),
    ]);
    if (futuros + pedidos > 0) {
      throw Erros.conflito(
        'SERVICO_EM_USO',
        'Este serviço tem agendamentos ou pedidos em aberto. Remarque ou cancele antes de excluir, ou só desative.',
      );
    }
    const [agendamentos, itens, solicitacoes] = await Promise.all([
      this.prisma.agendamento.count({ where: { servicoId } }),
      this.prisma.itemAtendimento.count({ where: { servicoId } }),
      this.prisma.solicitacaoServico.count({ where: { servicoId } }),
    ]);
    if (agendamentos + itens + solicitacoes === 0) {
      await this.prisma.servico.delete({ where: { id: servicoId } });
      return;
    }
    await this.prisma.servico.update({
      where: { id: servicoId },
      data: { ativo: false, excluidoEm: agora },
    });
  }

  /**
   * UC-38 FA2 para salas e equipamentos: recusa com agendamento futuro; sem histórico, apaga;
   * com histórico, tira da lista. Os horários de disponibilidade saem junto.
   */
  async excluirRecurso(
    usuario: UsuarioAutenticado,
    recursoId: string,
  ): Promise<void> {
    const atual = await this.prisma.recurso.findUnique({
      where: { id: recursoId },
    });
    if (!atual || atual.excluidoEm)
      throw Erros.naoEncontrado('Recurso não encontrado');
    garantirMesmaEmpresa(usuario, atual.empresaId);
    const agora = new Date();
    const futuros = await this.prisma.agendamento.count({
      where: {
        recursoId,
        status: 'AGENDADO',
        dataHoraInicio: { gte: agora },
      },
    });
    if (futuros > 0) {
      throw Erros.conflito(
        'RECURSO_EM_USO',
        'Esta sala ou equipamento tem agendamentos futuros. Remarque ou cancele antes de excluir, ou só desative.',
      );
    }
    const historico = await this.prisma.agendamento.count({
      where: { recursoId },
    });
    await this.prisma.$transaction([
      this.prisma.horarioAtuacao.deleteMany({ where: { recursoId } }),
      historico === 0
        ? this.prisma.recurso.delete({ where: { id: recursoId } })
        : this.prisma.recurso.update({
            where: { id: recursoId },
            data: { ativo: false, excluidoEm: agora },
          }),
    ]);
  }

  /** Hospedagem e creche são por diária, salvo escolha da empresa. */
  /** Os recursos exigidos precisam ser da empresa e estar ativos. */
  private async recursosDaEmpresa(
    empresaId: string,
    ids: string[] | undefined,
  ): Promise<string[]> {
    const unicos = [...new Set(ids ?? [])];
    if (unicos.length === 0) return [];
    const achados = await this.prisma.recurso.count({
      where: { id: { in: unicos }, empresaId, excluidoEm: null },
    });
    if (achados !== unicos.length) {
      throw Erros.dadosInvalidos(
        'recursosExigidos',
        'Escolha salas e equipamentos da sua empresa.',
      );
    }
    return unicos;
  }

  /** Entrada e saída da diária: as duas ou nenhuma, e só em serviço por diária. */
  private janela(
    dados: ServicoEntrada,
    cobranca: CobrancaServico,
    atual?: { horaEntrada: Date | null; horaSaida: Date | null },
  ): { horaEntrada: Date | null; horaSaida: Date | null } {
    const entrada =
      dados.horaEntrada === undefined
        ? (atual?.horaEntrada ?? null)
        : dados.horaEntrada
          ? paraTime(dados.horaEntrada)
          : null;
    const saida =
      dados.horaSaida === undefined
        ? (atual?.horaSaida ?? null)
        : dados.horaSaida
          ? paraTime(dados.horaSaida)
          : null;
    if (cobranca !== 'POR_DIARIA')
      return { horaEntrada: null, horaSaida: null };
    if (!!entrada !== !!saida) {
      throw Erros.dadosInvalidos(
        entrada ? 'horaSaida' : 'horaEntrada',
        'Informe a entrada e a saída da diária, ou deixe as duas vazias.',
      );
    }
    return { horaEntrada: entrada, horaSaida: saida };
  }

  private cobrancaPadrao(categoria: CategoriaServico): CobrancaServico {
    return categoria === 'HOSPEDAGEM' || categoria === 'CRECHE'
      ? 'POR_DIARIA'
      : 'POR_ATENDIMENTO';
  }

  private async garantirEmpresa(empresaId: string) {
    const empresa = await this.prisma.empresaEnterprise.findUnique({
      where: { id: empresaId },
      select: { id: true },
    });
    if (!empresa) throw Erros.naoEncontrado('Empresa não encontrada');
  }

  private servico(s: {
    id: string;
    empresaId: string;
    nome: string;
    descricao: string;
    categoria: CategoriaServico;
    preco: { toNumber(): number } | number;
    duracaoMinutos: number;
    cobranca?: CobrancaServico;
    ativo: boolean;
    recursosExigidos?: { recursoId: string }[];
    horaEntrada?: Date | null;
    horaSaida?: Date | null;
  }): Servico {
    return {
      id: s.id,
      empresaId: s.empresaId,
      nome: s.nome,
      descricao: s.descricao,
      categoria: s.categoria,
      preco: typeof s.preco === 'number' ? s.preco : s.preco.toNumber(),
      duracaoMinutos: s.duracaoMinutos,
      cobranca: s.cobranca ?? 'POR_ATENDIMENTO',
      ativo: s.ativo,
      recursosExigidos: (s.recursosExigidos ?? []).map((r) => r.recursoId),
      ...(s.horaEntrada && s.horaSaida
        ? { horaEntrada: deTime(s.horaEntrada), horaSaida: deTime(s.horaSaida) }
        : {}),
    };
  }

  private recurso(r: {
    id: string;
    empresaId: string;
    nome: string;
    tipo: TipoRecurso;
    capacidade?: number;
    ativo: boolean;
  }): Recurso {
    return {
      id: r.id,
      empresaId: r.empresaId,
      nome: r.nome,
      tipo: r.tipo,
      capacidade: r.capacidade ?? 1,
      ativo: r.ativo,
    };
  }
}
