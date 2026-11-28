import { Injectable } from '@nestjs/common';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import { Erros } from '../../../compartilhado/erros/erro-negocio';
import { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import { hojeBrasilia } from '../../notificacao/dominio/lembretes';
import { PoliticaSaude } from './politica-saude';

export interface Exame {
  id: string;
  tipoExame: string;
  dataRealizacao: string;
  laboratorio?: string;
  resultado?: string;
  documentoId?: string;
  temArquivo: boolean;
  observacoes?: string;
}

const dia = (d: Date) => d.toISOString().slice(0, 10);

export interface DadosExame {
  tipoExame: string;
  dataRealizacao: string;
  laboratorio?: string;
  resultado?: string;
  documentoId?: string;
  observacoes?: string;
}

/** Exames do pet (UC-36): registro e histórico clínico. */
@Injectable()
export class ExamesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly politica: PoliticaSaude,
  ) {}

  /** Histórico do mais recente para o mais antigo, só registros válidos. */
  async listar(usuario: UsuarioAutenticado, petId: string): Promise<Exame[]> {
    await this.politica.garantir(usuario, petId, 'EXAMES', 'ler');
    const exames = await this.prisma.exame.findMany({
      where: { registroClinico: { petId, valido: true } },
      include: { registroClinico: true },
      orderBy: { dataRealizacao: 'desc' },
    });
    // O laudo é um documento do pet: o id permite baixar por GET /documentos/{id}/download.
    const chaves = exames
      .map((e) => e.arquivoResultadoUrl)
      .filter((c): c is string => !!c);
    const documentos = chaves.length
      ? await this.prisma.documentoPet.findMany({
          where: { petId, arquivoUrl: { in: chaves } },
          select: { id: true, arquivoUrl: true },
        })
      : [];
    const idDoArquivo = new Map(documentos.map((d) => [d.arquivoUrl, d.id]));
    return exames.map((e) => ({
      ...this.resposta(e),
      documentoId: e.arquivoResultadoUrl
        ? idDoArquivo.get(e.arquivoResultadoUrl)
        : undefined,
    }));
  }

  /**
   * CT-36-01 e CT-36-02: registra o exame com o laudo opcional, um documento do próprio pet.
   * A empresa só registra com os escopos EXAMES e EDICAO_CLINICA (RN15, RN30).
   */
  async registrar(
    usuario: UsuarioAutenticado,
    petId: string,
    dados: DadosExame,
  ): Promise<Exame> {
    await this.politica.garantir(usuario, petId, 'EXAMES', 'editar');
    const arquivo = await this.validar(petId, dados);
    const criado = await this.prisma.registroClinico.create({
      data: {
        petId,
        registradoPorId: usuario.sub,
        dataRegistro: new Date(),
        observacoes: dados.observacoes?.trim() || null,
        valido: true,
        exame: {
          create: {
            tipoExame: dados.tipoExame.trim(),
            dataRealizacao: new Date(dados.dataRealizacao),
            laboratorio: dados.laboratorio?.trim() || null,
            resultado: dados.resultado?.trim() || null,
            arquivoResultadoUrl: arquivo?.arquivoUrl ?? null,
          },
        },
      },
      include: { exame: true },
    });
    return {
      ...this.resposta({ ...criado.exame!, registroClinico: criado }),
      documentoId: arquivo?.id,
    };
  }

  /**
   * UC-36: corrige os dados do exame, com as mesmas regras do registro. A empresa precisa dos
   * escopos EXAMES e EDICAO_CLINICA (RN15, RN30).
   */
  async alterar(
    usuario: UsuarioAutenticado,
    exameId: string,
    dados: DadosExame,
  ): Promise<Exame> {
    const atual = await this.buscar(exameId);
    await this.politica.garantir(usuario, atual.petId, 'EXAMES', 'editar');
    const arquivo = await this.validar(atual.petId, dados);
    const alterado = await this.prisma.registroClinico.update({
      where: { id: exameId },
      data: {
        observacoes: dados.observacoes?.trim() || null,
        exame: {
          update: {
            tipoExame: dados.tipoExame.trim(),
            dataRealizacao: new Date(dados.dataRealizacao),
            laboratorio: dados.laboratorio?.trim() || null,
            resultado: dados.resultado?.trim() || null,
            arquivoResultadoUrl: arquivo?.arquivoUrl ?? null,
          },
        },
      },
      include: { exame: true },
    });
    return {
      ...this.resposta({ ...alterado.exame!, registroClinico: alterado }),
      documentoId: arquivo?.id,
    };
  }

  /**
   * UC-36: tira o exame do histórico. O registro clínico fica invalidado, não apagado, e o
   * documento do laudo continua nos documentos do pet.
   */
  async excluir(usuario: UsuarioAutenticado, exameId: string): Promise<void> {
    const atual = await this.buscar(exameId);
    await this.politica.garantir(usuario, atual.petId, 'EXAMES', 'editar');
    await this.prisma.registroClinico.update({
      where: { id: exameId },
      data: { valido: false },
    });
  }

  private async buscar(exameId: string) {
    const registro = await this.prisma.registroClinico.findFirst({
      where: { id: exameId, valido: true, exame: { isNot: null } },
      select: { id: true, petId: true },
    });
    if (!registro) throw Erros.naoEncontrado('Exame não encontrado');
    return registro;
  }

  private async validar(
    petId: string,
    dados: DadosExame,
  ): Promise<{ id: string; arquivoUrl: string } | null> {
    if (dados.dataRealizacao > hojeBrasilia()) {
      throw Erros.dadosInvalidos(
        'dataRealizacao',
        'A data do exame não pode ser futura.',
      );
    }
    if (!dados.documentoId) return null;
    const arquivo = await this.prisma.documentoPet.findFirst({
      where: { id: dados.documentoId, petId },
      select: { id: true, arquivoUrl: true },
    });
    if (!arquivo) {
      throw Erros.dadosInvalidos(
        'documentoId',
        'Escolha um documento deste pet como laudo.',
      );
    }
    return arquivo;
  }

  private resposta(e: {
    id: string;
    tipoExame: string;
    dataRealizacao: Date;
    laboratorio: string | null;
    resultado: string | null;
    arquivoResultadoUrl: string | null;
    registroClinico: { observacoes: string | null };
  }): Exame {
    return {
      id: e.id,
      tipoExame: e.tipoExame,
      dataRealizacao: dia(e.dataRealizacao),
      laboratorio: e.laboratorio ?? undefined,
      resultado: e.resultado ?? undefined,
      // O endereço do arquivo não sai da API: o download usa URL assinada (ARQ-03, seção 3.6).
      temArquivo: !!e.arquivoResultadoUrl,
      observacoes: e.registroClinico.observacoes ?? undefined,
    };
  }
}
