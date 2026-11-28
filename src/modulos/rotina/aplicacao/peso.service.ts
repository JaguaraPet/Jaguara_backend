import { Injectable } from '@nestjs/common';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import { Erros } from '../../../compartilhado/erros/erro-negocio';
import { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import { hojeBrasilia } from '../../notificacao/dominio/lembretes';
import { PoliticaAcessoPet } from '../../pet/aplicacao/politica-acesso-pet';
import { problemaNoPeso } from '../dominio/peso';

export interface RegistroPeso {
  id: string;
  /** Dia da pesagem (AAAA-MM-DD). */
  data: string;
  pesoKg: number;
  observacao?: string;
  /** Primeiro nome de quem pesou na família, ou o nome da clínica. */
  quem?: string;
  /** FAMILIA ou EMPRESA (pesado pela clínica no atendimento): muda a cor do ponto na curva. */
  origem: 'FAMILIA' | 'EMPRESA';
}

const COM_QUEM = {
  tutor: { select: { nome: true } },
  empresa: { select: { nomeFantasia: true } },
} as const;

/**
 * Peso do pet ao longo do tempo: um registro por dia, que forma a curva no app. O registro mais
 * recente é o peso do cadastro do pet. Só registra: dizer se o pet está acima ou abaixo do peso
 * é com o veterinário.
 */
@Injectable()
export class PesoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly politicaPet: PoliticaAcessoPet,
  ) {}

  async listar(
    usuario: UsuarioAutenticado,
    petId: string,
  ): Promise<{ pesos: RegistroPeso[] }> {
    await this.garantirResponsavel(usuario, petId, true);
    const pesos = await this.prisma.registroPeso.findMany({
      where: { petId },
      orderBy: { data: 'asc' },
      include: COM_QUEM,
    });
    return { pesos: pesos.map((p) => this.resposta(p)) };
  }

  /** Pesar de novo no mesmo dia troca o peso daquele dia. */
  async registrar(
    usuario: UsuarioAutenticado,
    petId: string,
    dados: { pesoKg: number; data?: string; observacao?: string },
    agora = new Date(),
  ): Promise<RegistroPeso> {
    await this.garantirResponsavel(usuario, petId, true);
    const hoje = hojeBrasilia(agora);
    const data = dados.data ?? hoje;
    const problema = problemaNoPeso(dados.pesoKg, data, hoje);
    if (problema) throw Erros.dadosInvalidos(problema.campo, problema.mensagem);
    const dia = new Date(`${data}T00:00:00Z`);
    const valores = {
      pesoKg: dados.pesoKg,
      observacao: dados.observacao?.trim() || null,
      tutorId: usuario.sub,
      empresaId: null,
    };
    const salvo = await this.prisma.registroPeso.upsert({
      where: { petId_data: { petId, data: dia } },
      create: { petId, data: dia, ...valores },
      update: valores,
      include: COM_QUEM,
    });
    await this.atualizarPesoDoPet(petId);
    return this.resposta(salvo);
  }

  async excluir(
    usuario: UsuarioAutenticado,
    petId: string,
    registroId: string,
  ): Promise<void> {
    await this.garantirResponsavel(usuario, petId);
    const { count } = await this.prisma.registroPeso.deleteMany({
      where: { id: registroId, petId },
    });
    if (count === 0) throw Erros.naoEncontrado('Registro de peso');
    await this.atualizarPesoDoPet(petId);
  }

  /** O peso do cadastro acompanha o registro mais recente. */
  private async atualizarPesoDoPet(petId: string) {
    const ultimo = await this.prisma.registroPeso.findFirst({
      where: { petId },
      orderBy: { data: 'desc' },
      select: { pesoKg: true },
    });
    if (ultimo)
      await this.prisma.pet.update({
        where: { id: petId },
        data: { pesoKg: ultimo.pesoKg },
      });
  }

  /** Com sitter = true, o pet sitter com o escopo PESO também passa (ver e registrar). */
  private async garantirResponsavel(
    usuario: UsuarioAutenticado,
    petId: string,
    sitter = false,
  ) {
    const pode = sitter
      ? await this.politicaPet.podeCuidar(usuario, petId, 'PESO')
      : ['RESPONSAVEL_PRINCIPAL', 'RESPONSAVEL'].includes(
          await this.politicaPet.nivel(usuario, petId),
        );
    if (!pode) throw Erros.naoEncontrado('Pet não encontrado');
  }

  private resposta(p: {
    id: string;
    data: Date;
    pesoKg: { toNumber(): number };
    observacao: string | null;
    tutor: { nome: string } | null;
    empresa: { nomeFantasia: string } | null;
  }): RegistroPeso {
    return {
      id: p.id,
      data: p.data.toISOString().slice(0, 10),
      pesoKg: p.pesoKg.toNumber(),
      observacao: p.observacao ?? undefined,
      quem: p.empresa?.nomeFantasia ?? p.tutor?.nome.split(' ')[0],
      origem: p.empresa ? 'EMPRESA' : 'FAMILIA',
    };
  }
}
