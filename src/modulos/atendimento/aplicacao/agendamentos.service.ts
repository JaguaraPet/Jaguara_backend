import { podeVerValores } from '../../../compartilhado/auth/preco';
import { Injectable, Optional } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { garantirMesmaEmpresa } from '../../../compartilhado/auth/escopo-empresa';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import { Erros } from '../../../compartilhado/erros/erro-negocio';
import { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import { PublicadorWebhook } from '../../../compartilhado/webhooks/publicador-webhook';
import { FilaEmailService } from '../../notificacao/aplicacao/fila-email.service';
import { PoliticaAcessoPet } from '../../pet/aplicacao/politica-acesso-pet';
import { inicioDoDiaBrasilia } from '../dominio/disponibilidade';
import { ContasService } from '../../financeiro/aplicacao/contas.service';
import type { ResumoConta } from '../../financeiro/dominio/conta';
import {
  diaEmBrasilia,
  diariasDaEstadia,
  diariasValidas,
  fimDaEstadia,
  ondePetConflita,
  periodoDaDiaria,
  MAXIMO_DIARIAS,
  precoDaEstadia,
} from '../dominio/estadia';
import { coberturaDoPlano } from './cobertura-plano';
import { EstadiasService } from './estadias.service';
import { LembretesAgendamentoService } from './lembretes-agendamento.service';
import { SolicitacoesService } from './solicitacoes.service';

export type StatusAgendamento =
  'AGENDADO' | 'CANCELADO' | 'REALIZADO' | 'NAO_COMPARECEU';

export interface Agendamento {
  id: string;
  servicoId: string;
  petId: string;
  dataHoraInicio: string;
  dataHoraFim: string;
  profissionalId?: string;
  recursoId?: string;
  precoContratado: number;
  status: StatusAgendamento;
  /** Quando um responsável confirmou a presença pelo lembrete. */
  confirmadoEm?: string;
  remarcadoDe?: string;
  /** Hospedagem ou creche: ocupa uma vaga e tem entrada e saída de fato. */
  estadia: boolean;
  diarias?: number;
  entradaEm?: string;
  saidaEm?: string;
  /** Saiu por um pacote de diárias (preço zero). */
  pacoteId?: string;
  /** Marcado junto com outros serviços, um depois do outro, na mesma ida do pet. */
  visitaId?: string;
  /** Coberto pelo plano mensal do cliente (preço zero). */
  assinaturaClienteId?: string;
  /** Profissionais e recursos a mais, ocupados no mesmo intervalo. */
  profissionaisExtras?: string[];
  recursosExtras?: string[];
}

interface Intervalo {
  inicio: Date;
  fim: Date;
  petId: string;
  profissionalId?: string | null;
  recursoId?: string | null;
  /** Recursos que o serviço ocupa ao mesmo tempo (ServicoRecurso e os escolhidos a mais). */
  extras?: string[];
  /** Profissionais a mais, no mesmo intervalo. */
  profissionaisExtras?: string[];
  /** Estadia e empresa do novo: atendimento na mesma empresa durante a estadia não conflita. */
  estadia?: boolean;
  empresaId?: string;
  ignorar?: string;
}

/** Um serviço da visita, com quem faz (e quem e o que mais entra junto). */
interface ItemDaVisita {
  servicoId: string;
  profissionalId?: string;
  recursoId?: string;
  recursosExtras?: string[];
  profissionaisExtras?: string[];
}

/** Agendamento direto pela empresa (UC-39) e agenda semanal (UC-24). */
@Injectable()
export class AgendamentosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly politicaPet: PoliticaAcessoPet,
    private readonly solicitacoes: SolicitacoesService,
    private readonly fila: FilaEmailService,
    private readonly webhooks: PublicadorWebhook,
    private readonly lembretes: LembretesAgendamentoService,
    @Optional() private readonly estadias?: EstadiasService,
    @Optional() private readonly contas?: ContasService,
  ) {}

  /**
   * Fim, preço, vaga e pacote de um agendamento novo. Serviço por diária vira estadia: o fim vem
   * das diárias, a sala ou baia é a escolhida (ou a primeira com vaga) e um pacote do pet com
   * diárias sobrando paga tudo. Os outros duram o tempo do serviço, pelo preço atual (RN27).
   */
  private async montar(
    servico: {
      id: string;
      empresaId: string;
      categoria: string;
      cobranca: string;
      duracaoMinutos: number;
      preco: { toNumber(): number };
      horaEntrada?: Date | null;
      horaSaida?: Date | null;
    },
    petId: string,
    inicio: Date,
    diarias: number | null | undefined,
    recursoId: string | null | undefined,
  ) {
    if (servico.cobranca !== 'POR_DIARIA') {
      const assinaturaClienteId = await coberturaDoPlano(
        this.prisma,
        petId,
        servico.id,
        inicio,
      );
      return {
        fim: new Date(inicio.getTime() + servico.duracaoMinutos * 60_000),
        preco: assinaturaClienteId ? 0 : servico.preco.toNumber(),
        estadia: false,
        recursoId: recursoId ?? null,
        pacoteId: null as string | null,
        assinaturaClienteId,
      };
    }
    const dias = diarias ?? 1;
    if (!diariasValidas(dias)) {
      throw Erros.dadosInvalidos(
        'diarias',
        `Escolha de 1 a ${MAXIMO_DIARIAS} diárias.`,
      );
    }
    // Entrada e saída pela janela (turma do pet na creche, ou a do serviço), quando houver.
    const janela = this.estadias
      ? await this.estadias.janela(servico, petId, diaEmBrasilia(inicio))
      : undefined;
    const fim =
      janela === undefined
        ? fimDaEstadia(servico, inicio, dias)
        : fimDaEstadia(
            servico,
            inicio,
            dias,
            janela === 'FECHADA' ? null : janela,
          );
    // Na creche, sem vaga escolhida, a turma do pet vem primeiro (se tiver lugar).
    let vaga: string | null = recursoId ?? null;
    if (this.estadias) {
      const turma =
        !recursoId && servico.categoria === 'CRECHE'
          ? await this.estadias.turmaDoPet(servico.empresaId, petId)
          : null;
      try {
        vaga = await this.estadias.vagaLivre(
          this.prisma,
          servico.empresaId,
          inicio,
          fim,
          recursoId ?? turma?.id,
        );
      } catch (erro) {
        if (!turma) throw erro;
        vaga = await this.estadias.vagaLivre(
          this.prisma,
          servico.empresaId,
          inicio,
          fim,
        );
      }
    }
    const pacoteId = this.estadias
      ? await this.estadias.usarPacote(
          this.prisma,
          petId,
          servico.id,
          dias,
          inicio,
        )
      : null;
    return {
      fim,
      preco: pacoteId ? 0 : precoDaEstadia(servico.preco.toNumber(), dias),
      estadia: true,
      recursoId: vaga,
      pacoteId,
      assinaturaClienteId: null as string | null,
    };
  }

  /**
   * Confere a visita inteira antes de gravar: os serviços (da empresa e ativos), quem faz cada
   * um e o horário de cada serviço, que começa quando o anterior termina. Hospedagem e creche
   * não entram numa visita com outros serviços.
   */
  private async planejarVisita(
    empresaId: string | null,
    petId: string,
    primeiroInicio: Date,
    itens: ItemDaVisita[],
    diarias: number | null | undefined,
  ) {
    const servicos = await this.prisma.servico.findMany({
      where: { id: { in: itens.map((i) => i.servicoId) } },
      include: { recursosExigidos: { select: { recursoId: true } } },
    });
    const porId = new Map(servicos.map((s) => [s.id, s]));
    const empresa = empresaId ?? porId.get(itens[0].servicoId)?.empresaId;
    let inicio = primeiroInicio;
    const planejados = [];
    for (const [indice, item] of itens.entries()) {
      const servico = porId.get(item.servicoId);
      if (!servico || !servico.ativo || servico.empresaId !== empresa)
        throw Erros.naoEncontrado('Serviço não encontrado');
      const porDiaria = servico.cobranca === 'POR_DIARIA';
      if (porDiaria && itens.length > 1) {
        throw Erros.dadosInvalidos(
          'adicionais',
          'Hospedagem e creche não entram numa visita com outros serviços.',
        );
      }
      await this.garantirDonos(
        servico.empresaId,
        item.profissionalId,
        item.recursoId,
      );
      const profissionaisExtras = [
        ...new Set(item.profissionaisExtras ?? []),
      ].filter((p) => p !== item.profissionalId);
      for (const extra of profissionaisExtras)
        await this.garantirDonos(servico.empresaId, extra);
      for (const extra of item.recursosExtras ?? [])
        await this.garantirDonos(servico.empresaId, undefined, extra);
      let fim: Date;
      if (porDiaria) {
        // Diária com entrada e saída: entra no horário de entrada do dia (turma do pet ou serviço).
        const dia = diaEmBrasilia(inicio);
        const janela = this.estadias
          ? await this.estadias.janela(servico, petId, dia)
          : null;
        if (janela === 'FECHADA') {
          throw Erros.dadosInvalidos(
            'dataHoraInicio',
            'A turma do pet não funciona neste dia. Escolha outro dia.',
          );
        }
        if (janela) {
          const periodo = periodoDaDiaria(dia, diarias ?? 1, janela);
          inicio = periodo.inicio;
          fim = periodo.fim;
        } else {
          fim = fimDaEstadia(servico, inicio, diarias ?? 1, null);
        }
      } else {
        fim = new Date(inicio.getTime() + servico.duracaoMinutos * 60_000);
      }
      const extras = [
        ...new Set([
          ...(porDiaria
            ? []
            : servico.recursosExigidos.map((r) => r.recursoId)),
          ...(item.recursosExtras ?? []),
        ]),
      ].filter((r) => r !== item.recursoId);
      await this.garantirSemConflito({
        inicio,
        fim,
        petId,
        profissionalId: item.profissionalId,
        // Na estadia, a vaga é conferida pela capacidade da sala ou baia.
        recursoId: porDiaria ? undefined : item.recursoId,
        extras,
        profissionaisExtras,
        estadia: porDiaria,
        empresaId: servico.empresaId,
      });
      planejados.push({
        item,
        servico,
        inicio,
        extras,
        profissionaisExtras,
        principal: indice === 0,
      });
      inicio = fim;
    }
    return planejados;
  }

  /**
   * CT-39-01: cria o agendamento com o preço congelado (RN27) e avisa o tutor. Com adicionais,
   * marca a visita inteira: cada serviço começa quando o anterior termina, tudo ou nada.
   */
  async criar(
    usuario: UsuarioAutenticado,
    dados: {
      servicoId: string;
      petId: string;
      dataHoraInicio: string;
      profissionalId?: string;
      recursoId?: string;
      /** Profissionais e recursos a mais no mesmo intervalo. */
      profissionaisExtras?: string[];
      recursosExtras?: string[];
      /** Estadia (serviço por diária): quantas diárias. */
      diarias?: number;
      adicionais?: ItemDaVisita[];
    },
  ): Promise<Agendamento> {
    const servico = await this.prisma.servico.findUnique({
      where: { id: dados.servicoId },
    });
    if (!servico || !servico.ativo)
      throw Erros.naoEncontrado('Serviço não encontrado');
    garantirMesmaEmpresa(usuario, servico.empresaId);
    if ((await this.politicaPet.nivel(usuario, dados.petId)) !== 'EMPRESA') {
      throw Erros.semPermissao(
        'O pet precisa ser de um cliente ou estar compartilhado com a empresa.',
      );
    }
    const planejados = await this.planejarVisita(
      servico.empresaId,
      dados.petId,
      new Date(dados.dataHoraInicio),
      [
        {
          servicoId: dados.servicoId,
          profissionalId: dados.profissionalId,
          recursoId: dados.recursoId,
          profissionaisExtras: dados.profissionaisExtras,
          recursosExtras: dados.recursosExtras,
        },
        ...(dados.adicionais ?? []),
      ],
      dados.diarias,
    );
    const montados: Awaited<ReturnType<AgendamentosService['montar']>>[] = [];
    for (const p of planejados) {
      montados.push(
        await this.montar(
          p.servico,
          dados.petId,
          p.inicio,
          p.principal ? dados.diarias : undefined,
          p.item.recursoId,
        ),
      );
    }
    const visitaId = planejados.length > 1 ? randomUUID() : null;
    const agora = new Date();
    const criados = await this.gravar(() =>
      this.prisma.$transaction(
        planejados.map((p, i) =>
          this.prisma.agendamento.create({
            data: {
              servicoId: p.servico.id,
              petId: dados.petId,
              profissionalId: p.item.profissionalId,
              recursoId: montados[i].recursoId,
              dataHoraInicio: p.inicio,
              dataHoraFim: montados[i].fim,
              precoContratado: montados[i].preco,
              estadia: montados[i].estadia,
              pacoteId: montados[i].pacoteId,
              assinaturaClienteId: montados[i].assinaturaClienteId,
              visitaId,
              status: 'AGENDADO',
              criadoEm: agora,
              recursosExtras: {
                create: p.extras.map((recursoId) => ({
                  recursoId,
                  dataHoraInicio: p.inicio,
                  dataHoraFim: montados[i].fim,
                })),
              },
              profissionaisExtras: {
                create: p.profissionaisExtras.map((funcionarioId) => ({
                  funcionarioId,
                  dataHoraInicio: p.inicio,
                  dataHoraFim: montados[i].fim,
                })),
              },
            },
            include: {
              servico: { select: { categoria: true, duracaoMinutos: true } },
            },
          }),
        ),
      ),
    );
    await this.avisarTutor(
      dados.petId,
      planejados.map((p) => p.servico.nome).join(' + '),
      planejados[0].inicio,
      criados[0].id,
    );
    for (const criado of criados) {
      await this.lembretes.programar(criado.id);
      await this.webhooks.publicar('agendamento.criado', {
        agendamentoId: criado.id,
        servicoId: criado.servicoId,
        empresaId: servico.empresaId,
        dataHoraInicio: criado.dataHoraInicio.toISOString(),
        dataHoraFim: criado.dataHoraFim.toISOString(),
      });
    }
    return this.resposta(criados[0]);
  }

  /** CT-24-02: remarca só agendamento ativo e sem conflito (RN29). */
  async remarcar(
    usuario: UsuarioAutenticado,
    agendamentoId: string,
    dados: {
      dataHoraInicio: string;
      dataHoraFim: string;
      profissionalId?: string;
      recursoId?: string;
    },
  ): Promise<Agendamento> {
    const atual = await this.buscar(agendamentoId);
    garantirMesmaEmpresa(usuario, atual.servico.empresaId);
    if (atual.status !== 'AGENDADO') {
      throw Erros.conflito(
        'AGENDAMENTO_INATIVO',
        'Só agendamentos ativos podem ser remarcados.',
      );
    }
    const inicio = new Date(dados.dataHoraInicio);
    const fim = new Date(dados.dataHoraFim);
    if (fim <= inicio)
      throw Erros.dadosInvalidos(
        'dataHoraFim',
        'O fim precisa ser depois do início.',
      );
    const profissionalId = dados.profissionalId ?? atual.profissionalId;
    let recursoId = dados.recursoId ?? atual.recursoId;
    const mudouHorario = inicio.getTime() !== atual.dataHoraInicio.getTime();
    // Tutor com o app: o novo horário espera o aceite dele (aparece no app para aceitar ou cancelar).
    const comApp = mudouHorario
      ? (await this.prisma.responsavelPet.count({
          where: { petId: atual.petId, tipo: 'PRINCIPAL', ativo: true },
        })) > 0
      : false;
    await this.garantirDonos(
      atual.servico.empresaId,
      dados.profissionalId,
      dados.recursoId,
    );
    const extras = (
      await this.prisma.agendamentoRecurso.findMany({
        where: { agendamentoId },
        select: { recursoId: true },
      })
    ).map((r) => r.recursoId);
    await this.garantirSemConflito({
      inicio,
      fim,
      petId: atual.petId,
      profissionalId,
      recursoId: atual.estadia ? undefined : recursoId,
      extras,
      estadia: atual.estadia,
      empresaId: atual.servico.empresaId,
      ignorar: atual.id,
    });
    // Estadia: a vaga é conferida de novo para o período novo (pode trocar de baia).
    if (atual.estadia && this.estadias) {
      recursoId = await this.estadias.vagaLivre(
        this.prisma,
        atual.servico.empresaId,
        inicio,
        fim,
        dados.recursoId ?? null,
        atual.id,
      );
    }
    const alterado = await this.gravar(() =>
      this.prisma.agendamento.update({
        where: { id: agendamentoId },
        data: {
          ...(extras.length > 0
            ? {
                recursosExtras: {
                  updateMany: {
                    where: {},
                    data: { dataHoraInicio: inicio, dataHoraFim: fim },
                  },
                },
              }
            : {}),
          dataHoraInicio: inicio,
          dataHoraFim: fim,
          profissionalId,
          recursoId,
          // Novo horário: a confirmação anterior não vale mais.
          ...(mudouHorario ? { confirmadoEm: null } : {}),
          // Guarda o horário original (o de antes da primeira remarcação ainda sem resposta).
          ...(comApp
            ? { remarcadoDe: atual.remarcadoDe ?? atual.dataHoraInicio }
            : {}),
        },
      }),
    );
    await this.lembretes.reprogramar(agendamentoId);
    if (mudouHorario) {
      await this.avisarAlteracao(agendamentoId, atual.dataHoraInicio, {
        novaDataHora: alterado.dataHoraInicio,
      });
    }
    return this.resposta(alterado);
  }

  /** O tutor aceita no app o novo horário que a empresa propôs (UC-24 FA3 e FA15). */
  async aceitarRemarcacao(
    usuario: UsuarioAutenticado,
    agendamentoId: string,
  ): Promise<Agendamento> {
    const atual = await this.remarcacaoDoTutor(usuario, agendamentoId);
    const aceito = await this.prisma.agendamento.update({
      where: { id: agendamentoId },
      // Aceitar o novo horário já vale como confirmar a presença.
      data: { remarcadoDe: null, confirmadoEm: new Date() },
    });
    await this.avisarEmpresaDaResposta(atual, true);
    return this.resposta(aceito);
  }

  /** O tutor não pode no novo horário: o agendamento é cancelado e a empresa fica sabendo. */
  async recusarRemarcacao(
    usuario: UsuarioAutenticado,
    agendamentoId: string,
  ): Promise<void> {
    const atual = await this.remarcacaoDoTutor(usuario, agendamentoId);
    await this.prisma.agendamento.update({
      where: { id: agendamentoId },
      data: { remarcadoDe: null },
    });
    await this.cancelar(
      usuario,
      agendamentoId,
      'O tutor não pode no novo horário proposto pela empresa.',
    );
    await this.avisarEmpresaDaResposta(atual, false);
  }

  private async remarcacaoDoTutor(
    usuario: UsuarioAutenticado,
    agendamentoId: string,
  ) {
    const atual = await this.buscar(agendamentoId);
    const nivel = await this.politicaPet.nivel(usuario, atual.petId);
    if (nivel !== 'RESPONSAVEL_PRINCIPAL' && nivel !== 'RESPONSAVEL') {
      throw Erros.semPermissao();
    }
    if (atual.status !== 'AGENDADO' || !atual.remarcadoDe) {
      throw Erros.conflito(
        'SEM_REMARCACAO',
        'Este agendamento não tem remarcação esperando resposta.',
      );
    }
    return atual;
  }

  /** Quem pode mexer na agenda da empresa recebe o aviso no sino (notificação do app). */
  private async avisarEmpresaDaResposta(
    a: {
      id: string;
      dataHoraInicio: Date;
      servico: { empresaId: string; nome: string };
    },
    aceitou: boolean,
  ) {
    const empresa = await this.prisma.empresaEnterprise.findUnique({
      where: { id: a.servico.empresaId },
      select: { id: true },
    });
    if (!empresa) return;
    const quando = a.dataHoraInicio.toLocaleString('pt-BR', {
      timeZone: 'America/Sao_Paulo',
      dateStyle: 'short',
      timeStyle: 'short',
    });
    await this.prisma.notificacao.create({
      data: {
        destinatarioId: empresa.id,
        titulo: aceitou ? 'Remarcação aceita' : 'Remarcação recusada',
        mensagem: aceitou
          ? `O tutor aceitou ${a.servico.nome} em ${quando}.`
          : `O tutor não pode em ${quando}; ${a.servico.nome} foi cancelado.`,
        canal: 'EMAIL',
        dataProgramada: new Date(),
        status: 'AGENDADA',
        tentativas: 0,
        origemTipo: 'AGENDAMENTO',
        origemId: a.id,
      },
    });
  }

  /**
   * A empresa ou um responsável pelo pet cancela; o preço contratado fica registrado. Quando é
   * a empresa, o tutor recebe o aviso com o motivo (UC-24 FA6).
   */
  async cancelar(
    usuario: UsuarioAutenticado,
    agendamentoId: string,
    motivo?: string,
  ): Promise<void> {
    const atual = await this.buscar(agendamentoId);
    if (usuario.tipo === 'TUTOR') {
      const nivel = await this.politicaPet.nivel(usuario, atual.petId);
      if (nivel !== 'RESPONSAVEL_PRINCIPAL' && nivel !== 'RESPONSAVEL')
        throw Erros.semPermissao();
    } else {
      garantirMesmaEmpresa(usuario, atual.servico.empresaId);
      if (!usuario.permissoes.includes('agenda:editar'))
        throw Erros.semPermissao();
    }
    if (atual.status !== 'AGENDADO') {
      throw Erros.conflito(
        'AGENDAMENTO_INATIVO',
        'Este agendamento não está mais ativo.',
      );
    }
    const pelaEmpresa = usuario.tipo !== 'TUTOR';
    const texto = motivo?.trim() || undefined;
    await this.prisma.$transaction(async (tx) => {
      await tx.agendamento.update({
        where: { id: agendamentoId },
        data: { status: 'CANCELADO' },
      });
      // Os recursos extras ficam livres para outro atendimento.
      await tx.agendamentoRecurso.deleteMany({ where: { agendamentoId } });
      // Estadia paga pelo pacote: as diárias voltam para ele.
      if (atual.pacoteId && this.estadias) {
        await this.estadias.devolverAoPacote(
          tx,
          { ...atual, servico: atual.servico },
          diariasDaEstadia(
            atual.servico,
            atual.dataHoraInicio,
            atual.dataHoraFim,
          ),
        );
      }
      // RN38: o pedido que originou o agendamento também fica cancelado, com o autor.
      if (atual.solicitacaoId) {
        const mudou = await tx.solicitacaoServico.updateMany({
          where: { id: atual.solicitacaoId, status: 'ACEITA' },
          data: { status: 'CANCELADA' },
        });
        if (mudou.count > 0) {
          await tx.historicoSolicitacao.create({
            data: {
              solicitacaoId: atual.solicitacaoId,
              dataHora: new Date(),
              statusAnterior: 'ACEITA',
              statusNovo: 'CANCELADA',
              descricao:
                (pelaEmpresa
                  ? 'Cancelada pela empresa'
                  : 'Cancelada pelo tutor') + (texto ? `: ${texto}` : '.'),
              autorId: usuario.sub,
            },
          });
        }
      }
    });
    await this.lembretes.cancelar(agendamentoId);
    if (pelaEmpresa) {
      await this.avisarAlteracao(agendamentoId, atual.dataHoraInicio, {
        motivo: texto,
      });
    }
    await this.webhooks.publicar('agendamento.cancelado', {
      agendamentoId,
      empresaId: atual.servico.empresaId,
      canceladoPor: pelaEmpresa ? 'EMPRESA' : 'TUTOR',
    });
  }

  /**
   * Detalhe do agendamento para a tela de atendimento: serviço com a categoria (que decide os
   * campos estruturados), pet, tutor e se o tutor liberou o registro de saúde para a empresa.
   */
  async detalhe(usuario: UsuarioAutenticado, agendamentoId: string) {
    const a = await this.prisma.agendamento.findUnique({
      where: { id: agendamentoId },
      include: {
        servico: {
          select: {
            id: true,
            nome: true,
            categoria: true,
            empresaId: true,
            empresa: { select: { nomeFantasia: true } },
          },
        },
        profissional: { select: { nome: true } },
        recursosExtras: { select: { recurso: { select: { nome: true } } } },
        assinaturaCliente: { select: { plano: { select: { nome: true } } } },
        pet: {
          select: {
            id: true,
            nome: true,
            alergiaRestricao: { select: { descricao: true } },
            responsavelPet: {
              where: { tipo: 'PRINCIPAL', ativo: true },
              select: { tutor: { select: { nome: true } } },
              take: 1,
            },
          },
        },
      },
    });
    if (!a) throw Erros.naoEncontrado('Agendamento não encontrado');
    garantirMesmaEmpresa(usuario, a.servico.empresaId);
    const agora = new Date();
    const visita = a.visitaId
      ? await this.prisma.agendamento.findMany({
          where: { visitaId: a.visitaId },
          orderBy: { dataHoraInicio: 'asc' },
          select: {
            id: true,
            dataHoraInicio: true,
            dataHoraFim: true,
            status: true,
            servico: { select: { nome: true } },
            profissional: { select: { nome: true } },
          },
        })
      : [];
    const [edicao, semConta] = await Promise.all([
      this.prisma.compartilhamentoPet.count({
        where: {
          petId: a.petId,
          empresaId: a.servico.empresaId,
          status: 'ATIVO',
          escopos: { has: 'EDICAO_CLINICA' },
          OR: [{ dataExpiracao: null }, { dataExpiracao: { gt: agora } }],
        },
      }),
      this.politicaPet.petDeClienteSemConta(a.servico.empresaId, a.petId),
    ]);
    return {
      id: a.id,
      dataHoraInicio: a.dataHoraInicio.toISOString(),
      dataHoraFim: a.dataHoraFim.toISOString(),
      status: a.status,
      servicoId: a.servico.id,
      servicoNome: a.servico.nome,
      categoria: a.servico.categoria,
      petId: a.pet.id,
      petNome: a.pet.nome,
      alergias: a.pet.alergiaRestricao.map((r) => r.descricao),
      tutorNome: a.pet.responsavelPet[0]?.tutor.nome ?? null,
      profissionalNome: a.profissional?.nome ?? null,
      empresaNome: a.servico.empresa.nomeFantasia,
      podeRegistrarSaude: edicao > 0 || semConta,
      recursosExtras: a.recursosExtras.map((r) => r.recurso.nome),
      plano: a.assinaturaCliente?.plano.nome ?? null,
      visita: visita.map((v) => ({
        id: v.id,
        servico: v.servico.nome,
        dataHoraInicio: v.dataHoraInicio.toISOString(),
        dataHoraFim: v.dataHoraFim.toISOString(),
        status: v.status,
        profissional: v.profissional?.nome ?? null,
      })),
    };
  }

  /** O responsável confirma pelo lembrete que vai ao agendamento. */
  async confirmarPresenca(
    usuario: UsuarioAutenticado,
    agendamentoId: string,
  ): Promise<Agendamento> {
    const atual = await this.buscar(agendamentoId);
    const nivel = await this.politicaPet.nivel(usuario, atual.petId);
    if (nivel !== 'RESPONSAVEL_PRINCIPAL' && nivel !== 'RESPONSAVEL') {
      throw Erros.semPermissao();
    }
    if (atual.status !== 'AGENDADO' || atual.dataHoraInicio <= new Date()) {
      throw Erros.conflito(
        'AGENDAMENTO_INATIVO',
        'Este agendamento não está mais ativo.',
      );
    }
    const confirmado = await this.prisma.agendamento.update({
      where: { id: agendamentoId },
      data: { confirmadoEm: atual.confirmadoEm ?? new Date() },
    });
    return this.resposta(confirmado);
  }

  /** Agenda semanal (UC-24): agendamentos e solicitações pendentes da semana. */
  async agenda(
    usuario: UsuarioAutenticado,
    empresaId: string,
    filtro: { semana: string; profissionalId?: string; recursoId?: string },
  ) {
    garantirMesmaEmpresa(usuario, empresaId);
    const inicio = inicioDoDiaBrasilia(filtro.semana);
    const fim = new Date(inicio.getTime() + 7 * 86_400_000);
    const [agendamentos, pendentes] = await Promise.all([
      this.prisma.agendamento.findMany({
        where: {
          servico: { empresaId },
          // A semana inteira, mais as estadias que começaram antes e ainda estão nela.
          OR: [
            { dataHoraInicio: { gte: inicio, lt: fim } },
            {
              estadia: true,
              dataHoraInicio: { lt: inicio },
              dataHoraFim: { gt: inicio },
            },
          ],
          ...(filtro.profissionalId
            ? {
                AND: [
                  {
                    OR: [
                      { profissionalId: filtro.profissionalId },
                      {
                        profissionaisExtras: {
                          some: { funcionarioId: filtro.profissionalId },
                        },
                      },
                    ],
                  },
                ],
              }
            : {}),
          ...(filtro.recursoId ? { recursoId: filtro.recursoId } : {}),
        },
        include: {
          servico: {
            select: { nome: true, categoria: true, duracaoMinutos: true },
          },
          pet: {
            select: {
              nome: true,
              // O tutor no cartão: o responsável no app ou, sem app, o cliente da empresa.
              responsavelPet: {
                where: { tipo: 'PRINCIPAL', ativo: true },
                select: { tutor: { select: { nome: true } } },
                take: 1,
              },
              clientePet: {
                where: { cliente: { empresaId } },
                select: { cliente: { select: { nome: true } } },
                take: 1,
              },
            },
          },
          profissional: { select: { nome: true } },
          recurso: { select: { nome: true } },
          profissionaisExtras: {
            select: {
              funcionarioId: true,
              funcionario: { select: { nome: true } },
            },
          },
          recursosExtras: {
            select: { recursoId: true, recurso: { select: { nome: true } } },
          },
        },
        orderBy: { dataHoraInicio: 'asc' },
      }),
      this.solicitacoes.listar(usuario, 'PENDENTE'),
    ]);
    // Quanto cada um deve só para quem vê valores (financeiro ou recebimento no balcão).
    const contas =
      this.contas && podeVerValores(usuario)
        ? await this.contas.resumosDeAgendamentos(agendamentos.map((a) => a.id))
        : new Map<string, ResumoConta>();
    const politica = await this.prisma.empresaEnterprise.findUnique({
      where: { id: empresaId },
      select: { pagamentoAntecipado: true },
    });
    return {
      // A empresa pede pagamento antecipado: a agenda marca quem ainda não pagou.
      pagamentoAntecipado: politica?.pagamentoAntecipado ?? false,
      // Na agenda vão também os nomes, para a tela não precisar de outras consultas.
      agendamentos: agendamentos.map((a) => ({
        ...this.resposta(a),
        servicoNome: a.servico.nome,
        petNome: a.pet.nome,
        tutorNome:
          a.pet.responsavelPet[0]?.tutor.nome ??
          a.pet.clientePet[0]?.cliente.nome ??
          undefined,
        profissionalNome: a.profissional?.nome,
        recursoNome: a.recurso?.nome,
        profissionaisExtras: a.profissionaisExtras.map((x) => x.funcionarioId),
        recursosExtras: a.recursosExtras.map((x) => x.recursoId),
        // Os nomes de quem e do que mais entra junto, para o cartão e o detalhe.
        outrosNomes: [
          ...a.profissionaisExtras.map((x) => x.funcionario.nome),
          ...a.recursosExtras.map((x) => x.recurso.nome),
        ],
        situacaoPagamento: contas.get(a.id)?.situacao,
        saldo: contas.get(a.id)?.saldo,
      })),
      solicitacoesPendentes: pendentes.filter((s) => {
        const quando = new Date(s.dataHoraDesejada);
        return quando >= inicio && quando < fim;
      }),
    };
  }

  /**
   * Estadia com serviços durante ela (banho, tosa, consulta): a estadia ocupa a vaga no período
   * inteiro e cada adicional vira um atendimento no horário que a empresa escolheu, dentro do
   * período, com o profissional e a sala dele. O pet já está na empresa, então não conflita com
   * a própria estadia; os adicionais não podem se sobrepor entre si.
   */
  private async planejarEstadiaComAdicionais(
    empresaId: string,
    petId: string,
    inicio: Date,
    principal: ItemDaVisita,
    adicionais: (ItemDaVisita & { dataHora?: string })[],
    diarias: number | null | undefined,
  ) {
    const [estadia] = await this.planejarVisita(
      empresaId,
      petId,
      inicio,
      [principal],
      diarias,
    );
    if (adicionais.length === 0) return [estadia];
    const servico = await this.prisma.servico.findUniqueOrThrow({
      where: { id: principal.servicoId },
    });
    const janela = this.estadias
      ? await this.estadias.janela(
          servico,
          petId,
          diaEmBrasilia(estadia.inicio),
        )
      : null;
    const fimDaEstadiaPlanejada =
      janela && janela !== 'FECHADA'
        ? periodoDaDiaria(diaEmBrasilia(estadia.inicio), diarias ?? 1, janela)
            .fim
        : fimDaEstadia(servico, estadia.inicio, diarias ?? 1, null);
    const lista = [];
    const ocupados: { inicio: number; fim: number }[] = [];
    for (const item of adicionais) {
      if (!item.dataHora) {
        throw Erros.dadosInvalidos(
          'adicionais',
          'Escolha o dia e o horário de cada serviço durante a estadia.',
        );
      }
      const quando = new Date(item.dataHora);
      const [planejado] = await this.planejarVisita(
        empresaId,
        petId,
        quando,
        [{ ...item, dataHora: undefined } as ItemDaVisita],
        null,
      );
      const fim = quando.getTime() + planejado.servico.duracaoMinutos * 60_000;
      if (
        quando.getTime() < estadia.inicio.getTime() ||
        fim > fimDaEstadiaPlanejada.getTime()
      ) {
        throw Erros.dadosInvalidos(
          'adicionais',
          `${planejado.servico.nome}: escolha um horário entre a entrada e a saída do pet.`,
        );
      }
      if (ocupados.some((o) => quando.getTime() < o.fim && fim > o.inicio)) {
        throw Erros.conflito(
          'RN14_CONFLITO_PET',
          'Dois serviços da estadia ficaram no mesmo horário. Escolha horários diferentes.',
        );
      }
      ocupados.push({ inicio: quando.getTime(), fim });
      lista.push({ ...planejado, principal: false });
    }
    return [estadia, ...lista];
  }

  /**
   * UC-41, CT-41-01 (DS-03): a empresa aceita o pedido; o agendamento nasce com o preço
   * atual do serviço (RN27), sem conflito de pet, profissional ou recurso (RN29), e a
   * solicitação vira ACEITA com o histórico (RN38), tudo numa transação. O tutor é avisado.
   */
  async aceitarSolicitacao(
    usuario: UsuarioAutenticado,
    solicitacaoId: string,
    dados: {
      profissionalId?: string;
      recursoId?: string;
      /** Profissionais e recursos a mais, no serviço principal. */
      profissionaisExtras?: string[];
      recursosExtras?: string[];
      /**
       * Quem faz cada serviço adicional, na ordem pedida pelo tutor. Na estadia, também o
       * horário de cada um, que a empresa escolhe dentro do período (o banho do hóspede).
       */
      adicionais?: {
        profissionalId?: string;
        recursoId?: string;
        dataHora?: string;
      }[];
      /** Outro horário proposto pela empresa; o tutor aceita ou recusa no app. */
      dataHora?: string;
    },
  ): Promise<Agendamento> {
    const solicitacao = await this.prisma.solicitacaoServico.findUnique({
      where: { id: solicitacaoId },
      include: { servico: true, adicionais: { orderBy: { ordem: 'asc' } } },
    });
    if (!solicitacao) throw Erros.naoEncontrado('Solicitação não encontrada');
    garantirMesmaEmpresa(usuario, solicitacao.servico.empresaId);
    if (solicitacao.status !== 'PENDENTE') {
      throw Erros.conflito(
        'SOLICITACAO_RESPONDIDA',
        'Esta solicitação já foi respondida.',
      );
    }
    const proposto = dados.dataHora ? new Date(dados.dataHora) : null;
    if (proposto && proposto.getTime() <= Date.now()) {
      throw Erros.dadosInvalidos(
        'dataHora',
        'Escolha um horário que ainda não passou.',
      );
    }
    // Outro horário só conta como remarcação se for diferente do que o tutor pediu.
    const outroHorario =
      proposto && proposto.getTime() !== solicitacao.dataHoraDesejada.getTime()
        ? proposto
        : null;
    const principal = {
      servicoId: solicitacao.servicoId,
      profissionalId: dados.profissionalId,
      recursoId: dados.recursoId,
      profissionaisExtras: dados.profissionaisExtras,
      recursosExtras: dados.recursosExtras,
    };
    const adicionais = solicitacao.adicionais.map((a, i) => ({
      servicoId: a.servicoId,
      profissionalId: dados.adicionais?.[i]?.profissionalId,
      recursoId: dados.adicionais?.[i]?.recursoId,
    }));
    const naEstadia = solicitacao.servico.cobranca === 'POR_DIARIA';
    const planejados = naEstadia
      ? await this.planejarEstadiaComAdicionais(
          solicitacao.servico.empresaId,
          solicitacao.petId,
          outroHorario ?? solicitacao.dataHoraDesejada,
          principal,
          adicionais.map((a, i) => ({
            ...a,
            dataHora: dados.adicionais?.[i]?.dataHora,
          })),
          solicitacao.diarias,
        )
      : await this.planejarVisita(
          solicitacao.servico.empresaId,
          solicitacao.petId,
          outroHorario ?? solicitacao.dataHoraDesejada,
          [principal, ...adicionais],
          solicitacao.diarias,
        );
    const montados: Awaited<ReturnType<AgendamentosService['montar']>>[] = [];
    for (const p of planejados) {
      montados.push(
        await this.montar(
          p.servico,
          solicitacao.petId,
          p.inicio,
          p.principal ? solicitacao.diarias : undefined,
          p.item.recursoId,
        ),
      );
    }
    const visitaId = planejados.length > 1 ? randomUUID() : null;
    const agora = new Date();
    const criados = await this.gravar(() =>
      this.prisma.$transaction(async (tx) => {
        const { count } = await tx.solicitacaoServico.updateMany({
          where: { id: solicitacaoId, status: 'PENDENTE' },
          data: { status: 'ACEITA' },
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
            statusNovo: 'ACEITA',
            descricao: outroHorario
              ? `Aceita pela empresa em outro horário: ${outroHorario.toLocaleString(
                  'pt-BR',
                  { timeZone: 'America/Sao_Paulo' },
                )}`
              : 'Aceita pela empresa',
            autorId: usuario.sub,
          },
        });
        const lista = [];
        for (const [i, p] of planejados.entries()) {
          lista.push(
            await tx.agendamento.create({
              data: {
                servicoId: p.servico.id,
                petId: solicitacao.petId,
                // A solicitação fica ligada ao serviço principal; os outros pela visita.
                solicitacaoId: p.principal ? solicitacaoId : null,
                profissionalId: p.item.profissionalId,
                recursoId: montados[i].recursoId,
                dataHoraInicio: p.inicio,
                dataHoraFim: montados[i].fim,
                precoContratado: montados[i].preco,
                estadia: montados[i].estadia,
                pacoteId: montados[i].pacoteId,
                assinaturaClienteId: montados[i].assinaturaClienteId,
                visitaId,
                status: 'AGENDADO',
                criadoEm: agora,
                // Em outro horário: espera o tutor aceitar no app, como numa remarcação.
                remarcadoDe: outroHorario ? solicitacao.dataHoraDesejada : null,
                recursosExtras: {
                  create: p.extras.map((recursoId) => ({
                    recursoId,
                    dataHoraInicio: p.inicio,
                    dataHoraFim: montados[i].fim,
                  })),
                },
                profissionaisExtras: {
                  create: p.profissionaisExtras.map((funcionarioId) => ({
                    funcionarioId,
                    dataHoraInicio: p.inicio,
                    dataHoraFim: montados[i].fim,
                  })),
                },
              },
              include: {
                servico: { select: { categoria: true, duracaoMinutos: true } },
              },
            }),
          );
        }
        return lista;
      }),
    );
    await this.avisarResposta(
      solicitacaoId,
      true,
      undefined,
      outroHorario ?? undefined,
    );
    await this.webhooks.publicar('solicitacao.status_alterado', {
      solicitacaoId,
      empresaId: solicitacao.servico.empresaId,
      status: 'ACEITA',
    });
    for (const criado of criados) {
      await this.lembretes.programar(criado.id);
      await this.webhooks.publicar('agendamento.criado', {
        agendamentoId: criado.id,
        servicoId: criado.servicoId,
        empresaId: solicitacao.servico.empresaId,
        dataHoraInicio: criado.dataHoraInicio.toISOString(),
        dataHoraFim: criado.dataHoraFim.toISOString(),
      });
    }
    return this.resposta(criados[0]);
  }

  /** Avisa o tutor que pediu se a empresa aceitou ou recusou (CT-41-01). */
  async avisarResposta(
    solicitacaoId: string,
    aceita: boolean,
    motivo?: string,
    outroHorario?: Date,
  ): Promise<void> {
    const s = await this.prisma.solicitacaoServico.findUnique({
      where: { id: solicitacaoId },
      include: {
        servico: { include: { empresa: { select: { nomeFantasia: true } } } },
        pet: { select: { nome: true } },
        tutor: { include: { usuario: { select: { email: true } } } },
      },
    });
    if (!s) return;
    await this.fila.enviar('SOLICITACAO_RESPONDIDA', s.tutor.usuario.email, {
      nome: s.tutor.nome,
      empresa: s.servico.empresa.nomeFantasia,
      pet: s.pet.nome,
      servico: s.servico.nome,
      dataHora: s.dataHoraDesejada.toLocaleString('pt-BR', {
        timeZone: 'America/Sao_Paulo',
      }),
      aceita,
      motivo,
      ...(outroHorario
        ? {
            novaDataHora: outroHorario.toLocaleString('pt-BR', {
              timeZone: 'America/Sao_Paulo',
            }),
          }
        : {}),
    });
    const curto = (d: Date) =>
      d.toLocaleString('pt-BR', {
        timeZone: 'America/Sao_Paulo',
        dateStyle: 'short',
        timeStyle: 'short',
      });
    const empresa = s.servico.empresa.nomeFantasia;
    await this.avisarNoApp(
      s.tutorId,
      !aceita
        ? 'Pedido recusado'
        : outroHorario
          ? 'Pedido aceito em outro horário'
          : 'Pedido aceito',
      !aceita
        ? `${empresa} não pode atender ${s.servico.nome} de ${s.pet.nome} em ${curto(s.dataHoraDesejada)}.${motivo ? ` Motivo: ${motivo}` : ''}`
        : outroHorario
          ? `${empresa} propôs ${curto(outroHorario)} para ${s.servico.nome} de ${s.pet.nome}. Abra a agenda para aceitar ou recusar.`
          : `${empresa} confirmou ${s.servico.nome} de ${s.pet.nome} em ${curto(s.dataHoraDesejada)}.`,
      { tipo: 'SOLICITACAO', id: solicitacaoId },
    );
  }

  private async buscar(agendamentoId: string) {
    const agendamento = await this.prisma.agendamento.findUnique({
      where: { id: agendamentoId },
      include: {
        servico: {
          select: {
            empresaId: true,
            nome: true,
            categoria: true,
            duracaoMinutos: true,
          },
        },
      },
    });
    if (!agendamento) throw Erros.naoEncontrado('Agendamento não encontrado');
    return agendamento;
  }

  private async garantirDonos(
    empresaId: string,
    profissionalId?: string,
    recursoId?: string,
  ) {
    if (profissionalId) {
      const p = await this.prisma.funcionarioEnterprise.findUnique({
        where: { id: profissionalId },
      });
      if (!p || p.empresaId !== empresaId || !p.ativo) {
        throw Erros.dadosInvalidos(
          'profissionalId',
          'Escolha um profissional ativo da sua empresa.',
        );
      }
    }
    if (recursoId) {
      const r = await this.prisma.recurso.findUnique({
        where: { id: recursoId },
      });
      if (!r || r.empresaId !== empresaId || !r.ativo) {
        throw Erros.dadosInvalidos(
          'recursoId',
          'Escolha um recurso ativo da sua empresa.',
        );
      }
    }
  }

  /** RN14 e RN29: mesmo pet, profissional ou recurso não ficam em dois lugares ao mesmo tempo. */
  private async garantirSemConflito(i: Intervalo) {
    const cruzaCom = (extra: object) =>
      this.prisma.agendamento.count({
        where: {
          status: 'AGENDADO',
          dataHoraInicio: { lt: i.fim },
          dataHoraFim: { gt: i.inicio },
          ...(i.ignorar ? { id: { not: i.ignorar } } : {}),
          ...extra,
        },
      });
    const doPet =
      i.empresaId !== undefined
        ? { petId: i.petId, ...ondePetConflita(!!i.estadia, i.empresaId) }
        : { petId: i.petId };
    if ((await cruzaCom(doPet)) > 0) {
      throw Erros.conflito(
        'RN14_CONFLITO_PET',
        'O pet já tem um agendamento neste horário.',
      );
    }
    // O profissional ocupado como principal ou como um dos a mais de outro agendamento.
    const profissionalOcupado = async (funcionarioId: string) =>
      (await cruzaCom({
        OR: [
          { profissionalId: funcionarioId },
          { profissionaisExtras: { some: { funcionarioId } } },
        ],
      })) > 0;
    if (i.profissionalId && (await profissionalOcupado(i.profissionalId))) {
      throw Erros.conflito(
        'RN29_CONFLITO_PROFISSIONAL',
        'O profissional já tem um atendimento neste horário.',
      );
    }
    for (const extra of i.profissionaisExtras ?? []) {
      if (await profissionalOcupado(extra)) {
        const quem = await this.prisma.funcionarioEnterprise.findUnique({
          where: { id: extra },
          select: { nome: true },
        });
        throw Erros.conflito(
          'RN29_CONFLITO_PROFISSIONAL',
          (quem?.nome ?? 'Um dos profissionais') +
            ' já tem um atendimento neste horário.',
        );
      }
    }
    if (i.recursoId && (await cruzaCom({ recursoId: i.recursoId })) > 0) {
      throw Erros.conflito(
        'RN29_CONFLITO_RECURSO',
        'O recurso já está ocupado neste horário.',
      );
    }
    for (const recursoId of [i.recursoId, ...(i.extras ?? [])]) {
      if (!recursoId) continue;
      const ocupado =
        (await this.prisma.agendamentoRecurso.count({
          where: {
            recursoId,
            dataHoraInicio: { lt: i.fim },
            dataHoraFim: { gt: i.inicio },
            ...(i.ignorar ? { agendamentoId: { not: i.ignorar } } : {}),
          },
        })) > 0 ||
        (recursoId !== i.recursoId &&
          (await cruzaCom({ recursoId, estadia: false })) > 0);
      if (ocupado) {
        const recurso = await this.prisma.recurso.findUnique({
          where: { id: recursoId },
          select: { nome: true },
        });
        throw Erros.conflito(
          'RN29_CONFLITO_RECURSO',
          `${recurso?.nome ?? 'Um recurso do serviço'} já está ocupado neste horário.`,
        );
      }
    }
  }

  /** A restrição EXCLUDE do banco é a última garantia contra agendamentos simultâneos. */
  private async gravar<T>(operacao: () => Promise<T>): Promise<T> {
    try {
      return await operacao();
    } catch (erro) {
      if (String(erro).includes('ex_agendamento')) {
        throw Erros.conflito(
          'RN29_CONFLITO_AGENDA',
          'O horário acabou de ser ocupado. Escolha outro.',
        );
      }
      throw erro;
    }
  }

  /** Avisa o responsável principal que a empresa remarcou ou cancelou (UC-24 FA3 e FA5). */
  private async avisarAlteracao(
    agendamentoId: string,
    inicioAnterior: Date,
    mudanca: { novaDataHora?: Date; motivo?: string },
  ) {
    const a = await this.prisma.agendamento.findUnique({
      where: { id: agendamentoId },
      include: {
        servico: {
          select: {
            nome: true,
            empresa: { select: { nomeFantasia: true } },
          },
        },
      },
    });
    if (!a) return;
    const responsavel = await this.prisma.responsavelPet.findFirst({
      where: { petId: a.petId, tipo: 'PRINCIPAL', ativo: true },
      include: {
        tutor: { include: { usuario: { select: { email: true } } } },
        pet: true,
      },
    });
    if (!responsavel) return;
    const formatar = (d: Date) =>
      d.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
    await this.fila.enviar(
      'AGENDAMENTO_ALTERADO',
      responsavel.tutor.usuario.email,
      {
        nome: responsavel.tutor.nome,
        empresa: a.servico.empresa.nomeFantasia,
        pet: responsavel.pet.nome,
        servico: a.servico.nome,
        dataHora: formatar(inicioAnterior),
        ...(mudanca.novaDataHora
          ? { novaDataHora: formatar(mudanca.novaDataHora) }
          : {}),
        ...(mudanca.motivo ? { motivo: mudanca.motivo } : {}),
      },
    );
    const curto = (d: Date) =>
      d.toLocaleString('pt-BR', {
        timeZone: 'America/Sao_Paulo',
        dateStyle: 'short',
        timeStyle: 'short',
      });
    await this.avisarNoApp(
      responsavel.tutorId,
      mudanca.novaDataHora ? 'Horário alterado' : 'Agendamento cancelado',
      mudanca.novaDataHora
        ? `${a.servico.empresa.nomeFantasia} mudou ${a.servico.nome} de ${responsavel.pet.nome} de ${curto(inicioAnterior)} para ${curto(mudanca.novaDataHora)}. Abra a agenda para aceitar ou recusar.`
        : `${a.servico.empresa.nomeFantasia} cancelou ${a.servico.nome} de ${responsavel.pet.nome} de ${curto(inicioAnterior)}.${mudanca.motivo ? ` Motivo: ${mudanca.motivo}` : ''}`,
      { tipo: 'AGENDAMENTO', id: agendamentoId },
    );
  }

  /**
   * Aviso no app do tutor (UC-31): entra no sino na hora e o worker manda o push em até 1 minuto.
   * Vale para tudo o que a empresa faz no agendamento ou no pedido dele.
   */
  private async avisarNoApp(
    destinatarioId: string,
    titulo: string,
    mensagem: string,
    origem: { tipo: 'AGENDAMENTO' | 'SOLICITACAO'; id: string },
  ) {
    await this.prisma.notificacao.create({
      data: {
        destinatarioId,
        titulo,
        mensagem,
        canal: 'PUSH',
        dataProgramada: new Date(),
        status: 'AGENDADA',
        tentativas: 0,
        // Tipo próprio: cancelar ou remarcar os lembretes do agendamento não apaga o aviso.
        origemTipo: `AVISO_${origem.tipo}`,
        origemId: origem.id,
      },
    });
  }

  private async avisarTutor(
    petId: string,
    servico: string,
    inicio: Date,
    agendamentoId: string,
  ) {
    const responsavel = await this.prisma.responsavelPet.findFirst({
      where: { petId, tipo: 'PRINCIPAL', ativo: true },
      include: {
        tutor: { include: { usuario: { select: { email: true } } } },
        pet: true,
      },
    });
    if (!responsavel) return;
    await this.fila.enviar(
      'AGENDAMENTO_CRIADO',
      responsavel.tutor.usuario.email,
      {
        nome: responsavel.tutor.nome,
        pet: responsavel.pet.nome,
        servico,
        dataHora: inicio.toLocaleString('pt-BR', {
          timeZone: 'America/Sao_Paulo',
        }),
      },
    );
    await this.avisarNoApp(
      responsavel.tutorId,
      'Novo agendamento',
      `${servico} de ${responsavel.pet.nome} em ${inicio.toLocaleString(
        'pt-BR',
        {
          timeZone: 'America/Sao_Paulo',
          dateStyle: 'short',
          timeStyle: 'short',
        },
      )}.`,
      { tipo: 'AGENDAMENTO', id: agendamentoId },
    );
  }

  private resposta(a: {
    id: string;
    servicoId: string;
    petId: string;
    dataHoraInicio: Date;
    dataHoraFim: Date;
    profissionalId: string | null;
    recursoId: string | null;
    precoContratado: { toNumber(): number };
    status: StatusAgendamento;
    confirmadoEm?: Date | null;
    remarcadoDe?: Date | null;
    estadia?: boolean;
    entradaEm?: Date | null;
    saidaEm?: Date | null;
    pacoteId?: string | null;
    visitaId?: string | null;
    assinaturaClienteId?: string | null;
    servico?: { categoria: string; duracaoMinutos: number } | object;
  }): Agendamento {
    const servico =
      a.servico && 'categoria' in a.servico ? a.servico : undefined;
    return {
      id: a.id,
      servicoId: a.servicoId,
      petId: a.petId,
      dataHoraInicio: a.dataHoraInicio.toISOString(),
      dataHoraFim: a.dataHoraFim.toISOString(),
      profissionalId: a.profissionalId ?? undefined,
      recursoId: a.recursoId ?? undefined,
      precoContratado: a.precoContratado.toNumber(),
      status: a.status,
      confirmadoEm: a.confirmadoEm?.toISOString(),
      remarcadoDe: a.remarcadoDe?.toISOString(),
      estadia: !!a.estadia,
      diarias:
        a.estadia && servico
          ? diariasDaEstadia(servico, a.dataHoraInicio, a.dataHoraFim)
          : undefined,
      entradaEm: a.entradaEm?.toISOString(),
      saidaEm: a.saidaEm?.toISOString(),
      pacoteId: a.pacoteId ?? undefined,
      visitaId: a.visitaId ?? undefined,
      assinaturaClienteId: a.assinaturaClienteId ?? undefined,
    };
  }
}
