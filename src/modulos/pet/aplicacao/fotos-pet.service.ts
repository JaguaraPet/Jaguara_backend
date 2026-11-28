import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Armazenamento } from '../../../compartilhado/arquivos/armazenamento';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import { Erros } from '../../../compartilhado/erros/erro-negocio';
import { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import { problemaNaFoto } from '../dominio/pet';
import { PoliticaAcessoPet } from './politica-acesso-pet';

export interface FotoDoPet {
  id: string;
  url: string;
  legenda?: string;
  tiradaEm: string;
  enviadaPor: string;
}

const SEIS_HORAS = 6 * 3600;

/** Álbum do pet: a família guarda as fotos, que entram na linha do tempo. */
@Injectable()
export class FotosPetService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly politica: PoliticaAcessoPet,
    private readonly armazenamento: Armazenamento,
  ) {}

  async enviar(
    usuario: UsuarioAutenticado,
    petId: string,
    dados: {
      nomeArquivo: string;
      tamanhoBytes: number;
      legenda?: string;
      tiradaEm?: string;
    },
  ) {
    await this.garantirResponsavel(usuario, petId);
    const problema = problemaNaFoto(dados.nomeArquivo, dados.tamanhoBytes);
    if (problema) throw Erros.dadosInvalidos('nomeArquivo', problema);
    const hoje = new Date().toISOString().slice(0, 10);
    const dia = dados.tiradaEm ?? hoje;
    if (dia > hoje) {
      throw Erros.dadosInvalidos(
        'tiradaEm',
        'A data da foto não pode ser futura.',
      );
    }
    const id = randomUUID();
    const extensao = dados.nomeArquivo.split('.').pop()!.toLowerCase();
    const chave = `pets/${petId}/album/${id}.${extensao}`;
    await this.prisma.fotoPet.create({
      data: {
        id,
        petId,
        chave,
        legenda: dados.legenda?.trim() || null,
        tiradaEm: new Date(`${dia}T00:00:00Z`),
        enviadaPorId: usuario.sub,
      },
    });
    return { id, urlEnvio: this.armazenamento.urlEnvio(chave) };
  }

  async listar(
    usuario: UsuarioAutenticado,
    petId: string,
  ): Promise<FotoDoPet[]> {
    await this.garantirResponsavel(usuario, petId);
    const fotos = await this.prisma.fotoPet.findMany({
      where: { petId },
      include: {
        enviadaPor: { select: { tutor: { select: { nome: true } } } },
      },
      orderBy: [{ tiradaEm: 'desc' }, { criadoEm: 'desc' }],
      take: 200,
    });
    return fotos.map((f) => ({
      id: f.id,
      url: this.armazenamento.urlLeitura(f.chave, new Date(), SEIS_HORAS),
      legenda: f.legenda ?? undefined,
      tiradaEm: f.tiradaEm.toISOString().slice(0, 10),
      enviadaPor: f.enviadaPor.tutor?.nome.split(' ')[0] ?? 'Família',
    }));
  }

  async excluir(usuario: UsuarioAutenticado, fotoId: string): Promise<void> {
    const foto = await this.prisma.fotoPet.findUnique({
      where: { id: fotoId },
      select: { petId: true },
    });
    if (!foto) throw Erros.naoEncontrado('Foto não encontrada');
    await this.garantirResponsavel(usuario, foto.petId);
    await this.prisma.fotoPet.delete({ where: { id: fotoId } });
  }

  private async garantirResponsavel(
    usuario: UsuarioAutenticado,
    petId: string,
  ) {
    const nivel = await this.politica.nivel(usuario, petId);
    if (nivel !== 'RESPONSAVEL_PRINCIPAL' && nivel !== 'RESPONSAVEL') {
      throw Erros.semPermissao(
        'Só a família do pet vê e envia as fotos do álbum.',
      );
    }
  }
}
