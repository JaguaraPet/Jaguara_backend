/** Horários de atuação (UC-24, RN29), sem dependência de framework. */

export type DiaSemana =
  'SEGUNDA' | 'TERCA' | 'QUARTA' | 'QUINTA' | 'SEXTA' | 'SABADO' | 'DOMINGO';

/** Dia da semana do enum na ordem do Date.getDay() (domingo = 0). */
export const DIAS: DiaSemana[] = [
  'DOMINGO',
  'SEGUNDA',
  'TERCA',
  'QUARTA',
  'QUINTA',
  'SEXTA',
  'SABADO',
];

/** "08:30" -> minutos desde a meia-noite. */
export function minutos(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

/** Minutos -> "08:30". */
export function hora(totalMinutos: number): string {
  const h = Math.floor(totalMinutos / 60);
  const m = totalMinutos % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** Hora válida de 00:00 a 23:59. */
export function horaValida(hhmm: string): boolean {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm);
  return match !== null;
}

/** Minutos de um dia e de uma semana. */
export const MINUTOS_DIA = 24 * 60;
const MINUTOS_SEMANA = 7 * MINUTOS_DIA;

/**
 * Plantão: o fim antes do início quer dizer que o horário vira a noite e termina no dia seguinte;
 * fim igual ao início é um plantão de 24 horas (UC-24 FA7).
 */
export function viraODia(inicio: number, fim: number): boolean {
  return fim <= inicio;
}

/** Duração do horário em minutos, contando a virada do dia no plantão. */
export function duracao(inicio: number, fim: number): number {
  return viraODia(inicio, fim) ? MINUTOS_DIA - inicio + fim : fim - inicio;
}

/** Horário como intervalo em minutos desde domingo 00:00, com o fim depois do início. */
function naSemana(horario: {
  diaSemana: DiaSemana;
  inicio: number;
  fim: number;
}): { inicio: number; fim: number } {
  const inicio = DIAS.indexOf(horario.diaSemana) * MINUTOS_DIA + horario.inicio;
  return { inicio, fim: inicio + duracao(horario.inicio, horario.fim) };
}

/** Fuso das empresas (ARQ-01): Brasília, sem horário de verão desde 2019. */
const DESLOCAMENTO_BRASILIA_MS = -3 * 60 * 60_000;

/**
 * O instante cai no horário de atuação: início dentro de [inicio, fim) a partir do dia da semana do
 * horário, contando no horário de Brasília (UC-24 FA9). No plantão, a madrugada do dia seguinte conta.
 */
export function caiNoHorario(
  instante: Date,
  horario: { diaSemana: DiaSemana; inicio: number; fim: number },
): boolean {
  const local = new Date(instante.getTime() + DESLOCAMENTO_BRASILIA_MS);
  const minuto =
    local.getUTCDay() * MINUTOS_DIA +
    local.getUTCHours() * 60 +
    local.getUTCMinutes();
  const intervalo = naSemana(horario);
  const desde =
    (((minuto - intervalo.inicio) % MINUTOS_SEMANA) + MINUTOS_SEMANA) %
    MINUTOS_SEMANA;
  return desde < intervalo.fim - intervalo.inicio;
}

/** Dois intervalos [inicio, fim) se cruzam. */
export function sobrepoe(
  a: { inicio: number; fim: number },
  b: { inicio: number; fim: number },
): boolean {
  return a.inicio < b.fim && b.inicio < a.fim;
}

/**
 * Dois horários da semana se cruzam (RN29), contando o plantão que vira a noite, inclusive o de
 * domingo que entra na segunda.
 */
export function sobrepoeNaSemana(
  a: { diaSemana: DiaSemana; inicio: number; fim: number },
  b: { diaSemana: DiaSemana; inicio: number; fim: number },
): boolean {
  const x = naSemana(a);
  const y = naSemana(b);
  return [-MINUTOS_SEMANA, 0, MINUTOS_SEMANA].some((deslocamento) =>
    sobrepoe(x, {
      inicio: y.inicio + deslocamento,
      fim: y.fim + deslocamento,
    }),
  );
}
