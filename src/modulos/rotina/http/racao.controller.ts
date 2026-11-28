import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
} from '@nestjs/common';
import {
  IsDateString,
  IsInt,
  IsNumber,
  IsOptional,
  IsPositive,
  IsUUID,
  Max,
  ValidateIf,
} from 'class-validator';
import {
  Permissoes,
  SomenteTutor,
} from '../../../compartilhado/auth/permissoes';
import { UsuarioAtual } from '../../../compartilhado/auth/usuario-autenticado';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import { RacaoService } from '../aplicacao/racao.service';

export class RacaoDto {
  @IsNumber({}, { message: 'Informe o tamanho do pacote em kg' })
  @IsPositive()
  @Max(50)
  pacoteKg: number;

  @IsOptional()
  @IsDateString(
    { strict: true },
    { message: 'Informe o dia no formato AAAA-MM-DD' },
  )
  abertoEm?: string;

  /** null volta a usar o plano ou a média das refeições. */
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsInt({ message: 'Informe os gramas por dia' })
  @IsPositive()
  @Max(10_000)
  consumoDiarioGramas?: number | null;

  /** Loja padrão; null é só o aviso. */
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsUUID()
  empresaId?: string | null;
}

/** Quando a ração acaba (só a família). */
@SomenteTutor()
@Controller('pets/:petId/racao')
export class RacaoController {
  constructor(private readonly racao: RacaoService) {}

  @Permissoes('rotina:ler')
  @Get()
  ver(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('petId', ParseUUIDPipe) petId: string,
  ) {
    return this.racao.ver(usuario, petId);
  }

  @Permissoes('rotina:editar')
  @Put()
  definir(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('petId', ParseUUIDPipe) petId: string,
    @Body() dto: RacaoDto,
  ) {
    return this.racao.definir(usuario, petId, dto);
  }

  @Permissoes('rotina:editar')
  @Post('pacote-novo')
  pacoteNovo(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('petId', ParseUUIDPipe) petId: string,
  ) {
    return this.racao.pacoteNovo(usuario, petId);
  }

  @Permissoes('rotina:editar')
  @Delete()
  @HttpCode(204)
  parar(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('petId', ParseUUIDPipe) petId: string,
  ): Promise<void> {
    return this.racao.parar(usuario, petId);
  }
}
