/** Quando a ração acaba: só conta, a partir do pacote e do consumo do dia. */

/** Dias antes do fim em que chega o lembrete de comprar. */
export const DIAS_DE_AVISO = 5;
const DIA = 86_400_000;

const somar = (data: string, dias: number) =>
  new Date(Date.parse(`${data}T00:00:00Z`) + dias * DIA)
    .toISOString()
    .slice(0, 10);

/** O dia em que a ração acaba e quantos dias faltam (pode dar zero ou negativo). */
export function quandoAcaba(
  e: { pacoteGramas: number; abertoEm: string; consumoDiarioGramas: number },
  hoje: string,
): { acabaEm: string; diasRestantes: number } {
  const dura = Math.floor(e.pacoteGramas / e.consumoDiarioGramas);
  const acabaEm = somar(e.abertoEm, dura);
  return {
    acabaEm,
    diasRestantes: Math.round((Date.parse(acabaEm) - Date.parse(hoje)) / DIA),
  };
}

/** Consumo do dia: o informado, senão a meta do plano, senão a média das refeições dos dias com registro. */
export function consumoDoDia(fontes: {
  informado?: number | null;
  metaDoPlano?: number | null;
  refeicoes: { dia: string; gramas: number }[];
}): { gramas: number; origem: 'INFORMADO' | 'PLANO' | 'REFEICOES' } | null {
  if (fontes.informado)
    return { gramas: fontes.informado, origem: 'INFORMADO' };
  if (fontes.metaDoPlano)
    return { gramas: Math.round(fontes.metaDoPlano), origem: 'PLANO' };
  const porDia = new Map<string, number>();
  for (const r of fontes.refeicoes)
    porDia.set(r.dia, (porDia.get(r.dia) ?? 0) + r.gramas);
  if (porDia.size < 3) return null;
  const total = [...porDia.values()].reduce((a, b) => a + b, 0);
  return { gramas: Math.round(total / porDia.size), origem: 'REFEICOES' };
}

export function problemaNaRacao(
  e: { pacoteGramas: number; abertoEm: string },
  hoje: string,
): { campo: string; mensagem: string } | null {
  if (!(e.pacoteGramas >= 100 && e.pacoteGramas <= 50_000))
    return {
      campo: 'pacoteKg',
      mensagem: 'Informe o pacote entre 0,1 e 50 kg.',
    };
  if (e.abertoEm > hoje)
    return {
      campo: 'abertoEm',
      mensagem: 'O pacote foi aberto hoje ou antes.',
    };
  return null;
}

/** Dia e hora do lembrete: DIAS_DE_AVISO antes do fim, às 9h; se já passou, agora. */
export function diaDoLembrete(acabaEm: string, agora: Date): Date {
  const aviso = new Date(`${somar(acabaEm, -DIAS_DE_AVISO)}T09:00:00-03:00`);
  return aviso > agora ? aviso : agora;
}
