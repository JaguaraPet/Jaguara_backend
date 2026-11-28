import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { Publica } from '../../../compartilhado/auth/usuario-autenticado';
import { CnpjPublicoService } from '../aplicacao/cnpj-publico.service';

export class ContestacaoCnpjDto {
  @IsString()
  @IsNotEmpty({ message: 'Informe seu nome' })
  @MaxLength(255)
  nome: string;

  @IsEmail({}, { message: 'Informe um e-mail válido' })
  email: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  telefone?: string;

  @IsString()
  @IsNotEmpty({ message: 'Conte como você se liga à empresa' })
  @MaxLength(2000)
  mensagem: string;
}

/** CNPJ no cadastro da empresa, sem login. */
@Controller('publico/cnpj/:cnpj')
export class CnpjPublicoController {
  constructor(private readonly cnpj: CnpjPublicoService) {}

  @Publica()
  @Throttle({ geral: { limit: 30, ttl: 3_600_000 } })
  @Get()
  consultar(@Param('cnpj') cnpj: string) {
    return this.cnpj.consultar(cnpj);
  }

  @Publica()
  @Throttle({ geral: { limit: 5, ttl: 3_600_000 } })
  @Post('contestacao')
  contestar(@Param('cnpj') cnpj: string, @Body() dto: ContestacaoCnpjDto) {
    return this.cnpj.contestar(cnpj, dto);
  }
}
