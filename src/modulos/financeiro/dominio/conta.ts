/**
 * Conta de um atendimento, pedido de produtos ou pacote de diárias: quanto custa, quanto já foi
 * pago (pelo app ou no local) e o que falta.
 */

export type SituacaoConta = 'PAGA' | 'PARCIAL' | 'A_PAGAR' | 'SEM_VALOR';

export interface ResumoConta {
  total: number;
  pago: number;
  saldo: number;
  situacao: SituacaoConta;
}

const centavos = (v: number) => Math.round(v * 100);

/** Total e pago em centavos inteiros, sem erro de ponto flutuante. */
export function resumoDaConta(total: number, pagos: number[]): ResumoConta {
  const t = centavos(total);
  const p = pagos.reduce((soma, v) => soma + centavos(v), 0);
  const saldo = Math.max(0, t - p);
  const situacao: SituacaoConta =
    t === 0
      ? 'SEM_VALOR'
      : saldo === 0
        ? 'PAGA'
        : p > 0
          ? 'PARCIAL'
          : 'A_PAGAR';
  return { total: t / 100, pago: p / 100, saldo: saldo / 100, situacao };
}

/** Formas aceitas para o recebimento no local. */
export const METODOS_NO_LOCAL = [
  'DINHEIRO',
  'PIX',
  'CARTAO_CREDITO',
  'CARTAO_DEBITO',
] as const;
export type MetodoNoLocal = (typeof METODOS_NO_LOCAL)[number];

/** Tipos de arquivo do comprovante: foto ou PDF. */
export const TIPOS_COMPROVANTE: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

/**
 * O recebimento no local precisa de prova: o comprovante (foto ou PDF da maquininha, do Pix, do
 * recibo) ou uma justificativa de pelo menos 10 letras quando não há comprovante.
 */
export function problemaNoRecebimento(dados: {
  valor: number;
  saldo: number;
  comprovante?: string;
  justificativa?: string;
}): { campo: string; mensagem: string } | null {
  if (!(dados.valor > 0)) {
    return { campo: 'valor', mensagem: 'Informe o valor recebido.' };
  }
  if (centavos(dados.valor) > centavos(dados.saldo)) {
    return {
      campo: 'valor',
      mensagem: `O valor passa do que falta pagar (R$ ${dados.saldo.toFixed(2).replace('.', ',')}).`,
    };
  }
  if (dados.comprovante && !TIPOS_COMPROVANTE[dados.comprovante]) {
    return {
      campo: 'comprovante',
      mensagem: 'Envie o comprovante como foto (JPG, PNG ou WEBP) ou PDF.',
    };
  }
  const justificativa = dados.justificativa?.trim() ?? '';
  if (!dados.comprovante && justificativa.length < 10) {
    return {
      campo: 'justificativa',
      mensagem:
        'Sem comprovante, conte por que (pelo menos 10 letras): por exemplo, "pagou em dinheiro, sem recibo".',
    };
  }
  return null;
}
