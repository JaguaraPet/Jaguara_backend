import { Injectable } from '@nestjs/common';
import { garantirMesmaEmpresa } from '../../../compartilhado/auth/escopo-empresa';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import { Erros } from '../../../compartilhado/erros/erro-negocio';
import { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import {
  caiNoHorario,
  DiaSemana,
  hora,
  horaValida,
  minutos,
  sobrepoeNaSemana,
} from '../dominio/horarios';

export interface HorarioEntrada {
  diaSemana: DiaSemana;
  horaInicio: string;
  horaFim: string;
  funcionarioId?: string;
  recursoId?: string;
}

export interface Horario extends HorarioEntrada {
  id: string;
}

const paraTime = (hhmm: string) => new Date(`1970-01-01T${hhmm}:00Z`);
const deTime = (d: Date) => hora(d.getUTCHours() * 60 + d.getUTCMinutes());

/** Horários de atuação de profissionais e recursos (UC-24). */
@Injectable()
export class HorariosService {
  constructor(private readonly prisma: PrismaService) {}

  async listar(
    usuario: UsuarioAutenticado,
    empresaId: string,
  ): Promise<Horario[]> {
    garantirMesmaEmpresa(usuario, empresaId);
    const horarios = await this.prisma.horarioAtuacao.findMany({
      where: {
        OR: [{ funcionario: { empresaId } }, { recurso: { empresaId } }],
      },
      orderBy: [{ diaSemana: 'asc' }, { horaInicio: 'asc' }],
    });
    return horarios.map((h) => this.resposta(h));
  }

  /** CT-24-01: registra o horário; recusa sobreposição com outro horário do mesmo dono (RN29). */
  async criar(
    usuario: UsuarioAutenticado,
    empresaId: string,
    dados: HorarioEntrada,
  ): Promise<Horario> {
    garantirMesmaEmpresa(usuario, empresaId);
    if (!!dados.funcionarioId === !!dados.recursoId) {
      throw Erros.dadosInvalidos(
        'funcionarioId',
        'Informe o profissional ou o recurso, só um dos dois (RC-20).',
      );
    }
    this.validarHoras(dados.horaInicio, dados.horaFim);
    if (dados.funcionarioId) {
      const funcionario = await this.prisma.funcionarioEnterprise.findUnique({
        where: { id: dados.funcionarioId },
      });
      if (
        !funcionario ||
        funcionario.empresaId !== empresaId ||
        !funcionario.ativo
      ) {
        throw Erros.dadosInvalidos(
          'funcionarioId',
          'Escolha um profissional ativo da sua empresa.',
        );
      }
    } else {
      const recurso = await this.prisma.recurso.findUnique({
        where: { id: dados.recursoId },
      });
      if (!recurso || recurso.empresaId !== empresaId || !recurso.ativo) {
        throw Erros.dadosInvalidos(
          'recursoId',
          'Escolha um recurso ativo da sua empresa.',
        );
      }
    }
    await this.garantirSemSobreposicao(dados);
    const criado = await this.prisma.horarioAtuacao.create({
      data: {
        diaSemana: dados.diaSemana,
        horaInicio: paraTime(dados.horaInicio),
        horaFim: paraTime(dados.horaFim),
        funcionarioId: dados.funcionarioId,
        recursoId: dados.recursoId,
      },
    });
    return this.resposta(criado);
  }

  /**
   * UC-24 FA8: muda o dia e as horas de um horário; o dono não muda. Recusa sobreposição com
   * outro horário do mesmo dono (RN29).
   */
  async alterar(
    usuario: UsuarioAutenticado,
    horarioId: string,
    dados: { diaSemana: DiaSemana; horaInicio: string; horaFim: string },
  ): Promise<Horario> {
    const atual = await this.buscar(usuario, horarioId);
    this.validarHoras(dados.horaInicio, dados.horaFim);
    await this.garantirSemSobreposicao(
      {
        diaSemana: dados.diaSemana,
        horaInicio: dados.horaInicio,
        horaFim: dados.horaFim,
        funcionarioId: atual.funcionarioId ?? undefined,
        recursoId: atual.recursoId ?? undefined,
      },
      horarioId,
    );
    const alterado = await this.prisma.horarioAtuacao.update({
      where: { id: horarioId },
      data: {
        diaSemana: dados.diaSemana,
        horaInicio: paraTime(dados.horaInicio),
        horaFim: paraTime(dados.horaFim),
      },
    });
    return this.resposta(alterado);
  }

  /**
   * UC-24 FA9: quantos agendamentos futuros do dono caem neste horário, para avisar antes de
   * remover ou mudar. Os agendamentos continuam valendo; só a disponibilidade nova muda.
   */
  async agendamentosNoHorario(
    usuario: UsuarioAutenticado,
    horarioId: string,
    agora = new Date(),
  ): Promise<{ agendamentosFuturos: number }> {
    const h = await this.buscar(usuario, horarioId);
    const futuros = await this.prisma.agendamento.findMany({
      where: {
        status: 'AGENDADO',
        dataHoraInicio: { gt: agora },
        ...(h.funcionarioId
          ? { profissionalId: h.funcionarioId }
          : { recursoId: h.recursoId }),
      },
      select: { dataHoraInicio: true },
    });
    const janela = {
      diaSemana: h.diaSemana,
      inicio: minutos(deTime(h.horaInicio)),
      fim: minutos(deTime(h.horaFim)),
    };
    return {
      agendamentosFuturos: futuros.filter((a) =>
        caiNoHorario(a.dataHoraInicio, janela),
      ).length,
    };
  }

  async remover(usuario: UsuarioAutenticado, horarioId: string): Promise<void> {
    await this.buscar(usuario, horarioId);
    await this.prisma.horarioAtuacao.delete({ where: { id: horarioId } });
  }

  private async buscar(usuario: UsuarioAutenticado, horarioId: string) {
    const horario = await this.prisma.horarioAtuacao.findUnique({
      where: { id: horarioId },
      include: { funcionario: true, recurso: true },
    });
    if (!horario) throw Erros.naoEncontrado('Horário não encontrado');
    garantirMesmaEmpresa(
      usuario,
      horario.funcionario?.empresaId ?? horario.recurso!.empresaId,
    );
    return horario;
  }

  /** O fim antes do início ou igual a ele é plantão (UC-24 FA7), então só o formato é conferido. */
  private validarHoras(horaInicio: string, horaFim: string) {
    if (!horaValida(horaInicio) || !horaValida(horaFim)) {
      throw Erros.dadosInvalidos(
        'horaFim',
        'Informe as horas de 00:00 a 23:59.',
      );
    }
  }

  private async garantirSemSobreposicao(
    dados: HorarioEntrada,
    ignorar?: string,
  ) {
    // Todos os dias do dono, porque um plantão de um dia pode entrar no seguinte.
    const existentes = await this.prisma.horarioAtuacao.findMany({
      where: {
        ...(dados.funcionarioId
          ? { funcionarioId: dados.funcionarioId }
          : { recursoId: dados.recursoId }),
        ...(ignorar ? { id: { not: ignorar } } : {}),
      },
    });
    const novo = {
      diaSemana: dados.diaSemana,
      inicio: minutos(dados.horaInicio),
      fim: minutos(dados.horaFim),
    };
    const conflito = existentes.some((h) =>
      sobrepoeNaSemana(novo, {
        diaSemana: h.diaSemana,
        inicio: minutos(deTime(h.horaInicio)),
        fim: minutos(deTime(h.horaFim)),
      }),
    );
    if (conflito) {
      throw Erros.conflito(
        'HORARIO_SOBREPOSTO',
        'Já existe um horário de atuação neste intervalo.',
      );
    }
  }

  private resposta(h: {
    id: string;
    diaSemana: DiaSemana;
    horaInicio: Date;
    horaFim: Date;
    funcionarioId: string | null;
    recursoId: string | null;
  }): Horario {
    return {
      id: h.id,
      diaSemana: h.diaSemana,
      horaInicio: deTime(h.horaInicio),
      horaFim: deTime(h.horaFim),
      ...(h.funcionarioId ? { funcionarioId: h.funcionarioId } : {}),
      ...(h.recursoId ? { recursoId: h.recursoId } : {}),
    };
  }
}
