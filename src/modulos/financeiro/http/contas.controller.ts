import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
} from 'class-validator';
import { Armazenamento } from '../../../compartilhado/arquivos/armazenamento';
import {
  Autenticado,
  Permissoes,
  SomenteEnterprise,
} from '../../../compartilhado/auth/permissoes';
import { UsuarioAtual } from '../../../compartilhado/auth/usuario-autenticado';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import { ContasService } from '../aplicacao/contas.service';
import type { Conta } from '../aplicacao/contas.service';
import { ConsultaPagamentosService } from '../aplicacao/consulta-pagamentos.service';
import { METODOS_NO_LOCAL, TIPOS_COMPROVANTE } from '../dominio/conta';
import type { MetodoNoLocal } from '../dominio/conta';

export class FiltroContasDto {
  /** Com `true`, traz também as contas já pagas. */
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  todas?: boolean;
}

export class RecebimentoNoLocalDto {
  @IsOptional()
  @IsUUID('all', { message: 'Escolha o atendimento' })
  agendamentoId?: string;

  @IsOptional()
  @IsUUID('all', { message: 'Escolha o pedido' })
  pedidoId?: string;

  @IsOptional()
  @IsUUID('all', { message: 'Escolha o pacote' })
  pacoteId?: string;

  @IsOptional()
  @IsUUID('all', { message: 'Escolha o plano' })
  assinaturaClienteId?: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Informe o valor recebido' })
  @Min(0.01, { message: 'Informe o valor recebido' })
  valor: number;

  @IsIn(METODOS_NO_LOCAL, { message: 'Escolha como foi pago' })
  metodo: MetodoNoLocal;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  justificativa?: string;

  /** Tipo do arquivo do comprovante que vai ser enviado (foto ou PDF). */
  @IsOptional()
  @IsIn(Object.keys(TIPOS_COMPROVANTE), {
    message: 'Envie o comprovante como foto ou PDF',
  })
  comprovante?: string;
}

/**
 * Contas (o que falta pagar de cada atendimento, pedido e pacote) e o recebimento no local com
 * comprovante ou justificativa.
 */
@Controller()
export class ContasController {
  constructor(
    private readonly contas: ContasService,
    private readonly consulta: ConsultaPagamentosService,
    private readonly armazenamento: Armazenamento,
  ) {}

  /** Tutor: o que tem a pagar. Empresa (financeiro:ler): o que tem a receber. */
  @Autenticado()
  @Get('contas')
  listar(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Query() filtro: FiltroContasDto,
  ): Promise<Conta[]> {
    return this.contas.listar(usuario, { todas: filtro.todas });
  }

  @SomenteEnterprise()
  @Permissoes('pagamento:registrar')
  @Post('pagamentos/no-local')
  registrarNoLocal(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Body() dto: RecebimentoNoLocalDto,
  ): Promise<{ id: string; urlEnvioComprovante?: string }> {
    return this.contas.registrarNoLocal(usuario, dto);
  }

  @SomenteEnterprise()
  @Permissoes('financeiro:ler')
  @Get('pagamentos/:pagamentoId/comprovante')
  comprovante(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('pagamentoId', ParseUUIDPipe) pagamentoId: string,
  ): Promise<{ url: string }> {
    return this.consulta.comprovante(usuario, pagamentoId, (chave) =>
      this.armazenamento.urlLeitura(chave),
    );
  }
}
