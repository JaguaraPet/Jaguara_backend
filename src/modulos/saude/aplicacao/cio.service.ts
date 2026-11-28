import { Injectable } from '@nestjs/common';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import { Erros } from '../../../compartilhado/erros/erro-negocio';
import { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import { hojeBrasilia } from '../../notificacao/dominio/lembretes';
import { PoliticaAcessoPet } from '../../pet/aplicacao/politica-acesso-pet';
import { problemaNoCiclo, resumoDoCio } from '../dominio/cio';
import type { ResumoDoCio } from '../dominio/cio';

export interface CicloDoCio {
  id: string;
  inicio: string;
  fim?: string;
  /** Dias do ciclo (até hoje, se ainda em andamento). */
  dias: number;
  observacao?: string;
  quem?: string;
}

const dia = (d: Date) => d.toISOString().slice(0, 10);
const data = (s: string) => new Date(`${s}T00:00:00Z`);

/** Registro do cio das fêmeas (início e fim) com a média dos ciclos; sem orientação médica. */
@Injectable()
export class CioService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly politicaPet: PoliticaAcessoPet,
  ) {}

  async listar(
    usuario: UsuarioAutenticado,
    petId: string,
    agora = new Date(),
  ): Promise<{ ciclos: CicloDoCio[]; resumo: ResumoDoCio }> {
    await this.garantirResponsavel(usuario, petId);
    const hoje = hojeBrasilia(agora);
    const ciclos = await this.prisma.registroCio.findMany({
      where: { petId },
      orderBy: { inicio: 'desc' },
      include: { tutor: { select: { nome: true } } },
    });
    return {
      ciclos: ciclos.map((c) => this.resposta(c, hoje)),
      resumo: resumoDoCio(
        ciclos.map((c) => ({
          inicio: dia(c.inicio),
          fim: c.fim && dia(c.fim),
        })),
        hoje,
      ),
    };
  }

  async registrar(
    usuario: UsuarioAutenticado,
    petId: string,
    dados: { inicio: string; fim?: string; observacao?: string },
    agora = new Date(),
  ): Promise<CicloDoCio> {
    await this.garantirResponsavel(usuario, petId);
    const pet = await this.prisma.pet.findUnique({
      where: { id: petId },
      select: { sexo: true, castrado: true },
    });
    if (pet?.sexo !== 'FEMEA')
      throw Erros.dadosInvalidos('petId', 'O registro do cio é para fêmeas.');
    if (pet.castrado)
      throw Erros.dadosInvalidos(
        'petId',
        'O cadastro diz que ela é castrada. Se não for, corrija em Editar dados.',
      );
    const hoje = hojeBrasilia(agora);
    const outros = await this.outros(petId);
    const problema = problemaNoCiclo(dados, outros, hoje);
    if (problema) throw Erros.dadosInvalidos(problema.campo, problema.mensagem);
    const criado = await this.prisma.registroCio.create({
      data: {
        petId,
        inicio: data(dados.inicio),
        fim: dados.fim ? data(dados.fim) : null,
        observacao: dados.observacao?.trim() || null,
        tutorId: usuario.sub,
      },
      include: { tutor: { select: { nome: true } } },
    });
    return this.resposta(criado, hoje);
  }

  /** Marca o fim (ou corrige as datas e a observação) de um ciclo. */
  async alterar(
    usuario: UsuarioAutenticado,
    petId: string,
    cicloId: string,
    dados: { inicio?: string; fim?: string | null; observacao?: string },
    agora = new Date(),
  ): Promise<CicloDoCio> {
    await this.garantirResponsavel(usuario, petId);
    const atual = await this.prisma.registroCio.findFirst({
      where: { id: cicloId, petId },
    });
    if (!atual) throw Erros.naoEncontrado('Registro do cio');
    const hoje = hojeBrasilia(agora);
    const novo = {
      inicio: dados.inicio ?? dia(atual.inicio),
      fim: dados.fim === undefined ? atual.fim && dia(atual.fim) : dados.fim,
    };
    const outros = await this.outros(petId, cicloId);
    const problema = problemaNoCiclo(novo, outros, hoje);
    if (problema) throw Erros.dadosInvalidos(problema.campo, problema.mensagem);
    const salvo = await this.prisma.registroCio.update({
      where: { id: cicloId },
      data: {
        inicio: data(novo.inicio),
        fim: novo.fim ? data(novo.fim) : null,
        ...(dados.observacao !== undefined
          ? { observacao: dados.observacao.trim() || null }
          : {}),
      },
      include: { tutor: { select: { nome: true } } },
    });
    return this.resposta(salvo, hoje);
  }

  async excluir(
    usuario: UsuarioAutenticado,
    petId: string,
    cicloId: string,
  ): Promise<void> {
    await this.garantirResponsavel(usuario, petId);
    const { count } = await this.prisma.registroCio.deleteMany({
      where: { id: cicloId, petId },
    });
    if (count === 0) throw Erros.naoEncontrado('Registro do cio');
  }

  private async outros(petId: string, exceto?: string) {
    const lista = await this.prisma.registroCio.findMany({
      where: { petId, ...(exceto ? { id: { not: exceto } } : {}) },
      select: { inicio: true, fim: true },
    });
    return lista.map((c) => ({
      inicio: dia(c.inicio),
      fim: c.fim && dia(c.fim),
    }));
  }

  private async garantirResponsavel(
    usuario: UsuarioAutenticado,
    petId: string,
  ) {
    const nivel = await this.politicaPet.nivel(usuario, petId);
    if (nivel !== 'RESPONSAVEL_PRINCIPAL' && nivel !== 'RESPONSAVEL')
      throw Erros.naoEncontrado('Pet não encontrado');
  }

  private resposta(
    c: {
      id: string;
      inicio: Date;
      fim: Date | null;
      observacao: string | null;
      tutor?: { nome: string } | null;
    },
    hoje: string,
  ): CicloDoCio {
    const fim = c.fim ? dia(c.fim) : undefined;
    return {
      id: c.id,
      inicio: dia(c.inicio),
      fim,
      dias:
        Math.round(
          (Date.parse(fim ?? hoje) - Date.parse(dia(c.inicio))) / 86_400_000,
        ) + 1,
      observacao: c.observacao ?? undefined,
      quem: c.tutor?.nome.split(' ')[0],
    };
  }
}
