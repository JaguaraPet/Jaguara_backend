import { Injectable } from '@nestjs/common';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import { Erros } from '../../../compartilhado/erros/erro-negocio';
import { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import {
  ADIAMENTO_MAXIMO,
  ADIAMENTO_MINIMO,
  ANTECEDENCIA_MAXIMA,
  configuracaoEfetiva,
  MAXIMO_ANTECEDENCIAS,
  normalizarAntecedencias,
  TIPOS_EVENTO,
} from '../dominio/programacao';
import type { Canal, Configuracao, TipoEvento } from '../dominio/programacao';

export interface Notificacao {
  id: string;
  titulo: string;
  mensagem: string;
  canal: Canal;
  dataProgramada: string;
  dataEnvio?: string;
  status: 'AGENDADA' | 'ENVIADA' | 'FALHOU' | 'CANCELADA';
  /** Aviso recebido que a pessoa já abriu no sino. */
  lida: boolean;
}

/** Lembrete adiado ("lembrar em 15 min"): a origem é o aviso que a pessoa adiou. */
export const ORIGEM_ADIAMENTO = 'ADIAMENTO';

/** Recebido e ainda não aberto: conta no número do sino e do ícone do app. */
export const NAO_LIDA = { status: 'ENVIADA' as const, lidaEm: null };

/** Avisos recebidos ficam na lista por 30 dias; depois o worker apaga (limpeza diária). */
export const DIAS_NA_LISTA = 30;
/** Quantos avisos recebidos e quantos lembretes programados a lista traz. */
const MAXIMO_RECEBIDOS = 100;
const MAXIMO_PROGRAMADOS = 30;

const DIA_MS = 24 * 60 * 60 * 1000;
/** Início da janela da lista: o que foi enviado antes disso não aparece nem conta no sino. */
export const inicioDaLista = (agora: Date) =>
  new Date(agora.getTime() - DIAS_NA_LISTA * DIA_MS);

/** Preferências de notificação (RN37) e a caixa de notificações do usuário (UC-31). */
@Injectable()
export class ConfiguracoesNotificacaoService {
  constructor(private readonly prisma: PrismaService) {}

  /** Uma configuração por tipo de compromisso, com o padrão onde o usuário não mexeu. */
  async listar(usuario: UsuarioAutenticado): Promise<Configuracao[]> {
    const salvas = await this.prisma.configuracaoNotificacao.findMany({
      where: { usuarioId: usuario.sub },
    });
    const porTipo = new Map(salvas.map((c) => [c.tipoEvento, c]));
    return TIPOS_EVENTO.map((tipo) => {
      const c = configuracaoEfetiva(tipo, porTipo.get(tipo));
      return {
        tipoEvento: c.tipoEvento,
        canais: c.canais,
        antecedencias: normalizarAntecedencias(c.antecedencias),
        ativa: c.ativa,
      };
    });
  }

  /**
   * CT-31-01: os canais e as antecedências valem para os lembretes agendados daqui em diante.
   * Dá para pedir mais de um aviso (ex.: 1 dia antes e na hora) e por mais de um canal.
   */
  async salvar(
    usuario: UsuarioAutenticado,
    tipoEvento: TipoEvento,
    dados: { canais: Canal[]; antecedencias: number[]; ativa: boolean },
  ): Promise<Configuracao> {
    const canais = [...new Set(dados.canais)];
    if (canais.length === 0 || canais.some((c) => c === 'SMS')) {
      throw Erros.dadosInvalidos(
        'canais',
        'Escolha no celular, por e-mail ou os dois.',
      );
    }
    const antecedencias = normalizarAntecedencias(dados.antecedencias);
    if (
      antecedencias.length === 0 ||
      antecedencias.length > MAXIMO_ANTECEDENCIAS
    ) {
      throw Erros.dadosInvalidos(
        'antecedencias',
        `Escolha de 1 a ${MAXIMO_ANTECEDENCIAS} horários de aviso.`,
      );
    }
    if (antecedencias.some((m) => m < 0 || m > ANTECEDENCIA_MAXIMA)) {
      throw Erros.dadosInvalidos(
        'antecedencias',
        'Cada aviso vai de na hora até 7 dias antes.',
      );
    }
    const atual = await this.prisma.configuracaoNotificacao.findFirst({
      where: { usuarioId: usuario.sub, tipoEvento },
    });
    const valores = { canais, antecedencias, ativa: dados.ativa };
    const salva = atual
      ? await this.prisma.configuracaoNotificacao.update({
          where: { id: atual.id },
          data: valores,
        })
      : await this.prisma.configuracaoNotificacao.create({
          data: { ...valores, tipoEvento, usuarioId: usuario.sub },
        });
    return {
      tipoEvento: salva.tipoEvento,
      canais: salva.canais,
      antecedencias: salva.antecedencias,
      ativa: salva.ativa,
    };
  }

  /**
   * "Lembrar daqui a 15 min": o aviso recebido volta mais tarde, pelo mesmo canal. Só o dono do
   * aviso adia, e só um aviso já entregue.
   */
  async adiar(
    usuario: UsuarioAutenticado,
    notificacaoId: string,
    minutos: number,
    agora = new Date(),
  ): Promise<Notificacao> {
    if (
      !Number.isInteger(minutos) ||
      minutos < ADIAMENTO_MINIMO ||
      minutos > ADIAMENTO_MAXIMO
    ) {
      throw Erros.dadosInvalidos('minutos', 'Adie de 5 minutos a 1 dia.');
    }
    const original = await this.prisma.notificacao.findUnique({
      where: { id: notificacaoId },
    });
    if (!original || original.destinatarioId !== usuario.sub) {
      throw Erros.naoEncontrado('Aviso não encontrado');
    }
    if (original.status !== 'ENVIADA') {
      throw Erros.conflito(
        'AVISO_NAO_ENTREGUE',
        'Só dá para adiar um aviso que você já recebeu.',
      );
    }
    // Um adiamento por aviso: tocar de novo só troca o horário (não acumula 300 lembretes).
    const chave =
      original.origemTipo === ORIGEM_ADIAMENTO
        ? original.origemId
        : original.id;
    const quando = new Date(agora.getTime() + minutos * 60_000);
    const pendente = await this.prisma.notificacao.findFirst({
      where: {
        destinatarioId: original.destinatarioId,
        origemTipo: ORIGEM_ADIAMENTO,
        origemId: chave,
        status: 'AGENDADA',
      },
    });
    const nova = pendente
      ? await this.prisma.notificacao.update({
          where: { id: pendente.id },
          data: { dataProgramada: quando, tentativas: 0 },
        })
      : await this.prisma.notificacao.create({
          data: {
            destinatarioId: original.destinatarioId,
            titulo: original.titulo,
            mensagem: original.mensagem,
            canal: original.canal,
            origemTipo: ORIGEM_ADIAMENTO,
            origemId: chave,
            dataProgramada: quando,
            status: 'AGENDADA',
            tentativas: 0,
          },
        });
    return this.paraResposta(nova);
  }

  private paraResposta(n: {
    id: string;
    titulo: string;
    mensagem: string;
    canal: Canal;
    dataProgramada: Date;
    dataEnvio: Date | null;
    lidaEm: Date | null;
    status: Notificacao['status'];
  }): Notificacao {
    return {
      id: n.id,
      titulo: n.titulo,
      mensagem: n.mensagem,
      canal: n.canal,
      dataProgramada: n.dataProgramada.toISOString(),
      dataEnvio: n.dataEnvio?.toISOString(),
      status: n.status,
      lida: !!n.lidaEm,
    };
  }

  /** Notificações já enviadas e as próximas, mais recentes primeiro. */
  /**
   * A lista do sino: os avisos recebidos nos últimos 30 dias, do mais novo para o mais antigo,
   * e depois os próximos lembretes, do mais perto para o mais longe. Antes, os dois vinham juntos
   * pela data programada e os lembretes do futuro empurravam os avisos novos para fora da lista.
   */
  async notificacoes(
    usuario: UsuarioAutenticado,
    agora = new Date(),
  ): Promise<Notificacao[]> {
    const [recebidas, programadas] = await Promise.all([
      this.prisma.notificacao.findMany({
        where: {
          destinatarioId: usuario.sub,
          status: 'ENVIADA',
          dataProgramada: { gte: inicioDaLista(agora) },
        },
        orderBy: [{ dataEnvio: 'desc' }, { dataProgramada: 'desc' }],
        take: MAXIMO_RECEBIDOS,
      }),
      this.prisma.notificacao.findMany({
        where: { destinatarioId: usuario.sub, status: 'AGENDADA' },
        orderBy: { dataProgramada: 'asc' },
        take: MAXIMO_PROGRAMADOS,
      }),
    ]);
    return [...recebidas, ...programadas].map((n) => this.paraResposta(n));
  }

  /** Número do sino e do ícone do app: avisos recebidos e ainda não abertos. */
  async naoLidas(
    usuario: UsuarioAutenticado,
    agora = new Date(),
  ): Promise<{ total: number }> {
    const total = await this.prisma.notificacao.count({
      where: {
        destinatarioId: usuario.sub,
        ...NAO_LIDA,
        dataProgramada: { gte: inicioDaLista(agora) },
      },
    });
    return { total };
  }

  /** Abre um aviso: sai da contagem de não lidas. Só o dono marca o próprio aviso. */
  async marcarLida(
    usuario: UsuarioAutenticado,
    notificacaoId: string,
  ): Promise<{ total: number }> {
    const { count } = await this.prisma.notificacao.updateMany({
      where: { id: notificacaoId, destinatarioId: usuario.sub, lidaEm: null },
      data: { lidaEm: new Date() },
    });
    if (count === 0) {
      const existe = await this.prisma.notificacao.count({
        where: { id: notificacaoId, destinatarioId: usuario.sub },
      });
      if (existe === 0) throw Erros.naoEncontrado('Aviso não encontrado');
    }
    return this.naoLidas(usuario);
  }

  /** "Marcar todas como lidas" no sino. */
  async marcarTodasLidas(
    usuario: UsuarioAutenticado,
  ): Promise<{ total: number }> {
    await this.prisma.notificacao.updateMany({
      where: { destinatarioId: usuario.sub, ...NAO_LIDA },
      data: { lidaEm: new Date() },
    });
    return { total: 0 };
  }

  /** Apaga um aviso recebido da lista. Lembrete ainda programado não sai por aqui. */
  async apagar(
    usuario: UsuarioAutenticado,
    notificacaoId: string,
  ): Promise<{ total: number }> {
    const { count } = await this.prisma.notificacao.deleteMany({
      where: {
        id: notificacaoId,
        destinatarioId: usuario.sub,
        status: { not: 'AGENDADA' },
      },
    });
    if (count === 0) throw Erros.naoEncontrado('Aviso não encontrado');
    return this.naoLidas(usuario);
  }

  /** "Apagar as lidas": limpa da lista os avisos recebidos que a pessoa já abriu. */
  async apagarLidas(
    usuario: UsuarioAutenticado,
  ): Promise<{ total: number; apagadas: number }> {
    const { count } = await this.prisma.notificacao.deleteMany({
      where: {
        destinatarioId: usuario.sub,
        status: 'ENVIADA',
        lidaEm: { not: null },
      },
    });
    return { ...(await this.naoLidas(usuario)), apagadas: count };
  }
}
