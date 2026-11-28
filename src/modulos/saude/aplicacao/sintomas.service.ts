import { randomUUID } from 'node:crypto';
import { Injectable, Optional } from '@nestjs/common';
import { Armazenamento } from '../../../compartilhado/arquivos/armazenamento';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import { Erros } from '../../../compartilhado/erros/erro-negocio';
import { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import { PoliticaAcessoPet } from '../../pet/aplicacao/politica-acesso-pet';
import { problemaNaFoto } from '../../pet/dominio/pet';
import { problemaNoSintoma } from '../dominio/sintoma';
import type { IntensidadeSintoma, TipoSintoma } from '../dominio/sintoma';

export interface Sintoma {
  id: string;
  dataHora: string;
  tipo: TipoSintoma;
  intensidade: IntensidadeSintoma;
  descricao?: string;
  /** URL de leitura da foto (6 horas), quando há. */
  fotoUrl?: string;
  /** Primeiro nome de quem anotou. */
  quem?: string;
}

/**
 * Diário de sintomas (vômito, diarreia, coceira...): a família anota com a intensidade e uma
 * foto, para mostrar ao veterinário. O app não diagnostica nem diz se é grave.
 */
@Injectable()
export class SintomasService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly politicaPet: PoliticaAcessoPet,
    @Optional() private readonly armazenamento?: Armazenamento,
  ) {}

  async listar(
    usuario: UsuarioAutenticado,
    petId: string,
    dias = 90,
  ): Promise<Sintoma[]> {
    await this.garantirResponsavel(usuario, petId);
    const desde = new Date(Date.now() - Math.min(dias, 366) * 86_400_000);
    const lista = await this.prisma.registroSintoma.findMany({
      where: { petId, dataHora: { gte: desde } },
      orderBy: { dataHora: 'desc' },
      include: { tutor: { select: { nome: true } } },
    });
    return lista.map((s) => this.resposta(s));
  }

  /** Com foto, devolve a URL para o app enviar o arquivo direto ao armazenamento. */
  async registrar(
    usuario: UsuarioAutenticado,
    petId: string,
    dados: {
      tipo: TipoSintoma;
      intensidade: IntensidadeSintoma;
      dataHora?: string;
      descricao?: string;
      foto?: { nomeArquivo: string; tamanhoBytes: number };
    },
    agora = new Date(),
  ): Promise<Sintoma & { urlEnvio?: string }> {
    await this.garantirResponsavel(usuario, petId);
    const dataHora = dados.dataHora ? new Date(dados.dataHora) : agora;
    const problema = problemaNoSintoma(
      { tipo: dados.tipo, descricao: dados.descricao, dataHora },
      agora,
    );
    if (problema) throw Erros.dadosInvalidos(problema.campo, problema.mensagem);
    let fotoChave: string | null = null;
    if (dados.foto) {
      const ruim = problemaNaFoto(
        dados.foto.nomeArquivo,
        dados.foto.tamanhoBytes,
      );
      if (ruim) throw Erros.dadosInvalidos('foto', ruim);
      if (!this.armazenamento) throw Erros.naoEncontrado('Armazenamento');
      const extensao = dados.foto.nomeArquivo.split('.').pop()!.toLowerCase();
      fotoChave = `pets/${petId}/sintomas/${randomUUID()}.${extensao}`;
    }
    const criado = await this.prisma.registroSintoma.create({
      data: {
        petId,
        dataHora,
        tipo: dados.tipo,
        intensidade: dados.intensidade,
        descricao: dados.descricao?.trim() || null,
        fotoChave,
        tutorId: usuario.sub,
      },
      include: { tutor: { select: { nome: true } } },
    });
    return {
      ...this.resposta(criado),
      ...(fotoChave && this.armazenamento
        ? { urlEnvio: this.armazenamento.urlEnvio(fotoChave) }
        : {}),
    };
  }

  async excluir(
    usuario: UsuarioAutenticado,
    petId: string,
    sintomaId: string,
  ): Promise<void> {
    await this.garantirResponsavel(usuario, petId);
    const { count } = await this.prisma.registroSintoma.deleteMany({
      where: { id: sintomaId, petId },
    });
    if (count === 0) throw Erros.naoEncontrado('Sintoma');
  }

  private async garantirResponsavel(
    usuario: UsuarioAutenticado,
    petId: string,
  ) {
    const nivel = await this.politicaPet.nivel(usuario, petId);
    if (nivel !== 'RESPONSAVEL_PRINCIPAL' && nivel !== 'RESPONSAVEL')
      throw Erros.naoEncontrado('Pet não encontrado');
  }

  resposta(s: {
    id: string;
    dataHora: Date;
    tipo: TipoSintoma;
    intensidade: IntensidadeSintoma;
    descricao: string | null;
    fotoChave: string | null;
    tutor?: { nome: string } | null;
  }): Sintoma {
    return {
      id: s.id,
      dataHora: s.dataHora.toISOString(),
      tipo: s.tipo,
      intensidade: s.intensidade,
      descricao: s.descricao ?? undefined,
      fotoUrl:
        s.fotoChave && this.armazenamento
          ? this.armazenamento.urlLeitura(s.fotoChave, new Date(), 6 * 3600)
          : undefined,
      quem: s.tutor?.nome.split(' ')[0],
    };
  }
}
