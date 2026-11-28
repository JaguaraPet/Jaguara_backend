/** Pet sitter por um período: regras do convite (só conta, sem banco). */

/** Além de rotinas e remédios (sempre), o que o sitter vê e registra. */
export const ESCOPOS_CUIDADO = [
  'ALIMENTACAO',
  'PESO',
  'SAUDE',
  'DOCUMENTOS',
] as const;
export type EscopoCuidado = (typeof ESCOPOS_CUIDADO)[number];

/** Período mais longo de um cuidado: 60 dias (viagem longa vira responsável de verdade). */
export const DIAS_MAXIMOS_CUIDADO = 60;

const DIA = 86_400_000;

export function problemaNoCuidado(
  c: { inicio: string; fim: string },
  hoje: string,
): { campo: string; mensagem: string } | null {
  if (c.inicio < hoje)
    return { campo: 'inicio', mensagem: 'O começo não pode ser no passado.' };
  if (c.fim < c.inicio)
    return { campo: 'fim', mensagem: 'O fim vem depois do começo.' };
  const dias = (Date.parse(c.fim) - Date.parse(c.inicio)) / DIA + 1;
  if (dias > DIAS_MAXIMOS_CUIDADO)
    return {
      campo: 'fim',
      mensagem: `O período vai até ${DIAS_MAXIMOS_CUIDADO} dias. Para mais, adicione a pessoa como responsável.`,
    };
  return null;
}

/** "10/12 a 15/12". */
export function periodoCurto(inicio: string, fim: string): string {
  const br = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
  return inicio === fim ? br(inicio) : `${br(inicio)} a ${br(fim)}`;
}
