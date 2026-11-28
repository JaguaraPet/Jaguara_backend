import { Erros } from '../../../compartilhado/erros/erro-negocio';
import type { Prisma } from '../../../generated/prisma/client';

export type TipoMovimento =
  'ENTRADA' | 'SAIDA' | 'CONTAGEM' | 'VENDA' | 'RESERVA' | 'DEVOLUCAO';

export interface Movimento {
  produtoId: string;
  tipo: TipoMovimento;
  /**
   * Com sinal: + entra, - sai. Na CONTAGEM, é o saldo contado na prateleira (o histórico guarda
   * a diferença).
   */
  quantidade: number;
  motivo?: string | null;
  usuarioId?: string | null;
  pedidoId?: string | null;
  atendimentoId?: string | null;
}

/**
 * Movimenta o estoque de um produto e grava no histórico com o saldo depois, dentro da transação
 * de quem chamou. Produto sem controle de estoque (estoque nulo) não muda e devolve null. Saída
 * maior que o saldo é recusada (PRODUTO_SEM_ESTOQUE), sem deixar o saldo negativo.
 */
export async function movimentarEstoque(
  tx: Prisma.TransactionClient,
  m: Movimento,
): Promise<number | null> {
  const atual = await tx.produto.findUnique({
    where: { id: m.produtoId },
    select: { estoque: true, nome: true },
  });
  if (!atual || atual.estoque === null) return null;
  let diferenca: number;
  if (m.tipo === 'CONTAGEM') {
    if (m.quantidade < 0)
      throw Erros.dadosInvalidos(
        'quantidade',
        'A contagem não pode ser negativa.',
      );
    const { count } = await tx.produto.updateMany({
      where: { id: m.produtoId, estoque: atual.estoque },
      data: { estoque: m.quantidade },
    });
    if (count === 0) throw estoqueMudou();
    diferenca = m.quantidade - atual.estoque;
  } else {
    diferenca = m.quantidade;
    if (diferenca === 0) return atual.estoque;
    const { count } = await tx.produto.updateMany({
      where: {
        id: m.produtoId,
        estoque: diferenca < 0 ? { gte: -diferenca } : { not: null },
      },
      data: { estoque: { increment: diferenca } },
    });
    if (count === 0) {
      throw Erros.conflito(
        'PRODUTO_SEM_ESTOQUE',
        atual.estoque === 0
          ? `${atual.nome} está esgotado.`
          : `Só há ${atual.estoque} de ${atual.nome} no estoque.`,
      );
    }
  }
  const saldo = (
    await tx.produto.findUniqueOrThrow({
      where: { id: m.produtoId },
      select: { estoque: true },
    })
  ).estoque!;
  await tx.movimentoEstoque.create({
    data: {
      produtoId: m.produtoId,
      tipo: m.tipo,
      quantidade: diferenca,
      saldo,
      motivo: m.motivo?.trim() || null,
      usuarioId: m.usuarioId ?? null,
      pedidoId: m.pedidoId ?? null,
      atendimentoId: m.atendimentoId ?? null,
    },
  });
  return saldo;
}

const estoqueMudou = () =>
  Erros.conflito(
    'ESTOQUE_MUDOU',
    'O estoque mudou enquanto você contava (houve uma venda). Confira e conte de novo.',
  );
