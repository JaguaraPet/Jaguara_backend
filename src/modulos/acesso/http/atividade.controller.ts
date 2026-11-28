import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { IsDateString, IsOptional, IsUUID } from 'class-validator';
import { Autenticado } from '../../../compartilhado/auth/permissoes';
import {
  UsuarioAtual,
  type UsuarioAutenticado,
} from '../../../compartilhado/auth/usuario-autenticado';
import { AtividadeService } from '../aplicacao/atividade.service';

export class FiltroAtividadeDto {
  @IsOptional()
  @IsUUID()
  autorId?: string;

  @IsOptional()
  @IsDateString()
  de?: string;

  @IsOptional()
  @IsDateString()
  ate?: string;
}

/** Atividade da equipe na Enterprise: quem fez o quê e quando. */
@Controller('empresas/:empresaId/atividade')
export class AtividadeController {
  constructor(private readonly atividade: AtividadeService) {}

  @Autenticado()
  @Get()
  listar(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('empresaId', ParseUUIDPipe) empresaId: string,
    @Query() filtro: FiltroAtividadeDto,
  ) {
    return this.atividade.listar(usuario, empresaId, {
      autorId: filtro.autorId,
      de: filtro.de
        ? new Date(`${filtro.de.slice(0, 10)}T00:00:00-03:00`)
        : undefined,
      ate: filtro.ate
        ? new Date(`${filtro.ate.slice(0, 10)}T23:59:59.999-03:00`)
        : undefined,
    });
  }
}
