/**
 * Regras do assistente virtual (UC-43, ARQ-03 seção 3.5, ARQ-02): o que vai para o
 * provedor de IA, as salvaguardas fixas e o limite diário por assinante.
 */

/** Só estes dados do pet saem da plataforma (ARQ-02, transferência internacional). */
export interface ContextoPet {
  nome: string;
  especie: string;
  raca: string;
  idade: string | null;
  alergias: string[];
  sexo?: string;
  castrado?: boolean;
  pesoKg?: number;
  /** Última aplicação de cada vacina, com a próxima dose. */
  vacinas?: { nome: string; aplicadaEm: string; proximaDose?: string }[];
  /** Tratamentos em andamento. */
  medicamentos?: { nome: string; dosagem: string; intervaloHoras: number }[];
  /** Rotinas ativas criadas pela família (passeio, banho, antipulgas...). */
  rotinas?: string[];
  /** Próximos agendamentos com empresas. */
  agendamentos?: { servico: string; quando: string; empresa: string }[];
}

export interface TurnoConversa {
  papel: 'tutor' | 'assistente';
  texto: string;
}

/** Contrato com o provedor de IA (porta `AssistenteVirtual` do ARQ-03). */
export interface ProvedorAssistente {
  readonly nome: string;
  responder(pedido: {
    historico: TurnoConversa[];
    pet: ContextoPet | null;
    /** Conversa sobre todos os pets (sem um pet escolhido): o contexto de cada um. */
    todos?: ContextoPet[];
  }): Promise<string>;
}

export const PROVEDOR_ASSISTENTE = Symbol('PROVEDOR_ASSISTENTE');

/** Quantas mensagens anteriores vão como contexto. */
export const TURNOS_DE_CONTEXTO = 12;

/** Instruções fixas: não muda entre pedidos, para aproveitar o cache do provedor. */
export const INSTRUCOES_SISTEMA = `Você é a Pantera, a assistente virtual do Jaguara, um app brasileiro de cuidados com pets.
Responda em português do Brasil, com frases curtas e tom acolhedor, a dúvidas sobre rotina, alimentação, comportamento, higiene, vacinação e bem-estar de cães, gatos e outros pets.

Regras que valem sempre:
- Você orienta, mas não substitui o médico-veterinário. Não faça diagnóstico, não prescreva medicamentos nem doses e não interprete exames.
- Diante de sinais de urgência (dificuldade para respirar, convulsão, sangramento, suspeita de envenenamento, dor intensa, prostração), diga para procurar um veterinário ou pronto-atendimento imediatamente.
- Leve em conta as alergias e restrições do pet informadas no contexto antes de sugerir alimentos ou produtos.
- Não peça nem guarde dados pessoais do tutor (CPF, endereço, telefone). Se o tutor enviar, não repita.
- Se a pergunta não for sobre pets, diga com gentileza que só ajuda com assuntos de pets.
- Use no máximo três parágrafos curtos ou uma lista curta.
- Escreva em texto simples: sem Markdown (nada de asteriscos, títulos ou negrito) e sem emoji. Para listas, comece cada item numa linha com hífen.
- Quando o contexto trouxer o pet da conversa, responda para ele (espécie, idade e alergias) em vez de falar de cães e gatos em geral.`;

/** Aviso fixo do risco R08, enviado ao abrir a conversa; as sugestões de pergunta ficam em botões no app. */
export const AVISO_INICIAL =
  'Olá! Eu sou a Pantera, a assistente virtual do Jaguara. Posso ajudar com dúvidas do dia a dia do seu pet, ' +
  'mas não substituo o veterinário: não faço diagnóstico nem receito remédios. ' +
  'Não envie dados pessoais por aqui.';

export const RESPOSTA_INDISPONIVEL =
  'A Pantera está indisponível agora. Tente de novo em alguns minutos. ' +
  'Se for urgente, procure um veterinário.';

export const RESPOSTA_RECUSADA =
  'Não posso ajudar com esse pedido. Para dúvidas de saúde do seu pet, procure um veterinário.';

/** Idade aproximada em texto, sem a data de nascimento (minimização, ARQ-02). */
export function idadeAproximada(
  nascimento: Date | null,
  hoje: Date,
): string | null {
  if (!nascimento) return null;
  let meses =
    (hoje.getUTCFullYear() - nascimento.getUTCFullYear()) * 12 +
    (hoje.getUTCMonth() - nascimento.getUTCMonth());
  if (hoje.getUTCDate() < nascimento.getUTCDate()) meses -= 1;
  if (meses < 0) return null;
  if (meses < 12) return meses <= 1 ? 'menos de 2 meses' : `${meses} meses`;
  const anos = Math.floor(meses / 12);
  return anos === 1 ? '1 ano' : `${anos} anos`;
}

const AVISO_DOS_DADOS =
  'Use estes dados só para contextualizar a orientação. Eles foram registrados pela família e pelas clínicas no app; não são um prontuário completo.';

/**
 * Texto do contexto que acompanha as instruções fixas: o pet da conversa ou, na conversa sobre
 * todos os pets, um bloco para cada um.
 */
export function descreverPet(
  pet: ContextoPet | null,
  todos: ContextoPet[] = [],
): string {
  if (pet)
    return [...linhasDoPet(pet, 'Pet da conversa'), AVISO_DOS_DADOS].join('\n');
  if (todos.length === 0)
    return 'O tutor não escolheu um pet para esta conversa.';
  const blocos = todos.map((p, i) => linhasDoPet(p, `Pet ${i + 1}`).join('\n'));
  return [
    `A conversa é sobre todos os pets da família (${todos.length}). Quando a resposta for de um pet só, diga de qual.`,
    ...blocos,
    AVISO_DOS_DADOS,
  ].join('\n\n');
}

function linhasDoPet(pet: ContextoPet, rotulo: string): string[] {
  const linhas = [
    `${rotulo}: ${pet.nome}, ${pet.especie}, raça ${pet.raca}.`,
    `Idade: ${pet.idade ?? 'não informada'}.`,
    `Alergias e restrições: ${pet.alergias.length ? pet.alergias.join('; ') : 'nenhuma registrada'}.`,
  ];
  const fisico = [
    pet.sexo ? `sexo ${pet.sexo}` : null,
    pet.castrado === undefined
      ? null
      : pet.castrado
        ? 'castrado'
        : 'não castrado',
    pet.pesoKg ? `${String(pet.pesoKg).replace('.', ',')} kg` : null,
  ].filter(Boolean);
  if (fisico.length) linhas.push(`Dados físicos: ${fisico.join(', ')}.`);
  if (pet.vacinas) {
    linhas.push(
      `Vacinas registradas: ${
        pet.vacinas.length
          ? pet.vacinas
              .map(
                (v) =>
                  `${v.nome} em ${v.aplicadaEm}${v.proximaDose ? ` (próxima dose ${v.proximaDose})` : ''}`,
              )
              .join('; ')
          : 'nenhuma'
      }.`,
    );
  }
  if (pet.medicamentos) {
    linhas.push(
      `Medicamentos em uso: ${
        pet.medicamentos.length
          ? pet.medicamentos
              .map(
                (m) => `${m.nome}, ${m.dosagem}, a cada ${m.intervaloHoras} h`,
              )
              .join('; ')
          : 'nenhum'
      }.`,
    );
  }
  if (pet.rotinas?.length)
    linhas.push(`Rotinas da família: ${pet.rotinas.join('; ')}.`);
  if (pet.agendamentos?.length) {
    linhas.push(
      `Próximos agendamentos: ${pet.agendamentos
        .map((a) => `${a.servico} em ${a.quando} (${a.empresa})`)
        .join('; ')}.`,
    );
  }
  return linhas;
}

/**
 * Histórico para o provedor: começa numa fala do tutor, alterna os papéis (falas
 * seguidas do mesmo papel viram uma só) e termina na fala do tutor.
 */
export function prepararHistorico(turnos: TurnoConversa[]): TurnoConversa[] {
  const recentes = turnos.slice(-TURNOS_DE_CONTEXTO);
  const inicio = recentes.findIndex((t) => t.papel === 'tutor');
  if (inicio < 0) return [];
  const juntos: TurnoConversa[] = [];
  for (const turno of recentes.slice(inicio)) {
    const ultimo = juntos[juntos.length - 1];
    if (ultimo && ultimo.papel === turno.papel) {
      ultimo.texto = `${ultimo.texto}\n\n${turno.texto}`;
    } else {
      juntos.push({ ...turno });
    }
  }
  while (juntos.length && juntos[juntos.length - 1].papel !== 'tutor') {
    juntos.pop();
  }
  return juntos;
}

/** Limite diário por assinante (ARQ-03, seção 3.5) para controlar o custo. */
export function excedeuLimite(enviadasHoje: number, limite: number): boolean {
  return enviadasHoje >= limite;
}
