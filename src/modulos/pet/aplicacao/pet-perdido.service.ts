import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'node:crypto';
import { Armazenamento } from '../../../compartilhado/arquivos/armazenamento';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import type { Ambiente } from '../../../compartilhado/config/ambiente';
import { Erros } from '../../../compartilhado/erros/erro-negocio';
import { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import { PoliticaAcessoPet } from './politica-acesso-pet';

/** Código curto e sem letras parecidas, para digitar e para o QR Code. */
const ALFABETO = 'abcdefghjkmnpqrstuvwxyz23456789';
export function novoCodigoPublico(): string {
  const bytes = randomBytes(8);
  return [...bytes].map((b) => ALFABETO[b % ALFABETO.length]).join('');
}

/** Endereço do site (jaguarapet.com.br): URL_SITE, ou o primeiro URL_WEB sem o "app.". */
export function enderecoDoSite(
  urlSite: string | undefined,
  urlWeb: string,
): string {
  if (urlSite) return urlSite.replace(/\/$/, '');
  const primeiro = urlWeb.split(',')[0].trim().replace(/\/$/, '');
  return primeiro.replace('://app.', '://');
}

/**
 * Pet perdido: a família avisa com o último lugar em que o pet foi visto e um telefone, e ganha
 * uma página pública com foto, cartaz para imprimir e QR Code, para espalhar no bairro.
 */
@Injectable()
export class PetPerdidoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly politica: PoliticaAcessoPet,
    private readonly armazenamento: Armazenamento,
    private readonly config: ConfigService<Ambiente, true>,
  ) {}

  async avisar(
    usuario: UsuarioAutenticado,
    petId: string,
    dados: { local: string; telefone: string; mensagem?: string },
  ) {
    await this.garantirResponsavel(usuario, petId);
    const pet = await this.prisma.pet.findUniqueOrThrow({
      where: { id: petId },
      select: { codigoPublico: true, perdidoDesde: true },
    });
    const codigo = pet.codigoPublico ?? novoCodigoPublico();
    await this.prisma.pet.update({
      where: { id: petId },
      data: {
        codigoPublico: codigo,
        perdidoDesde: pet.perdidoDesde ?? new Date(),
        perdidoLocal: dados.local.trim(),
        perdidoTelefone: dados.telefone.trim(),
        perdidoMensagem: dados.mensagem?.trim() || null,
      },
    });
    return this.situacao(petId);
  }

  async encontrado(usuario: UsuarioAutenticado, petId: string): Promise<void> {
    await this.garantirResponsavel(usuario, petId);
    await this.prisma.pet.update({
      where: { id: petId },
      data: {
        perdidoDesde: null,
        perdidoLocal: null,
        perdidoTelefone: null,
        perdidoMensagem: null,
      },
    });
  }

  async situacao(petId: string) {
    const pet = await this.prisma.pet.findUniqueOrThrow({
      where: { id: petId },
      select: {
        codigoPublico: true,
        perdidoDesde: true,
        perdidoLocal: true,
        perdidoTelefone: true,
        perdidoMensagem: true,
      },
    });
    if (!pet.perdidoDesde || !pet.codigoPublico)
      return { perdido: false as const };
    const site = enderecoDoSite(
      this.config.get('URL_SITE', { infer: true }),
      this.config.get('URL_WEB', { infer: true }),
    );
    return {
      perdido: true as const,
      desde: pet.perdidoDesde.toISOString(),
      local: pet.perdidoLocal ?? '',
      telefone: pet.perdidoTelefone ?? '',
      mensagem: pet.perdidoMensagem ?? undefined,
      codigo: pet.codigoPublico,
      url: `${site}/perdido/${pet.codigoPublico}`,
    };
  }

  /** Página pública (sem login): só enquanto o pet estiver perdido. */
  async publico(codigo: string) {
    const pet = await this.prisma.pet.findFirst({
      where: {
        codigoPublico: codigo.toLowerCase(),
        perdidoDesde: { not: null },
      },
      select: {
        nome: true,
        sexo: true,
        cor: true,
        fotoUrl: true,
        racaDescricao: true,
        perdidoDesde: true,
        perdidoLocal: true,
        perdidoTelefone: true,
        perdidoMensagem: true,
        raca: { select: { nome: true, especie: { select: { nome: true } } } },
      },
    });
    if (!pet) throw Erros.naoEncontrado('Este aviso não está mais ativo');
    return {
      nome: pet.nome,
      especie: pet.raca.especie.nome,
      raca: pet.racaDescricao ?? pet.raca.nome,
      sexo: pet.sexo,
      cor: pet.cor ?? undefined,
      fotoUrl: pet.fotoUrl
        ? this.armazenamento.urlLeitura(pet.fotoUrl, new Date(), 6 * 3600)
        : undefined,
      desde: pet.perdidoDesde!.toISOString(),
      local: pet.perdidoLocal ?? '',
      telefone: pet.perdidoTelefone ?? '',
      mensagem: pet.perdidoMensagem ?? undefined,
    };
  }

  private async garantirResponsavel(
    usuario: UsuarioAutenticado,
    petId: string,
  ) {
    const nivel = await this.politica.nivel(usuario, petId);
    if (nivel !== 'RESPONSAVEL_PRINCIPAL' && nivel !== 'RESPONSAVEL') {
      throw Erros.semPermissao('Só a família avisa que o pet se perdeu.');
    }
  }
}
