/**
 * Cio das fêmeas: a família registra o início e o fim de cada ciclo e o app faz só a conta da
 * média (duração e intervalo). Não é orientação médica.
 */

export interface Ciclo {
  inicio: string;
  fim?: string | null;
}

export interface ResumoDoCio {
  emAndamento: boolean;
  /** Média de dias dos ciclos terminados. */
  mediaDuracaoDias?: number;
  /** Média de dias entre o início de um ciclo e o do seguinte (com 2 ciclos ou mais). */
  mediaIntervaloDias?: number;
  /** Início do último ciclo mais o intervalo médio: só uma conta, não uma previsão médica. */
  proximoPelaMedia?: string;
}

const DIA = 86_400_000;
const dias = (de: string, ate: string) =>
  Math.round((Date.parse(ate) - Date.parse(de)) / DIA);
const somarDias = (data: string, n: number) =>
  new Date(Date.parse(`${data}T00:00:00Z`) + n * DIA)
    .toISOString()
    .slice(0, 10);
const media = (valores: number[]) =>
  valores.length
    ? Math.round(valores.reduce((a, b) => a + b, 0) / valores.length)
    : undefined;

export function resumoDoCio(ciclos: Ciclo[], hoje: string): ResumoDoCio {
  const ordem = [...ciclos].sort((a, b) => a.inicio.localeCompare(b.inicio));
  const duracoes = ordem
    .filter((c) => c.fim)
    .map((c) => dias(c.inicio, c.fim!) + 1);
  const intervalos = ordem
    .slice(1)
    .map((c, i) => dias(ordem[i].inicio, c.inicio));
  const mediaIntervaloDias = media(intervalos);
  const ultimo = ordem[ordem.length - 1];
  let proximoPelaMedia: string | undefined;
  if (ultimo && mediaIntervaloDias) {
    proximoPelaMedia = somarDias(ultimo.inicio, mediaIntervaloDias);
    // Se a data da média já passou, mostra a próxima volta da conta.
    while (proximoPelaMedia < hoje)
      proximoPelaMedia = somarDias(proximoPelaMedia, mediaIntervaloDias);
  }
  return {
    emAndamento: ordem.some((c) => !c.fim),
    mediaDuracaoDias: media(duracoes),
    mediaIntervaloDias,
    proximoPelaMedia,
  };
}

/** Regras de um ciclo: datas até hoje, fim depois do início e sem encostar em outro ciclo. */
export function problemaNoCiclo(
  novo: { inicio: string; fim?: string | null },
  outros: Ciclo[],
  hoje: string,
): { campo: string; mensagem: string } | null {
  if (novo.inicio > hoje)
    return { campo: 'inicio', mensagem: 'O início não pode ser no futuro.' };
  if (novo.fim && novo.fim > hoje)
    return { campo: 'fim', mensagem: 'O fim não pode ser no futuro.' };
  if (novo.fim && novo.fim < novo.inicio)
    return { campo: 'fim', mensagem: 'O fim vem depois do início.' };
  if (!novo.fim && outros.some((c) => !c.fim))
    return {
      campo: 'fim',
      mensagem: 'Já há um cio em andamento. Marque o fim dele antes.',
    };
  const fimNovo = novo.fim ?? hoje;
  const encosta = outros.some((c) => {
    const fimOutro = c.fim ?? hoje;
    return novo.inicio <= fimOutro && c.inicio <= fimNovo;
  });
  if (encosta)
    return { campo: 'inicio', mensagem: 'Estas datas encostam em outro cio.' };
  return null;
}
