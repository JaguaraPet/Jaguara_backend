/**
 * Estadias (hospedagem e creche): serviços cobrados por diária, que ocupam uma vaga de uma sala,
 * quarto ou baia, e não a agenda da equipe.
 */

import { inicioDoDiaBrasilia } from './disponibilidade';

const DIA_MS = 86_400_000;

/**
 * Entrada e saída da diária (check-in e check-out), em minutos desde a meia-noite. A saída
 * depois da entrada é no mesmo dia (creche: 07:00 às 19:00); antes ou igual, no dia seguinte
 * (hotel: entra às 14:00 e sai até as 12:00).
 */
export interface JanelaDaDiaria {
  entrada: number;
  saida: number;
}

const minutosDoTime = (d: Date) => d.getUTCHours() * 60 + d.getUTCMinutes();

/** A janela do serviço, quando a empresa definiu entrada e saída; senão o tutor escolhe a hora. */
export function janelaDoServico(servico: {
  horaEntrada?: Date | null;
  horaSaida?: Date | null;
}): JanelaDaDiaria | null {
  if (!servico.horaEntrada || !servico.horaSaida) return null;
  return {
    entrada: minutosDoTime(servico.horaEntrada),
    saida: minutosDoTime(servico.horaSaida),
  };
}

export const passaANoite = (j: JanelaDaDiaria) => j.saida <= j.entrada;

/** O dia (AAAA-MM-DD) de um instante no horário de Brasília. */
export const diaEmBrasilia = (instante: Date) =>
  new Date(instante.getTime() - 3 * 3_600_000).toISOString().slice(0, 10);

/**
 * Entrada e saída da estadia pela janela: entra no dia escolhido, no horário de entrada, e sai
 * no último dia (creche) ou no dia seguinte a ele (hotel), até o horário de saída.
 */
export function periodoDaDiaria(
  dia: string,
  diarias: number,
  janela: JanelaDaDiaria,
): { inicio: Date; fim: Date } {
  const meiaNoite = inicioDoDiaBrasilia(dia).getTime();
  const diasAteSair = passaANoite(janela) ? diarias : diarias - 1;
  return {
    inicio: new Date(meiaNoite + janela.entrada * 60_000),
    fim: new Date(meiaNoite + diasAteSair * DIA_MS + janela.saida * 60_000),
  };
}

/**
 * Fim da estadia. Com entrada e saída definidas (a janela), sai pela janela. Sem ela, como
 * antes: hospedagem é uma noite por diária (entrada + 24 h); creche e outros por diária são um
 * dia do período do serviço (a duração dele), e os dias seguintes continuam no mesmo horário.
 */
export function fimDaEstadia(
  servico: {
    categoria: string;
    duracaoMinutos: number;
    horaEntrada?: Date | null;
    horaSaida?: Date | null;
  },
  inicio: Date,
  diarias: number,
  janela: JanelaDaDiaria | null = janelaDoServico(servico),
): Date {
  if (janela)
    return periodoDaDiaria(diaEmBrasilia(inicio), diarias, janela).fim;
  if (servico.categoria === 'HOSPEDAGEM')
    return new Date(inicio.getTime() + diarias * DIA_MS);
  return new Date(
    inicio.getTime() + (diarias - 1) * DIA_MS + servico.duracaoMinutos * 60_000,
  );
}

/** Recebe estadias: baia (ou quarto) de um pet, turma da creche ou espaço com mais de uma vaga. */
export function serveParaEstadia(recurso: {
  tipo: string;
  capacidade: number;
}): boolean {
  return (
    recurso.tipo === 'BAIA' ||
    recurso.tipo === 'TURMA' ||
    recurso.capacidade > 1
  );
}

/**
 * A janela da creche pela turma do pet: o horário dela naquele dia da semana (do primeiro
 * começo ao último fim). Sem horário no dia, a turma não funciona: null.
 */
export function janelaDaTurma(
  horarios: { diaSemana: string; horaInicio: Date; horaFim: Date }[],
  diaSemana: string,
): JanelaDaDiaria | null {
  const doDia = horarios.filter((h) => h.diaSemana === diaSemana);
  if (doDia.length === 0) return null;
  return {
    entrada: Math.min(...doDia.map((h) => minutosDoTime(h.horaInicio))),
    saida: Math.max(...doDia.map((h) => minutosDoTime(h.horaFim))),
  };
}

/** Diárias aceitas num pedido: de 1 a 60 (hospedagem longa fica em mais de um pedido). */
export const MAXIMO_DIARIAS = 60;

export function diariasValidas(diarias: number | undefined): boolean {
  return (
    diarias !== undefined &&
    Number.isInteger(diarias) &&
    diarias >= 1 &&
    diarias <= MAXIMO_DIARIAS
  );
}

/** Preço da estadia: preço da diária vezes as diárias, em centavos inteiros. */
export function precoDaEstadia(precoDiaria: number, diarias: number): number {
  return (Math.round(precoDiaria * 100) * diarias) / 100;
}

/** Quantas diárias tem uma estadia gravada (o inverso de fimDaEstadia). */
export function diariasDaEstadia(
  servico: { categoria: string; duracaoMinutos: number },
  inicio: Date,
  fim: Date,
): number {
  const ms = fim.getTime() - inicio.getTime();
  if (servico.categoria === 'HOSPEDAGEM')
    return Math.max(1, Math.round(ms / DIA_MS));
  return Math.max(
    1,
    Math.round((ms - servico.duracaoMinutos * 60_000) / DIA_MS) + 1,
  );
}

/**
 * RN14 com a estadia: o pet não fica em dois lugares, mas pode ter banho, consulta ou avaliação na
 * mesma empresa durante a estadia nela (banho na creche, banho de saída no hotel). Conflitam: dois
 * atendimentos, duas estadias, ou estadia e atendimento em empresas diferentes. É o filtro dos
 * agendamentos do pet que cruzam o horário.
 */
export function ondePetConflita(estadia: boolean, empresaId: string) {
  return {
    OR: [
      { estadia },
      { estadia: !estadia, servico: { empresaId: { not: empresaId } } },
    ],
  };
}
