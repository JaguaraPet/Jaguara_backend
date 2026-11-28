import { Injectable } from '@nestjs/common';
import { garantirMesmaEmpresa } from '../../../compartilhado/auth/escopo-empresa';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import { Erros } from '../../../compartilhado/erros/erro-negocio';
import { randomUUID } from 'node:crypto';
import { Armazenamento } from '../../../compartilhado/arquivos/armazenamento';
import { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import { problemaNaFoto } from '../../pet/dominio/pet';
import { AvaliacoesService } from './avaliacoes.service';
import { gerarSlug, PADRAO_SLUG, SLUGS_RESERVADOS } from '../dominio/slug';

export const FORMAS_PAGAMENTO = [
  'PIX',
  'CARTAO_CREDITO',
  'CARTAO_DEBITO',
  'DINHEIRO',
  'BOLETO',
] as const;

export interface DadosPerfilPublico {
  slug?: string;
  descricao?: string | null;
  telefonePublico?: string | null;
  whatsapp?: string | null;
  instagram?: string | null;
  horarioFuncionamento?: string | null;
  formasPagamento?: string[];
  politicaCancelamento?: string | null;
  /** Produtos: a própria loja entrega? As regras (bairros, taxa, prazo) ficam no texto. */
  fazEntrega?: boolean;
  regrasEntrega?: string | null;
  /** Pede o pagamento pelo app antes do horário (senão, paga antes, no dia ou depois). */
  pagamentoAntecipado?: boolean;
}

const CAMPOS = {
  id: true,
  nomeFantasia: true,
  tipo: true,
  slug: true,
  descricao: true,
  telefonePublico: true,
  whatsapp: true,
  instagram: true,
  horarioFuncionamento: true,
  formasPagamento: true,
  politicaCancelamento: true,
  fazEntrega: true,
  regrasEntrega: true,
  pagamentoAntecipado: true,
  enderecoLogradouro: true,
  enderecoNumero: true,
  enderecoBairro: true,
  enderecoCidade: true,
  enderecoUf: true,
  verificacao: true,
  verificacaoMotivo: true,
  logoUrl: true,
} as const;

const vazioParaNulo = (v?: string | null) => {
  const t = v?.trim();
  return t ? t : null;
};

/**
 * Perfil público da empresa: o que o tutor vê no app e na página /e/{slug}, que a empresa
 * divulga no Instagram e no WhatsApp. Só a própria empresa edita.
 */
@Injectable()
export class PerfilPublicoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly avaliacoes: AvaliacoesService,
    private readonly armazenamento?: Armazenamento,
  ) {}

  /** Troca a chave da logo pela URL de leitura (vale 6 horas). */
  private comLogo<T extends { logoUrl: string | null }>(empresa: T) {
    return {
      ...empresa,
      logoUrl:
        empresa.logoUrl && this.armazenamento
          ? this.armazenamento.urlLeitura(empresa.logoUrl, new Date(), 6 * 3600)
          : null,
    };
  }

  /** Logo da empresa: a web envia o arquivo direto ao armazenamento pela URL assinada. */
  async prepararLogo(
    usuario: UsuarioAutenticado,
    empresaId: string,
    arquivo: { nomeArquivo: string; tamanhoBytes: number },
  ) {
    garantirMesmaEmpresa(usuario, empresaId);
    const problema = problemaNaFoto(arquivo.nomeArquivo, arquivo.tamanhoBytes);
    if (problema) {
      throw Erros.dadosInvalidos(
        'nomeArquivo',
        problema.replace('uma foto', 'a logo').replace('A foto', 'A logo'),
      );
    }
    if (!this.armazenamento)
      throw Erros.dadosInvalidos(
        'nomeArquivo',
        'Envio de arquivos indisponível.',
      );
    const extensao = arquivo.nomeArquivo.split('.').pop()!.toLowerCase();
    const chave = `empresas/${empresaId}/logo-${randomUUID()}.${extensao}`;
    await this.prisma.empresaEnterprise.update({
      where: { id: empresaId },
      data: { logoUrl: chave },
    });
    return { urlEnvio: this.armazenamento.urlEnvio(chave) };
  }

  async removerLogo(
    usuario: UsuarioAutenticado,
    empresaId: string,
  ): Promise<void> {
    garantirMesmaEmpresa(usuario, empresaId);
    await this.prisma.empresaEnterprise.update({
      where: { id: empresaId },
      data: { logoUrl: null },
    });
  }

  async ler(usuario: UsuarioAutenticado, empresaId: string) {
    garantirMesmaEmpresa(usuario, empresaId);
    await this.garantirSlug(empresaId);
    return this.comLogo(
      await this.prisma.empresaEnterprise.findUniqueOrThrow({
        where: { id: empresaId },
        select: CAMPOS,
      }),
    );
  }

  async atualizar(
    usuario: UsuarioAutenticado,
    empresaId: string,
    dados: DadosPerfilPublico,
  ) {
    garantirMesmaEmpresa(usuario, empresaId);
    if (dados.slug !== undefined) {
      const slug = dados.slug.trim().toLowerCase();
      if (!PADRAO_SLUG.test(slug) || SLUGS_RESERVADOS.has(slug)) {
        throw Erros.dadosInvalidos(
          'slug',
          'Use de 3 a 80 letras minúsculas, números e hífens, sem começar ou terminar com hífen.',
        );
      }
      const dono = await this.prisma.empresaEnterprise.findUnique({
        where: { slug },
        select: { id: true },
      });
      if (dono && dono.id !== empresaId) {
        throw Erros.conflito(
          'SLUG_EM_USO',
          'Este endereço já é de outra empresa.',
        );
      }
    }
    const formas = dados.formasPagamento?.filter((f) =>
      (FORMAS_PAGAMENTO as readonly string[]).includes(f),
    );
    const atualizada = await this.prisma.empresaEnterprise.update({
      where: { id: empresaId },
      data: {
        ...(dados.slug !== undefined
          ? { slug: dados.slug.trim().toLowerCase() }
          : {}),
        ...(dados.descricao !== undefined
          ? { descricao: vazioParaNulo(dados.descricao) }
          : {}),
        ...(dados.telefonePublico !== undefined
          ? { telefonePublico: vazioParaNulo(dados.telefonePublico) }
          : {}),
        ...(dados.whatsapp !== undefined
          ? { whatsapp: vazioParaNulo(dados.whatsapp) }
          : {}),
        ...(dados.instagram !== undefined
          ? {
              instagram:
                vazioParaNulo(dados.instagram)?.replace(/^@/, '') ?? null,
            }
          : {}),
        ...(dados.horarioFuncionamento !== undefined
          ? { horarioFuncionamento: vazioParaNulo(dados.horarioFuncionamento) }
          : {}),
        ...(formas !== undefined
          ? { formasPagamento: [...new Set(formas)] }
          : {}),
        ...(dados.politicaCancelamento !== undefined
          ? { politicaCancelamento: vazioParaNulo(dados.politicaCancelamento) }
          : {}),
        ...(dados.fazEntrega !== undefined
          ? { fazEntrega: dados.fazEntrega }
          : {}),
        ...(dados.pagamentoAntecipado !== undefined
          ? { pagamentoAntecipado: dados.pagamentoAntecipado }
          : {}),
        ...(dados.regrasEntrega !== undefined
          ? { regrasEntrega: vazioParaNulo(dados.regrasEntrega) }
          : {}),
      },
      select: CAMPOS,
    });
    return this.comLogo(atualizada);
  }

  /** Página pública /e/{slug}: sem login, com os serviços ativos e os preços. */
  async vitrine(slug: string) {
    const empresa = await this.prisma.empresaEnterprise.findFirst({
      where: {
        slug: slug.toLowerCase(),
        usuario: { status: 'ATIVA' },
        verificacao: 'VERIFICADA',
      },
      select: {
        ...CAMPOS,
        servico: {
          where: { ativo: true },
          select: {
            id: true,
            nome: true,
            categoria: true,
            preco: true,
            duracaoMinutos: true,
            cobranca: true,
          },
          orderBy: { nome: 'asc' },
        },
        // Vitrine de produtos (sem compra pela página: a reserva é pelo app).
        produto: {
          where: { ativo: true, excluidoEm: null },
          select: {
            id: true,
            nome: true,
            categoria: true,
            preco: true,
            fotoUrl: true,
            estoque: true,
          },
          orderBy: { nome: 'asc' },
          take: 100,
        },
      },
    });
    if (!empresa) throw Erros.naoEncontrado('Empresa não encontrada');
    const { servico, produto, ...dados } = empresa;
    return {
      ...this.comLogo(dados),
      avaliacoes: await this.avaliacoes.publicas(empresa.id),
      servicos: servico.map((s) => ({
        id: s.id,
        nome: s.nome,
        categoria: s.categoria,
        preco: Number(s.preco).toFixed(2),
        duracaoMinutos: s.duracaoMinutos,
        cobranca: s.cobranca,
      })),
      produtos: produto.map((p) => ({
        id: p.id,
        nome: p.nome,
        categoria: p.categoria,
        preco: Number(p.preco).toFixed(2),
        disponivel: p.estoque === null || p.estoque > 0,
        fotoUrl:
          p.fotoUrl && this.armazenamento
            ? this.armazenamento.urlLeitura(p.fotoUrl, new Date(), 6 * 3600)
            : null,
      })),
    };
  }

  /** Toda empresa ganha um endereço a partir do nome; o primeiro livre vence. */
  async garantirSlug(empresaId: string): Promise<string> {
    const empresa = await this.prisma.empresaEnterprise.findUniqueOrThrow({
      where: { id: empresaId },
      select: { slug: true, nomeFantasia: true },
    });
    if (empresa.slug) return empresa.slug;
    const base = gerarSlug(empresa.nomeFantasia) || 'empresa';
    for (let n = 1; n < 50; n++) {
      const candidato = n === 1 ? base : `${base}-${n}`;
      if (SLUGS_RESERVADOS.has(candidato) || candidato.length < 3) continue;
      const existe = await this.prisma.empresaEnterprise.findUnique({
        where: { slug: candidato },
        select: { id: true },
      });
      if (!existe) {
        await this.prisma.empresaEnterprise.update({
          where: { id: empresaId },
          data: { slug: candidato },
        });
        return candidato;
      }
    }
    const reserva = `${base}-${empresaId.slice(0, 8)}`;
    await this.prisma.empresaEnterprise.update({
      where: { id: empresaId },
      data: { slug: reserva },
    });
    return reserva;
  }
}
