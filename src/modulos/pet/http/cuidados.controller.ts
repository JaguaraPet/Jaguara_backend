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
  IsArray,
  IsBoolean,
  IsDateString,
  IsEmail,
  IsIn,
  MaxLength,
} from 'class-validator';
import {
  Autenticado,
  SomenteTutor,
} from '../../../compartilhado/auth/permissoes';
import { UsuarioAtual } from '../../../compartilhado/auth/usuario-autenticado';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import { CuidadosService } from '../aplicacao/cuidados.service';
import { ESCOPOS_CUIDADO } from '../dominio/cuidado';
import type { EscopoCuidado } from '../dominio/cuidado';

const DIA = { strict: true };
const MSG = { message: 'Informe o dia no formato AAAA-MM-DD' };

export class ConviteCuidadoDto {
  @IsEmail({}, { message: 'Informe o e-mail da conta Jaguara do pet sitter' })
  @MaxLength(255)
  email: string;

  @IsDateString(DIA, MSG)
  inicio: string;

  @IsDateString(DIA, MSG)
  fim: string;

  @IsArray()
  @IsIn(ESCOPOS_CUIDADO, {
    each: true,
    message: 'Escolha o que o pet sitter vê',
  })
  escopos: EscopoCuidado[];
}

export class RespostaCuidadoDto {
  @IsBoolean({ message: 'Diga se aceita' })
  aceitar: boolean;
}

/** Pet sitter por um período (só tutores). */
@SomenteTutor()
@Controller()
export class CuidadosController {
  constructor(private readonly cuidados: CuidadosService) {}

  @Autenticado()
  @Get('pets/:petId/cuidadores')
  doPet(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('petId', ParseUUIDPipe) petId: string,
  ) {
    return this.cuidados.doPet(usuario, petId);
  }

  @Autenticado()
  @Post('pets/:petId/cuidadores')
  convidar(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('petId', ParseUUIDPipe) petId: string,
    @Body() dto: ConviteCuidadoDto,
  ) {
    return this.cuidados.convidar(usuario, petId, dto);
  }

  @Autenticado()
  @Delete('pets/:petId/cuidadores/:cuidadoId')
  @HttpCode(204)
  encerrar(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('petId', ParseUUIDPipe) petId: string,
    @Param('cuidadoId', ParseUUIDPipe) cuidadoId: string,
  ): Promise<void> {
    return this.cuidados.encerrar(usuario, petId, cuidadoId);
  }

  /** Convites e cuidados de quem é pet sitter. */
  @Autenticado()
  @Get('cuidados')
  meus(@UsuarioAtual() usuario: UsuarioAutenticado) {
    return this.cuidados.meus(usuario);
  }

  @Autenticado()
  @Post('cuidados/:cuidadoId/resposta')
  responder(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('cuidadoId', ParseUUIDPipe) cuidadoId: string,
    @Body() dto: RespostaCuidadoDto,
  ) {
    return this.cuidados.responder(usuario, cuidadoId, dto.aceitar);
  }
}
