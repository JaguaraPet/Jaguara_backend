import { Injectable } from '@nestjs/common';
import { Erros } from '../../../compartilhado/erros/erro-negocio';
import { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import { FilaEmailService } from '../../notificacao/aplicacao/fila-email.service';

/**
 * Painel do administrador para o cadastro seguro: empresas em verificação (sem vínculo
 * automático com o CNPJ) e as contestações de CNPJ já cadastrado.
 */
@Injectable()
export class VerificacaoEmpresasService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly fila: FilaEmailService,
  ) {}

  async pendentes() {
    const [empresas, contestacoes] = await Promise.all([
      this.prisma.empresaEnterprise.findMany({
        where: { verificacao: 'EM_VERIFICACAO' },
        select: {
          id: true,
          cnpj: true,
          razaoSocial: true,
          nomeFantasia: true,
          responsavelNome: true,
          cnae: true,
          enderecoCidade: true,
          enderecoUf: true,
          verificacaoMotivo: true,
          criadoEm: true,
          usuario: { select: { email: true, telefone: true } },
        },
        orderBy: { criadoEm: 'asc' },
      }),
      this.prisma.contestacaoCnpj.findMany({
        where: { resolvidaEm: null },
        orderBy: { criadoEm: 'asc' },
      }),
    ]);
    return {
      empresas: empresas.map(({ usuario, criadoEm, ...e }) => ({
        ...e,
        email: usuario.email,
        telefone: usuario.telefone ?? undefined,
        cadastradaEm: criadoEm.toISOString(),
      })),
      contestacoes: contestacoes.map((c) => ({
        ...c,
        criadoEm: c.criadoEm.toISOString(),
        resolvidaEm: undefined,
      })),
    };
  }

  /** Aprova (a empresa passa a aparecer no app) ou recusa com o motivo, e avisa por e-mail. */
  async decidir(empresaId: string, aprovada: boolean, motivo?: string) {
    const empresa = await this.prisma.empresaEnterprise.findUnique({
      where: { id: empresaId },
      select: { nomeFantasia: true, usuario: { select: { email: true } } },
    });
    if (!empresa) throw Erros.naoEncontrado('Empresa não encontrada');
    if (!aprovada && !motivo?.trim()) {
      throw Erros.dadosInvalidos('motivo', 'Explique o motivo da recusa.');
    }
    await this.prisma.empresaEnterprise.update({
      where: { id: empresaId },
      data: {
        verificacao: aprovada ? 'VERIFICADA' : 'RECUSADA',
        verificadaEm: aprovada ? new Date() : null,
        verificacaoMotivo: aprovada
          ? 'Documento conferido pela equipe Jaguara.'
          : motivo!.trim(),
      },
    });
    await this.fila.enviar('NOTIFICACAO', empresa.usuario.email, {
      titulo: aprovada
        ? 'Sua empresa foi verificada no Jaguara'
        : 'Não conseguimos verificar sua empresa',
      mensagem: aprovada
        ? `${empresa.nomeFantasia} já aparece para os tutores no app e na busca.`
        : `Motivo: ${motivo!.trim()} Responda este e-mail com o cartão CNPJ ou o contrato social para analisarmos de novo.`,
    });
  }

  async resolverContestacao(id: string) {
    const contestacao = await this.prisma.contestacaoCnpj.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!contestacao) throw Erros.naoEncontrado('Contestação não encontrada');
    await this.prisma.contestacaoCnpj.update({
      where: { id },
      data: { resolvidaEm: new Date() },
    });
  }
}
