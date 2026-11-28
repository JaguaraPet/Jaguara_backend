import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  Permissoes,
  SomenteTutor,
} from '../../../compartilhado/auth/permissoes';
import { UsuarioAtual } from '../../../compartilhado/auth/usuario-autenticado';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import { SintomasService } from '../aplicacao/sintomas.service';
import { ROTULO_INTENSIDADE, ROTULO_SINTOMA } from '../dominio/sintoma';
import type { IntensidadeSintoma, TipoSintoma } from '../dominio/sintoma';

export class FotoDoSintomaDto {
  @IsString({ message: 'Informe o nome do arquivo' })
  @MaxLength(255)
  nomeArquivo: string;

  @IsInt({ message: 'Informe o tamanho do arquivo' })
  @Min(1)
  tamanhoBytes: number;
}

export class SintomaDto {
  @IsIn(Object.keys(ROTULO_SINTOMA), { message: 'Escolha o sintoma' })
  tipo: TipoSintoma;

  @IsIn(Object.keys(ROTULO_INTENSIDADE), { message: 'Escolha a intensidade' })
  intensidade: IntensidadeSintoma;

  @IsOptional()
  @IsDateString({}, { message: 'Informe quando aconteceu' })
  dataHora?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  descricao?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => FotoDoSintomaDto)
  foto?: FotoDoSintomaDto;
}

export class PeriodoSintomasDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(366)
  dias?: number;
}

/** Diário de sintomas: os responsáveis anotam e veem (saude:ler e saude:editar). */
@SomenteTutor()
@Controller('pets/:petId/sintomas')
export class SintomasController {
  constructor(private readonly sintomas: SintomasService) {}

  @Permissoes('saude:ler')
  @Get()
  listar(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('petId', ParseUUIDPipe) petId: string,
    @Query() filtro: PeriodoSintomasDto,
  ) {
    return this.sintomas.listar(usuario, petId, filtro.dias);
  }

  @Permissoes('saude:editar')
  @Post()
  registrar(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('petId', ParseUUIDPipe) petId: string,
    @Body() dto: SintomaDto,
  ) {
    return this.sintomas.registrar(usuario, petId, dto);
  }

  @Permissoes('saude:editar')
  @Delete(':sintomaId')
  @HttpCode(204)
  excluir(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('petId', ParseUUIDPipe) petId: string,
    @Param('sintomaId', ParseUUIDPipe) sintomaId: string,
  ): Promise<void> {
    return this.sintomas.excluir(usuario, petId, sintomaId);
  }
}
