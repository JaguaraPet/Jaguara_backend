import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UseGuards,
  applyDecorators,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import {
  codigoConfere,
  hashCodigoRecuperacao,
} from '../../modulos/acesso/dominio/totp';
import type { Ambiente } from '../config/ambiente';
import { Cifragem } from '../cripto/cifragem';
import { ErroNegocio } from '../erros/erro-negocio';
import { PrismaService } from '../prisma/prisma.service';
import type { UsuarioAutenticado } from './usuario-autenticado';

/** Cabeçalho com o código do aplicativo autenticador (ou um código de recuperação). */
export const CABECALHO_CODIGO_2FA = 'x-codigo-2fa';

/**
 * Confirmação na hora pela verificação em duas etapas: para mexer em para onde vai o dinheiro
 * (conta do Mercado Pago da empresa ou do Jaguara, taxa da plataforma), a sessão aberta não
 * basta; o código do aplicativo autenticador vai junto, mesmo logado.
 */
@Injectable()
export class DoisFatoresNaHoraGuard implements CanActivate {
  private readonly cifragem: Cifragem;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService<Ambiente, true>,
  ) {
    this.cifragem = new Cifragem(
      config.get('CHAVE_CRIPTOGRAFIA', { infer: true }),
    );
  }

  async canActivate(contexto: ExecutionContext): Promise<boolean> {
    const req = contexto
      .switchToHttp()
      .getRequest<Request & { usuario?: UsuarioAutenticado }>();
    const usuario = req.usuario;
    if (!usuario) return false;
    const u = await this.prisma.usuario.findUnique({
      where: { id: usuario.sub },
      select: {
        totpSegredoCifrado: true,
        totpAtivadoEm: true,
        codigosRecuperacao: true,
      },
    });
    if (!u?.totpSegredoCifrado || !u.totpAtivadoEm) {
      throw new ErroNegocio(
        403,
        'DOIS_FATORES_NECESSARIO',
        'Ative a verificação em duas etapas em Configurações > Segurança para fazer esta alteração.',
      );
    }
    const codigo = String(req.headers[CABECALHO_CODIGO_2FA] ?? '').trim();
    if (!codigo) {
      throw new ErroNegocio(
        403,
        'CODIGO_2FA_NECESSARIO',
        'Digite o código do aplicativo autenticador para confirmar.',
      );
    }
    const segredo = this.cifragem.decifrar(u.totpSegredoCifrado);
    if (codigoConfere(segredo, codigo, new Date())) return true;
    const hash = hashCodigoRecuperacao(codigo);
    if (u.codigosRecuperacao.includes(hash)) {
      await this.prisma.usuario.update({
        where: { id: usuario.sub },
        data: {
          codigosRecuperacao: u.codigosRecuperacao.filter((c) => c !== hash),
        },
      });
      return true;
    }
    throw new ErroNegocio(
      403,
      'CODIGO_2FA_INVALIDO',
      'Código incorreto ou vencido. Confira no aplicativo.',
    );
  }
}

/** A rota pede o código da verificação em duas etapas na hora (cabeçalho x-codigo-2fa). */
export const ExigeDoisFatoresNaHora = () =>
  applyDecorators(UseGuards(DoisFatoresNaHoraGuard));
