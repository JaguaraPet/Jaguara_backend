/**
 * "Faz tempo do último banho": lembretes de serviço feitos a partir do que o próprio tutor
 * costuma agendar. Não é recomendação veterinária: só conta o tempo desde a última vez.
 */

/** Depois de quantos dias sem o serviço o lembrete aparece, por categoria. */
export const DIAS_PARA_LEMBRAR: Partial<Record<string, number>> = {
  BANHO_TOSA: 45,
  CONSULTA: 330,
};

export interface UltimoServico {
  petId: string;
  petNome: string;
  categoria: string;
  servicoId: string;
  servicoNome: string;
  empresaNome: string;
  feitoEm: Date;
}

export interface Sugestao {
  petId: string;
  petNome: string;
  servicoId: string;
  servicoNome: string;
  empresaNome: string;
  diasDesde: number;
  texto: string;
}

export function tempoDesde(dias: number): string {
  if (dias < 60) return `${Math.floor(dias / 7)} semanas`;
  const meses = Math.floor(dias / 30);
  if (meses < 12) return `${meses} meses`;
  const anos = Math.floor(meses / 12);
  return anos === 1 ? '1 ano' : `${anos} anos`;
}

const NOME_DO_SERVICO: Record<string, string> = {
  BANHO_TOSA: 'último banho',
  CONSULTA: 'última consulta',
};

/**
 * A última vez de cada pet em cada categoria; vira lembrete quando passou do prazo e não há
 * outro agendamento da mesma categoria marcado.
 */
export function sugestoesDeServico(
  ultimos: UltimoServico[],
  categoriasAgendadas: Set<string>,
  agora: Date,
): Sugestao[] {
  const maisRecente = new Map<string, UltimoServico>();
  for (const u of ultimos) {
    const chave = `${u.petId}:${u.categoria}`;
    const atual = maisRecente.get(chave);
    if (!atual || u.feitoEm > atual.feitoEm) maisRecente.set(chave, u);
  }
  const lista: Sugestao[] = [];
  for (const [chave, u] of maisRecente) {
    const prazo = DIAS_PARA_LEMBRAR[u.categoria];
    if (!prazo || categoriasAgendadas.has(chave)) continue;
    const dias = Math.floor(
      (agora.getTime() - u.feitoEm.getTime()) / 86_400_000,
    );
    if (dias < prazo) continue;
    lista.push({
      petId: u.petId,
      petNome: u.petNome,
      servicoId: u.servicoId,
      servicoNome: u.servicoNome,
      empresaNome: u.empresaNome,
      diasDesde: dias,
      texto: `Faz ${tempoDesde(dias)} do ${NOME_DO_SERVICO[u.categoria] ?? 'último atendimento'} de ${u.petNome} na ${u.empresaNome}.`,
    });
  }
  return lista.sort((a, b) => b.diasDesde - a.diasDesde).slice(0, 3);
}
