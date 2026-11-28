/**
 * Planos mensais que a empresa oferece aos clientes (ex.: 4 banhos por mês). O plano cobre o
 * serviço enquanto houver saldo no mês da cobrança; cada mês começa no dia em que o plano foi pago.
 */

export type StatusAssinaturaCliente =
  'PENDENTE' | 'ATIVA' | 'ATRASADA' | 'CANCELADA';

const MES_MS = 30 * 86_400_000;

/** Um mês depois, no mesmo dia (31/01 vira o último dia de fevereiro). */
export function umMesDepois(d: Date): Date {
  const r = new Date(d);
  const dia = r.getUTCDate();
  r.setUTCDate(1);
  r.setUTCMonth(r.getUTCMonth() + 1);
  const ultimo = new Date(
    Date.UTC(r.getUTCFullYear(), r.getUTCMonth() + 1, 0),
  ).getUTCDate();
  r.setUTCDate(Math.min(dia, ultimo));
  return r;
}

export function umMesAntes(d: Date): Date {
  const r = new Date(d);
  const dia = r.getUTCDate();
  r.setUTCDate(1);
  r.setUTCMonth(r.getUTCMonth() - 1);
  const ultimo = new Date(
    Date.UTC(r.getUTCFullYear(), r.getUTCMonth() + 1, 0),
  ).getUTCDate();
  r.setUTCDate(Math.min(dia, ultimo));
  return r;
}

/**
 * O mês de cobrança em que cai a data: as janelas são contadas a partir do fim do período pago
 * (para trás ou para a frente). Devolve [início, fim).
 */
export function janelaDoMes(
  periodoAte: Date,
  data: Date,
): { inicio: Date; fim: Date } {
  let fim = new Date(periodoAte);
  // Para trás: o período pago e os anteriores.
  while (umMesAntes(fim).getTime() > data.getTime()) fim = umMesAntes(fim);
  // Para a frente: meses que a cobrança automática ainda vai pagar.
  while (fim.getTime() <= data.getTime()) fim = umMesDepois(fim);
  return { inicio: umMesAntes(fim), fim };
}

/**
 * O plano cobre um serviço naquela data? Só ativo (ou atrasado ainda dentro do mês pago), e
 * depois do período pago só com a cobrança automática no cartão.
 */
export function planoValeNaData(
  a: {
    status: StatusAssinaturaCliente;
    periodoAte: Date | null;
    automatica: boolean;
  },
  data: Date,
): boolean {
  // Pendente ainda não foi paga; cancelada vale até o fim do mês já pago.
  if (!a.periodoAte || a.status === 'PENDENTE') return false;
  if (data.getTime() < a.periodoAte.getTime()) return true;
  // Cobrança automática ativa: os meses seguintes também (até 3 meses à frente).
  return (
    a.status === 'ATIVA' &&
    a.automatica &&
    data.getTime() < a.periodoAte.getTime() + 3 * MES_MS
  );
}

/** Saldo de um serviço no mês: o que o plano dá menos o que já foi marcado. */
export function saldoNoMes(quantidadeMes: number, usados: number): number {
  return Math.max(0, quantidadeMes - usados);
}

/** Pagamento confirmado de mensalidade sem cobrança automática: emenda um mês no período. */
export function proximoPeriodo(
  periodoAte: Date | null,
  agora: Date,
): { inicio: Date; fim: Date } {
  const inicio =
    periodoAte && periodoAte.getTime() > agora.getTime() ? periodoAte : agora;
  return { inicio, fim: umMesDepois(inicio) };
}

/** Status do Mercado Pago (preapproval) para o da assinatura do cliente. */
export function statusDoGatewayCliente(
  status: string | null,
): StatusAssinaturaCliente | null {
  if (
    status === 'ATIVA' ||
    status === 'ATRASADA' ||
    status === 'CANCELADA' ||
    status === 'PENDENTE'
  )
    return status;
  return null;
}
