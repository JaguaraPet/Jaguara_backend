import { Injectable } from '@nestjs/common';
import { garantirMesmaEmpresa } from '../../../compartilhado/auth/escopo-empresa';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import { Erros } from '../../../compartilhado/erros/erro-negocio';
import { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import { descreverAtividade } from '../dominio/descricao-atividade';

export interface ItemAtividade {
  id: string;
  dataHora: string;
  autorId?: string;
  autorNome: string;
  descricao: string;
}

/**
 * Atividade da equipe: quem fez o quê na Enterprise, com data e hora. A conta da empresa vê
 * tudo; funcionário só com a permissão de ver a equipe.
 */
@Injectable()
export class AtividadeService {
  constructor(private readonly prisma: PrismaService) {}

  async listar(
    usuario: UsuarioAutenticado,
    empresaId: string,
    filtro: { autorId?: string; de?: Date; ate?: Date } = {},
  ): Promise<{
    itens: ItemAtividade[];
    pessoas: { id: string; nome: string }[];
  }> {
    garantirMesmaEmpresa(usuario, empresaId);
    if (
      usuario.tipo !== 'EMPRESA' &&
      !usuario.permissoes.includes('funcionario:ler')
    ) {
      throw Erros.semPermissao(
        'Só quem vê a equipe acompanha a atividade dela.',
      );
    }
    const registros = await this.prisma.logAuditoria.findMany({
      where: {
        empresaId,
        ...(filtro.autorId ? { autorId: filtro.autorId } : {}),
        ...(filtro.de || filtro.ate
          ? {
              dataHora: {
                ...(filtro.de ? { gte: filtro.de } : {}),
                ...(filtro.ate ? { lte: filtro.ate } : {}),
              },
            }
          : {}),
      },
      orderBy: { dataHora: 'desc' },
      take: 500,
      select: {
        id: true,
        dataHora: true,
        acao: true,
        autorId: true,
        autor: {
          select: {
            funcionarioEnterprise: { select: { nome: true } },
            empresaEnterprise: { select: { nomeFantasia: true } },
          },
        },
      },
    });
    const nomeDe = (r: (typeof registros)[number]) =>
      r.autor?.funcionarioEnterprise?.nome ??
      (r.autor?.empresaEnterprise
        ? `${r.autor.empresaEnterprise.nomeFantasia} (conta da empresa)`
        : 'Sistema');
    const pessoas = new Map<string, string>();
    for (const r of registros) if (r.autorId) pessoas.set(r.autorId, nomeDe(r));
    return {
      itens: registros.map((r) => ({
        id: r.id,
        dataHora: r.dataHora.toISOString(),
        autorId: r.autorId ?? undefined,
        autorNome: nomeDe(r),
        descricao: r.acao.includes('/') ? descreverAtividade(r.acao) : r.acao,
      })),
      pessoas: [...pessoas]
        .map(([id, nome]) => ({ id, nome }))
        .sort((a, b) => a.nome.localeCompare(b.nome)),
    };
  }
}
