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
import { Type } from 'class-transformer';
import {
  IsDateString,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
import {
  Permissoes,
  SomenteTutor,
} from '../../../compartilhado/auth/permissoes';
import {
  UsuarioAtual,
  type UsuarioAutenticado,
} from '../../../compartilhado/auth/usuario-autenticado';
import { FotosPetService } from '../aplicacao/fotos-pet.service';

export class NovaFotoDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  nomeArquivo: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  tamanhoBytes: number;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  legenda?: string;

  @IsOptional()
  @IsDateString(
    { strict: true },
    { message: 'Informe a data no formato AAAA-MM-DD' },
  )
  tiradaEm?: string;
}

/** Álbum de fotos do pet. */
@Controller()
export class FotosPetController {
  constructor(private readonly fotos: FotosPetService) {}

  @SomenteTutor()
  @Permissoes('pet:ler')
  @Get('pets/:petId/album')
  listar(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('petId', ParseUUIDPipe) petId: string,
  ) {
    return this.fotos.listar(usuario, petId);
  }

  @SomenteTutor()
  @Permissoes('pet:editar')
  @Post('pets/:petId/album')
  enviar(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('petId', ParseUUIDPipe) petId: string,
    @Body() dto: NovaFotoDto,
  ) {
    return this.fotos.enviar(usuario, petId, dto);
  }

  @SomenteTutor()
  @Permissoes('pet:editar')
  @Delete('album/:fotoId')
  @HttpCode(204)
  async excluir(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('fotoId', ParseUUIDPipe) fotoId: string,
  ): Promise<void> {
    await this.fotos.excluir(usuario, fotoId);
  }
}
