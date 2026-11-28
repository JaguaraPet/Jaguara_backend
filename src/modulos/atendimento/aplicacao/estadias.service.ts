import { Injectable, Optional } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Armazenamento } from '../../../compartilhado/arquivos/armazenamento';
import { garantirMesmaEmpresa } from '../../../compartilhado/auth/escopo-empresa';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import { Erros } from '../../../compartilhado/erros/erro-negocio';
import { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import { ContasService } from '../../financeiro/aplicacao/contas.service';
import type { SituacaoConta } from '../../financeiro/dominio/conta';
import { PoliticaAcessoPet } from '../../pet/aplicacao/politica-acesso-pet';
import { problemaNaFoto } from '../../pet/dominio/pet';
import { podeAtender } from '../dominio/atendimento';
import {
  janelaDaTurma,
  janelaDoServico,
  serveParaEstadia,
} from '../dominio/estadia';
import type { JanelaDaDiaria } from '../dominio/estadia';
import { DIAS } from '../dominio/horarios';

/** Prisma ou a transação em andamento. */
type Banco = Pick<PrismaService, 'agendamento' | 'recurso' | 'pacoteDiarias'>;

export interface RegistroDoDiario {
  id: string;
  texto: string;
  fotoUrl?: string;
  autor: string;
  criadoEm: string;
}

export interface Pacote {
  id: string;
  petId: string;
  pet: string;
  servicoId: string;
  servico: string;
  empresaId: string;
  empresa: string;
  diariasTotal: number;
  diariasUsadas: number;
  diariasRestantes: number;
  valor: number;
  validoAte?: string;
  cancelado: boolean;
  criadoEm: string;
  pago: number;
  saldo: number;
  situacaoPagamento: SituacaoConta;
}

const VALIDADE_FOTO = 6 * 3600;

/**
 * Estadias de hospedagem e creche: a vaga na sala ou baia (até a capacidade), a entrada e a
 * saída de fato, o diário que o tutor acompanha no app e os pacotes de diárias.
 */
@Injectable()
export class EstadiasService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly politicaPet: PoliticaAcessoPet,
    @Optional() private readonly armazenamento?: Armazenamento,
    @Optional() private readonly contas?: ContasService,
  ) {}

  /**
   * Uma vaga livre para a estadia inteira: a sala ou baia escolhida, ou a primeira que tenha
   * lugar. Conta as estadias que cruzam o período, contra a capacidade de cada uma.
   */
  async vagaLivre(
    banco: Banco,
    empresaId: string,
    inicio: Date,
    fim: Date,
    recursoId?: string | null,
    ignorar?: string,
  ): Promise<string> {
    const recursos = await banco.recurso.findMany({
      where: {
        empresaId,
        ativo: true,
        excluidoEm: null,
        ...(recursoId ? { id: recursoId } : {}),
      },
      orderBy: { nome: 'asc' },
    });
    const elegiveis = recursos.filter(serveParaEstadia);
    if (recursoId && elegiveis.length === 0) {
      throw Erros.dadosInvalidos(
        'recursoId',
        'Para hospedagem e creche, escolha uma baia ou quarto, ou um espaço com mais de uma vaga.',
      );
    }
    for (const r of elegiveis) {
      const ocupadas = await banco.agendamento.count({
        where: {
          recursoId: r.id,
          estadia: true,
          status: 'AGENDADO',
          dataHoraInicio: { lt: fim },
          dataHoraFim: { gt: inicio },
          ...(ignorar ? { id: { not: ignorar } } : {}),
        },
      });
      if (ocupadas < r.capacidade) return r.id;
    }
    throw Erros.conflito(
      'ESTADIA_SEM_VAGA',
      elegiveis.length === 0
        ? 'Cadastre uma baia, quarto ou sala com vagas para receber estadias.'
        : 'Não há vaga para todo o período. Escolha outras datas.',
    );
  }

  /**
   * Entrada e saída da diária no dia: na creche, pelo horário da turma do pet naquele dia da
   * semana ('FECHADA' quando a turma não funciona no dia); senão, pela janela do serviço. Sem
   * nenhuma das duas, null: o tutor escolhe a hora de chegada.
   */
  async janela(
    servico: {
      empresaId: string;
      categoria: string;
      horaEntrada?: Date | null;
      horaSaida?: Date | null;
    },
    petId: string | undefined,
    dia: string,
  ): Promise<JanelaDaDiaria | 'FECHADA' | null> {
    if (petId && servico.categoria === 'CRECHE') {
      const turma = await this.turmaDoPet(servico.empresaId, petId);
      if (turma) {
        const diaSemana = DIAS[new Date(`${dia}T12:00:00Z`).getUTCDay()];
        return janelaDaTurma(turma.horarios, diaSemana) ?? 'FECHADA';
      }
    }
    return janelaDoServico(servico);
  }

  /** A turma do pet na empresa (só uma por empresa), com os horários dela. */
  async turmaDoPet(empresaId: string, petId: string) {
    const vinculo = await this.prisma.petTurma.findFirst({
      where: {
        petId,
        recurso: { empresaId, tipo: 'TURMA', ativo: true, excluidoEm: null },
      },
      include: { recurso: { include: { horarioAtuacao: true } } },
    });
    if (!vinculo) return null;
    return {
      id: vinculo.recurso.id,
      nome: vinculo.recurso.nome,
      horarios: vinculo.recurso.horarioAtuacao.map((h) => ({
        diaSemana: h.diaSemana,
        horaInicio: h.horaInicio,
        horaFim: h.horaFim,
      })),
    };
  }

  /** Os pets da turma, por nome. */
  async petsDaTurma(usuario: UsuarioAutenticado, recursoId: string) {
    const turma = await this.turma(usuario, recursoId);
    const vinculos = await this.prisma.petTurma.findMany({
      where: { recursoId: turma.id },
      include: { pet: { select: { id: true, nome: true } } },
      orderBy: { pet: { nome: 'asc' } },
    });
    return vinculos.map((v) => ({
      petId: v.pet.id,
      nome: v.pet.nome,
      desde: v.desde.toISOString(),
    }));
  }

  /**
   * Põe o pet na turma (e o tira da outra turma da empresa, se estava numa: uma turma por
   * empresa), ou o tira de todas com recursoId vazio. Só pets que a empresa atende.
   */
  async definirTurma(
    usuario: UsuarioAutenticado,
    empresaId: string,
    petId: string,
    recursoId: string | null,
  ): Promise<{ turmaId: string | null }> {
    garantirMesmaEmpresa(usuario, empresaId);
    if (recursoId) {
      const turma = await this.turma(usuario, recursoId);
      if (turma.empresaId !== empresaId)
        throw Erros.naoEncontrado('Turma não encontrada');
    }
    const atende = await this.prisma.pet.count({
      where: {
        id: petId,
        OR: [
          { clientePet: { some: { cliente: { empresaId } } } },
          { compartilhamentoPet: { some: { empresaId, status: 'ATIVO' } } },
          { agendamento: { some: { servico: { empresaId } } } },
        ],
      },
    });
    if (atende === 0)
      throw Erros.naoEncontrado('Pet não encontrado entre os da empresa');
    await this.prisma.$transaction([
      this.prisma.petTurma.deleteMany({
        where: { petId, recurso: { empresaId, tipo: 'TURMA' } },
      }),
      ...(recursoId
        ? [this.prisma.petTurma.create({ data: { petId, recursoId } })]
        : []),
    ]);
    return { turmaId: recursoId };
  }

  private async turma(usuario: UsuarioAutenticado, recursoId: string) {
    const turma = await this.prisma.recurso.findUnique({
      where: { id: recursoId },
    });
    if (!turma || turma.excluidoEm || turma.tipo !== 'TURMA')
      throw Erros.naoEncontrado('Turma não encontrada');
    garantirMesmaEmpresa(usuario, turma.empresaId);
    return turma;
  }

  /** Vagas que sobram em cada dia, para mostrar ao tutor e à empresa antes de escolher. */
  async vagasNoPeriodo(
    empresaId: string,
    inicio: Date,
    fim: Date,
  ): Promise<number> {
    const recursos = await this.prisma.recurso.findMany({
      where: { empresaId, ativo: true, excluidoEm: null },
    });
    let livres = 0;
    for (const r of recursos.filter(serveParaEstadia)) {
      const ocupadas = await this.prisma.agendamento.count({
        where: {
          recursoId: r.id,
          estadia: true,
          status: 'AGENDADO',
          dataHoraInicio: { lt: fim },
          dataHoraFim: { gt: inicio },
        },
      });
      livres += Math.max(0, r.capacidade - ocupadas);
    }
    return livres;
  }

  /**
   * Pacote do pet para o serviço com diárias sobrando: a estadia sai por ele (preço zero) e as
   * diárias ficam reservadas; voltam se o agendamento for cancelado.
   */
  async usarPacote(
    banco: Banco,
    petId: string,
    servicoId: string,
    diarias: number,
    dia: Date,
  ): Promise<string | null> {
    const pacotes = await banco.pacoteDiarias.findMany({
      where: {
        petId,
        servicoId,
        canceladoEm: null,
        OR: [{ validoAte: null }, { validoAte: { gte: dia } }],
      },
      orderBy: { criadoEm: 'asc' },
    });
    const pacote = pacotes.find(
      (p) => p.diariasTotal - p.diariasUsadas >= diarias,
    );
    if (!pacote) return null;
    const { count } = await banco.pacoteDiarias.updateMany({
      where: { id: pacote.id, diariasUsadas: pacote.diariasUsadas },
      data: { diariasUsadas: { increment: diarias } },
    });
    return count > 0 ? pacote.id : null;
  }

  /** Cancelou a estadia paga pelo pacote: as diárias voltam para ele. */
  async devolverAoPacote(
    banco: Banco,
    agendamento: {
      pacoteId: string | null;
      dataHoraInicio: Date;
      dataHoraFim: Date;
      servico: { categoria: string; duracaoMinutos: number };
    },
    diarias: number,
  ) {
    if (!agendamento.pacoteId) return;
    await banco.pacoteDiarias.updateMany({
      where: { id: agendamento.pacoteId, diariasUsadas: { gte: diarias } },
      data: { diariasUsadas: { decrement: diarias } },
    });
  }

  /** O pet chegou: registra a entrada (check-in) no dia da estadia ou depois. */
  async entrada(usuario: UsuarioAutenticado, agendamentoId: string) {
    const a = await this.estadiaDaEmpresa(usuario, agendamentoId);
    if (a.status !== 'AGENDADO') {
      throw Erros.conflito(
        'AGENDAMENTO_INATIVO',
        'Esta estadia não está ativa.',
      );
    }
    if (a.entradaEm) {
      throw Erros.conflito(
        'ENTRADA_JA_REGISTRADA',
        'A entrada já foi registrada.',
      );
    }
    if (!podeAtender(a.dataHoraInicio, new Date())) {
      throw Erros.conflito(
        'AGENDAMENTO_NAO_OCORREU',
        'A entrada pode ser registrada a partir do dia da estadia.',
      );
    }
    await this.prisma.agendamento.update({
      where: { id: a.id },
      data: { entradaEm: new Date() },
    });
    await this.avisarTutor(
      a.petId,
      a.id,
      `${a.pet.nome} chegou`,
      `${a.servico.empresa.nomeFantasia} registrou a entrada de ${a.pet.nome}. Acompanhe o diário da estadia no app.`,
    );
  }

  /**
   * O pet foi embora: registra a saída (check-out), fecha a estadia como realizada e lança a
   * conta (as diárias pelo preço contratado; zero quando saiu pelo pacote).
   */
  async saida(usuario: UsuarioAutenticado, agendamentoId: string) {
    const a = await this.estadiaDaEmpresa(usuario, agendamentoId);
    if (a.status !== 'AGENDADO' || !a.entradaEm) {
      throw Erros.conflito(
        'SAIDA_SEM_ENTRADA',
        'Registre a entrada antes da saída.',
      );
    }
    const agora = new Date();
    const dias = Math.max(
      1,
      Math.round(
        (a.dataHoraFim.getTime() - a.dataHoraInicio.getTime()) / 86_400_000,
      ),
    );
    await this.prisma.$transaction([
      this.prisma.agendamento.update({
        where: { id: a.id },
        data: { saidaEm: agora, status: 'REALIZADO' },
      }),
      this.prisma.atendimento.create({
        data: {
          agendamentoId: a.id,
          petId: a.petId,
          registradoPorId: usuario.sub,
          profissionalId: a.profissionalId,
          dataHoraInicio: a.entradaEm,
          dataHoraFim: agora,
          procedimentosRealizados: `${a.servico.nome}: entrada em ${this.quando(a.entradaEm)} e saída em ${this.quando(agora)}${a.pacoteId ? ', pelo pacote de diárias' : ''}.`,
          status: 'FINALIZADO',
          finalizadoEm: agora,
          itemAtendimento: {
            create: [
              {
                servicoId: a.servicoId,
                quantidade: 1,
                valorUnitario: a.precoContratado,
                observacao: `${dias} ${dias === 1 ? 'diária' : 'diárias'}`,
              },
            ],
          },
        },
      }),
    ]);
    await this.avisarTutor(
      a.petId,
      a.id,
      `${a.pet.nome} saiu`,
      `${a.servico.empresa.nomeFantasia} registrou a saída de ${a.pet.nome}.`,
    );
  }

  /** Diário da estadia: a empresa e os responsáveis pelo pet veem. */
  async diario(
    usuario: UsuarioAutenticado,
    agendamentoId: string,
  ): Promise<RegistroDoDiario[]> {
    await this.garantirLeitura(usuario, agendamentoId);
    const registros = await this.prisma.registroEstadia.findMany({
      where: { agendamentoId },
      include: {
        autor: {
          select: {
            funcionarioEnterprise: { select: { nome: true } },
            empresaEnterprise: { select: { nomeFantasia: true } },
          },
        },
      },
      orderBy: { criadoEm: 'desc' },
    });
    return registros.map((r) => ({
      id: r.id,
      texto: r.texto,
      fotoUrl:
        r.fotoUrl && this.armazenamento
          ? this.armazenamento.urlLeitura(r.fotoUrl, new Date(), VALIDADE_FOTO)
          : undefined,
      autor:
        r.autor.funcionarioEnterprise?.nome ??
        r.autor.empresaEnterprise?.nomeFantasia ??
        'Equipe',
      criadoEm: r.criadoEm.toISOString(),
    }));
  }

  /** A equipe conta como o pet está (texto e, se quiser, uma foto); o tutor recebe o aviso. */
  async registrarNoDiario(
    usuario: UsuarioAutenticado,
    agendamentoId: string,
    dados: {
      texto: string;
      foto?: { nomeArquivo: string; tamanhoBytes: number };
    },
  ): Promise<{ id: string; urlEnvioFoto?: string }> {
    const a = await this.estadiaDaEmpresa(usuario, agendamentoId);
    const texto = dados.texto.trim();
    if (texto.length < 2)
      throw Erros.dadosInvalidos('texto', 'Escreva como o pet está.');
    let chave: string | null = null;
    if (dados.foto) {
      const problema = problemaNaFoto(
        dados.foto.nomeArquivo,
        dados.foto.tamanhoBytes,
      );
      if (problema) throw Erros.dadosInvalidos('foto', problema);
      if (!this.armazenamento)
        throw Erros.dadosInvalidos('foto', 'Envio de arquivos indisponível.');
      const extensao = dados.foto.nomeArquivo.split('.').pop()!.toLowerCase();
      chave = `estadias/${a.id}/${randomUUID()}.${extensao}`;
    }
    const criado = await this.prisma.registroEstadia.create({
      data: {
        agendamentoId: a.id,
        texto,
        fotoUrl: chave,
        autorId: usuario.sub,
      },
    });
    await this.avisarTutor(
      a.petId,
      a.id,
      `Diário de ${a.pet.nome}`,
      texto.length > 120 ? `${texto.slice(0, 117)}…` : texto,
    );
    return {
      id: criado.id,
      ...(chave && this.armazenamento
        ? { urlEnvioFoto: this.armazenamento.urlEnvio(chave) }
        : {}),
    };
  }

  /** A empresa vende um pacote de diárias para um pet (creche ou hospedagem). */
  async criarPacote(
    usuario: UsuarioAutenticado,
    dados: {
      petId: string;
      servicoId: string;
      diarias: number;
      valor: number;
      validoAte?: string;
    },
  ): Promise<Pacote> {
    const empresaId = usuario.empresaId;
    if (!empresaId) throw Erros.semPermissao();
    const servico = await this.prisma.servico.findUnique({
      where: { id: dados.servicoId },
    });
    if (!servico || servico.empresaId !== empresaId || servico.excluidoEm) {
      throw Erros.dadosInvalidos(
        'servicoId',
        'Escolha um serviço da sua empresa.',
      );
    }
    if (servico.cobranca !== 'POR_DIARIA') {
      throw Erros.dadosInvalidos(
        'servicoId',
        'Pacote é só para serviço cobrado por diária.',
      );
    }
    if ((await this.politicaPet.nivel(usuario, dados.petId)) !== 'EMPRESA') {
      throw Erros.semPermissao(
        'O pet precisa ser de um cliente ou estar compartilhado com a empresa.',
      );
    }
    if (!(
      Number.isInteger(dados.diarias) &&
      dados.diarias >= 1 &&
      dados.diarias <= 365
    )) {
      throw Erros.dadosInvalidos('diarias', 'Escolha de 1 a 365 diárias.');
    }
    if (!(dados.valor >= 0))
      throw Erros.dadosInvalidos('valor', 'Informe o valor do pacote.');
    const criado = await this.prisma.pacoteDiarias.create({
      data: {
        empresaId,
        servicoId: servico.id,
        petId: dados.petId,
        diariasTotal: dados.diarias,
        valor: dados.valor,
        validoAte: dados.validoAte
          ? new Date(`${dados.validoAte}T00:00:00Z`)
          : null,
      },
      include: incluirPacote,
    });
    return this.pacote(criado);
  }

  /** Empresa: os pacotes dela (de um pet, se quiser). Tutor: os dos pets dele. */
  async listarPacotes(
    usuario: UsuarioAutenticado,
    filtro: { petId?: string } = {},
  ): Promise<Pacote[]> {
    let where: object;
    if (usuario.tipo === 'TUTOR') {
      const meus = await this.prisma.responsavelPet.findMany({
        where: { tutorId: usuario.sub, ativo: true },
        select: { petId: true },
      });
      const pets = meus.map((m) => m.petId);
      where = {
        petId: filtro.petId
          ? pets.includes(filtro.petId)
            ? filtro.petId
            : '__nenhum__'
          : { in: pets },
      };
    } else if (usuario.empresaId) {
      where = {
        empresaId: usuario.empresaId,
        ...(filtro.petId ? { petId: filtro.petId } : {}),
      };
    } else {
      throw Erros.semPermissao();
    }
    const pacotes = await this.prisma.pacoteDiarias.findMany({
      where,
      include: incluirPacote,
      orderBy: { criadoEm: 'desc' },
      take: 200,
    });
    return Promise.all(pacotes.map((p) => this.pacote(p)));
  }

  /** Cancela um pacote que ainda não foi usado nem pago. */
  async cancelarPacote(
    usuario: UsuarioAutenticado,
    pacoteId: string,
  ): Promise<Pacote> {
    const p = await this.prisma.pacoteDiarias.findUnique({
      where: { id: pacoteId },
    });
    if (!p) throw Erros.naoEncontrado('Pacote não encontrado');
    garantirMesmaEmpresa(usuario, p.empresaId);
    if (p.canceladoEm)
      throw Erros.conflito('PACOTE_CANCELADO', 'O pacote já foi cancelado.');
    const pago = await this.prisma.pagamento.count({
      where: { pacoteId, status: 'ACEITO' },
    });
    if (p.diariasUsadas > 0 || pago > 0) {
      throw Erros.conflito(
        'PACOTE_EM_USO',
        'O pacote já foi usado ou pago. Cancele as estadias e estorne o pagamento antes.',
      );
    }
    const cancelado = await this.prisma.pacoteDiarias.update({
      where: { id: pacoteId },
      data: { canceladoEm: new Date() },
      include: incluirPacote,
    });
    return this.pacote(cancelado);
  }

  private async pacote(p: PacoteDoBanco): Promise<Pacote> {
    const resumo = this.contas
      ? await this.contas.saldo({ pacoteId: p.id })
      : { pago: 0, saldo: p.valor.toNumber(), situacao: 'A_PAGAR' as const };
    return {
      id: p.id,
      petId: p.petId,
      pet: p.pet.nome,
      servicoId: p.servicoId,
      servico: p.servico.nome,
      empresaId: p.empresaId,
      empresa: p.empresa.nomeFantasia,
      diariasTotal: p.diariasTotal,
      diariasUsadas: p.diariasUsadas,
      diariasRestantes: p.diariasTotal - p.diariasUsadas,
      valor: p.valor.toNumber(),
      validoAte: p.validoAte?.toISOString().slice(0, 10),
      cancelado: !!p.canceladoEm,
      criadoEm: p.criadoEm.toISOString(),
      pago: resumo.pago,
      saldo: resumo.saldo,
      situacaoPagamento: resumo.situacao,
    };
  }

  private async estadiaDaEmpresa(
    usuario: UsuarioAutenticado,
    agendamentoId: string,
  ) {
    const a = await this.prisma.agendamento.findUnique({
      where: { id: agendamentoId },
      include: {
        pet: { select: { nome: true } },
        servico: { include: { empresa: { select: { nomeFantasia: true } } } },
      },
    });
    if (!a) throw Erros.naoEncontrado('Agendamento não encontrado');
    garantirMesmaEmpresa(usuario, a.servico.empresaId);
    if (!a.estadia) {
      throw Erros.conflito(
        'NAO_E_ESTADIA',
        'Este agendamento não é uma estadia.',
      );
    }
    return a;
  }

  private async garantirLeitura(
    usuario: UsuarioAutenticado,
    agendamentoId: string,
  ) {
    const a = await this.prisma.agendamento.findUnique({
      where: { id: agendamentoId },
      select: { petId: true, servico: { select: { empresaId: true } } },
    });
    if (!a) throw Erros.naoEncontrado('Agendamento não encontrado');
    if (usuario.tipo === 'TUTOR') {
      const nivel = await this.politicaPet.nivel(usuario, a.petId);
      if (nivel !== 'RESPONSAVEL_PRINCIPAL' && nivel !== 'RESPONSAVEL')
        throw Erros.semPermissao();
      return;
    }
    garantirMesmaEmpresa(usuario, a.servico.empresaId);
  }

  private async avisarTutor(
    petId: string,
    agendamentoId: string,
    titulo: string,
    mensagem: string,
  ) {
    const responsaveis = await this.prisma.responsavelPet.findMany({
      where: { petId, ativo: true },
      select: { tutorId: true },
    });
    if (responsaveis.length === 0) return;
    await this.prisma.notificacao.createMany({
      data: responsaveis.map((r) => ({
        destinatarioId: r.tutorId,
        titulo,
        mensagem,
        canal: 'PUSH' as const,
        dataProgramada: new Date(),
        status: 'AGENDADA' as const,
        tentativas: 0,
        origemTipo: 'AGENDAMENTO',
        origemId: agendamentoId,
      })),
    });
  }

  private quando(d: Date): string {
    return d.toLocaleString('pt-BR', {
      timeZone: 'America/Sao_Paulo',
      dateStyle: 'short',
      timeStyle: 'short',
    });
  }
}

const incluirPacote = {
  pet: { select: { nome: true } },
  servico: { select: { nome: true } },
  empresa: { select: { nomeFantasia: true } },
} as const;

type PacoteDoBanco = {
  id: string;
  petId: string;
  servicoId: string;
  empresaId: string;
  diariasTotal: number;
  diariasUsadas: number;
  valor: { toNumber(): number };
  validoAte: Date | null;
  canceladoEm: Date | null;
  criadoEm: Date;
  pet: { nome: string };
  servico: { nome: string };
  empresa: { nomeFantasia: string };
};
