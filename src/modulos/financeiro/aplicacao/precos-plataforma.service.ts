import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import type { Ambiente } from '../../../compartilhado/config/ambiente';
import { Erros } from '../../../compartilhado/erros/erro-negocio';
import { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import { PLANOS } from '../dominio/plano-empresa';
import type { DefinicaoPlano, PlanoEmpresa } from '../dominio/plano-empresa';

export type ChavePreco = 'PANTERA' | PlanoEmpresa;

export interface PrecosPlataforma {
  /** Preço mensal do PANTERA (tutor). */
  pantera: number;
  /** Planos do Enterprise com o preço atual. */
  planos: DefinicaoPlano[];
  atualizadoEm?: string;
}

/** Menor e maior preço aceitos, para um erro de digitação não virar cobrança absurda. */
export const PRECO_MINIMO = 1;
export const PRECO_MAXIMO = 10_000;
const VALIDADE_MS = 60_000;

/**
 * Preços das assinaturas do próprio Jaguara (PANTERA e planos do Enterprise). A administração
 * muda; sem preço salvo vale o padrão (PANTERA_PRECO_MENSAL e a tabela PLANOS). Lidos com cache
 * curto, para a troca valer em até um minuto na API e no worker. O preço novo vale para as
 * próximas cobranças e assinaturas; a renovação automática já autorizada segue no valor dela.
 */
@Injectable()
export class PrecosPlataformaService {
  private cache?: {
    valor: Record<ChavePreco, number> & { atualizadoEm?: Date };
    ate: number;
  };

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Ambiente, true>,
  ) {}

  private padrao(): Record<ChavePreco, number> {
    return {
      PANTERA: this.config.get('PANTERA_PRECO_MENSAL', { infer: true }),
      ...(Object.fromEntries(
        PLANOS.map((p) => [p.plano, p.precoMensal]),
      ) as Record<PlanoEmpresa, number>),
    };
  }

  private async valores() {
    if (this.cache && this.cache.ate > Date.now()) return this.cache.valor;
    const salvos = await this.prisma.precoPlataforma.findMany();
    const valor: Record<ChavePreco, number> & { atualizadoEm?: Date } =
      this.padrao();
    for (const s of salvos) {
      if (s.chave in valor)
        valor[s.chave as ChavePreco] = s.valorMensal.toNumber();
      if (!valor.atualizadoEm || s.atualizadoEm > valor.atualizadoEm)
        valor.atualizadoEm = s.atualizadoEm;
    }
    this.cache = { valor, ate: Date.now() + VALIDADE_MS };
    return valor;
  }

  async pantera(): Promise<number> {
    return (await this.valores()).PANTERA;
  }

  async planos(): Promise<DefinicaoPlano[]> {
    const v = await this.valores();
    return PLANOS.map((p) => ({ ...p, precoMensal: v[p.plano] }));
  }

  async plano(plano: PlanoEmpresa): Promise<DefinicaoPlano | undefined> {
    return (await this.planos()).find((p) => p.plano === plano);
  }

  /** Para o site, o app e a administração. */
  async todos(): Promise<PrecosPlataforma> {
    const v = await this.valores();
    return {
      pantera: v.PANTERA,
      planos: await this.planos(),
      atualizadoEm: v.atualizadoEm?.toISOString(),
    };
  }

  /** Administração: muda os preços informados (os outros ficam como estão). */
  async salvar(
    usuario: UsuarioAutenticado,
    dados: Partial<
      Record<'pantera' | 'essencial' | 'equipe' | 'clinica', number>
    >,
  ): Promise<PrecosPlataforma> {
    const chaves: [keyof typeof dados, ChavePreco][] = [
      ['pantera', 'PANTERA'],
      ['essencial', 'ESSENCIAL'],
      ['equipe', 'EQUIPE'],
      ['clinica', 'CLINICA'],
    ];
    const mudancas = chaves.filter(([campo]) => dados[campo] !== undefined);
    if (mudancas.length === 0)
      throw Erros.dadosInvalidos('precos', 'Informe ao menos um preço.');
    for (const [campo] of mudancas) {
      const v = dados[campo]!;
      if (
        !Number.isFinite(v) ||
        v < PRECO_MINIMO ||
        v > PRECO_MAXIMO ||
        Math.round(v * 100) !== v * 100
      ) {
        throw Erros.dadosInvalidos(
          campo,
          `Informe um preço entre R$ ${PRECO_MINIMO} e R$ ${PRECO_MAXIMO}, com até 2 casas.`,
        );
      }
    }
    await this.prisma.$transaction(
      mudancas.map(([campo, chave]) =>
        this.prisma.precoPlataforma.upsert({
          where: { chave },
          create: {
            chave,
            valorMensal: dados[campo]!,
            atualizadoPorId: usuario.sub,
          },
          update: { valorMensal: dados[campo]!, atualizadoPorId: usuario.sub },
        }),
      ),
    );
    this.cache = undefined;
    return this.todos();
  }
}
