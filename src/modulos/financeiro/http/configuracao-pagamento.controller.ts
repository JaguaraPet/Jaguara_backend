import { ExigeDoisFatoresNaHora } from '../../../compartilhado/auth/dois-fatores.guard';
import { Body, Controller, Delete, Get, Post, Put } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  Permissoes,
  SomenteAdministrador,
} from '../../../compartilhado/auth/permissoes';
import {
  UsuarioAtual,
  type UsuarioAutenticado,
} from '../../../compartilhado/auth/usuario-autenticado';
import { Auditar } from '../../../compartilhado/auditoria/auditoria.interceptor';
import { ConfiguracaoPagamentoService } from '../aplicacao/configuracao-pagamento.service';

export class ConfiguracaoPagamentoDto {
  /** Em branco mantém o que já está salvo. */
  @IsOptional()
  @IsString()
  @MaxLength(255)
  accessToken?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  webhookSegredo?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  clientId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  clientSecret?: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Informe a taxa em %' })
  @Min(0)
  @Max(30, { message: 'A taxa vai até 30%' })
  taxaPlataforma: number;
}

/** Conta Mercado Pago do Jaguara: configurar, testar e trocar (administração). */
@SomenteAdministrador()
@Permissoes('admin:financeiro')
@Controller('admin/pagamentos/configuracao')
export class ConfiguracaoPagamentoController {
  constructor(private readonly configuracao: ConfiguracaoPagamentoService) {}

  @Get()
  ler() {
    return this.configuracao.ler();
  }

  @Auditar({
    acao: 'CONTA_PAGAMENTO_ALTERADA',
    entidade: 'ConfiguracaoPagamento',
    nivel: 'ALERTA',
  })
  @ExigeDoisFatoresNaHora()
  @Put()
  salvar(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Body() dto: ConfiguracaoPagamentoDto,
  ) {
    return this.configuracao.salvar(usuario, dto);
  }

  @Post('teste')
  testar() {
    return this.configuracao.testar();
  }

  @Auditar({
    acao: 'CONTA_PAGAMENTO_REMOVIDA',
    entidade: 'ConfiguracaoPagamento',
    nivel: 'ALERTA',
  })
  @ExigeDoisFatoresNaHora()
  @Delete()
  remover() {
    return this.configuracao.remover();
  }
}
