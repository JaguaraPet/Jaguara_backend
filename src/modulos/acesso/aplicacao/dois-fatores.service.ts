import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import { AuditoriaService } from '../../../compartilhado/auditoria/auditoria.service';
import type { Ambiente } from '../../../compartilhado/config/ambiente';
import { Cifragem } from '../../../compartilhado/cripto/cifragem';
import { ErroNegocio, Erros } from '../../../compartilhado/erros/erro-negocio';
import { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import {
  codigoConfere,
  hashCodigoRecuperacao,
  novosCodigosRecuperacao,
  novoSegredo,
  urlOtpauth,
} from '../dominio/totp';

export const ErrosDoisFatores = {
  necessario: () =>
    new ErroNegocio(
      HttpStatus.UNAUTHORIZED,
      'DOIS_FATORES_NECESSARIO',
      'Digite o código do aplicativo autenticador',
    ),
  invalido: () =>
    new ErroNegocio(
      HttpStatus.UNAUTHORIZED,
      'CODIGO_DOIS_FATORES_INVALIDO',
      'Código incorreto ou vencido',
      'Confira a hora do celular e digite o código que aparece agora no aplicativo, ou use um código de recuperação.',
    ),
};

/**
 * Verificação em duas etapas por aplicativo autenticador. Obrigatória para a conta da
 * empresa quando EXIGIR_2FA_EMPRESA está ligado; opcional para funcionários e tutores.
 */
@Injectable()
export class DoisFatoresService {
  private readonly cifragem: Cifragem;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Ambiente, true>,
    private readonly auditoria: AuditoriaService,
  ) {
    this.cifragem = new Cifragem(
      config.get('CHAVE_CRIPTOGRAFIA', { infer: true }),
    );
  }

  async situacao(usuario: UsuarioAutenticado) {
    const u = await this.prisma.usuario.findUniqueOrThrow({
      where: { id: usuario.sub },
      select: {
        totpAtivadoEm: true,
        codigosRecuperacao: true,
        empresaEnterprise: {
          select: { demonstracao: { select: { id: true } } },
        },
      },
    });
    const exigido =
      this.config.get('EXIGIR_2FA_EMPRESA', { infer: true }) &&
      usuario.tipo === 'EMPRESA' &&
      !u.empresaEnterprise?.demonstracao;
    return {
      ativo: !!u.totpAtivadoEm,
      ativadoEm: u.totpAtivadoEm?.toISOString(),
      codigosRestantes: u.codigosRecuperacao.length,
      exigido,
    };
  }

  /** Gera o segredo e o endereço do QR Code; só vale depois de confirmar um código. */
  async configurar(usuario: UsuarioAutenticado) {
    const u = await this.prisma.usuario.findUniqueOrThrow({
      where: { id: usuario.sub },
      select: { email: true, totpAtivadoEm: true },
    });
    if (u.totpAtivadoEm) {
      throw Erros.conflito(
        'DOIS_FATORES_JA_ATIVO',
        'A verificação em duas etapas já está ativa.',
      );
    }
    const segredo = novoSegredo();
    await this.prisma.usuario.update({
      where: { id: usuario.sub },
      data: { totpPendenteCifrado: this.cifragem.cifrar(segredo) },
    });
    return { segredo, urlOtpauth: urlOtpauth(u.email, segredo) };
  }

  /** Confirma o primeiro código e devolve os códigos de recuperação (mostrados uma única vez). */
  async ativar(usuario: UsuarioAutenticado, codigo: string) {
    const u = await this.prisma.usuario.findUniqueOrThrow({
      where: { id: usuario.sub },
      select: { totpPendenteCifrado: true },
    });
    if (!u.totpPendenteCifrado) {
      throw Erros.conflito(
        'DOIS_FATORES_SEM_CONFIGURACAO',
        'Comece pela leitura do QR Code.',
      );
    }
    const segredo = this.cifragem.decifrar(u.totpPendenteCifrado);
    if (!codigoConfere(segredo, codigo, new Date())) {
      throw Erros.dadosInvalidos(
        'codigo',
        'Código incorreto. Digite o que aparece agora no aplicativo.',
      );
    }
    const codigos = novosCodigosRecuperacao();
    await this.prisma.usuario.update({
      where: { id: usuario.sub },
      data: {
        totpSegredoCifrado: u.totpPendenteCifrado,
        totpPendenteCifrado: null,
        totpAtivadoEm: new Date(),
        codigosRecuperacao: codigos.map(hashCodigoRecuperacao),
      },
    });
    await this.auditoria.registrar({
      acao: 'DOIS_FATORES_ATIVADO',
      entidade: 'Usuario',
      entidadeId: usuario.sub,
      nivel: 'INFO',
      autorId: usuario.sub,
    });
    return { codigosRecuperacao: codigos };
  }

  /** Desliga com um código válido (do aplicativo ou de recuperação). Conta da empresa obrigada não desliga. */
  async desativar(usuario: UsuarioAutenticado, codigo: string) {
    if ((await this.situacao(usuario)).exigido) {
      throw Erros.conflito(
        'DOIS_FATORES_OBRIGATORIO',
        'A conta da empresa precisa da verificação em duas etapas.',
      );
    }
    if (!(await this.conferir(usuario.sub, codigo)))
      throw ErrosDoisFatores.invalido();
    await this.prisma.$transaction([
      this.prisma.usuario.update({
        where: { id: usuario.sub },
        data: {
          totpSegredoCifrado: null,
          totpPendenteCifrado: null,
          totpAtivadoEm: null,
          codigosRecuperacao: [],
        },
      }),
      // Os aparelhos lembrados deixam de valer junto.
      this.prisma.dispositivoConfiavel.deleteMany({
        where: { usuarioId: usuario.sub },
      }),
    ]);
    await this.auditoria.registrar({
      acao: 'DOIS_FATORES_DESATIVADO',
      entidade: 'Usuario',
      entidadeId: usuario.sub,
      nivel: 'ALERTA',
      autorId: usuario.sub,
    });
  }

  /** Confere o código do aplicativo ou gasta um código de recuperação. */
  async conferir(usuarioId: string, codigo: string): Promise<boolean> {
    const u = await this.prisma.usuario.findUniqueOrThrow({
      where: { id: usuarioId },
      select: { totpSegredoCifrado: true, codigosRecuperacao: true },
    });
    if (!u.totpSegredoCifrado) return false;
    const segredo = this.cifragem.decifrar(u.totpSegredoCifrado);
    if (codigoConfere(segredo, codigo, new Date())) return true;
    const hash = hashCodigoRecuperacao(codigo);
    if (!u.codigosRecuperacao.includes(hash)) return false;
    await this.prisma.usuario.update({
      where: { id: usuarioId },
      data: {
        codigosRecuperacao: u.codigosRecuperacao.filter((c) => c !== hash),
      },
    });
    return true;
  }
}
