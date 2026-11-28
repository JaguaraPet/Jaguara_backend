import { Injectable, Optional } from '@nestjs/common';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import { garantirMesmaEmpresa } from '../../../compartilhado/auth/escopo-empresa';
import { Erros } from '../../../compartilhado/erros/erro-negocio';
import { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import { PublicadorWebhook } from '../../../compartilhado/webhooks/publicador-webhook';
import { PoliticaAcessoPet } from '../../pet/aplicacao/politica-acesso-pet';
import {
  diaDaSemana,
  horariosDisponiveis,
  inicioDoDiaBrasilia,
  Janela,
  Ocupacao,
} from '../dominio/disponibilidade';
import { DIAS, duracao, MINUTOS_DIA, viraODia } from '../dominio/horarios';
import {
  diaEmBrasilia,
  diariasValidas,
  fimDaEstadia,
  MAXIMO_DIARIAS,
  ondePetConflita,
  periodoDaDiaria,
  precoDaEstadia,
} from '../dominio/estadia';
import { EstadiasService } from './estadias.service';

/** Na estadia, o horário é só o da chegada: a janela de entrada tem meia hora. */
const CHEGADA_MINUTOS = 30;

export type StatusSolicitacao =
  'PENDENTE' | 'ACEITA' | 'RECUSADA' | 'CANCELADA' | 'CONCLUIDA' | 'ENCERRADA';

export interface Solicitacao {
  id: string;
  servicoId: string;
  petId: string;
  tutorId: string;
  dataHoraDesejada: string;
  status: StatusSolicitacao;
  motivoRecusa?: string;
  /** Nomes para a lista da empresa (UC-41) e do tutor, sem nova consulta por item. */
  servico?: string;
  pet?: string;
  tutor?: string;
  observacoes?: string;
  /** Estadia: quantas diárias o tutor pediu. */
  diarias?: number;
  /**
   * Serviços pedidos junto. No atendimento, em seguida, na mesma visita; na estadia, durante
   * ela, no horário que a empresa escolher ao aceitar (o banho do hóspede, por exemplo).
   */
  adicionais?: {
    servicoId: string;
    nome: string;
    duracaoMinutos: number;
    preco?: number;
  }[];
  /** Preço do serviço (diárias inteiras na estadia) mais os adicionais, pela tabela de hoje. */
  valorEstimado?: number;
}

const minutosDoDia = (d: Date) => d.getUTCHours() * 60 + d.getUTCMinutes();

/** Horários disponíveis (RN40) e solicitação de agendamento pelo tutor (UC-40, RN38). */
/** Filtros da agenda da empresa (UC-24): profissional, sala e pet escolhidos. */
export interface FiltroHorarios {
  profissionalId?: string;
  recursoId?: string;
  petId?: string;
  /** Recursos que precisam estar livres ao mesmo tempo (exigidos pelos serviços). */
  extras?: string[];
}

@Injectable()
export class SolicitacoesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly politicaPet: PoliticaAcessoPet,
    private readonly webhooks: PublicadorWebhook,
    @Optional() private readonly estadias?: EstadiasService,
  ) {}

  /**
   * Horários livres do serviço no dia. Estadia (serviço por diária): os horários de chegada do
   * dia, só se houver vaga numa sala ou baia para todas as diárias pedidas.
   */
  async horariosDisponiveis(
    servicoId: string,
    data: string,
    filtro: FiltroHorarios & { diarias?: number; adicionais?: string[] } = {},
  ): Promise<string[]> {
    const servico = await this.prisma.servico.findUnique({
      where: { id: servicoId },
    });
    if (!servico || !servico.ativo)
      throw Erros.naoEncontrado('Serviço não encontrado');
    const estadia = servico.cobranca === 'POR_DIARIA';
    // Diária com entrada e saída (check-in e check-out): um só "horário", a entrada do dia,
    // se houver vaga para todas as diárias. A turma do pet manda na creche.
    if (estadia && this.estadias) {
      const janela = await this.estadias.janela(servico, filtro.petId, data);
      if (janela === 'FECHADA') return [];
      if (janela) {
        const { inicio, fim } = periodoDaDiaria(
          data,
          filtro.diarias ?? 1,
          janela,
        );
        if (inicio.getTime() <= Date.now()) return [];
        const vagas = await this.estadias.vagasNoPeriodo(
          servico.empresaId,
          inicio,
          fim,
        );
        return vagas > 0 ? [inicio.toISOString()] : [];
      }
    }
    const visita = estadia
      ? null
      : await this.visita(servico.empresaId, servicoId, filtro.adicionais);
    const livres = await this.calcular(
      servico.empresaId,
      estadia ? CHEGADA_MINUTOS : visita!.duracaoMinutos,
      data,
      estadia ? { petId: filtro.petId } : { ...filtro, extras: visita!.extras },
    );
    if (!estadia || livres.length === 0 || !this.estadias)
      return livres.map((d) => d.toISOString());
    const diarias = filtro.diarias ?? 1;
    const comVaga: Date[] = [];
    for (const d of livres) {
      const vagas = await this.estadias.vagasNoPeriodo(
        servico.empresaId,
        d,
        fimDaEstadia(servico, d, diarias),
      );
      if (vagas > 0) comVaga.push(d);
    }
    return comVaga.map((d) => d.toISOString());
  }

  /** CT-40-01: cria a solicitação pendente com a primeira entrada do histórico. */
  async solicitar(
    usuario: UsuarioAutenticado,
    dados: {
      servicoId: string;
      petId: string;
      dataHoraDesejada: string;
      observacoes?: string;
      diarias?: number;
      adicionais?: string[];
    },
  ): Promise<Solicitacao> {
    const servico = await this.prisma.servico.findUnique({
      where: { id: dados.servicoId },
    });
    if (!servico || !servico.ativo)
      throw Erros.naoEncontrado('Serviço não encontrado');
    const nivel = await this.politicaPet.nivel(usuario, dados.petId);
    if (nivel !== 'RESPONSAVEL_PRINCIPAL' && nivel !== 'RESPONSAVEL') {
      throw Erros.semPermissao('Escolha um dos seus pets.');
    }

    const estadia = servico.cobranca === 'POR_DIARIA';
    const diarias = estadia ? (dados.diarias ?? 1) : null;
    if (diarias !== null && !diariasValidas(diarias)) {
      throw Erros.dadosInvalidos(
        'diarias',
        `Escolha de 1 a ${MAXIMO_DIARIAS} diárias.`,
      );
    }
    const visita = estadia
      ? null
      : await this.visita(servico.empresaId, servico.id, dados.adicionais);
    // Na estadia, os adicionais (banho, tosa, consulta) acontecem durante ela; a empresa marca o
    // horário ao aceitar. Aqui só se confere se são serviços desta empresa.
    const durante =
      estadia && (dados.adicionais ?? []).length > 0
        ? (await this.visita(servico.empresaId, servico.id, dados.adicionais))
            .adicionais
        : [];
    // Diária com entrada e saída: vale o dia escolhido; a hora é a da entrada (da turma do pet,
    // na creche, ou do serviço).
    const janela =
      estadia && this.estadias
        ? await this.estadias.janela(
            servico,
            dados.petId,
            diaEmBrasilia(new Date(dados.dataHoraDesejada)),
          )
        : null;
    if (janela === 'FECHADA') {
      throw Erros.dadosInvalidos(
        'dataHoraDesejada',
        'A turma do pet não funciona neste dia. Escolha outro dia.',
      );
    }
    const periodo =
      janela && diarias !== null
        ? periodoDaDiaria(
            diaEmBrasilia(new Date(dados.dataHoraDesejada)),
            diarias,
            janela,
          )
        : null;
    const inicio = periodo?.inicio ?? new Date(dados.dataHoraDesejada);
    if (periodo && inicio.getTime() <= Date.now()) {
      throw Erros.dadosInvalidos(
        'dataHoraDesejada',
        'Escolha um dia a partir de amanhã (a entrada de hoje já passou).',
      );
    }
    const fim =
      periodo?.fim ??
      (diarias !== null
        ? fimDaEstadia(servico, inicio, diarias)
        : new Date(inicio.getTime() + visita!.duracaoMinutos * 60_000));
    // CT-40-02: confere de novo, porque o horário pode ter sido ocupado enquanto o tutor escolhia.
    const data = new Date(inicio.getTime() - 3 * 3_600_000)
      .toISOString()
      .slice(0, 10);
    const livres = await this.calcular(
      servico.empresaId,
      estadia ? CHEGADA_MINUTOS : visita!.duracaoMinutos,
      data,
      estadia ? {} : { extras: visita!.extras },
    );
    const semVaga =
      estadia && this.estadias
        ? (await this.estadias.vagasNoPeriodo(
            servico.empresaId,
            inicio,
            fim,
          )) === 0
        : false;
    if (semVaga) {
      throw Erros.conflito(
        'ESTADIA_SEM_VAGA',
        'Não há vaga para todas as diárias. Escolha outras datas.',
      );
    }
    if (!periodo && !livres.some((d) => d.getTime() === inicio.getTime())) {
      throw Erros.conflito(
        'RN14_HORARIO_INDISPONIVEL',
        'Este horário não está mais disponível. Escolha outro.',
      );
    }
    const conflitoPet = await this.prisma.agendamento.count({
      where: {
        petId: dados.petId,
        status: 'AGENDADO',
        dataHoraInicio: { lt: fim },
        dataHoraFim: { gt: inicio },
        ...ondePetConflita(estadia, servico.empresaId),
      },
    });
    if (conflitoPet > 0) {
      throw Erros.conflito(
        'RN14_CONFLITO_PET',
        'Seu pet já tem um agendamento neste horário.',
      );
    }

    const agora = new Date();
    const criada = await this.prisma.solicitacaoServico.create({
      data: {
        servicoId: servico.id,
        petId: dados.petId,
        tutorId: usuario.sub,
        dataSolicitacao: agora,
        dataHoraDesejada: inicio,
        status: 'PENDENTE',
        observacoes: dados.observacoes?.trim() || null,
        diarias,
        adicionais: {
          create: (visita?.adicionais ?? durante).map((a, i) => ({
            ordem: i + 1,
            servicoId: a.id,
          })),
        },
        historicoSolicitacao: {
          create: {
            dataHora: agora,
            statusNovo: 'PENDENTE',
            descricao: 'Solicitação enviada pelo tutor',
            autorId: usuario.sub,
          },
        },
      },
      include: {
        servico: { select: { preco: true, cobranca: true } },
        adicionais: {
          orderBy: { ordem: 'asc' },
          include: {
            servico: {
              select: { nome: true, duracaoMinutos: true, preco: true },
            },
          },
        },
      },
    });
    await this.webhooks.publicar('solicitacao.criada', {
      solicitacaoId: criada.id,
      servicoId: servico.id,
      empresaId: servico.empresaId,
      dataHoraDesejada: inicio.toISOString(),
      status: 'PENDENTE',
    });
    return this.resposta(criada);
  }

  /** UC-42 (tutor) e UC-41 (empresa): solicitações do usuário logado. */
  async listar(
    usuario: UsuarioAutenticado,
    status?: StatusSolicitacao,
  ): Promise<Solicitacao[]> {
    const where =
      usuario.tipo === 'TUTOR'
        ? { tutorId: usuario.sub }
        : usuario.empresaId
          ? { servico: { empresaId: usuario.empresaId } }
          : null;
    if (!where) throw Erros.semPermissao();
    const solicitacoes = await this.prisma.solicitacaoServico.findMany({
      where: { ...where, ...(status ? { status } : {}) },
      orderBy: { dataHoraDesejada: 'asc' },
      include: {
        servico: { select: { nome: true, preco: true, cobranca: true } },
        pet: { select: { nome: true } },
        tutor: { select: { nome: true } },
        adicionais: {
          orderBy: { ordem: 'asc' },
          include: {
            servico: {
              select: { nome: true, duracaoMinutos: true, preco: true },
            },
          },
        },
      },
    });
    return solicitacoes.map((s) => ({
      ...this.resposta(s),
      servico: s.servico.nome,
      pet: s.pet.nome,
      tutor: s.tutor.nome,
      observacoes: s.observacoes ?? undefined,
    }));
  }

  /**
   * UC-41, CT-41-02: a recusa exige o motivo, que vai para o tutor e para o histórico (RN38).
   * O aviso por e-mail fica com quem chama (AgendamentosService.avisarResposta).
   */
  async recusar(
    usuario: UsuarioAutenticado,
    solicitacaoId: string,
    motivo: string,
  ): Promise<void> {
    const texto = motivo.trim();
    if (texto.length < 3) {
      throw Erros.dadosInvalidos(
        'motivo',
        'Explique ao tutor o motivo da recusa.',
      );
    }
    const solicitacao = await this.prisma.solicitacaoServico.findUnique({
      where: { id: solicitacaoId },
      include: { servico: { select: { empresaId: true } } },
    });
    if (!solicitacao) throw Erros.naoEncontrado('Solicitação não encontrada');
    garantirMesmaEmpresa(usuario, solicitacao.servico.empresaId);
    const agora = new Date();
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.solicitacaoServico.updateMany({
        where: { id: solicitacaoId, status: 'PENDENTE' },
        data: { status: 'RECUSADA', motivoRecusa: texto },
      });
      if (count === 0) {
        throw Erros.conflito(
          'SOLICITACAO_RESPONDIDA',
          'Esta solicitação já foi respondida.',
        );
      }
      await tx.historicoSolicitacao.create({
        data: {
          solicitacaoId,
          dataHora: agora,
          statusAnterior: 'PENDENTE',
          statusNovo: 'RECUSADA',
          descricao: texto,
          autorId: usuario.sub,
        },
      });
    });
    await this.webhooks.publicar('solicitacao.status_alterado', {
      solicitacaoId,
      empresaId: solicitacao.servico.empresaId,
      status: 'RECUSADA',
    });
  }

  /** Janelas de atuação do dia e agendamentos ativos de cada profissional ou recurso. */
  private async calcular(
    empresaId: string,
    duracaoMinutos: number,
    data: string,
    filtro: FiltroHorarios = {},
  ) {
    const indice = diaDaSemana(data);
    const dia = DIAS[indice];
    const diaAnterior = DIAS[(indice + 6) % 7];
    // Os do dia e os do dia anterior, porque um plantão de ontem continua na madrugada de hoje.
    const horarios = await this.prisma.horarioAtuacao.findMany({
      where: {
        diaSemana: { in: [dia, diaAnterior] },
        OR: [
          { funcionario: { empresaId, ativo: true } },
          { recurso: { empresaId, ativo: true } },
        ],
      },
    });
    const janelas: Janela[] = horarios.flatMap((h) => {
      const inicio = minutosDoDia(h.horaInicio);
      const fim = minutosDoDia(h.horaFim);
      const donoId = (h.funcionarioId ?? h.recursoId)!;
      if (h.diaSemana === dia) {
        return [
          { donoId, inicioMin: inicio, fimMin: inicio + duracao(inicio, fim) },
        ];
      }
      return viraODia(inicio, fim)
        ? [{ donoId, inicioMin: inicio - MINUTOS_DIA, fimMin: fim }]
        : [];
    });
    const inicioDia = inicioDoDiaBrasilia(data);
    // Até o fim do último serviço que pode começar no dia (um plantão atravessa a meia-noite).
    const fimDia = new Date(
      inicioDia.getTime() + 86_400_000 + duracaoMinutos * 60_000,
    );
    const agendamentos = await this.prisma.agendamento.findMany({
      where: {
        status: 'AGENDADO',
        // Estadias ocupam vagas (conferidas à parte), não a agenda da equipe.
        estadia: false,
        dataHoraInicio: { lt: fimDia },
        dataHoraFim: { gt: inicioDia },
        OR: [{ profissional: { empresaId } }, { recurso: { empresaId } }],
      },
      select: {
        profissionalId: true,
        recursoId: true,
        dataHoraInicio: true,
        dataHoraFim: true,
      },
    });
    const ocupacoes: Ocupacao[] = agendamentos.flatMap((a) =>
      [a.profissionalId, a.recursoId]
        .filter((id): id is string => !!id)
        .map((donoId) => ({
          donoId,
          inicio: a.dataHoraInicio,
          fim: a.dataHoraFim,
        })),
    );
    // Recursos extras ocupados por outros atendimentos (aparelho, segunda sala).
    const extrasOcupados = await this.prisma.agendamentoRecurso.findMany({
      where: {
        recurso: { empresaId },
        dataHoraInicio: { lt: fimDia },
        dataHoraFim: { gt: inicioDia },
      },
      select: { recursoId: true, dataHoraInicio: true, dataHoraFim: true },
    });
    for (const e of extrasOcupados) {
      ocupacoes.push({
        donoId: e.recursoId,
        inicio: e.dataHoraInicio,
        fim: e.dataHoraFim,
      });
    }
    const agora = new Date();
    const geral = horariosDisponiveis({
      data,
      duracaoMinutos,
      janelas,
      ocupacoes,
      agora,
    });
    // A empresa escolheu profissional e/ou sala: o horário precisa estar livre para cada um.
    // Quem não tem expediente cadastrado no dia vale pelo horário geral, menos os agendamentos dele.
    let livres = geral;
    for (const donoId of [
      filtro.profissionalId,
      filtro.recursoId,
      ...(filtro.extras ?? []),
    ]) {
      if (!donoId) continue;
      const doDono = janelas.filter((j) => j.donoId === donoId);
      const dele =
        doDono.length > 0
          ? horariosDisponiveis({
              data,
              duracaoMinutos,
              janelas: doDono,
              ocupacoes,
              agora,
            })
          : geral.filter((d) => {
              const fim = d.getTime() + duracaoMinutos * 60_000;
              return !ocupacoes.some(
                (o) =>
                  o.donoId === donoId &&
                  o.inicio.getTime() < fim &&
                  d.getTime() < o.fim.getTime(),
              );
            });
      const permitidos = new Set(dele.map((d) => d.getTime()));
      // O geral junta todos os donos, então os horários de um dono já estão nele.
      livres = livres.filter((d) => permitidos.has(d.getTime()));
    }
    if (filtro.petId) {
      // O pet não pode estar em dois atendimentos ao mesmo tempo (a estadia dele nesta empresa
      // não conta: dá para marcar o banho durante a diária).
      const doPet = await this.prisma.agendamento.findMany({
        where: {
          petId: filtro.petId,
          status: 'AGENDADO',
          dataHoraInicio: { lt: fimDia },
          dataHoraFim: { gt: inicioDia },
          ...ondePetConflita(false, empresaId),
        },
        select: { dataHoraInicio: true, dataHoraFim: true },
      });
      livres = livres.filter((d) => {
        const fim = d.getTime() + duracaoMinutos * 60_000;
        return !doPet.some(
          (a) =>
            a.dataHoraInicio.getTime() < fim &&
            d.getTime() < a.dataHoraFim.getTime(),
        );
      });
    }
    return livres.sort((a, b) => a.getTime() - b.getTime());
  }

  private resposta(s: {
    id: string;
    servicoId: string;
    petId: string;
    tutorId: string;
    dataHoraDesejada: Date;
    status: StatusSolicitacao;
    motivoRecusa: string | null;
    diarias?: number | null;
    servico?: {
      preco: { toNumber(): number };
      cobranca: string;
    };
    adicionais?: {
      servicoId: string;
      servico: {
        nome: string;
        duracaoMinutos: number;
        preco?: { toNumber(): number };
      };
    }[];
  }): Solicitacao {
    const principal = s.servico
      ? s.servico.cobranca === 'POR_DIARIA'
        ? precoDaEstadia(s.servico.preco.toNumber(), s.diarias ?? 1)
        : s.servico.preco.toNumber()
      : undefined;
    const centavos =
      principal === undefined
        ? undefined
        : Math.round(principal * 100) +
          (s.adicionais ?? []).reduce(
            (t, a) => t + Math.round((a.servico.preco?.toNumber() ?? 0) * 100),
            0,
          );
    return {
      ...(centavos === undefined ? {} : { valorEstimado: centavos / 100 }),
      id: s.id,
      servicoId: s.servicoId,
      petId: s.petId,
      tutorId: s.tutorId,
      dataHoraDesejada: s.dataHoraDesejada.toISOString(),
      status: s.status,
      motivoRecusa: s.motivoRecusa ?? undefined,
      diarias: s.diarias ?? undefined,
      adicionais: s.adicionais?.length
        ? s.adicionais.map((a) => ({
            servicoId: a.servicoId,
            nome: a.servico.nome,
            duracaoMinutos: a.servico.duracaoMinutos,
            ...(a.servico.preco ? { preco: a.servico.preco.toNumber() } : {}),
          }))
        : undefined,
    };
  }

  /**
   * A visita pedida: o serviço principal e os adicionais da mesma empresa, a duração somada e
   * os recursos que todos exigem ao mesmo tempo.
   */
  private async visita(
    empresaId: string,
    servicoId: string,
    adicionais?: string[],
  ) {
    const ids = [servicoId, ...(adicionais ?? [])];
    const servicos = await this.prisma.servico.findMany({
      where: { id: { in: ids } },
      include: { recursosExigidos: { select: { recursoId: true } } },
    });
    const porId = new Map(servicos.map((x) => [x.id, x]));
    const lista = ids.map((id) => porId.get(id));
    if (
      lista.some(
        (x) =>
          !x ||
          !x.ativo ||
          x.empresaId !== empresaId ||
          (x.id !== servicoId && x.cobranca === 'POR_DIARIA'),
      )
    ) {
      throw Erros.dadosInvalidos(
        'adicionais',
        'Escolha serviços desta empresa, sem hospedagem ou creche.',
      );
    }
    const validos = lista as NonNullable<(typeof lista)[number]>[];
    return {
      duracaoMinutos: validos.reduce((total, x) => total + x.duracaoMinutos, 0),
      extras: [
        ...new Set(
          validos.flatMap((x) => x.recursosExigidos.map((r) => r.recursoId)),
        ),
      ],
      adicionais: validos.slice(1),
    };
  }
}
