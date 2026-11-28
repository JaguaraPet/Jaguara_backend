/**
 * E-mail do pagador enviado ao Mercado Pago. No ambiente de teste dele, pagador e recebedor
 * precisam ser contas de teste, senão a cobrança é recusada; MP_PAGADOR_TESTE (o e-mail da
 * compradora de teste) troca o e-mail real. Em produção fica vazia e vale o e-mail da conta.
 */
export function emailDoPagador(email: string, pagadorTeste?: string): string {
  const teste = pagadorTeste?.trim();
  return teste ? teste : email;
}
