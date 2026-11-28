import { Controller, Get, Query } from '@nestjs/common';
import { IsOptional, Matches } from 'class-validator';
import {
  Permissoes,
  SomenteAdministrador,
} from '../../../compartilhado/auth/permissoes';
import {
  FinanceiroAdminService,
  FinanceiroPlataforma,
} from '../aplicacao/financeiro-admin.service';

export class FiltroFinanceiroDto {
  @IsOptional()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, { message: 'Escolha o mês' })
  mes?: string;
}

/** Receita do Jaguara: PANTERA, planos Enterprise e taxa sobre os pagamentos às empresas. */
@SomenteAdministrador()
@Permissoes('admin:financeiro')
@Controller('admin/financeiro')
export class FinanceiroAdminController {
  constructor(private readonly financeiro: FinanceiroAdminService) {}

  @Get()
  resumo(@Query() filtro: FiltroFinanceiroDto): Promise<FinanceiroPlataforma> {
    return this.financeiro.resumo(filtro.mes);
  }
}
