/** O que a empresa vê de cada pet vinculado (UC-20, UC-22; RN24, RN26). */

export type MotivoVinculo = 'COMPARTILHAMENTO' | 'AGENDAMENTO' | 'CLIENTE';
export type SecaoPerfil =
  | 'vacinas'
  | 'exames'
  | 'medicamentos'
  | 'alergias'
  | 'peso'
  | 'alimentacao'
  | 'rotinas'
  | 'sintomas'
  | 'cio';

const ESCOPO_DA_SECAO: Record<SecaoPerfil, string> = {
  vacinas: 'VACINAS',
  exames: 'EXAMES',
  medicamentos: 'MEDICAMENTOS',
  alergias: 'ALERGIAS',
  peso: 'PESO',
  alimentacao: 'ALIMENTACAO',
  rotinas: 'ROTINAS',
  sintomas: 'SINTOMAS',
  cio: 'CIO',
};

const DIAS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

/** "Todo dia · 08:00 e 18:00", "Seg, Qua · 07:00", "A cada 30 dias". */
export function regraDaRotina(r: {
  frequencia: string;
  intervaloDias: number | null;
  diasSemana: number[];
  horarios: string[];
}): string {
  const quando =
    r.frequencia === 'DIARIA'
      ? 'Todo dia'
      : r.frequencia === 'SEMANAL'
        ? r.diasSemana.map((d) => DIAS[d]).join(', ')
        : r.frequencia === 'MENSAL'
          ? 'Todo mês'
          : `A cada ${r.intervaloDias} dias`;
  return r.horarios.length ? `${quando} · ${r.horarios.join(' e ')}` : quando;
}

/**
 * Seções liberadas: todas para o pet de cliente sem conta da própria empresa (ADR-010); senão,
 * só as do compartilhamento ativo. Agendamento sozinho dá acesso só ao perfil básico.
 */
export function secoesLiberadas(v: {
  escopos: string[];
  clienteSemConta: boolean;
}): SecaoPerfil[] {
  const todas = Object.keys(ESCOPO_DA_SECAO) as SecaoPerfil[];
  if (v.clienteSemConta) return todas;
  return todas.filter((s) => v.escopos.includes(ESCOPO_DA_SECAO[s]));
}

/** Motivos do vínculo, na ordem em que aparecem na tela. */
export function motivosDoVinculo(v: {
  compartilhado: boolean;
  agendado: boolean;
  cliente: boolean;
}): MotivoVinculo[] {
  return [
    ...(v.compartilhado ? ['COMPARTILHAMENTO' as const] : []),
    ...(v.agendado ? ['AGENDAMENTO' as const] : []),
    ...(v.cliente ? ['CLIENTE' as const] : []),
  ];
}
