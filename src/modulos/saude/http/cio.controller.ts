import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import {
  IsDateString,
  IsOptional,
  IsString,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import {
  Permissoes,
  SomenteTutor,
} from '../../../compartilhado/auth/permissoes';
import { UsuarioAtual } from '../../../compartilhado/auth/usuario-autenticado';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import { CioService } from '../aplicacao/cio.service';

const DIA = { strict: true };
const MSG = { message: 'Informe o dia no formato AAAA-MM-DD' };

export class CicloDto {
  @IsDateString(DIA, MSG)
  inicio: string;

  @IsOptional()
  @IsDateString(DIA, MSG)
  fim?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  observacao?: string;
}

export class AlteracaoCicloDto {
  @IsOptional()
  @IsDateString(DIA, MSG)
  inicio?: string;

  /** null reabre o ciclo (em andamento). */
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsDateString(DIA, MSG)
  fim?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  observacao?: string;
}

/** Cio das fêmeas: os responsáveis registram e veem a média (saude:ler e saude:editar). */
@SomenteTutor()
@Controller('pets/:petId/cios')
export class CioController {
  constructor(private readonly cio: CioService) {}

  @Permissoes('saude:ler')
  @Get()
  listar(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('petId', ParseUUIDPipe) petId: string,
  ) {
    return this.cio.listar(usuario, petId);
  }

  @Permissoes('saude:editar')
  @Post()
  registrar(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('petId', ParseUUIDPipe) petId: string,
    @Body() dto: CicloDto,
  ) {
    return this.cio.registrar(usuario, petId, dto);
  }

  @Permissoes('saude:editar')
  @Patch(':cicloId')
  alterar(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('petId', ParseUUIDPipe) petId: string,
    @Param('cicloId', ParseUUIDPipe) cicloId: string,
    @Body() dto: AlteracaoCicloDto,
  ) {
    return this.cio.alterar(usuario, petId, cicloId, dto);
  }

  @Permissoes('saude:editar')
  @Delete(':cicloId')
  @HttpCode(204)
  excluir(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('petId', ParseUUIDPipe) petId: string,
    @Param('cicloId', ParseUUIDPipe) cicloId: string,
  ): Promise<void> {
    return this.cio.excluir(usuario, petId, cicloId);
  }
}
