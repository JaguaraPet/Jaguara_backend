import { Injectable } from '@nestjs/common';
import { Erros } from '../../../compartilhado/erros/erro-negocio';
import { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import { cnpjValido } from '../dominio/regras-cadastro';
import { CNAES_PET, problemaNoCnpj } from '../dominio/verificacao-empresa';
import { ConsultaCnpj, ConsultaCnpjIndisponivel } from '../infra/consulta-cnpj';

/**
 * Etapa do CNPJ no cadastro da empresa: preenche razão social e endereço pela base pública,
 * diz se o CNPJ pode entrar e, se ele já tiver dono no Jaguara, recebe a contestação.
 */
@Injectable()
export class CnpjPublicoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly consulta: ConsultaCnpj,
  ) {}

  async consultar(cnpjInformado: string) {
    const cnpj = this.validar(cnpjInformado);
    const jaCadastrado = !!(await this.prisma.empresaEnterprise.findUnique({
      where: { cnpj },
      select: { id: true },
    }));
    let dados;
    try {
      dados = await this.consulta.consultar(cnpj);
    } catch (erro) {
      if (!(erro instanceof ConsultaCnpjIndisponivel)) throw erro;
      // Sem a base, o cadastro segue e a empresa fica em verificação.
      return {
        cnpj,
        encontrado: false,
        jaCadastrado,
        elegivel: !jaCadastrado,
        baseIndisponivel: true,
      };
    }
    if (!dados) {
      return {
        cnpj,
        encontrado: false,
        jaCadastrado,
        elegivel: false,
        motivo: 'Não achamos este CNPJ na Receita Federal.',
      };
    }
    const problema = problemaNoCnpj(dados);
    return {
      cnpj,
      encontrado: true,
      jaCadastrado,
      elegivel: !problema && !jaCadastrado,
      motivo: jaCadastrado
        ? 'Este CNPJ já tem cadastro no Jaguara.'
        : (problema ?? undefined),
      razaoSocial: dados.razaoSocial,
      nomeFantasia: dados.nomeFantasia,
      situacao: dados.situacao,
      atividade: CNAES_PET[dados.cnaePrincipal],
      endereco: dados.endereco,
    };
  }

  /** "Este CNPJ já está cadastrado. É seu?": o administrador recebe o pedido no painel. */
  async contestar(
    cnpjInformado: string,
    dados: { nome: string; email: string; telefone?: string; mensagem: string },
  ) {
    const cnpj = this.validar(cnpjInformado);
    if (
      !(await this.prisma.empresaEnterprise.findUnique({
        where: { cnpj },
        select: { id: true },
      }))
    ) {
      throw Erros.conflito(
        'CNPJ_LIVRE',
        'Este CNPJ não tem cadastro no Jaguara: você pode se cadastrar normalmente.',
      );
    }
    const pendentes = await this.prisma.contestacaoCnpj.count({
      where: { cnpj, resolvidaEm: null },
    });
    if (pendentes >= 3) {
      throw Erros.conflito(
        'CONTESTACAO_EM_ANALISE',
        'Já recebemos pedidos para este CNPJ. Aguarde o contato da equipe Jaguara.',
      );
    }
    const criada = await this.prisma.contestacaoCnpj.create({
      data: {
        cnpj,
        nome: dados.nome.trim(),
        email: dados.email.trim().toLowerCase(),
        telefone: dados.telefone?.trim() || null,
        mensagem: dados.mensagem.trim(),
      },
    });
    return { protocolo: criada.id };
  }

  private validar(cnpjInformado: string): string {
    const cnpj = cnpjInformado.replace(/\D/g, '');
    if (!cnpjValido(cnpj)) {
      throw Erros.dadosInvalidos('cnpj', 'CNPJ inválido. Confira os números.');
    }
    return cnpj;
  }
}
