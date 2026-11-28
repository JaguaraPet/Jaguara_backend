import { Injectable } from '@nestjs/common';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import { Erros } from '../../../compartilhado/erros/erro-negocio';
import { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import { hojeBrasilia } from '../../notificacao/dominio/lembretes';
import { PoliticaAcessoPet } from '../../pet/aplicacao/politica-acesso-pet';
import {
  consumoDoDia,
  diaDoLembrete,
  problemaNaRacao,
  quandoAcaba,
} from '../dominio/racao';

export interface LojaDeRacao {
  empresaId: string;
  nome: string;
}

const DIA = 86_400_000;
const dia = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Quando a ração acaba: o tutor diz o tamanho do pacote e quando abriu; com o consumo do dia
 * (informado, do plano ou a média das refeições), o app calcula o fim e lembra de comprar uns
 * dias antes, levando à loja padrão (uma loja do Jaguara onde ele é cliente) ou só avisando.
 */
@Injectable()
export class RacaoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly politicaPet: PoliticaAcessoPet,
  ) {}

  async ver(usuario: UsuarioAutenticado, petId: string, agora = new Date()) {
    await this.garantir(usuario, petId);
    const hoje = hojeBrasilia(agora);
    const [estoque, lojas, sugerida, consumo] = await Promise.all([
      this.prisma.estoqueRacao.findUnique({
        where: { petId },
        include: { empresa: { select: { nomeFantasia: true } } },
      }),
      this.lojas(usuario),
      this.lojaSugerida(usuario),
      this.consumo(petId, null, agora),
    ]);
    const consumoUsado = estoque?.consumoDiarioGramas
      ? { gramas: estoque.consumoDiarioGramas, origem: 'INFORMADO' as const }
      : consumo;
    return {
      lojas,
      lojaSugerida:
        sugerida && lojas.some((l) => l.empresaId === sugerida)
          ? sugerida
          : lojas[0]?.empresaId,
      consumoDiarioGramas: consumoUsado?.gramas,
      origemDoConsumo: consumoUsado?.origem,
      ...(estoque
        ? {
            estoque: {
              pacoteGramas: estoque.pacoteGramas,
              abertoEm: dia(estoque.abertoEm),
              consumoInformadoGramas: estoque.consumoDiarioGramas ?? undefined,
              empresaId: estoque.empresaId ?? undefined,
              lojaNome: estoque.empresa?.nomeFantasia,
              ...(consumoUsado
                ? quandoAcaba(
                    {
                      pacoteGramas: estoque.pacoteGramas,
                      abertoEm: dia(estoque.abertoEm),
                      consumoDiarioGramas: consumoUsado.gramas,
                    },
                    hoje,
                  )
                : {}),
            },
          }
        : {}),
    };
  }

  async definir(
    usuario: UsuarioAutenticado,
    petId: string,
    dados: {
      pacoteKg: number;
      abertoEm?: string;
      consumoDiarioGramas?: number | null;
      empresaId?: string | null;
    },
    agora = new Date(),
  ) {
    await this.garantir(usuario, petId);
    const hoje = hojeBrasilia(agora);
    const pacoteGramas = Math.round(dados.pacoteKg * 1000);
    const abertoEm = dados.abertoEm ?? hoje;
    const problema = problemaNaRacao({ pacoteGramas, abertoEm }, hoje);
    if (problema) throw Erros.dadosInvalidos(problema.campo, problema.mensagem);
    if (dados.empresaId) {
      const lojas = await this.lojas(usuario);
      if (!lojas.some((l) => l.empresaId === dados.empresaId))
        throw Erros.dadosInvalidos(
          'empresaId',
          'Escolha uma loja do Jaguara onde você é cliente e que venda ração.',
        );
    }
    const consumo = await this.consumo(
      petId,
      dados.consumoDiarioGramas ?? null,
      agora,
    );
    if (!consumo)
      throw Erros.dadosInvalidos(
        'consumoDiarioGramas',
        'Informe quanto o pet come por dia (ou crie o plano alimentar).',
      );
    const valores = {
      pacoteGramas,
      abertoEm: new Date(`${abertoEm}T00:00:00Z`),
      consumoDiarioGramas: dados.consumoDiarioGramas ?? null,
      empresaId: dados.empresaId ?? null,
    };
    const salvo = await this.prisma.estoqueRacao.upsert({
      where: { petId },
      create: { petId, ...valores },
      update: valores,
    });
    await this.agendarLembrete(salvo.id, usuario.sub, consumo.gramas, agora);
    return this.ver(usuario, petId, agora);
  }

  /** "Abri um pacote novo": mesmo tamanho e loja, a conta recomeça hoje. */
  async pacoteNovo(
    usuario: UsuarioAutenticado,
    petId: string,
    agora = new Date(),
  ) {
    await this.garantir(usuario, petId);
    const atual = await this.prisma.estoqueRacao.findUnique({
      where: { petId },
    });
    if (!atual) throw Erros.naoEncontrado('Ração não acompanhada');
    return this.definir(
      usuario,
      petId,
      {
        pacoteKg: atual.pacoteGramas / 1000,
        abertoEm: hojeBrasilia(agora),
        consumoDiarioGramas: atual.consumoDiarioGramas,
        empresaId: atual.empresaId,
      },
      agora,
    );
  }

  async parar(usuario: UsuarioAutenticado, petId: string): Promise<void> {
    await this.garantir(usuario, petId);
    const atual = await this.prisma.estoqueRacao.findUnique({
      where: { petId },
    });
    if (!atual) return;
    await this.prisma.notificacao.deleteMany({
      where: { origemTipo: 'RACAO', origemId: atual.id, status: 'AGENDADA' },
    });
    await this.prisma.estoqueRacao.delete({ where: { petId } });
  }

  /** Lojas do Jaguara onde o tutor é cliente e que vendem ração (produto ativo de alimentação). */
  private async lojas(usuario: UsuarioAutenticado): Promise<LojaDeRacao[]> {
    const empresas = await this.prisma.empresaEnterprise.findMany({
      where: {
        cliente: { some: { tutorId: usuario.sub, ativo: true } },
        produto: {
          some: { categoria: 'ALIMENTACAO', ativo: true, excluidoEm: null },
        },
      },
      select: { id: true, nomeFantasia: true },
      orderBy: { nomeFantasia: 'asc' },
    });
    return empresas.map((e) => ({ empresaId: e.id, nome: e.nomeFantasia }));
  }

  /** A loja do último pedido do tutor (onde ele já compra), para vir marcada. */
  private async lojaSugerida(usuario: UsuarioAutenticado) {
    const ultimo = await this.prisma.pedido.findFirst({
      where: { tutorId: usuario.sub },
      orderBy: { criadoEm: 'desc' },
      select: { empresaId: true },
    });
    return ultimo?.empresaId;
  }

  private async consumo(petId: string, informado: number | null, agora: Date) {
    const [plano, refeicoes] = await Promise.all([
      this.prisma.planoAlimentar.findFirst({
        where: { petId, ativo: true },
        orderBy: { criadoEm: 'desc' },
        select: { metaDiariaGramas: true },
      }),
      this.prisma.registroAlimentacao.findMany({
        where: {
          petId,
          dataHora: { gte: new Date(agora.getTime() - 14 * DIA) },
        },
        select: { dataHora: true, quantidadeGramas: true },
      }),
    ]);
    return consumoDoDia({
      informado,
      metaDoPlano: plano?.metaDiariaGramas.toNumber(),
      refeicoes: refeicoes.map((r) => ({
        dia: hojeBrasilia(r.dataHora),
        gramas: r.quantidadeGramas.toNumber(),
      })),
    });
  }

  /** Troca o lembrete de comprar pelo da conta nova. */
  private async agendarLembrete(
    estoqueId: string,
    tutorId: string,
    consumoGramas: number,
    agora: Date,
  ) {
    await this.prisma.notificacao.deleteMany({
      where: { origemTipo: 'RACAO', origemId: estoqueId, status: 'AGENDADA' },
    });
    const e = await this.prisma.estoqueRacao.findUniqueOrThrow({
      where: { id: estoqueId },
      include: {
        pet: { select: { nome: true } },
        empresa: { select: { nomeFantasia: true } },
      },
    });
    const { acabaEm } = quandoAcaba(
      {
        pacoteGramas: e.pacoteGramas,
        abertoEm: dia(e.abertoEm),
        consumoDiarioGramas: consumoGramas,
      },
      hojeBrasilia(agora),
    );
    const data = `${acabaEm.slice(8, 10)}/${acabaEm.slice(5, 7)}`;
    await this.prisma.notificacao.create({
      data: {
        destinatarioId: tutorId,
        titulo: `Comprar ração de ${e.pet.nome}`,
        mensagem: e.empresa
          ? `A ração de ${e.pet.nome} acaba por volta de ${data}. Reserve na ${e.empresa.nomeFantasia} pelo app.`
          : `A ração de ${e.pet.nome} acaba por volta de ${data}.`,
        canal: 'PUSH',
        dataProgramada: diaDoLembrete(acabaEm, agora),
        status: 'AGENDADA',
        tentativas: 0,
        origemTipo: 'RACAO',
        origemId: estoqueId,
      },
    });
  }

  private async garantir(usuario: UsuarioAutenticado, petId: string) {
    const nivel = await this.politicaPet.nivel(usuario, petId);
    if (nivel !== 'RESPONSAVEL_PRINCIPAL' && nivel !== 'RESPONSAVEL')
      throw Erros.naoEncontrado('Pet não encontrado');
  }
}
