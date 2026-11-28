/** Datas para comemorar na tela Hoje: o aniversário do pet e o aniversário dele no Jaguara. */

export interface Celebracao {
  petId: string;
  petNome: string;
  tipo: 'ANIVERSARIO' | 'ANIVERSARIO_JAGUARA';
  anos: number;
}

/** "MM-DD" da data; 29/02 vira 28/02 em ano que não é bissexto. */
function mesDia(iso: string, anoAlvo: number): string {
  const md = iso.slice(5, 10);
  const bissexto =
    (anoAlvo % 4 === 0 && anoAlvo % 100 !== 0) || anoAlvo % 400 === 0;
  return md === '02-29' && !bissexto ? '02-28' : md;
}

/** Comemorações de hoje (data em Brasília, AAAA-MM-DD). */
export function celebracoesDoDia(
  pets: {
    id: string;
    nome: string;
    nascimento: string | null;
    cadastroEm: string;
  }[],
  hoje: string,
): Celebracao[] {
  const ano = Number(hoje.slice(0, 4));
  const md = hoje.slice(5, 10);
  const lista: Celebracao[] = [];
  for (const p of pets) {
    if (p.nascimento && mesDia(p.nascimento, ano) === md) {
      const anos = ano - Number(p.nascimento.slice(0, 4));
      if (anos > 0)
        lista.push({ petId: p.id, petNome: p.nome, tipo: 'ANIVERSARIO', anos });
    }
    if (mesDia(p.cadastroEm, ano) === md) {
      const anos = ano - Number(p.cadastroEm.slice(0, 4));
      if (anos > 0) {
        lista.push({
          petId: p.id,
          petNome: p.nome,
          tipo: 'ANIVERSARIO_JAGUARA',
          anos,
        });
      }
    }
  }
  return lista;
}
