import { createHash, randomBytes } from 'node:crypto';
import type { PrismaClient } from '../../../generated/prisma/client';
import {
  MINUTOS_VALIDADE_RECUPERACAO,
  normalizarEmail,
} from '../../acesso/dominio/regras-cadastro';

export interface AdministradorCriado {
  /** Link de uso único (2 horas) para a pessoa definir a própria senha. */
  link: string;
  /** false quando a conta já existia e só ganhou um link novo. */
  nova: boolean;
}

/**
 * Cria a conta de administração da plataforma sem senha e devolve o link para a pessoa definir a
 * senha dela pela tela de redefinição (o mesmo fluxo da recuperação de senha, RN05 e RN06).
 * Ninguém digita nem vê a senha de outra pessoa. Rodar de novo com o mesmo e-mail só gera um
 * link novo. O perfil Administrador é criado pela própria API ao subir.
 */
export async function criarAdministrador(
  prisma: PrismaClient,
  dados: { email: string; nome: string; urlWeb: string; agora?: Date },
): Promise<AdministradorCriado> {
  const email = normalizarEmail(dados.email);
  const agora = dados.agora ?? new Date();
  const perfil = await prisma.perfilAcesso.findFirst({
    where: { nome: 'Administrador', empresaId: null },
    select: { id: true },
  });
  if (!perfil) {
    throw new Error(
      'O perfil Administrador ainda não existe: suba a API uma vez antes de criar a conta.',
    );
  }
  const existente = await prisma.usuario.findUnique({
    where: { email },
    select: { id: true, administrador: { select: { id: true } } },
  });
  if (existente && !existente.administrador) {
    throw new Error(
      `O e-mail ${email} já é de uma conta que não é de administração.`,
    );
  }
  const usuarioId =
    existente?.id ??
    (
      await prisma.usuario.create({
        data: {
          email,
          senhaHash: null,
          emailConfirmado: true,
          status: 'ATIVA',
          tentativasLoginFalhas: 0,
          dataCadastro: agora,
          perfilId: perfil.id,
          administrador: { create: { nome: dados.nome } },
        },
        select: { id: true },
      })
    ).id;

  const token = randomBytes(32).toString('base64url');
  await prisma.$transaction([
    prisma.tokenAcesso.updateMany({
      where: { usuarioId, tipo: 'RECUPERACAO_SENHA', utilizado: false },
      data: { utilizado: true },
    }),
    prisma.tokenAcesso.create({
      data: {
        usuarioId,
        tipo: 'RECUPERACAO_SENHA',
        token: createHash('sha256').update(token).digest('hex'),
        criadoEm: agora,
        expiraEm: new Date(
          agora.getTime() + MINUTOS_VALIDADE_RECUPERACAO * 60_000,
        ),
        utilizado: false,
      },
    }),
  ]);
  const url = dados.urlWeb.split(',')[0].replace(/\/$/, '');
  return {
    link: `${url}/redefinir-senha?token=${encodeURIComponent(token)}`,
    nova: !existente,
  };
}
