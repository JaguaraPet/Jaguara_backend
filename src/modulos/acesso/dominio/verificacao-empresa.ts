/** Cadastro seguro da empresa: CNPJ ativo, do ramo pet, e quem cadastra ligado ao CNPJ. */

export type StatusVerificacao = 'EM_VERIFICACAO' | 'VERIFICADA' | 'RECUSADA';

/**
 * Atividades (CNAE, só números) aceitas no Jaguara: veterinária, higiene e embelezamento,
 * alojamento, comércio de animais e artigos pet, medicamentos veterinários e criação de
 * animais de estimação.
 */
export const CNAES_PET: Readonly<Record<string, string>> = {
  '7500100': 'Atividades veterinárias',
  '9609208': 'Higiene e embelezamento de animais domésticos',
  '9609207': 'Alojamento de animais domésticos',
  '4789004':
    'Comércio varejista de animais vivos e de artigos e alimentos para animais de estimação',
  '4771704': 'Comércio varejista de medicamentos veterinários',
  '0159802': 'Criação de animais de estimação',
};

export interface DadosCnpj {
  cnpj: string;
  razaoSocial: string;
  nomeFantasia?: string;
  situacao: string;
  cnaePrincipal: string;
  cnaesSecundarios: string[];
  socios: string[];
  endereco: {
    cep: string;
    logradouro: string;
    numero: string;
    complemento?: string;
    bairro: string;
    cidade: string;
    uf: string;
  };
}

const normal = (t: string) =>
  t
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();

/** CNAE em sete dígitos, como "0159802". */
export const cnaeSeteDigitos = (c: string | number) =>
  String(c).replace(/\D/g, '').padStart(7, '0');

/** O motivo para recusar o cadastro, ou null quando o CNPJ pode entrar. */
export function problemaNoCnpj(d: DadosCnpj): string | null {
  if (normal(d.situacao) !== 'ATIVA') {
    return `O CNPJ está com a situação "${d.situacao.toLowerCase()}" na Receita Federal. Só CNPJ ativo pode se cadastrar.`;
  }
  const atividades = [d.cnaePrincipal, ...d.cnaesSecundarios].map(
    cnaeSeteDigitos,
  );
  if (!atividades.some((c) => c in CNAES_PET)) {
    return 'A atividade do CNPJ não é do ramo pet (veterinária, banho e tosa, hospedagem ou comércio para animais).';
  }
  return null;
}

/** Verificação automática quando quem cadastra está no quadro de sócios do CNPJ. */
export function responsavelEhSocio(
  responsavel: string | undefined,
  socios: string[],
): boolean {
  if (!responsavel?.trim()) return false;
  const nome = normal(responsavel);
  return socios.some((s) => normal(s) === nome);
}
