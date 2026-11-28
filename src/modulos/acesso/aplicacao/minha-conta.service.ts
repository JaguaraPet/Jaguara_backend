import { randomUUID } from 'node:crypto';
import { Injectable, Optional } from '@nestjs/common';
import { Armazenamento } from '../../../compartilhado/arquivos/armazenamento';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import { Erros } from '../../../compartilhado/erros/erro-negocio';
import { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import { chaveDaFotoDaConta, problemaNaFoto } from '../../pet/dominio/pet';

export interface MinhaConta {
  id: string;
  tipo: UsuarioAutenticado['tipo'];
  perfil: string;
  nome: string;
  email: string;
  telefone?: string;
  cargo?: string;
  empresaNome?: string;
  /** URL de leitura da foto de perfil (6 horas), quando há foto. */
  fotoUrl?: string;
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
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly armazenamento?: Armazenamento,
  ) {}

  async ler(usuario: UsuarioAutenticado): Promise<MinhaConta> {
    const conta = await this.prisma.usuario.findUnique({
      where: { id: usuario.sub },
      select: {
        email: true,
        telefone: true,
        fotoUrl: true,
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
      fotoUrl:
        conta.fotoUrl && this.armazenamento
          ? this.armazenamento.urlLeitura(conta.fotoUrl, new Date(), 6 * 3600)
          : undefined,
    };
  }

  /** Prepara o envio da foto de perfil: devolve a URL para o app enviar o arquivo. */
  async prepararFoto(
    usuario: UsuarioAutenticado,
    arquivo: { nomeArquivo: string; tamanhoBytes: number },
  ): Promise<{ urlEnvio: string }> {
    const problema = problemaNaFoto(arquivo.nomeArquivo, arquivo.tamanhoBytes);
    if (problema) throw Erros.dadosInvalidos('nomeArquivo', problema);
    if (!this.armazenamento) throw Erros.naoEncontrado('Armazenamento');
    const chave = chaveDaFotoDaConta(
      usuario.sub,
      randomUUID(),
      arquivo.nomeArquivo,
    );
    await this.prisma.usuario.update({
      where: { id: usuario.sub },
      data: { fotoUrl: chave },
    });
    return { urlEnvio: this.armazenamento.urlEnvio(chave) };
  }

  async removerFoto(usuario: UsuarioAutenticado): Promise<void> {
    await this.prisma.usuario.update({
      where: { id: usuario.sub },
      data: { fotoUrl: null },
    });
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
