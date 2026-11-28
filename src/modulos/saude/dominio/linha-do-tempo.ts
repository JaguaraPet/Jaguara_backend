/** Linha do tempo do pet (UC-35). */

export interface ItemLinhaDoTempo {
  data: string;
  tipo:
    'VACINACAO' | 'EXAME' | 'TRATAMENTO' | 'EVENTO' | 'ATENDIMENTO' | 'FOTO';
  titulo: string;
  referenciaId: string;
  /** Foto do álbum (só no tipo FOTO). */
  imagemUrl?: string;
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
    'FOTO',
  ];
  return [...itens].sort(
    (a, b) =>
      a.data.localeCompare(b.data) ||
      ordemTipo.indexOf(a.tipo) - ordemTipo.indexOf(b.tipo),
  );
}
