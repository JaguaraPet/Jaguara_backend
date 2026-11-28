import { Erros } from '../../../compartilhado/erros/erro-negocio';
import type { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import {
  definicao,
  DIAS_TESTE,
  emDia,
  PLANO_DO_TESTE,
} from '../dominio/plano-empresa';

type Prisma = Pick<
  PrismaService,
  'assinaturaEmpresa' | 'funcionarioEnterprise' | 'demonstracao'
>;

/** A assinatura da empresa; a primeira leitura abre o teste grátis de 14 dias. */
export async function assinaturaDaEmpresa(prisma: Prisma, empresaId: string) {
  const atual = await prisma.assinaturaEmpresa.findUnique({
    where: { empresaId },
  });
  if (atual) return atual;
  const agora = new Date();
  // Clínica de demonstração usa o plano maior, sem teste.
  const demonstracao = await prisma.demonstracao.findUnique({
    where: { empresaId },
    select: { id: true },
  });
  return prisma.assinaturaEmpresa.upsert({
    where: { empresaId },
    update: {},
    create: {
      empresaId,
      plano: demonstracao ? 'CLINICA' : PLANO_DO_TESTE,
      status: demonstracao ? 'ATIVA' : 'TESTE',
      testeAte: new Date(agora.getTime() + DIAS_TESTE * 86_400_000),
      periodoAte: demonstracao
        ? new Date(agora.getTime() + 2 * 86_400_000)
        : null,
    },
  });
}

/** Usuários que contam no plano: a conta da empresa e os funcionários ativos. */
export async function usuariosEmUso(prisma: Prisma, empresaId: string) {
  return (
    1 +
    (await prisma.funcionarioEnterprise.count({
      where: { empresaId, ativo: true },
    }))
  );
}

/**
 * Checagem central antes de crescer: a assinatura precisa estar em dia e o plano precisa
 * comportar mais um usuário. Hoje o limite é de usuários; novos limites entram aqui.
 */
export async function garantirLimiteUsuarios(
  prisma: Prisma,
  empresaId: string,
): Promise<void> {
  const assinatura = await assinaturaDaEmpresa(prisma, empresaId);
  if (!emDia(assinatura, new Date())) {
    throw Erros.conflito(
      'PLANO_INATIVO',
      'Assine um plano para convidar mais pessoas da equipe.',
    );
  }
  const plano = definicao(assinatura.plano);
  if ((await usuariosEmUso(prisma, empresaId)) >= plano.usuarios) {
    throw Erros.conflito(
      'LIMITE_DO_PLANO',
      `O plano ${plano.nome} permite até ${plano.usuarios} usuários. Mude de plano para convidar mais pessoas.`,
    );
  }
}
