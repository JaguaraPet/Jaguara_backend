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
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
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
import { PasseiosService } from '../aplicacao/passeios.service';

export class MarcaDto {
  @IsIn(['XIXI', 'COCO'])
  tipo: 'XIXI' | 'COCO';

  /** Sem GPS na hora (no computador, por exemplo): a marca vai sem lugar e só conta. */
  @IsOptional()
  @IsNumber()
  lat?: number;

  @IsOptional()
  @IsNumber()
  lng?: number;

  @IsDateString()
  em: string;
}

export class PasseioDto {
  @IsDateString({}, { message: 'Informe quando o passeio começou' })
  inicio: string;

  @IsDateString({}, { message: 'Informe quando o passeio terminou' })
  fim: string;

  /** Tempo andando (sem as pausas). */
  @IsOptional()
  @IsInt()
  @Min(0)
  duracaoSegundos?: number;

  /** [[lat, lng], ...] */
  @IsArray()
  @ArrayMaxSize(20000)
  trajeto: unknown[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => MarcaDto)
  marcas?: MarcaDto[];

  @IsOptional()
  @IsString()
  @MaxLength(500)
  observacao?: string;
}

/** Passeios com trajeto: a família e o pet sitter no período. */
@SomenteTutor()
@Controller('pets/:petId/passeios')
export class PasseiosController {
  constructor(private readonly passeios: PasseiosService) {}

  @Permissoes('rotina:ler')
  @Get()
  listar(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('petId', ParseUUIDPipe) petId: string,
  ) {
    return this.passeios.listar(usuario, petId);
  }

  @Permissoes('rotina:editar')
  @Post()
  registrar(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('petId', ParseUUIDPipe) petId: string,
    @Body() dto: PasseioDto,
  ) {
    return this.passeios.registrar(usuario, petId, dto);
  }

  @Permissoes('rotina:editar')
  @Delete(':passeioId')
  @HttpCode(204)
  excluir(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('petId', ParseUUIDPipe) petId: string,
    @Param('passeioId', ParseUUIDPipe) passeioId: string,
  ): Promise<void> {
    return this.passeios.excluir(usuario, petId, passeioId);
  }
}
