/** Programação e reenvio das notificações automáticas (UC-31, RN37, DS-06). */

export type TipoEvento =
  | 'CONSULTA'
  | 'VACINA'
  | 'MEDICAMENTO'
  | 'EXAME'
  | 'CIRURGIA'
  | 'BANHO_TOSA'
  | 'HOSPEDAGEM'
  | 'COMPROMISSO'
  | 'OUTRO';

export type Canal = 'PUSH' | 'EMAIL' | 'SMS';

export const TIPOS_EVENTO: TipoEvento[] = [
  'CONSULTA',
  'VACINA',
  'MEDICAMENTO',
  'EXAME',
  'CIRURGIA',
  'BANHO_TOSA',
  'HOSPEDAGEM',
  'COMPROMISSO',
  'OUTRO',
];

/** Antecedência padrão por tipo, em minutos, quando o usuário não configurou (RN37). */
export const ANTECEDENCIA_PADRAO: Record<TipoEvento, number> = {
  CONSULTA: 60,
  VACINA: 24 * 60,
  MEDICAMENTO: 0,
  EXAME: 60,
  CIRURGIA: 24 * 60,
  BANHO_TOSA: 60,
  HOSPEDAGEM: 24 * 60,
  COMPROMISSO: 60,
  OUTRO: 30,
};

/** Antecedência máxima: uma semana. */
export const ANTECEDENCIA_MAXIMA = 7 * 24 * 60;

/** Quantos avisos antes de cada compromisso a pessoa pode pedir (ex.: 1 dia, 1 h e na hora). */
export const MAXIMO_ANTECEDENCIAS = 5;

/** Adiar um lembrete recebido ("lembrar daqui a 15 min"): de 5 minutos a 1 dia. */
export const ADIAMENTO_MINIMO = 5;
export const ADIAMENTO_MAXIMO = 24 * 60;

export interface Configuracao {
  tipoEvento: TipoEvento;
  /** Por onde avisar: no celular, por e-mail ou pelos dois. */
  canais: Canal[];
  /** Quanto antes avisar, em minutos; um aviso para cada (ex.: [1440, 60, 0]). */
  antecedencias: number[];
  ativa: boolean;
}

/** Configuração efetiva de um tipo: a do usuário ou a padrão (push, antecedência padrão). */
export function configuracaoEfetiva(
  tipo: TipoEvento,
  doUsuario?: Configuracao,
): Configuracao {
  if (doUsuario) {
    return {
      ...doUsuario,
      canais: doUsuario.canais.length ? doUsuario.canais : ['PUSH'],
      antecedencias: doUsuario.antecedencias.length
        ? doUsuario.antecedencias
        : [ANTECEDENCIA_PADRAO[tipo]],
    };
  }
  return {
    tipoEvento: tipo,
    canais: ['PUSH'],
    antecedencias: [ANTECEDENCIA_PADRAO[tipo]],
    ativa: true,
  };
}

/** Antecedências sem repetição, da maior para a menor (o aviso mais cedo primeiro). */
export function normalizarAntecedencias(lista: number[]): number[] {
  return [...new Set(lista.map((m) => Math.round(m)))].sort((a, b) => b - a);
}

/**
 * CT-31-01: um aviso para cada antecedência escolhida, na data de referência menos a antecedência.
 * Nada é agendado se a configuração está desligada; avisos cujo horário já passou ficam de fora.
 */
export function programar(
  referencia: Date,
  configuracao: Pick<Configuracao, 'antecedencias' | 'ativa'>,
  agora: Date,
): Date[] {
  if (!configuracao.ativa) return [];
  return normalizarAntecedencias(configuracao.antecedencias)
    .map((m) => new Date(referencia.getTime() - m * 60_000))
    .filter((quando) => quando > agora);
}

export const MAXIMO_TENTATIVAS = 5;

/**
 * CT-31-02: depois de uma falha, nova tentativa com espera exponencial (1, 2, 4, 8 minutos);
 * na quinta falha, a notificação fica como FALHOU.
 */
export function aposFalha(
  tentativas: number,
  agora: Date,
): { status: 'AGENDADA'; proxima: Date } | { status: 'FALHOU' } {
  const feitas = tentativas + 1;
  if (feitas >= MAXIMO_TENTATIVAS) return { status: 'FALHOU' };
  return {
    status: 'AGENDADA',
    proxima: new Date(agora.getTime() + 2 ** (feitas - 1) * 60_000),
  };
}
