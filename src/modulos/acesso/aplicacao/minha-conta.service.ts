import { Injectable } from '@nestjs/common';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import { Erros } from '../../../compartilhado/erros/erro-negocio';
import { PrismaService } from '../../../compartilhado/prisma/prisma.service';

export interface MinhaConta {
  id: string;
  tipo: UsuarioAutenticado['tipo'];
  perfil: string;
  nome: string;
  email: string;
  telefone?: string;
  cargo?: string;
  empresaNome?: string;
}

export interface DadosMinhaConta {
  nome?: string;
  telefone?: string | null;
}

/**
 * Dados da própria conta: quem está logado (nome, e-mail, perfil) para o topo da Enterprise e a
 * tela "Meus dados" do app. Cada um muda o próprio nome e telefone; o e-mail é o login e não
 * muda aqui. Na conta da empresa, o nome mostrado é o nome fantasia (muda no perfil da empresa).
 */
@Injectable()
export class MinhaContaService {
  constructor(private readonly prisma: PrismaService) {}

  async ler(usuario: UsuarioAutenticado): Promise<MinhaConta> {
    const conta = await this.prisma.usuario.findUnique({
      where: { id: usuario.sub },
      select: {
        email: true,
        telefone: true,
        tutor: { select: { nome: true } },
        funcionarioEnterprise: {
          select: {
            nome: true,
            cargo: true,
            empresa: { select: { nomeFantasia: true } },
          },
        },
        empresaEnterprise: { select: { nomeFantasia: true } },
      },
    });
    if (!conta) throw Erros.naoEncontrado('Conta');
    const nome =
      conta.tutor?.nome ??
      conta.funcionarioEnterprise?.nome ??
      conta.empresaEnterprise?.nomeFantasia ??
      conta.email;
    return {
      id: usuario.sub,
      tipo: usuario.tipo,
      perfil: usuario.perfil,
      nome,
      email: conta.email,
      telefone: conta.telefone ?? undefined,
      cargo: conta.funcionarioEnterprise?.cargo ?? undefined,
      empresaNome:
        conta.funcionarioEnterprise?.empresa.nomeFantasia ??
        conta.empresaEnterprise?.nomeFantasia,
    };
  }

  async atualizar(
    usuario: UsuarioAutenticado,
    dados: DadosMinhaConta,
  ): Promise<MinhaConta> {
    const nome = dados.nome?.trim();
    if (dados.nome !== undefined && (!nome || nome.length < 2)) {
      throw Erros.dadosInvalidos(
        'nome',
        'Escreva o nome com pelo menos 2 letras.',
      );
    }
    const telefone =
      dados.telefone === undefined
        ? undefined
        : dados.telefone?.replace(/\D/g, '') || null;
    if (telefone && (telefone.length < 10 || telefone.length > 13)) {
      throw Erros.dadosInvalidos(
        'telefone',
        'Use o DDD e o número, como (11) 98888-4400.',
      );
    }
    await this.prisma.$transaction(async (tx) => {
      if (telefone !== undefined) {
        await tx.usuario.update({
          where: { id: usuario.sub },
          data: { telefone },
        });
      }
      if (nome && usuario.tipo === 'TUTOR') {
        await tx.tutor.update({ where: { id: usuario.sub }, data: { nome } });
      }
      if (nome && usuario.tipo === 'FUNCIONARIO') {
        await tx.funcionarioEnterprise.update({
          where: { id: usuario.sub },
          data: { nome },
        });
      }
    });
    return this.ler(usuario);
  }
}
