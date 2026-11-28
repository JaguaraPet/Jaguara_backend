/** Diário de sintomas da família: só anota, não diagnostica. */

export type TipoSintoma =
  | 'VOMITO'
  | 'DIARREIA'
  | 'COCEIRA'
  | 'FALTA_DE_APETITE'
  | 'TOSSE'
  | 'ESPIRRO'
  | 'APATIA'
  | 'MANCANDO'
  | 'OUTRO';
export type IntensidadeSintoma = 'LEVE' | 'MODERADA' | 'FORTE';

export const ROTULO_SINTOMA: Record<TipoSintoma, string> = {
  VOMITO: 'Vômito',
  DIARREIA: 'Diarreia',
  COCEIRA: 'Coceira',
  FALTA_DE_APETITE: 'Falta de apetite',
  TOSSE: 'Tosse',
  ESPIRRO: 'Espirro',
  APATIA: 'Apatia (quieto, sem energia)',
  MANCANDO: 'Mancando',
  OUTRO: 'Outro',
};

export const ROTULO_INTENSIDADE: Record<IntensidadeSintoma, string> = {
  LEVE: 'leve',
  MODERADA: 'moderada',
  FORTE: 'forte',
};

/** "Vômito (forte)" ou, em Outro, a descrição da família. */
export function tituloDoSintoma(s: {
  tipo: TipoSintoma;
  intensidade: IntensidadeSintoma;
  descricao?: string | null;
}): string {
  const nome =
    s.tipo === 'OUTRO' && s.descricao
      ? s.descricao.slice(0, 60)
      : ROTULO_SINTOMA[s.tipo];
  return `${nome} (${ROTULO_INTENSIDADE[s.intensidade]})`;
}

/** Quando o sintoma aconteceu: até 5 minutos no futuro (relógio do celular) e no máximo 1 ano antes. */
export function problemaNoSintoma(
  s: { tipo: TipoSintoma; descricao?: string; dataHora: Date },
  agora: Date,
): { campo: string; mensagem: string } | null {
  if (Number.isNaN(s.dataHora.getTime()))
    return { campo: 'dataHora', mensagem: 'Informe quando aconteceu.' };
  if (s.dataHora.getTime() > agora.getTime() + 5 * 60_000)
    return {
      campo: 'dataHora',
      mensagem: 'Registre um sintoma que já aconteceu.',
    };
  if (s.dataHora.getTime() < agora.getTime() - 366 * 86_400_000)
    return {
      campo: 'dataHora',
      mensagem: 'Registre sintomas do último ano.',
    };
  if (s.tipo === 'OUTRO' && !s.descricao?.trim())
    return { campo: 'descricao', mensagem: 'Descreva o que o pet teve.' };
  return null;
}
