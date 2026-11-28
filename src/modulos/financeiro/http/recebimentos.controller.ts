import { ExigeDoisFatoresNaHora } from '../../../compartilhado/auth/dois-fatores.guard';
import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Redirect,
} from '@nestjs/common';
import {
  Permissoes,
  SomenteEnterprise,
} from '../../../compartilhado/auth/permissoes';
import {
  Publica,
  UsuarioAtual,
  type UsuarioAutenticado,
} from '../../../compartilhado/auth/usuario-autenticado';
import { Auditar } from '../../../compartilhado/auditoria/auditoria.interceptor';
import { RecebimentosService } from '../aplicacao/recebimentos.service';

/** Conta do Mercado Pago da empresa, para receber os pagamentos do app direto nela. */
@Controller()
export class RecebimentosController {
  constructor(private readonly recebimentos: RecebimentosService) {}

  @SomenteEnterprise()
  @Permissoes('financeiro:ler')
  @Get('empresas/:empresaId/recebimentos')
  situacao(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('empresaId', ParseUUIDPipe) empresaId: string,
  ) {
    return this.recebimentos.situacao(usuario, empresaId);
  }

  @SomenteEnterprise()
  @Permissoes('financeiro:configurar')
  @ExigeDoisFatoresNaHora()
  @Post('empresas/:empresaId/recebimentos/conexao')
  conectar(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('empresaId', ParseUUIDPipe) empresaId: string,
  ) {
    return this.recebimentos.conectar(usuario, empresaId);
  }

  @SomenteEnterprise()
  @Permissoes('financeiro:configurar')
  @ExigeDoisFatoresNaHora()
  @Auditar({
    acao: 'RECEBIMENTO_DESCONECTADO',
    entidade: 'ContaRecebimento',
    nivel: 'ALERTA',
    parametro: 'empresaId',
  })
  @Delete('empresas/:empresaId/recebimentos')
  @HttpCode(204)
  async desconectar(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('empresaId', ParseUUIDPipe) empresaId: string,
  ): Promise<void> {
    await this.recebimentos.desconectar(usuario, empresaId);
  }

  /** Volta da autorização no Mercado Pago; leva a empresa de volta à página Pagamentos. */
  @Publica()
  @Get('recebimentos/mercado-pago/retorno')
  @Redirect()
  async retorno(
    @Query('code') codigo?: string,
    @Query('state') estado?: string,
  ) {
    return {
      url: await this.recebimentos.retorno(codigo, estado),
      statusCode: 302,
    };
  }
}
