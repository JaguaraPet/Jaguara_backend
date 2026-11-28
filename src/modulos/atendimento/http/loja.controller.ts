import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsBoolean,
  IsIn,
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
  SomenteTutor,
} from '../../../compartilhado/auth/permissoes';
import { UsuarioAtual } from '../../../compartilhado/auth/usuario-autenticado';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import { PedidosService } from '../aplicacao/pedidos.service';
import type {
  EntregaPedido,
  Pedido,
  StatusPedido,
} from '../aplicacao/pedidos.service';
import { ProdutosService } from '../aplicacao/produtos.service';
import type {
  CategoriaProduto,
  EstoqueDoProduto,
  Produto,
} from '../aplicacao/produtos.service';

const CATEGORIAS_PRODUTO = [
  'ALIMENTACAO',
  'PETISCO',
  'HIGIENE',
  'ACESSORIO',
  'BRINQUEDO',
  'MEDICAMENTO',
  'OUTRO',
] as const;

export class ProdutoEntradaDto {
  @IsString()
  @IsNotEmpty({ message: 'Informe o nome do produto' })
  @MaxLength(120)
  nome: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  descricao?: string;

  @IsIn(CATEGORIAS_PRODUTO, { message: 'Escolha o tipo do produto' })
  categoria: CategoriaProduto;

  @Type(() => Number)
  @IsNumber(
    { maxDecimalPlaces: 2 },
    { message: 'Informe o preço com até 2 casas decimais' },
  )
  @Min(0)
  @Max(1_000_000)
  preco: number;

  /** Sem valor (ou nulo), a empresa não controla o estoque pelo Jaguara. */
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Informe o estoque em unidades' })
  @Min(0)
  estoque?: number | null;

  /** Com o estoque neste número ou abaixo, aparece como "estoque baixo". */
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Informe o estoque mínimo em unidades' })
  @Min(0)
  @Max(1_000_000)
  estoqueMinimo?: number | null;

  @IsOptional()
  @IsBoolean()
  ativo?: boolean;
}

export class MovimentoEstoqueDto {
  @IsIn(['ENTRADA', 'SAIDA', 'CONTAGEM'], {
    message: 'Escolha entrada, saída ou contagem',
  })
  tipo: 'ENTRADA' | 'SAIDA' | 'CONTAGEM';

  @Type(() => Number)
  @IsInt({ message: 'Informe a quantidade em unidades' })
  @Min(0)
  @Max(1_000_000)
  quantidade: number;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  motivo?: string;
}

export class FotoDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  nomeArquivo: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  tamanhoBytes: number;
}

export class FiltroProdutosDto {
  @IsOptional()
  @IsUUID('all', { message: 'Loja inválida' })
  empresaId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  busca?: string;

  @IsOptional()
  @IsIn(CATEGORIAS_PRODUTO)
  categoria?: CategoriaProduto;
}

export class ItemPedidoDto {
  @IsUUID('all', { message: 'Escolha o produto' })
  produtoId: string;

  @Type(() => Number)
  @IsInt({ message: 'Escolha a quantidade' })
  @Min(1)
  @Max(999)
  quantidade: number;
}

export class NovoPedidoDto {
  @IsUUID('all', { message: 'Escolha a loja' })
  empresaId: string;

  @ValidateNested({ each: true })
  @Type(() => ItemPedidoDto)
  @ArrayMinSize(1, { message: 'Escolha ao menos um produto' })
  @ArrayMaxSize(50)
  itens: ItemPedidoDto[];

  @IsOptional()
  @IsIn(['RETIRADA', 'ENTREGA_DA_LOJA'], {
    message: 'Escolha retirar ou receber',
  })
  entrega?: EntregaPedido;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  enderecoEntrega?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  observacao?: string;

  @IsOptional()
  @IsUUID('all', { message: 'Escolha o pet' })
  petId?: string;
}

export class VendaBalcaoDto {
  @ValidateNested({ each: true })
  @Type(() => ItemPedidoDto)
  @ArrayMinSize(1, { message: 'Escolha ao menos um produto' })
  @ArrayMaxSize(50)
  itens: ItemPedidoDto[];

  @IsOptional()
  @IsUUID('all', { message: 'Escolha o cliente' })
  clienteId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  observacao?: string;
}

export class FiltroPedidosDto {
  @IsOptional()
  @IsIn(['RESERVADO', 'SEPARADO', 'ENTREGUE', 'CANCELADO'])
  status?: StatusPedido;
}

export class StatusPedidoDto {
  @IsIn(['SEPARADO', 'ENTREGUE', 'CANCELADO'], {
    message: 'Escolha a nova situação',
  })
  status: StatusPedido;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  motivo?: string;
}

/** Produtos da loja e pedidos (reserva para retirar ou entrega da própria loja, e balcão). */
@Controller()
export class LojaController {
  constructor(
    private readonly produtos: ProdutosService,
    private readonly pedidos: PedidosService,
  ) {}

  @Autenticado()
  @Get('empresas/:empresaId/produtos')
  listarDaEmpresa(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('empresaId', ParseUUIDPipe) empresaId: string,
  ): Promise<Produto[]> {
    return this.produtos.listarDaEmpresa(usuario, empresaId);
  }

  /** App do tutor: produtos das lojas em que ele é cliente (ou de uma loja), com busca e tipo. */
  @SomenteTutor()
  @Autenticado()
  @Get('produtos')
  listarParaTutor(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Query() filtro: FiltroProdutosDto,
  ): Promise<Produto[]> {
    return this.produtos.listarParaTutor(usuario, filtro);
  }

  @SomenteEnterprise()
  @Permissoes('produto:editar')
  @Post('empresas/:empresaId/produtos')
  criar(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('empresaId', ParseUUIDPipe) empresaId: string,
    @Body() dto: ProdutoEntradaDto,
  ): Promise<Produto> {
    return this.produtos.criar(usuario, empresaId, dto);
  }

  @SomenteEnterprise()
  @Permissoes('produto:editar')
  @Patch('produtos/:produtoId')
  alterar(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('produtoId', ParseUUIDPipe) produtoId: string,
    @Body() dto: ProdutoEntradaDto,
  ): Promise<Produto> {
    return this.produtos.alterar(usuario, produtoId, dto);
  }

  @SomenteEnterprise()
  @Permissoes('produto:editar')
  @Delete('produtos/:produtoId')
  @HttpCode(204)
  excluir(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('produtoId', ParseUUIDPipe) produtoId: string,
  ): Promise<void> {
    return this.produtos.excluir(usuario, produtoId);
  }

  /** Saldo, mínimo e o histórico das movimentações do estoque. */
  @SomenteEnterprise()
  @Permissoes('produto:editar')
  @Get('produtos/:produtoId/estoque')
  estoque(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('produtoId', ParseUUIDPipe) produtoId: string,
  ): Promise<EstoqueDoProduto> {
    return this.produtos.estoque(usuario, produtoId);
  }

  /** Entrada, saída ou contagem à mão, com o motivo; entra no histórico com quem fez. */
  @SomenteEnterprise()
  @Permissoes('produto:editar')
  @Post('produtos/:produtoId/estoque')
  movimentar(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('produtoId', ParseUUIDPipe) produtoId: string,
    @Body() dto: MovimentoEstoqueDto,
  ): Promise<EstoqueDoProduto> {
    return this.produtos.movimentar(usuario, produtoId, dto);
  }

  @SomenteEnterprise()
  @Permissoes('produto:editar')
  @Post('produtos/:produtoId/foto')
  foto(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('produtoId', ParseUUIDPipe) produtoId: string,
    @Body() dto: FotoDto,
  ): Promise<{ urlEnvio: string }> {
    return this.produtos.enviarFoto(usuario, produtoId, dto);
  }

  @SomenteTutor()
  @Autenticado()
  @Post('pedidos')
  reservar(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Body() dto: NovoPedidoDto,
  ): Promise<Pedido> {
    return this.pedidos.reservar(usuario, dto);
  }

  @SomenteEnterprise()
  @Permissoes('pedido:gerenciar')
  @Post('pedidos/balcao')
  venderNoBalcao(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Body() dto: VendaBalcaoDto,
  ): Promise<Pedido> {
    return this.pedidos.venderNoBalcao(usuario, dto);
  }

  @Autenticado()
  @Get('pedidos')
  listar(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Query() filtro: FiltroPedidosDto,
  ): Promise<Pedido[]> {
    return this.pedidos.listar(usuario, filtro);
  }

  @SomenteEnterprise()
  @Permissoes('pedido:gerenciar')
  @Post('pedidos/:pedidoId/status')
  mudarStatus(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('pedidoId', ParseUUIDPipe) pedidoId: string,
    @Body() dto: StatusPedidoDto,
  ): Promise<Pedido> {
    return this.pedidos.mudarStatus(usuario, pedidoId, dto.status, dto.motivo);
  }

  @SomenteTutor()
  @Autenticado()
  @Post('pedidos/:pedidoId/cancelamento')
  cancelar(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('pedidoId', ParseUUIDPipe) pedidoId: string,
  ): Promise<Pedido> {
    return this.pedidos.cancelarPeloTutor(usuario, pedidoId);
  }
}
