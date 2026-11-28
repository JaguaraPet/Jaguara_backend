import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes } from 'node:crypto';
import { garantirMesmaEmpresa } from '../../../compartilhado/auth/escopo-empresa';
import { SessoesRevogadas } from '../../../compartilhado/auth/sessoes-revogadas';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import { Ambiente } from '../../../compartilhado/config/ambiente';
import {
  Cifragem,
  cpfValido,
  normalizarCpf,
} from '../../../compartilhado/cripto/cifragem';
import { Erros } from '../../../compartilhado/erros/erro-negocio';
import { garantirLimiteUsuarios } from '../../financeiro/aplicacao/limites-plano';
import { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import { FilaEmailService } from '../../notificacao/aplicacao/fila-email.service';
import { mesmoNome, PERFIL_PROTEGIDO } from '../dominio/perfis';
import {
  HORAS_VALIDADE_CONFIRMACAO,
  normalizarEmail,
} from '../dominio/regras-cadastro';

export interface Funcionario {
  id: string;
  nome: string;
  email: string;
  cargo: string | null;
  perfil: string;
  perfilId: string;
  ativo: boolean;
  /** Convite ainda não aceito: o funcionário não criou a senha (RN02). */
  pendente: boolean;
}

export interface PerfilDaEmpresa {
  id: string;
  nome: string;
  descricao?: string;
  permissoes: string[];
}

export interface NovoFuncionario {
  nome: string;
  cpf: string;
  email: string;
  cargo?: string;
  perfilId: string;
}

const incluir = { usuario: { include: { perfil: true } } } as const;

/** Equipe da empresa (UC-19) e perfil de cada funcionário (UC-16). */
@Injectable()
export class FuncionariosService {
  private readonly cifragem: Cifragem;

  constructor(
    private readonly prisma: PrismaService,
    private readonly fila: FilaEmailService,
    private readonly revogadas: SessoesRevogadas,
    private readonly config: ConfigService<Ambiente, true>,
  ) {
    this.cifragem = new Cifragem(
      config.get('CHAVE_CRIPTOGRAFIA', { infer: true }),
    );
  }

  async listar(
    usuario: UsuarioAutenticado,
    empresaId: string,
  ): Promise<Funcionario[]> {
    garantirMesmaEmpresa(usuario, empresaId);
    const funcionarios = await this.prisma.funcionarioEnterprise.findMany({
      where: { empresaId },
      include: incluir,
      orderBy: { nome: 'asc' },
    });
    return funcionarios.map((f) => this.paraResposta(f));
  }

  /**
   * Perfis que a empresa pode dar aos funcionários (RN20), para o cadastro e a troca de perfil. O
   * Proprietário é só da conta da empresa e não aparece; a equipe com acesso total usa o Administrador.
   */
  async perfis(
    usuario: UsuarioAutenticado,
    empresaId: string,
  ): Promise<PerfilDaEmpresa[]> {
    garantirMesmaEmpresa(usuario, empresaId);
    const perfis = await this.prisma.perfilAcesso.findMany({
      where: { empresaId, NOT: { nome: PERFIL_PROTEGIDO } },
      include: { perfilPermissao: { include: { permissao: true } } },
      orderBy: { nome: 'asc' },
    });
    return perfis.map((p) => ({
      id: p.id,
      nome: p.nome,
      descricao: p.descricao ?? undefined,
      permissoes: p.perfilPermissao.map((pp) => pp.permissao.codigo).sort(),
    }));
  }

  /** Cadastra o funcionário e envia o convite; a conta fica pendente até ele criar a senha (RN02). */
  async cadastrar(
    usuario: UsuarioAutenticado,
    empresaId: string,
    dados: NovoFuncionario,
  ): Promise<Funcionario> {
    garantirMesmaEmpresa(usuario, empresaId);
    const email = normalizarEmail(dados.email);
    const cpf = normalizarCpf(dados.cpf);
    if (!cpfValido(cpf))
      throw Erros.dadosInvalidos('cpf', 'CPF inválido. Confira os números.');
    await this.garantirPerfilDaEmpresa(usuario, dados.perfilId, empresaId);
    // Limite de usuários do plano e assinatura em dia.
    await garantirLimiteUsuarios(this.prisma, empresaId);
    if (
      await this.prisma.usuario.findUnique({
        where: { email },
        select: { id: true },
      })
    ) {
      throw Erros.conflito(
        'EMAIL_EM_USO',
        'Este e-mail já tem cadastro no Jaguara.',
      );
    }
    const cpfHash = this.cifragem.indiceCego(cpf);
    if (
      await this.prisma.funcionarioEnterprise.findUnique({
        where: { cpfHash },
        select: { id: true },
      })
    ) {
      throw Erros.conflito(
        'RN01_CPF_EM_USO',
        'Este CPF já está cadastrado como funcionário.',
      );
    }

    const token = randomBytes(32).toString('base64url');
    const agora = new Date();
    const empresa = await this.prisma.empresaEnterprise.findUniqueOrThrow({
      where: { id: empresaId },
      select: { nomeFantasia: true },
    });
    const criado = await this.prisma.$transaction(async (tx) => {
      const conta = await tx.usuario.create({
        data: {
          email,
          emailConfirmado: false,
          status: 'PENDENTE_CONFIRMACAO',
          tentativasLoginFalhas: 0,
          dataCadastro: agora,
          perfilId: dados.perfilId,
        },
      });
      await tx.tokenAcesso.create({
        data: {
          usuarioId: conta.id,
          token: createHash('sha256').update(token).digest('hex'),
          tipo: 'CONFIRMACAO_EMAIL',
          criadoEm: agora,
          expiraEm: new Date(
            agora.getTime() + HORAS_VALIDADE_CONFIRMACAO * 3_600_000,
          ),
          utilizado: false,
        },
      });
      return tx.funcionarioEnterprise.create({
        data: {
          id: conta.id,
          nome: dados.nome.trim(),
          cpfCifrado: this.cifragem.cifrar(cpf),
          cpfHash,
          cargo: dados.cargo?.trim() || null,
          ativo: true,
          empresaId,
        },
        include: incluir,
      });
    });

    const url = this.config.get('URL_WEB', { infer: true }).split(',')[0];
    await this.fila.enviar('CONVITE_FUNCIONARIO', email, {
      nome: dados.nome,
      empresa: empresa.nomeFantasia,
      link: `${url}/primeiro-acesso?token=${encodeURIComponent(token)}`,
      validadeHoras: HORAS_VALIDADE_CONFIRMACAO,
    });
    return this.paraResposta(criado);
  }

  /**
   * Troca o perfil de acesso (UC-16, RN20). As sessões abertas são encerradas para as
   * permissões novas valerem na hora.
   */
  /**
   * Corrige nome e cargo (UC-19 FA01) ou troca o perfil de acesso (UC-16). Só a troca de perfil
   * encerra as sessões, para o novo perfil valer na hora (RN20).
   */
  async alterar(
    usuario: UsuarioAutenticado,
    funcionarioId: string,
    dados: { perfilId?: string; nome?: string; cargo?: string },
  ): Promise<Funcionario> {
    const funcionario = await this.buscar(usuario, funcionarioId);
    if (!funcionario.ativo) {
      throw Erros.conflito(
        'FUNCIONARIO_DESLIGADO',
        'Funcionário desligado não pode ser alterado.',
      );
    }
    const nome = dados.nome?.trim();
    if (dados.nome !== undefined && !nome) {
      throw Erros.dadosInvalidos('nome', 'Informe o nome');
    }
    if (nome || dados.cargo !== undefined) {
      await this.prisma.funcionarioEnterprise.update({
        where: { id: funcionarioId },
        data: {
          ...(nome ? { nome } : {}),
          ...(dados.cargo !== undefined
            ? { cargo: dados.cargo.trim() || null }
            : {}),
        },
      });
    }
    if (dados.perfilId) {
      await this.garantirPerfilDaEmpresa(
        usuario,
        dados.perfilId,
        funcionario.empresaId,
      );
      await this.prisma.usuario.update({
        where: { id: funcionarioId },
        data: { perfilId: dados.perfilId },
      });
      await this.encerrarSessoes(funcionarioId);
    }
    return this.paraResposta(
      await this.prisma.funcionarioEnterprise.findUniqueOrThrow({
        where: { id: funcionarioId },
        include: incluir,
      }),
    );
  }

  /** Desligamento: desativa a conta e revoga todos os acessos na hora (RN23). */
  async desligar(
    usuario: UsuarioAutenticado,
    funcionarioId: string,
  ): Promise<void> {
    await this.buscar(usuario, funcionarioId);
    await this.prisma.$transaction([
      this.prisma.funcionarioEnterprise.update({
        where: { id: funcionarioId },
        data: { ativo: false },
      }),
      this.prisma.usuario.update({
        where: { id: funcionarioId },
        data: { status: 'INATIVA' },
      }),
    ]);
    await this.encerrarSessoes(funcionarioId);
  }

  private async buscar(usuario: UsuarioAutenticado, funcionarioId: string) {
    const funcionario = await this.prisma.funcionarioEnterprise.findUnique({
      where: { id: funcionarioId },
    });
    if (!funcionario) throw Erros.naoEncontrado('Funcionário não encontrado');
    garantirMesmaEmpresa(usuario, funcionario.empresaId);
    return funcionario;
  }

  /**
   * O perfil precisa ser da empresa e nunca o Proprietário (é o da conta da empresa). Quem é da
   * equipe só dá um perfil com permissões que ele mesmo tem: ninguém sobe o próprio acesso pela
   * conta de um colega. A conta da empresa dá qualquer perfil.
   */
  private async garantirPerfilDaEmpresa(
    usuario: UsuarioAutenticado,
    perfilId: string,
    empresaId: string,
  ) {
    const perfil = await this.prisma.perfilAcesso.findUnique({
      where: { id: perfilId },
      include: { perfilPermissao: { include: { permissao: true } } },
    });
    if (!perfil || perfil.empresaId !== empresaId) {
      throw Erros.dadosInvalidos(
        'perfilId',
        'Escolha um perfil de acesso da sua empresa.',
      );
    }
    if (mesmoNome(perfil.nome, PERFIL_PROTEGIDO)) {
      throw Erros.dadosInvalidos(
        'perfilId',
        'O perfil Proprietário é só da conta da empresa. Para dar acesso total, use o perfil Administrador.',
      );
    }
    if (usuario.tipo === 'EMPRESA') return;
    const proprias = new Set(usuario.permissoes);
    const faltam = perfil.perfilPermissao
      .map((pp) => pp.permissao.codigo)
      .filter((codigo) => !proprias.has(codigo));
    if (faltam.length > 0) {
      throw Erros.semPermissao(
        'Esse perfil tem permissões que você não tem. Peça à conta da empresa para dar esse perfil.',
      );
    }
  }

  private async encerrarSessoes(usuarioId: string) {
    const sessoes = await this.prisma.sessao.findMany({
      where: { usuarioId },
      select: { id: true },
    });
    await this.prisma.sessao.deleteMany({ where: { usuarioId } });
    const segundos =
      this.config.get('JWT_EXPIRACAO_MINUTOS', { infer: true }) * 60;
    await Promise.all(
      sessoes.map((s) => this.revogadas.revogar(s.id, segundos)),
    );
  }

  private paraResposta(f: {
    id: string;
    nome: string;
    cargo: string | null;
    ativo: boolean;
    usuario: {
      email: string;
      status: string;
      perfil: { id: string; nome: string };
    };
  }): Funcionario {
    return {
      id: f.id,
      nome: f.nome,
      email: f.usuario.email,
      cargo: f.cargo,
      perfil: f.usuario.perfil.nome,
      perfilId: f.usuario.perfil.id,
      ativo: f.ativo,
      pendente: f.usuario.status === 'PENDENTE_CONFIRMACAO',
    };
  }
}
