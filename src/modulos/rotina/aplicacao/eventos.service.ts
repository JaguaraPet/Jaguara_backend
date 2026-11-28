import { Injectable } from '@nestjs/common';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import { Erros } from '../../../compartilhado/erros/erro-negocio';
import { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import { AgendaNotificacoesService } from '../../notificacao/aplicacao/agenda-notificacoes.service';
import { PoliticaAcessoPet } from '../../pet/aplicacao/politica-acesso-pet';
import { resumoDaConta } from '../../financeiro/dominio/conta';
import type { SituacaoConta } from '../../financeiro/dominio/conta';
import { cruzam, fimDoEvento, tipoDaCategoria } from '../dominio/evento';
import type { TipoEvento } from '../dominio/evento';

export interface Evento {
  id: string;
  titulo: string;
  descricao?: string;
  tipo: TipoEvento;
  dataHoraInicio: string;
  dataHoraFim?: string;
  local?: string;
  origem: 'MANUAL' | 'AGENDAMENTO' | 'CALENDARIO_EXTERNO';
  /** Agendamento com empresa: o responsável já confirmou a presença. */
  confirmado?: boolean;
  /** Remarcado pela empresa, esperando o tutor aceitar: o horário anterior. */
  remarcadoDe?: string;
  /** Hospedagem ou creche: tem diário e entrada e saída de fato. */
  estadia?: boolean;
  entradaEm?: string;
  saidaEm?: string;
  /** Conta do agendamento: o que falta pagar pelo app (zero quando já foi pago ou é de pacote). */
  situacaoPagamento?: SituacaoConta;
  saldo?: number;
  /** A empresa pede o pagamento pelo app antes do horário. */
  pagamentoAntecipado?: boolean;
}

export interface DadosEvento {
  titulo: string;
  descricao?: string;
  tipo: TipoEvento;
  dataHoraInicio: string;
  dataHoraFim?: string;
  local?: string;
}

/** Período padrão da consulta: de hoje a 30 dias. */
const JANELA_PADRAO_MS = 30 * 86_400_000;

/** Calendário do pet (UC-10): eventos do tutor e agendamentos com empresas. */
@Injectable()
export class EventosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly politicaPet: PoliticaAcessoPet,
    private readonly agenda: AgendaNotificacoesService,
  ) {}

  /** Eventos e agendamentos ativos do período, em ordem de início. */
  async listar(
    usuario: UsuarioAutenticado,
    petId: string,
    filtro: { de?: string; ate?: string },
  ): Promise<Evento[]> {
    await this.garantirResponsavel(usuario, petId);
    const de = filtro.de ? new Date(filtro.de) : new Date();
    const ate = filtro.ate
      ? new Date(filtro.ate)
      : new Date(de.getTime() + JANELA_PADRAO_MS);
    const [eventos, agendamentos] = await Promise.all([
      this.prisma.eventoCalendario.findMany({
        where: { petId, dataHoraInicio: { gte: de, lt: ate } },
      }),
      this.prisma.agendamento.findMany({
        where: {
          petId,
          status: 'AGENDADO',
          // Também a estadia que começou antes e ainda não terminou.
          OR: [
            { dataHoraInicio: { gte: de, lt: ate } },
            {
              estadia: true,
              dataHoraInicio: { lt: de },
              dataHoraFim: { gt: de },
            },
          ],
        },
        include: {
          servico: {
            select: {
              nome: true,
              categoria: true,
              empresa: {
                select: { nomeFantasia: true, pagamentoAntecipado: true },
              },
            },
          },
          pagamento: { where: { status: 'ACEITO' }, select: { valor: true } },
        },
      }),
    ]);
    return [
      ...eventos.map((e) => this.resposta(e)),
      ...agendamentos.map((a): Evento => ({
        id: a.id,
        titulo: a.servico.nome,
        tipo: tipoDaCategoria(a.servico.categoria),
        dataHoraInicio: a.dataHoraInicio.toISOString(),
        dataHoraFim: a.dataHoraFim.toISOString(),
        local: a.servico.empresa.nomeFantasia,
        origem: 'AGENDAMENTO',
        confirmado: a.confirmadoEm !== null,
        remarcadoDe: a.remarcadoDe?.toISOString(),
        estadia: a.estadia,
        pagamentoAntecipado: a.servico.empresa.pagamentoAntecipado,
        entradaEm: a.entradaEm?.toISOString(),
        saidaEm: a.saidaEm?.toISOString(),
        ...((c) => ({ situacaoPagamento: c.situacao, saldo: c.saldo }))(
          resumoDaConta(
            a.precoContratado.toNumber(),
            a.pagamento.map((p) => p.valor.toNumber()),
          ),
        ),
      })),
    ].sort((a, b) => a.dataHoraInicio.localeCompare(b.dataHoraInicio));
  }

  /**
   * CT-10-01 e CT-10-02: o pet não fica em dois compromissos ao mesmo tempo (RN14); o evento
   * criado agenda o lembrete para os responsáveis uma hora antes (RN37).
   */
  async criar(
    usuario: UsuarioAutenticado,
    petId: string,
    dados: DadosEvento,
  ): Promise<Evento> {
    await this.garantirResponsavel(usuario, petId);
    const { inicio, fim } = this.periodo(dados);
    await this.garantirSemConflito(petId, { inicio, fim });

    const criado = await this.prisma.eventoCalendario.create({
      data: {
        petId,
        criadoPorId: usuario.sub,
        titulo: dados.titulo.trim(),
        descricao: dados.descricao?.trim() || null,
        tipo: dados.tipo,
        dataHoraInicio: inicio,
        dataHoraFim: dados.dataHoraFim ? fim : null,
        local: dados.local?.trim() || null,
        origem: 'MANUAL',
      },
      include: { pet: { select: { nome: true } } },
    });

    await this.programarLembrete(criado);
    return this.resposta(criado);
  }

  /**
   * UC-10: altera um evento manual. Confere o conflito de novo (RN14), sem contar o próprio
   * evento, e troca o lembrete pelo do horário novo (RN37).
   */
  async alterar(
    usuario: UsuarioAutenticado,
    eventoId: string,
    dados: DadosEvento,
  ): Promise<Evento> {
    const atual = await this.prisma.eventoCalendario.findUnique({
      where: { id: eventoId },
    });
    if (!atual) throw Erros.naoEncontrado('Evento não encontrado');
    await this.garantirResponsavel(usuario, atual.petId);
    if (atual.origem !== 'MANUAL') {
      throw Erros.conflito(
        'EVENTO_EXTERNO',
        'Este evento vem de um agendamento ou de outro calendário.',
      );
    }
    const { inicio, fim } = this.periodo(dados);
    await this.garantirSemConflito(atual.petId, { inicio, fim }, eventoId);
    const alterado = await this.prisma.eventoCalendario.update({
      where: { id: eventoId },
      data: {
        titulo: dados.titulo.trim(),
        descricao: dados.descricao?.trim() || null,
        tipo: dados.tipo,
        dataHoraInicio: inicio,
        dataHoraFim: dados.dataHoraFim ? fim : null,
        local: dados.local?.trim() || null,
      },
      include: { pet: { select: { nome: true } } },
    });
    await this.agenda.cancelar('EVENTO', eventoId);
    await this.programarLembrete(alterado);
    return this.resposta(alterado);
  }

  /** Exclui um evento manual e cancela o lembrete pendente. */
  async excluir(usuario: UsuarioAutenticado, eventoId: string): Promise<void> {
    const evento = await this.prisma.eventoCalendario.findUnique({
      where: { id: eventoId },
    });
    if (!evento) throw Erros.naoEncontrado('Evento não encontrado');
    await this.garantirResponsavel(usuario, evento.petId);
    if (evento.origem !== 'MANUAL') {
      throw Erros.conflito(
        'EVENTO_EXTERNO',
        'Este evento vem de um agendamento ou de outro calendário.',
      );
    }
    await this.prisma.eventoCalendario.delete({ where: { id: eventoId } });
    await this.agenda.cancelar('EVENTO', eventoId);
  }

  private periodo(dados: DadosEvento): { inicio: Date; fim: Date } {
    const inicio = new Date(dados.dataHoraInicio);
    const fim = fimDoEvento(
      inicio,
      dados.dataHoraFim ? new Date(dados.dataHoraFim) : null,
    );
    if (fim <= inicio) {
      throw Erros.dadosInvalidos(
        'dataHoraFim',
        'O fim precisa ser depois do início.',
      );
    }
    return { inicio, fim };
  }

  /** Lembrete com a antecedência do usuário; o padrão é uma hora antes (RN37). */
  private async programarLembrete(evento: {
    id: string;
    petId: string;
    titulo: string;
    tipo: TipoEvento;
    dataHoraInicio: Date;
    local: string | null;
    pet: { nome: string };
  }) {
    const destinatarios = await this.agenda.responsaveisDoPet(evento.petId);
    const hora = evento.dataHoraInicio.toLocaleTimeString('pt-BR', {
      timeZone: 'America/Sao_Paulo',
      hour: '2-digit',
      minute: '2-digit',
    });
    await this.agenda.agendar(
      destinatarios.map((destinatarioId) => ({
        destinatarioId,
        titulo: `${evento.titulo} às ${hora}`,
        mensagem: `Compromisso de ${evento.pet.nome}${evento.local ? ` em ${evento.local}` : ''}.`,
        dataReferencia: evento.dataHoraInicio,
        tipoEvento: evento.tipo,
        origemTipo: 'EVENTO',
        origemId: evento.id,
      })),
    );
  }

  private async garantirSemConflito(
    petId: string,
    novo: { inicio: Date; fim: Date },
    ignorar?: string,
  ) {
    // Eventos podem durar horas: confere os que começaram até um dia antes.
    const desde = new Date(novo.inicio.getTime() - 86_400_000);
    const [eventos, agendamentos] = await Promise.all([
      this.prisma.eventoCalendario.findMany({
        where: {
          petId,
          dataHoraInicio: { gte: desde, lt: novo.fim },
          ...(ignorar ? { id: { not: ignorar } } : {}),
        },
        select: { dataHoraInicio: true, dataHoraFim: true },
      }),
      this.prisma.agendamento.count({
        where: {
          petId,
          status: 'AGENDADO',
          dataHoraInicio: { lt: novo.fim },
          dataHoraFim: { gt: novo.inicio },
        },
      }),
    ]);
    const ocupado =
      agendamentos > 0 ||
      eventos.some((e) =>
        cruzam(novo, {
          inicio: e.dataHoraInicio,
          fim: fimDoEvento(e.dataHoraInicio, e.dataHoraFim),
        }),
      );
    if (ocupado) {
      throw Erros.conflito(
        'RN14_CONFLITO_PET',
        'O pet já tem um compromisso neste horário.',
      );
    }
  }

  private async garantirResponsavel(
    usuario: UsuarioAutenticado,
    petId: string,
  ) {
    const nivel = await this.politicaPet.nivel(usuario, petId);
    if (nivel !== 'RESPONSAVEL_PRINCIPAL' && nivel !== 'RESPONSAVEL')
      throw Erros.naoEncontrado('Pet não encontrado');
  }

  private resposta(e: {
    id: string;
    titulo: string;
    descricao: string | null;
    tipo: TipoEvento;
    dataHoraInicio: Date;
    dataHoraFim: Date | null;
    local: string | null;
    origem: Evento['origem'];
  }): Evento {
    return {
      id: e.id,
      titulo: e.titulo,
      descricao: e.descricao ?? undefined,
      tipo: e.tipo,
      dataHoraInicio: e.dataHoraInicio.toISOString(),
      dataHoraFim: e.dataHoraFim?.toISOString(),
      local: e.local ?? undefined,
      origem: e.origem,
    };
  }
}
