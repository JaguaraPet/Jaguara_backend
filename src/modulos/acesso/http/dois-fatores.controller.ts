import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { Autenticado } from '../../../compartilhado/auth/permissoes';
import {
  UsuarioAtual,
  type UsuarioAutenticado,
} from '../../../compartilhado/auth/usuario-autenticado';
import { DoisFatoresService } from '../aplicacao/dois-fatores.service';

export class CodigoDoisFatoresDto {
  @IsString()
  @IsNotEmpty({ message: 'Digite o código' })
  @MaxLength(20)
  codigo: string;
}

/** Verificação em duas etapas da própria conta. */
@Controller('conta/dois-fatores')
export class DoisFatoresController {
  constructor(private readonly doisFatores: DoisFatoresService) {}

  @Autenticado()
  @Get()
  situacao(@UsuarioAtual() usuario: UsuarioAutenticado) {
    return this.doisFatores.situacao(usuario);
  }

  @Autenticado()
  @Post('configuracao')
  configurar(@UsuarioAtual() usuario: UsuarioAutenticado) {
    return this.doisFatores.configurar(usuario);
  }

  @Autenticado()
  @Post('ativacao')
  ativar(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Body() dto: CodigoDoisFatoresDto,
  ) {
    return this.doisFatores.ativar(usuario, dto.codigo);
  }

  @Autenticado()
  @Post('desativacao')
  @HttpCode(204)
  async desativar(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Body() dto: CodigoDoisFatoresDto,
  ): Promise<void> {
    await this.doisFatores.desativar(usuario, dto.codigo);
  }
}
