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
import {
  IsDateString,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import {
  Permissoes,
  SomenteTutor,
} from '../../../compartilhado/auth/permissoes';
import { UsuarioAtual } from '../../../compartilhado/auth/usuario-autenticado';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import { PesoService } from '../aplicacao/peso.service';
import type { RegistroPeso } from '../aplicacao/peso.service';

export class PesoDto {
  @IsNumber(
    { maxDecimalPlaces: 2 },
    { message: 'Informe o peso em kg, com até duas casas decimais' },
  )
  pesoKg: number;

  @IsOptional()
  @IsDateString(
    { strict: true },
    { message: 'Informe o dia no formato AAAA-MM-DD' },
  )
  data?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  observacao?: string;
}

/** Curva de peso do pet: os responsáveis registram e veem (rotina:ler e rotina:editar). */
@SomenteTutor()
@Controller('pets/:petId/pesos')
export class PesoController {
  constructor(private readonly peso: PesoService) {}

  @Permissoes('rotina:ler')
  @Get()
  listar(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('petId', ParseUUIDPipe) petId: string,
  ): Promise<{ pesos: RegistroPeso[] }> {
    return this.peso.listar(usuario, petId);
  }

  @Permissoes('rotina:editar')
  @Post()
  registrar(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('petId', ParseUUIDPipe) petId: string,
    @Body() dto: PesoDto,
  ): Promise<RegistroPeso> {
    return this.peso.registrar(usuario, petId, dto);
  }

  @Permissoes('rotina:editar')
  @Delete(':registroId')
  @HttpCode(204)
  excluir(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('petId', ParseUUIDPipe) petId: string,
    @Param('registroId', ParseUUIDPipe) registroId: string,
  ): Promise<void> {
    return this.peso.excluir(usuario, petId, registroId);
  }
}
