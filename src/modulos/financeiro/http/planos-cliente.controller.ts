import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  Autenticado,
  Permissoes,
  SomenteEnterprise,
} from '../../../compartilhado/auth/permissoes';
import {
  UsuarioAtual,
  type UsuarioAutenticado,
} from '../../../compartilhado/auth/usuario-autenticado';
import { Auditar } from '../../../compartilhado/auditoria/auditoria.interceptor';
import { PlanosClienteService } from '../aplicacao/planos-cliente.service';

export class ItemPlanoDto {
  @IsUUID('all', { message: 'Escolha o serviço' })
  servicoId: string;

  @IsInt({ message: 'Informe quantas vezes por mês' })
  @Min(1, { message: 'Pelo menos 1 vez por mês' })
  @Max(31, { message: 'No máximo 31 vezes por mês' })
  quantidadeMes: number;
}

export class PlanoEntradaDto {
  @IsString()
  @IsNotEmpty({ message: 'Dê um nome ao plano' })
  @MaxLength(120)
  nome: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  descricao?: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Informe o valor por mês' })
  @Min(0)
  valorMensal: number;

  @IsOptional()
  @IsBoolean()
  ativo?: boolean;

  @IsArray()
  @ArrayMinSize(1, { message: 'Escolha pelo menos um serviço' })
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => ItemPlanoDto)
  itens: ItemPlanoDto[];
}

export class AssinarPlanoClienteDto {
  @IsUUID('all', { message: 'Escolha o plano' })
  planoId: string;

  @IsUUID('all', { message: 'Escolha o pet' })
  petId: string;

  /** Tutor: cobrança automática no cartão, autorizada no Mercado Pago. */
  @IsOptional()
  @IsBoolean()
  automatica?: boolean;
}

export class FiltroPlanosAssinadosDto {
  @IsOptional()
  @IsUUID('all', { message: 'Pet inválido' })
  petId?: string;
}

/** Planos mensais da empresa para os clientes e as assinaturas dos pets. */
@Controller()
export class PlanosClienteController {
  constructor(private readonly planos: PlanosClienteService) {}

  @Autenticado()
  @Get('empresas/:empresaId/planos')
  listar(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('empresaId', ParseUUIDPipe) empresaId: string,
  ) {
    return this.planos.listar(usuario, empresaId);
  }

  @SomenteEnterprise()
  @Permissoes('financeiro:configurar')
  @Post('empresas/:empresaId/planos')
  criar(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('empresaId', ParseUUIDPipe) empresaId: string,
    @Body() dto: PlanoEntradaDto,
  ) {
    return this.planos.criar(usuario, empresaId, dto);
  }

  @SomenteEnterprise()
  @Permissoes('financeiro:configurar')
  @Put('planos/:planoId')
  alterar(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('planoId', ParseUUIDPipe) planoId: string,
    @Body() dto: PlanoEntradaDto,
  ) {
    return this.planos.alterar(usuario, planoId, dto);
  }

  @Autenticado()
  @Auditar({
    acao: 'PLANO_ASSINADO',
    entidade: 'AssinaturaCliente',
    nivel: 'INFO',
  })
  @Post('planos-assinados')
  assinar(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Body() dto: AssinarPlanoClienteDto,
  ) {
    return this.planos.assinar(usuario, dto);
  }

  @Autenticado()
  @Get('planos-assinados')
  assinaturas(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Query() filtro: FiltroPlanosAssinadosDto,
  ) {
    return this.planos.assinaturas(usuario, filtro);
  }

  @Autenticado()
  @Auditar({
    acao: 'PLANO_CANCELADO',
    entidade: 'AssinaturaCliente',
    nivel: 'INFO',
    parametro: 'assinaturaId',
  })
  @Post('planos-assinados/:assinaturaId/cancelamento')
  cancelar(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('assinaturaId', ParseUUIDPipe) assinaturaId: string,
  ) {
    return this.planos.cancelar(usuario, assinaturaId);
  }
}
