import { Injectable } from '@nestjs/common';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import { Erros } from '../../../compartilhado/erros/erro-negocio';
import { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import { hojeBrasilia } from '../../notificacao/dominio/lembretes';
import { PoliticaAcessoPet } from '../../pet/aplicacao/politica-acesso-pet';
import {
  distanciaDoTrajeto,
  limparTrajeto,
  marcaValida,
  problemaNoPasseio,
} from '../dominio/passeio';
import type { Marca, Ponto } from '../dominio/passeio';
import { ocorreEm } from '../dominio/rotina';

export interface Passeio {
  id: string;
  inicio: string;
  fim: string;
  duracaoSegundos: number;
  distanciaMetros: number;
  trajeto: Ponto[];
  marcas: Marca[];
  observacao?: string;
  quem?: string;
}

const DIA = 86_400_000;

/**
 * Passeios gravados pelo GPS (família e pet sitter): tempo, distância, trajeto e as marcas de
 * xixi e cocô. Salvar um passeio marca a rotina de Passeio do dia. O trajeto fica na família.
 */
@Injectable()
export class PasseiosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly politicaPet: PoliticaAcessoPet,
  ) {}

  async listar(
    usuario: UsuarioAutenticado,
    petId: string,
    agora = new Date(),
  ): Promise<{
    passeios: Passeio[];
    semana: { passeios: number; metros: number; segundos: number };
  }> {
    await this.garantir(usuario, petId);
    const lista = await this.prisma.passeio.findMany({
      where: { petId, inicio: { gte: new Date(agora.getTime() - 60 * DIA) } },
      orderBy: { inicio: 'desc' },
      include: { tutor: { select: { nome: true } } },
    });
    const semana = lista.filter(
      (p) => p.inicio.getTime() >= agora.getTime() - 7 * DIA,
    );
    return {
      passeios: lista.map((p) => this.resposta(p)),
      semana: {
        passeios: semana.length,
        metros: semana.reduce((s, p) => s + p.distanciaMetros, 0),
        segundos: semana.reduce((s, p) => s + p.duracaoSegundos, 0),
      },
    };
  }

  async registrar(
    usuario: UsuarioAutenticado,
    petId: string,
    dados: {
      inicio: string;
      fim: string;
      duracaoSegundos?: number;
      trajeto: unknown[];
      marcas?: Marca[];
      observacao?: string;
    },
    agora = new Date(),
  ): Promise<Passeio> {
    await this.garantir(usuario, petId);
    const inicio = new Date(dados.inicio);
    const fim = new Date(dados.fim);
    const problema = problemaNoPasseio({ inicio, fim }, agora);
    if (problema) throw Erros.dadosInvalidos(problema.campo, problema.mensagem);
    const trajeto = limparTrajeto(dados.trajeto);
    const total = Math.round((fim.getTime() - inicio.getTime()) / 1000);
    // Com pausa, o app manda o tempo andando; nunca mais que o total.
    const duracao = Math.min(dados.duracaoSegundos ?? total, total);
    const marcas = (dados.marcas ?? []).filter(marcaValida).slice(0, 100);
    const criado = await this.prisma.passeio.create({
      data: {
        petId,
        tutorId: usuario.sub,
        inicio,
        fim,
        duracaoSegundos: duracao,
        distanciaMetros: distanciaDoTrajeto(trajeto),
        trajeto,
        marcas: marcas.map((m) => ({
          tipo: m.tipo,
          ...(typeof m.lat === 'number' ? { lat: m.lat, lng: m.lng } : {}),
          em: m.em,
        })),
        observacao: dados.observacao?.trim() || null,
      },
      include: { tutor: { select: { nome: true } } },
    });
    await this.marcarRotinaDePasseio(usuario, petId, fim);
    return this.resposta(criado);
  }

  async excluir(
    usuario: UsuarioAutenticado,
    petId: string,
    passeioId: string,
  ): Promise<void> {
    await this.garantir(usuario, petId);
    const { count } = await this.prisma.passeio.deleteMany({
      where: { id: passeioId, petId },
    });
    if (count === 0) throw Erros.naoEncontrado('Passeio');
  }

  /** A rotina de Passeio de hoje ganha o "feito" no primeiro horário ainda em aberto. */
  private async marcarRotinaDePasseio(
    usuario: UsuarioAutenticado,
    petId: string,
    fim: Date,
  ) {
    const data = hojeBrasilia(fim);
    const rotinas = await this.prisma.rotina.findMany({
      where: { petId, ativa: true, tipo: 'PASSEIO' },
      include: { registros: { where: { data: new Date(data) } } },
    });
    for (const r of rotinas) {
      if (
        !ocorreEm(
          {
            frequencia: r.frequencia,
            intervaloDias: r.intervaloDias,
            diasSemana: r.diasSemana,
            dataInicio: r.dataInicio.toISOString().slice(0, 10),
          },
          data,
        )
      )
        continue;
      const horario = (r.horarios.length ? r.horarios : ['']).find(
        (h) => !r.registros.some((g) => g.horario === h),
      );
      if (horario === undefined) continue;
      await this.prisma.registroRotina.create({
        data: {
          rotinaId: r.id,
          data: new Date(data),
          horario,
          feitoPorId: usuario.sub,
        },
      });
      return;
    }
  }

  private async garantir(usuario: UsuarioAutenticado, petId: string) {
    if (!(await this.politicaPet.podeCuidar(usuario, petId)))
      throw Erros.naoEncontrado('Pet não encontrado');
  }

  private resposta(p: {
    id: string;
    inicio: Date;
    fim: Date;
    duracaoSegundos: number;
    distanciaMetros: number;
    trajeto: unknown;
    marcas: unknown;
    observacao: string | null;
    tutor: { nome: string } | null;
  }): Passeio {
    return {
      id: p.id,
      inicio: p.inicio.toISOString(),
      fim: p.fim.toISOString(),
      duracaoSegundos: p.duracaoSegundos,
      distanciaMetros: p.distanciaMetros,
      trajeto: (p.trajeto as Ponto[]) ?? [],
      marcas: (p.marcas as Marca[]) ?? [],
      observacao: p.observacao ?? undefined,
      quem: p.tutor?.nome.split(' ')[0],
    };
  }
}
