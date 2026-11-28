import { Body, Controller, Ip, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { TIPOS_DEMONSTRACAO } from '../dominio/tipos-demonstracao';
import type { TipoDemonstracao } from '../dominio/tipos-demonstracao';
import { Publica } from '../../../compartilhado/auth/usuario-autenticado';
import type { Tokens } from '../../acesso/aplicacao/autenticacao.service';
import {
  DemonstracaoCriada,
  DemonstracaoService,
} from '../aplicacao/demonstracao.service';

export class EntradaTutorDemonstracaoDto {
  @IsString()
  @IsNotEmpty({ message: 'Informe o código da demonstração' })
  @MaxLength(128)
  codigo: string;
}

export class NovaDemonstracaoDto {
  /** Tipo de estabelecimento: clínica (padrão), pet shop, hotel, creche ou casa de cuidado. */
  @IsOptional()
  @IsIn(TIPOS_DEMONSTRACAO, { message: 'Escolha um tipo de estabelecimento' })
  tipo?: TipoDemonstracao;

  /** Demonstração do tutor: a tutora também é cliente de uma empresa de cada um dos outros tipos. */
  @IsOptional()
  @IsBoolean()
  paraTutor?: boolean;
}

@Controller('demonstracao')
export class DemonstracaoController {
  constructor(private readonly demonstracao: DemonstracaoService) {}

  /** Cria uma empresa de demonstração do tipo escolhido e já devolve a sessão dela. */
  @Publica()
  // Por visitante (IP): folga para uma turma ou banca na mesma rede.
  @Throttle({ geral: { limit: 20, ttl: 3_600_000 } })
  @Post()
  criar(
    @Ip() ip: string,
    @Body() dto: NovaDemonstracaoDto = {},
  ): Promise<DemonstracaoCriada> {
    return this.demonstracao.criar(ip, dto.tipo, dto.paraTutor ?? false);
  }

  /** Entra como a tutora da demonstração, para ver o mesmo ciclo pelo app. */
  @Publica()
  @Post('tutor')
  entrarComoTutor(@Body() dto: EntradaTutorDemonstracaoDto): Promise<Tokens> {
    return this.demonstracao.entrarComoTutor(dto.codigo);
  }
}
