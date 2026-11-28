/** Passeio gravado pelo GPS: contas de distância e o que vale guardar. */

export type Ponto = [number, number];
export interface Marca {
  tipo: 'XIXI' | 'COCO';
  /** Sem GPS na hora da marca (no computador, ou antes do primeiro ponto): só conta, sem lugar no mapa. */
  lat?: number;
  lng?: number;
  em: string;
}

/** Pontos guardados no máximo (o app manda um a cada poucos metros). */
export const MAXIMO_PONTOS = 2000;
/** Passeio mais longo aceito: 6 horas. */
export const DURACAO_MAXIMA_S = 6 * 3600;

const RAIO_TERRA_M = 6_371_000;
const rad = (g: number) => (g * Math.PI) / 180;

/** Distância em metros entre dois pontos (fórmula de haversine). */
export function distancia(a: Ponto, b: Ponto): number {
  const dLat = rad(b[0] - a[0]);
  const dLng = rad(b[1] - a[1]);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLng / 2) ** 2;
  return 2 * RAIO_TERRA_M * Math.asin(Math.sqrt(h));
}

export function distanciaDoTrajeto(trajeto: Ponto[]): number {
  let total = 0;
  for (let i = 1; i < trajeto.length; i++)
    total += distancia(trajeto[i - 1], trajeto[i]);
  return Math.round(total);
}

const valido = (p: unknown): p is Ponto =>
  Array.isArray(p) &&
  p.length === 2 &&
  typeof p[0] === 'number' &&
  typeof p[1] === 'number' &&
  Math.abs(p[0]) <= 90 &&
  Math.abs(p[1]) <= 180;

/**
 * Trajeto limpo: só pontos válidos, sem saltos impossíveis a pé (mais de 200 m entre dois
 * pontos seguidos, erro comum do GPS) e com no máximo MAXIMO_PONTOS (pula pontos por igual).
 */
export function limparTrajeto(bruto: unknown[]): Ponto[] {
  const pontos: Ponto[] = [];
  for (const p of bruto) {
    if (!valido(p)) continue;
    const ultimo = pontos[pontos.length - 1];
    if (ultimo && distancia(ultimo, p) > 200) continue;
    pontos.push([Number(p[0].toFixed(6)), Number(p[1].toFixed(6))]);
  }
  if (pontos.length <= MAXIMO_PONTOS) return pontos;
  const passo = pontos.length / MAXIMO_PONTOS;
  return Array.from(
    { length: MAXIMO_PONTOS },
    (_, i) => pontos[Math.floor(i * passo)],
  );
}

export function problemaNoPasseio(
  p: { inicio: Date; fim: Date },
  agora: Date,
): { campo: string; mensagem: string } | null {
  if (Number.isNaN(p.inicio.getTime()) || Number.isNaN(p.fim.getTime()))
    return {
      campo: 'inicio',
      mensagem: 'Informe o começo e o fim do passeio.',
    };
  if (p.fim.getTime() > agora.getTime() + 5 * 60_000)
    return { campo: 'fim', mensagem: 'O passeio não pode terminar no futuro.' };
  if (p.fim <= p.inicio)
    return { campo: 'fim', mensagem: 'O fim vem depois do começo.' };
  if ((p.fim.getTime() - p.inicio.getTime()) / 1000 > DURACAO_MAXIMA_S)
    return { campo: 'fim', mensagem: 'O passeio vai até 6 horas.' };
  return null;
}

/** Marca aceita: xixi ou cocô, com lugar válido ou sem lugar nenhum (nunca só metade). */
export function marcaValida(m: Partial<Marca>): boolean {
  if (m.tipo !== 'XIXI' && m.tipo !== 'COCO') return false;
  const temLat = typeof m.lat === 'number';
  const temLng = typeof m.lng === 'number';
  if (!temLat && !temLng) return true;
  return temLat && temLng && Math.abs(m.lat!) <= 90 && Math.abs(m.lng!) <= 180;
}
