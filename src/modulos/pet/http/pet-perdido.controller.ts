import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { Autenticado } from '../../../compartilhado/auth/permissoes';
import {
  Publica,
  UsuarioAtual,
  type UsuarioAutenticado,
} from '../../../compartilhado/auth/usuario-autenticado';
import { PetPerdidoService } from '../aplicacao/pet-perdido.service';

export class AvisoPerdidoDto {
  @IsString()
  @IsNotEmpty({ message: 'Conte onde o pet foi visto pela última vez' })
  @MaxLength(200)
  local: string;

  @IsString()
  @Matches(/^[\d\s()+-]{8,20}$/, {
    message: 'Informe um telefone para contato',
  })
  telefone: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  mensagem?: string;
}

/** Pet perdido: aviso da família e página pública com o cartaz. */
@Controller()
export class PetPerdidoController {
  constructor(private readonly perdido: PetPerdidoService) {}

  @Autenticado()
  @Get('pets/:petId/perdido')
  situacao(@Param('petId', ParseUUIDPipe) petId: string) {
    return this.perdido.situacao(petId);
  }

  @Autenticado()
  @Post('pets/:petId/perdido')
  avisar(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('petId', ParseUUIDPipe) petId: string,
    @Body() dto: AvisoPerdidoDto,
  ) {
    return this.perdido.avisar(usuario, petId, dto);
  }

  @Autenticado()
  @Delete('pets/:petId/perdido')
  @HttpCode(204)
  async encontrado(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('petId', ParseUUIDPipe) petId: string,
  ): Promise<void> {
    await this.perdido.encontrado(usuario, petId);
  }

  @Publica()
  @Throttle({ geral: { limit: 120, ttl: 3_600_000 } })
  @Get('publico/perdidos/:codigo')
  publico(@Param('codigo') codigo: string) {
    return this.perdido.publico(codigo);
  }
}
