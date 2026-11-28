/** Linha do tempo do pet (UC-35). */

export interface ItemLinhaDoTempo {
  data: string;
  tipo:
    | 'VACINACAO'
    | 'EXAME'
    | 'TRATAMENTO'
    | 'EVENTO'
    | 'ATENDIMENTO'
    | 'FOTO'
    | 'SINTOMA';
  titulo: string;
  referenciaId: string;
  /** Foto do álbum (só no tipo FOTO). */
  imagemUrl?: string;
  /**
   * Atendimento, para o tutor e para a empresa que atendeu: o total cobrado, quanto já foi pago
   * e o agendamento (abre o atendimento na web e a cobrança no app).
   */
  valor?: number;
  pago?: number;
  agendamentoId?: string;
  /** O que foi feito no atendimento (procedimentos), para quem vê o valor. */
  detalhe?: string;
}

/** CT-35-01: ordem cronológica, e no mesmo instante a ordem dos tipos acima. */
export function ordenarLinhaDoTempo(
  itens: ItemLinhaDoTempo[],
): ItemLinhaDoTempo[] {
  const ordemTipo: ItemLinhaDoTempo['tipo'][] = [
    'VACINACAO',
    'EXAME',
    'TRATAMENTO',
    'ATENDIMENTO',
    'EVENTO',
    'SINTOMA',
    'FOTO',
  ];
  return [...itens].sort(
    (a, b) =>
      a.data.localeCompare(b.data) ||
      ordemTipo.indexOf(a.tipo) - ordemTipo.indexOf(b.tipo),
  );
}
