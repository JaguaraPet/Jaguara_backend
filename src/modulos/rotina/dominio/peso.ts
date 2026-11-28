/** Peso máximo aceito: cobre de um hamster a um cão gigante (e barra erro de digitação). */
export const PESO_MAXIMO_KG = 200;

/** Valida um peso pesado num dia (AAAA-MM-DD); devolve o problema, ou null. */
export function problemaNoPeso(
  pesoKg: number,
  data: string,
  hoje: string,
): { campo: string; mensagem: string } | null {
  if (!Number.isFinite(pesoKg) || pesoKg <= 0)
    return { campo: 'pesoKg', mensagem: 'Informe um peso maior que zero.' };
  if (pesoKg > PESO_MAXIMO_KG)
    return {
      campo: 'pesoKg',
      mensagem: `Confira o peso: o máximo é ${PESO_MAXIMO_KG} kg.`,
    };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || Number.isNaN(Date.parse(data)))
    return { campo: 'data', mensagem: 'Informe o dia no formato AAAA-MM-DD.' };
  if (data > hoje)
    return { campo: 'data', mensagem: 'Registre um peso de hoje ou de antes.' };
  return null;
}
