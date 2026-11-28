import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  IsDateString,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import {
  Autenticado,
  Permissoes,
  SomenteEnterprise,
} from '../../../compartilhado/auth/permissoes';
import { UsuarioAtual } from '../../../compartilhado/auth/usuario-autenticado';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import { EstadiasService } from '../aplicacao/estadias.service';
import type { Pacote, RegistroDoDiario } from '../aplicacao/estadias.service';
import { FotoDto } from './loja.controller';

export class TurmaDoPetDto {
  /** A turma (recurso TURMA) da empresa; null tira o pet da turma. */
  @ValidateIf((_, v) => v !== null)
  @IsUUID('all', { message: 'Escolha uma turma' })
  recursoId: string | null;
}

export class RegistroDiarioDto {
  @IsString()
  @IsNotEmpty({ message: 'Escreva como o pet está' })
  @MaxLength(1000)
  texto: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => FotoDto)
  foto?: FotoDto;
}

export class NovoPacoteDto {
  @IsUUID('all', { message: 'Escolha o pet' })
  petId: string;

  @IsUUID('all', { message: 'Escolha o serviço' })
  servicoId: string;

  @Type(() => Number)
  @IsInt({ message: 'Informe as diárias' })
  @Min(1)
  @Max(365)
  diarias: number;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Informe o valor do pacote' })
  @Min(0)
  @Max(1_000_000)
  valor: number;

  @IsOptional()
  @IsDateString(
    { strict: true },
    { message: 'Informe a validade (AAAA-MM-DD)' },
  )
  validoAte?: string;
}

export class FiltroPacotesDto {
  @IsOptional()
  @IsUUID('all', { message: 'Pet inválido' })
  petId?: string;
}

/** Hospedagem e creche: entrada, saída, diário da estadia e pacotes de diárias. */
@Controller()
export class EstadiasController {
  constructor(private readonly estadias: EstadiasService) {}

  @SomenteEnterprise()
  @Permissoes('atendimento:editar')
  @Post('agendamentos/:agendamentoId/entrada')
  @HttpCode(204)
  entrada(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('agendamentoId', ParseUUIDPipe) agendamentoId: string,
  ): Promise<void> {
    return this.estadias.entrada(usuario, agendamentoId);
  }

  @SomenteEnterprise()
  @Permissoes('atendimento:editar')
  @Post('agendamentos/:agendamentoId/saida')
  @HttpCode(204)
  saida(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('agendamentoId', ParseUUIDPipe) agendamentoId: string,
  ): Promise<void> {
    return this.estadias.saida(usuario, agendamentoId);
  }

  @Autenticado()
  @Get('agendamentos/:agendamentoId/diario')
  diario(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('agendamentoId', ParseUUIDPipe) agendamentoId: string,
  ): Promise<RegistroDoDiario[]> {
    return this.estadias.diario(usuario, agendamentoId);
  }

  @SomenteEnterprise()
  @Permissoes('atendimento:editar')
  @Post('agendamentos/:agendamentoId/diario')
  registrarNoDiario(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('agendamentoId', ParseUUIDPipe) agendamentoId: string,
    @Body() dto: RegistroDiarioDto,
  ): Promise<{ id: string; urlEnvioFoto?: string }> {
    return this.estadias.registrarNoDiario(usuario, agendamentoId, dto);
  }

  @SomenteEnterprise()
  @Permissoes('agenda:editar')
  @Post('pacotes')
  criarPacote(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Body() dto: NovoPacoteDto,
  ): Promise<Pacote> {
    return this.estadias.criarPacote(usuario, dto);
  }

  @Autenticado()
  @Get('pacotes')
  listarPacotes(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Query() filtro: FiltroPacotesDto,
  ): Promise<Pacote[]> {
    return this.estadias.listarPacotes(usuario, filtro);
  }

  @SomenteEnterprise()
  @Permissoes('agenda:editar')
  @Post('pacotes/:pacoteId/cancelamento')
  cancelarPacote(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('pacoteId', ParseUUIDPipe) pacoteId: string,
  ): Promise<Pacote> {
    return this.estadias.cancelarPacote(usuario, pacoteId);
  }

  /** Os pets da turma da creche (a turma tem vagas, horário por dia da semana e os pets dela). */
  @SomenteEnterprise()
  @Permissoes('servico:ler')
  @Get('recursos/:recursoId/pets')
  petsDaTurma(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('recursoId', ParseUUIDPipe) recursoId: string,
  ) {
    return this.estadias.petsDaTurma(usuario, recursoId);
  }

  /** Põe o pet numa turma da creche (uma por empresa) ou tira dela: a diária usa o horário da turma. */
  @SomenteEnterprise()
  @Permissoes('cliente:editar')
  @Put('empresas/:empresaId/pets/:petId/turma')
  definirTurma(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('empresaId', ParseUUIDPipe) empresaId: string,
    @Param('petId', ParseUUIDPipe) petId: string,
    @Body() dto: TurmaDoPetDto,
  ) {
    return this.estadias.definirTurma(usuario, empresaId, petId, dto.recursoId);
  }
}
