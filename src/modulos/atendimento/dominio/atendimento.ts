/** Registro de atendimento (UC-23, DS-04): itens cobrados e integridade depois de finalizado. */

/** Um serviço ou um produto vendido no atendimento (a conta junta os dois). */
export interface ItemCobrado {
  servicoId?: string;
  produtoId?: string;
  quantidade: number;
  valorUnitario: number;
  observacao?: string;
}

/**
 * RN27: o serviço agendado é cobrado pelo preço contratado; serviços extras feitos no mesmo
 * atendimento entram pelo preço atual, já que são contratados naquele momento.
 */
export function valorDoItem(
  item: { servicoId?: string },
  agendado: { servicoId: string; precoContratado: number },
  precoAtual: number,
): number {
  return item.servicoId === agendado.servicoId
    ? agendado.precoContratado
    : precoAtual;
}

/** Total do atendimento em centavos inteiros, sem erro de ponto flutuante. */
export function totalDosItens(itens: ItemCobrado[]): number {
  const centavos = itens.reduce(
    (soma, i) => soma + Math.round(i.valorUnitario * 100) * i.quantidade,
    0,
  );
  return centavos / 100;
}

/** Dia AAAA-MM-DD no horário de Brasília (ARQ-01: sem horário de verão desde 2019). */
function diaBrasilia(d: Date): string {
  return new Date(d.getTime() - 3 * 3_600_000).toISOString().slice(0, 10);
}

/**
 * O atendimento pode ser registrado a qualquer hora do dia agendado, ou depois (UC-23, passo 1):
 * o pet pode chegar antes do horário e a clínica pode registrar mais tarde.
 */
export function podeAtender(inicio: Date, agora: Date): boolean {
  return diaBrasilia(inicio) <= diaBrasilia(agora);
}

/** Horário informado do atendimento: não pode ser futuro nem antes do dia agendado. */
export function horarioDoAtendimentoValido(
  atendidoEm: Date,
  inicioAgendado: Date,
  agora: Date,
): boolean {
  return (
    atendidoEm.getTime() <= agora.getTime() + 5 * 60_000 &&
    diaBrasilia(atendidoEm) >= diaBrasilia(inicioAgendado)
  );
}

/** Diferença entre antes e depois, só com os campos que mudaram, para o log de auditoria (RN28). */
export function alteracoes<T extends Record<string, string | null>>(
  antes: T,
  depois: Partial<T>,
): { campo: string; antes: string | null; depois: string | null }[] {
  return Object.entries(depois)
    .filter(([campo, valor]) => valor !== undefined && valor !== antes[campo])
    .map(([campo, valor]) => ({
      campo,
      antes: antes[campo] ?? null,
      depois: (valor as string | null) ?? null,
    }));
}
