/** Planos do Jaguara Enterprise: a cobrança mensal e os limites de cada um. */

export type PlanoEmpresa = 'ESSENCIAL' | 'EQUIPE' | 'CLINICA';
export type StatusAssinaturaEmpresa =
  'TESTE' | 'PENDENTE' | 'ATIVA' | 'ATRASADA' | 'CANCELADA';

export interface DefinicaoPlano {
  plano: PlanoEmpresa;
  nome: string;
  precoMensal: number;
  /** Contas que entram no sistema: a da empresa e as dos funcionários ativos. */
  usuarios: number;
  descricao: string;
}

export const PLANOS: readonly DefinicaoPlano[] = [
  {
    plano: 'ESSENCIAL',
    nome: 'Essencial',
    precoMensal: 59,
    usuarios: 3,
    descricao: 'Para quem atende sozinho ou com uma pequena equipe.',
  },
  {
    plano: 'EQUIPE',
    nome: 'Equipe',
    precoMensal: 119,
    usuarios: 10,
    descricao: 'Para pet shops e clínicas com vários profissionais.',
  },
  {
    plano: 'CLINICA',
    nome: 'Clínica',
    precoMensal: 229,
    usuarios: 30,
    descricao: 'Para clínicas e hospitais com equipe grande.',
  },
];

export const DIAS_TESTE = 14;
/** No teste grátis, a empresa usa os limites do plano Equipe. */
export const PLANO_DO_TESTE: PlanoEmpresa = 'EQUIPE';
/** Dias de tolerância depois de uma cobrança recusada, antes de bloquear o que tem limite. */
export const DIAS_TOLERANCIA = 7;

export function definicao(plano: PlanoEmpresa): DefinicaoPlano {
  return PLANOS.find((p) => p.plano === plano)!;
}

export interface SituacaoAssinatura {
  status: StatusAssinaturaEmpresa;
  testeAte: Date;
  periodoAte: Date | null;
}

/** Se a empresa pode crescer (convidar funcionários): teste em dia, plano ativo ou atraso tolerado. */
export function emDia(a: SituacaoAssinatura, agora: Date): boolean {
  if (a.status === 'ATIVA') return true;
  if (a.status === 'TESTE' || a.status === 'PENDENTE')
    return agora <= a.testeAte;
  if (a.status === 'ATRASADA' && a.periodoAte) {
    return (
      agora.getTime() <= a.periodoAte.getTime() + DIAS_TOLERANCIA * 86_400_000
    );
  }
  return false;
}

export function diasRestantes(ate: Date, agora: Date): number {
  return Math.max(0, Math.ceil((ate.getTime() - agora.getTime()) / 86_400_000));
}

/**
 * Assinatura a conferir no gateway, para não depender só do aviso (webhook) dele: a que espera
 * confirmação, a que está em atraso e a ativa que vence em até 1 dia.
 */
export function precisaConferirNoGateway(
  a: {
    gatewayId: string | null;
    status: StatusAssinaturaEmpresa;
    periodoAte: Date | null;
  },
  agora: Date,
): boolean {
  if (!a.gatewayId) return false;
  if (a.status === 'PENDENTE' || a.status === 'ATRASADA') return true;
  if (a.status !== 'ATIVA') return false;
  return (
    !a.periodoAte || a.periodoAte.getTime() - agora.getTime() <= 86_400_000
  );
}

/** Status da assinatura no Mercado Pago (preapproval) para o nosso. */
export function statusDaAssinaturaGateway(
  status: string,
): StatusAssinaturaEmpresa | null {
  if (status === 'authorized') return 'ATIVA';
  if (status === 'paused') return 'ATRASADA';
  if (status === 'cancelled') return 'CANCELADA';
  if (status === 'pending') return 'PENDENTE';
  return null;
}
