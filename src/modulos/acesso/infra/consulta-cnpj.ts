import { Logger } from '@nestjs/common';
import {
  cnaeSeteDigitos,
  type DadosCnpj,
} from '../dominio/verificacao-empresa';

/** Consulta o CNPJ numa base pública (Receita Federal). */
export abstract class ConsultaCnpj {
  /** null quando o CNPJ não existe; lança ConsultaCnpjIndisponivel se a base não responder. */
  abstract consultar(cnpj: string): Promise<DadosCnpj | null>;
}

export class ConsultaCnpjIndisponivel extends Error {}

interface RespostaBrasilApi {
  cnpj: string;
  razao_social: string;
  nome_fantasia?: string;
  descricao_situacao_cadastral: string;
  cnae_fiscal: number;
  cnaes_secundarios?: { codigo: number }[];
  qsa?: { nome_socio: string }[];
  cep?: string;
  descricao_tipo_de_logradouro?: string;
  logradouro?: string;
  numero?: string;
  complemento?: string;
  bairro?: string;
  municipio?: string;
  uf?: string;
}

/**
 * Identificação nas consultas: a BrasilAPI recusa (403) o identificador padrão do Node
 * ("node"), então todo cadastro caía em "em verificação" sem conferir o CNPJ.
 */
export const IDENTIFICACAO = 'Jaguara/1.0 (+https://jaguarapet.com.br)';

/** BrasilAPI (dados abertos da Receita), gratuita e sem chave. */
export class ConsultaCnpjBrasilApi extends ConsultaCnpj {
  private readonly log = new Logger(ConsultaCnpjBrasilApi.name);

  constructor(private readonly http: typeof fetch = (...a) => fetch(...a)) {
    super();
  }

  async consultar(cnpj: string): Promise<DadosCnpj | null> {
    let r: Response;
    try {
      r = await this.http(`https://brasilapi.com.br/api/cnpj/v1/${cnpj}`, {
        headers: { 'user-agent': IDENTIFICACAO, accept: 'application/json' },
        signal: AbortSignal.timeout(10_000),
      });
    } catch (erro) {
      this.log.warn(`Consulta de CNPJ sem resposta: ${String(erro)}`);
      throw new ConsultaCnpjIndisponivel();
    }
    if (r.status === 404 || r.status === 400) return null;
    if (!r.ok) {
      this.log.warn(
        `Consulta de CNPJ recusada pela BrasilAPI: HTTP ${r.status}`,
      );
      throw new ConsultaCnpjIndisponivel();
    }
    const d = (await r.json()) as RespostaBrasilApi;
    const tipo = d.descricao_tipo_de_logradouro?.trim();
    const logradouro = d.logradouro?.trim() ?? '';
    return {
      cnpj: d.cnpj,
      razaoSocial: d.razao_social,
      nomeFantasia: d.nome_fantasia?.trim() || undefined,
      situacao: d.descricao_situacao_cadastral,
      cnaePrincipal: cnaeSeteDigitos(d.cnae_fiscal),
      cnaesSecundarios: (d.cnaes_secundarios ?? [])
        .filter((c) => c.codigo)
        .map((c) => cnaeSeteDigitos(c.codigo)),
      socios: (d.qsa ?? []).map((s) => s.nome_socio),
      endereco: {
        cep: (d.cep ?? '').replace(/\D/g, ''),
        logradouro:
          tipo && !logradouro.toUpperCase().startsWith(tipo.toUpperCase())
            ? `${tipo} ${logradouro}`
            : logradouro,
        numero: d.numero?.trim() || 'S/N',
        complemento: d.complemento?.trim() || undefined,
        bairro: d.bairro?.trim() ?? '',
        cidade: d.municipio?.trim() ?? '',
        uf: d.uf?.trim() ?? '',
      },
    };
  }
}

/**
 * Para testes e desenvolvimento: todo CNPJ válido existe, ativo e veterinário, com a sócia
 * "Responsável Teste". A raiz 11111111 aparece baixada; a raiz 22222222, de outro ramo.
 */
export class ConsultaCnpjSimulada extends ConsultaCnpj {
  consultar(cnpj: string): Promise<DadosCnpj | null> {
    const raiz = cnpj.slice(0, 8);
    return Promise.resolve({
      cnpj,
      razaoSocial: 'Empresa Simulada Ltda.',
      nomeFantasia: 'Empresa Simulada',
      situacao: raiz === '11111111' ? 'BAIXADA' : 'ATIVA',
      cnaePrincipal: raiz === '22222222' ? '5611201' : '7500100',
      cnaesSecundarios: [],
      socios: ['RESPONSAVEL TESTE'],
      endereco: {
        cep: '01001000',
        logradouro: 'Praça da Sé',
        numero: '1',
        bairro: 'Sé',
        cidade: 'São Paulo',
        uf: 'SP',
      },
    });
  }
}

export function criarConsultaCnpj(): ConsultaCnpj {
  return process.env.NODE_ENV === 'test' ||
    process.env.CONSULTA_CNPJ === 'simulada'
    ? new ConsultaCnpjSimulada()
    : new ConsultaCnpjBrasilApi();
}
