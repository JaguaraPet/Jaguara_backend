import { Injectable } from '@nestjs/common';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import { Erros } from '../../../compartilhado/erros/erro-negocio';
import { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import { hojeBrasilia } from '../../notificacao/dominio/lembretes';
import { periodoCurto, problemaNoCuidado } from '../dominio/cuidado';
import type { EscopoCuidado } from '../dominio/cuidado';
import { PoliticaAcessoPet } from './politica-acesso-pet';

export interface Cuidado {
  id: string;
  petId: string;
  petNome: string;
  /** Quem cuida (o pet sitter). */
  sitterNome: string;
  convidadoPorNome: string;
  inicio: string;
  fim: string;
  escopos: EscopoCuidado[];
  status: 'PENDENTE' | 'ACEITO' | 'RECUSADO' | 'ENCERRADO';
  /** ACEITO e dentro do período. */
  emAndamento: boolean;
}

const dia = (d: Date) => d.toISOString().slice(0, 10);
const data = (s: string) => new Date(`${s}T00:00:00Z`);
const primeiro = (nome: string) => nome.split(' ')[0];
const INCLUIR = {
  pet: { select: { nome: true } },
  tutor: { select: { nome: true } },
  convidadoPor: { select: { nome: true } },
} as const;

/**
 * Pet sitter por um período: o responsável principal convida um tutor do Jaguara pelo e-mail,
 * com as datas e o que ele vê. Só depois do aceite, e só no período, o sitter cuida do dia a
 * dia (rotinas e remédios, e o que foi liberado). No fim, o acesso acaba sozinho.
 */
@Injectable()
export class CuidadosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly politica: PoliticaAcessoPet,
  ) {}

  /** Os cuidados do pet, para a família. */
  async doPet(usuario: UsuarioAutenticado, petId: string): Promise<Cuidado[]> {
    const nivel = await this.politica.nivel(usuario, petId);
    if (nivel !== 'RESPONSAVEL_PRINCIPAL' && nivel !== 'RESPONSAVEL')
      throw Erros.naoEncontrado('Pet não encontrado');
    const lista = await this.prisma.cuidadoTemporario.findMany({
      where: { petId },
      orderBy: { inicio: 'desc' },
      include: INCLUIR,
    });
    return lista.map((c) => this.resposta(c));
  }

  async convidar(
    usuario: UsuarioAutenticado,
    petId: string,
    dados: {
      email: string;
      inicio: string;
      fim: string;
      escopos: EscopoCuidado[];
    },
    agora = new Date(),
  ): Promise<Cuidado> {
    if ((await this.politica.nivel(usuario, petId)) !== 'RESPONSAVEL_PRINCIPAL')
      throw Erros.semPermissao(
        'Só o responsável principal chama um pet sitter.',
      );
    const problema = problemaNoCuidado(dados, hojeBrasilia(agora));
    if (problema) throw Erros.dadosInvalidos(problema.campo, problema.mensagem);
    const sitter = await this.prisma.usuario.findUnique({
      where: { email: dados.email.trim().toLowerCase() },
      select: { id: true, status: true, tutor: { select: { id: true } } },
    });
    if (!sitter?.tutor || sitter.status !== 'ATIVA')
      throw Erros.naoEncontrado(
        'Não há tutor ativo com este e-mail. Peça para a pessoa criar a conta no app, ou mande a ficha por e-mail em Compartilhar perfil.',
      );
    if (sitter.id === usuario.sub)
      throw Erros.dadosInvalidos('email', 'Convide outra pessoa.');
    const responsavel = await this.prisma.responsavelPet.count({
      where: { petId, tutorId: sitter.id, ativo: true },
    });
    if (responsavel)
      throw Erros.conflito(
        'JA_RESPONSAVEL',
        'Esta pessoa já é responsável pelo pet.',
      );
    const encosta = await this.prisma.cuidadoTemporario.count({
      where: {
        petId,
        tutorId: sitter.id,
        status: { in: ['PENDENTE', 'ACEITO'] },
        inicio: { lte: data(dados.fim) },
        fim: { gte: data(dados.inicio) },
      },
    });
    if (encosta)
      throw Erros.conflito(
        'CUIDADO_NO_PERIODO',
        'Esta pessoa já tem um convite ou cuidado nestas datas.',
      );
    const criado = await this.prisma.cuidadoTemporario.create({
      data: {
        petId,
        tutorId: sitter.id,
        convidadoPorId: usuario.sub,
        inicio: data(dados.inicio),
        fim: data(dados.fim),
        escopos: [...new Set(dados.escopos)],
      },
      include: INCLUIR,
    });
    await this.avisar(
      sitter.id,
      criado.id,
      `Convite para cuidar de ${criado.pet.nome}`,
      `${primeiro(criado.convidadoPor.nome)} chamou você para cuidar de ${criado.pet.nome} de ${periodoCurto(dados.inicio, dados.fim)}. Aceite ou recuse no Início do app.`,
      agora,
      true,
    );
    return this.resposta(criado, agora);
  }

  /** Convites e cuidados de quem é pet sitter (do fim de hoje em diante). */
  async meus(
    usuario: UsuarioAutenticado,
    agora = new Date(),
  ): Promise<Cuidado[]> {
    const lista = await this.prisma.cuidadoTemporario.findMany({
      where: {
        tutorId: usuario.sub,
        status: { in: ['PENDENTE', 'ACEITO'] },
        fim: { gte: data(hojeBrasilia(agora)) },
      },
      orderBy: { inicio: 'asc' },
      include: INCLUIR,
    });
    return lista.map((c) => this.resposta(c, agora));
  }

  async responder(
    usuario: UsuarioAutenticado,
    cuidadoId: string,
    aceitar: boolean,
    agora = new Date(),
  ): Promise<Cuidado> {
    const atual = await this.prisma.cuidadoTemporario.findFirst({
      where: { id: cuidadoId, tutorId: usuario.sub },
    });
    if (!atual) throw Erros.naoEncontrado('Convite não encontrado');
    if (atual.status !== 'PENDENTE')
      throw Erros.conflito(
        'CONVITE_RESPONDIDO',
        'Este convite já foi respondido.',
      );
    if (dia(atual.fim) < hojeBrasilia(agora))
      throw Erros.conflito(
        'CONVITE_VENCIDO',
        'O período deste convite já passou.',
      );
    const salvo = await this.prisma.cuidadoTemporario.update({
      where: { id: cuidadoId },
      data: { status: aceitar ? 'ACEITO' : 'RECUSADO', respondidoEm: agora },
      include: INCLUIR,
    });
    const quem = primeiro(salvo.tutor.nome);
    const periodo = periodoCurto(dia(salvo.inicio), dia(salvo.fim));
    await this.avisar(
      salvo.convidadoPorId,
      salvo.id,
      aceitar
        ? `${quem} vai cuidar de ${salvo.pet.nome}`
        : `${quem} recusou o convite`,
      aceitar
        ? `${quem} aceitou cuidar de ${salvo.pet.nome} de ${periodo}. Você vê no Início o que ${quem} fizer.`
        : `${quem} não vai poder cuidar de ${salvo.pet.nome} de ${periodo}.`,
      agora,
    );
    if (aceitar) {
      // No dia seguinte ao fim, os dois sabem que o acesso acabou.
      const acabou = new Date(`${dia(salvo.fim)}T09:00:00-03:00`);
      acabou.setUTCDate(acabou.getUTCDate() + 1);
      for (const destino of [salvo.tutorId, salvo.convidadoPorId]) {
        await this.avisar(
          destino,
          salvo.id,
          `Fim do cuidado de ${salvo.pet.nome}`,
          `O período de ${quem} com ${salvo.pet.nome} (${periodo}) terminou, e o acesso do pet sitter acabou.`,
          acabou,
        );
      }
    }
    return this.resposta(salvo, agora);
  }

  /** O principal encerra antes (ou cancela o convite); o sitter perde o acesso na hora. */
  async encerrar(
    usuario: UsuarioAutenticado,
    petId: string,
    cuidadoId: string,
    agora = new Date(),
  ): Promise<void> {
    if ((await this.politica.nivel(usuario, petId)) !== 'RESPONSAVEL_PRINCIPAL')
      throw Erros.semPermissao('Só o responsável principal encerra o cuidado.');
    const atual = await this.prisma.cuidadoTemporario.findFirst({
      where: { id: cuidadoId, petId },
      include: INCLUIR,
    });
    if (!atual) throw Erros.naoEncontrado('Cuidado não encontrado');
    if (atual.status === 'ENCERRADO' || atual.status === 'RECUSADO') return;
    await this.prisma.cuidadoTemporario.update({
      where: { id: cuidadoId },
      data: { status: 'ENCERRADO' },
    });
    // Tira o aviso de fim que estava agendado e avisa o sitter agora.
    await this.prisma.notificacao.deleteMany({
      where: { origemTipo: 'CUIDADO', origemId: cuidadoId, status: 'AGENDADA' },
    });
    await this.avisar(
      atual.tutorId,
      cuidadoId,
      `Cuidado de ${atual.pet.nome} encerrado`,
      `${primeiro(atual.convidadoPor.nome)} encerrou o cuidado de ${atual.pet.nome}. Obrigado pela ajuda!`,
      agora,
    );
  }

  /** Aviso no celular (e por e-mail, no convite). */
  private async avisar(
    destinatarioId: string,
    cuidadoId: string,
    titulo: string,
    mensagem: string,
    quando: Date,
    comEmail = false,
  ) {
    for (const canal of comEmail
      ? (['PUSH', 'EMAIL'] as const)
      : (['PUSH'] as const)) {
      await this.prisma.notificacao.create({
        data: {
          destinatarioId,
          titulo,
          mensagem,
          canal,
          dataProgramada: quando,
          status: 'AGENDADA',
          tentativas: 0,
          origemTipo: 'CUIDADO',
          origemId: cuidadoId,
        },
      });
    }
  }

  private resposta(
    c: {
      id: string;
      petId: string;
      inicio: Date;
      fim: Date;
      escopos: string[];
      status: Cuidado['status'];
      pet: { nome: string };
      tutor: { nome: string };
      convidadoPor: { nome: string };
    },
    agora = new Date(),
  ): Cuidado {
    const hoje = hojeBrasilia(agora);
    return {
      id: c.id,
      petId: c.petId,
      petNome: c.pet.nome,
      sitterNome: primeiro(c.tutor.nome),
      convidadoPorNome: primeiro(c.convidadoPor.nome),
      inicio: dia(c.inicio),
      fim: dia(c.fim),
      escopos: c.escopos as EscopoCuidado[],
      status: c.status,
      emAndamento:
        c.status === 'ACEITO' && dia(c.inicio) <= hoje && hoje <= dia(c.fim),
    };
  }
}
