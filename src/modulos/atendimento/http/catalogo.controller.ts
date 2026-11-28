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
} from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Matches,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import {
  Autenticado,
  Permissoes,
  SomenteEnterprise,
} from '../../../compartilhado/auth/permissoes';
import { Auditar } from '../../../compartilhado/auditoria/auditoria.interceptor';
import { UsuarioAtual } from '../../../compartilhado/auth/usuario-autenticado';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import {
  CatalogoService,
  Recurso,
  Servico,
} from '../aplicacao/catalogo.service';
import type {
  CategoriaServico,
  CobrancaServico,
  TipoRecurso,
} from '../aplicacao/catalogo.service';

const CATEGORIAS = [
  'CONSULTA',
  'EXAME',
  'CIRURGIA',
  'VACINACAO',
  'BANHO_TOSA',
  'HOSPEDAGEM',
  'PET_SITTER',
  'CRECHE',
  'OUTRO',
];

export class ServicoEntradaDto {
  @IsString()
  @IsNotEmpty({ message: 'Informe o nome do serviço' })
  @MaxLength(255)
  nome: string;

  @IsString()
  @IsNotEmpty({ message: 'Descreva o serviço' })
  @MaxLength(2000)
  descricao: string;

  @IsIn(CATEGORIAS, { message: 'Escolha uma categoria válida' })
  categoria: CategoriaServico;

  @Type(() => Number)
  @IsNumber(
    { maxDecimalPlaces: 2 },
    { message: 'Informe o preço com até 2 casas decimais' },
  )
  @Min(0)
  @Max(1_000_000)
  preco: number;

  @Type(() => Number)
  @IsInt({ message: 'Informe a duração em minutos' })
  @Min(5, { message: 'A duração mínima é de 5 minutos' })
  @Max(24 * 60 * 30)
  duracaoMinutos: number;

  /** Por atendimento (consulta, banho) ou por diária (hospedagem e creche). */
  @IsOptional()
  @IsIn(['POR_ATENDIMENTO', 'POR_DIARIA'], {
    message: 'Escolha como o serviço é cobrado',
  })
  cobranca?: CobrancaServico;

  @IsOptional()
  @IsBoolean()
  ativo?: boolean;

  /** Diária: entrada a partir de ("HH:MM"); vazio ou null, o tutor escolhe a hora. */
  @IsOptional()
  @ValidateIf((_, v) => v !== null && v !== '')
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, {
    message: 'Informe a entrada no formato HH:MM',
  })
  horaEntrada?: string | null;

  /** Diária: saída até ("HH:MM"); antes da entrada, é no dia seguinte (hotel). */
  @IsOptional()
  @ValidateIf((_, v) => v !== null && v !== '')
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, {
    message: 'Informe a saída no formato HH:MM',
  })
  horaSaida?: string | null;

  /** Salas e equipamentos ocupados ao mesmo tempo (até 5). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5, { message: 'Escolha até 5 recursos' })
  @IsUUID('all', { each: true, message: 'Escolha recursos válidos' })
  recursosExigidos?: string[];
}

export class RecursoEntradaDto {
  @IsString()
  @IsNotEmpty({ message: 'Informe o nome do recurso' })
  @MaxLength(255)
  nome: string;

  @IsIn(['SALA', 'EQUIPAMENTO', 'BAIA', 'VEICULO', 'OUTRO', 'TURMA'], {
    message: 'Escolha um tipo de recurso válido',
  })
  tipo: TipoRecurso;

  /** Quantos pets cabem ao mesmo tempo numa estadia (baia, quarto, turma da creche). */
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Informe as vagas' })
  @Min(1, { message: 'Pelo menos uma vaga' })
  @Max(500)
  capacidade?: number;

  @IsOptional()
  @IsBoolean()
  ativo?: boolean;
}

@Controller()
export class CatalogoController {
  constructor(private readonly catalogo: CatalogoService) {}

  /** UC-33 e UC-38: catálogo da empresa; tutores veem só os serviços ativos. */
  @Autenticado()
  @Get('empresas/:empresaId/servicos')
  listarServicos(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('empresaId', ParseUUIDPipe) empresaId: string,
  ): Promise<Servico[]> {
    return this.catalogo.listarServicos(usuario, empresaId);
  }

  @SomenteEnterprise()
  @Permissoes('servico:editar')
  @Post('empresas/:empresaId/servicos')
  criarServico(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('empresaId', ParseUUIDPipe) empresaId: string,
    @Body() dto: ServicoEntradaDto,
  ): Promise<Servico> {
    return this.catalogo.criarServico(usuario, empresaId, dto);
  }

  /** Alterar o preço não muda agendamentos já contratados (RN27). */
  @SomenteEnterprise()
  @Permissoes('servico:editar')
  @Auditar({
    acao: 'SERVICO_ALTERADO',
    entidade: 'Servico',
    nivel: 'INFO',
    parametro: 'servicoId',
  })
  @Patch('servicos/:servicoId')
  alterarServico(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('servicoId', ParseUUIDPipe) servicoId: string,
    @Body() dto: ServicoEntradaDto,
  ): Promise<Servico> {
    return this.catalogo.alterarServico(usuario, servicoId, dto);
  }

  /** UC-38 FA2: exclui o serviço, ou só o tira do catálogo se ele já tem histórico. */
  @SomenteEnterprise()
  @Permissoes('servico:editar')
  @Auditar({
    acao: 'SERVICO_EXCLUIDO',
    entidade: 'Servico',
    nivel: 'INFO',
    parametro: 'servicoId',
  })
  @Delete('servicos/:servicoId')
  @HttpCode(204)
  async excluirServico(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('servicoId', ParseUUIDPipe) servicoId: string,
  ): Promise<void> {
    await this.catalogo.excluirServico(usuario, servicoId);
  }

  @SomenteEnterprise()
  @Permissoes('servico:ler')
  @Get('empresas/:empresaId/recursos')
  listarRecursos(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('empresaId', ParseUUIDPipe) empresaId: string,
  ): Promise<Recurso[]> {
    return this.catalogo.listarRecursos(usuario, empresaId);
  }

  @SomenteEnterprise()
  @Permissoes('recurso:editar')
  @Post('empresas/:empresaId/recursos')
  criarRecurso(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('empresaId', ParseUUIDPipe) empresaId: string,
    @Body() dto: RecursoEntradaDto,
  ): Promise<Recurso> {
    return this.catalogo.criarRecurso(usuario, empresaId, dto);
  }

  @SomenteEnterprise()
  @Permissoes('recurso:editar')
  @Patch('recursos/:recursoId')
  alterarRecurso(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('recursoId', ParseUUIDPipe) recursoId: string,
    @Body() dto: RecursoEntradaDto,
  ): Promise<Recurso> {
    return this.catalogo.alterarRecurso(usuario, recursoId, dto);
  }

  /** UC-38 FA2 para salas e equipamentos, com os horários de disponibilidade junto. */
  @SomenteEnterprise()
  @Permissoes('recurso:editar')
  @Auditar({
    acao: 'RECURSO_EXCLUIDO',
    entidade: 'Recurso',
    nivel: 'INFO',
    parametro: 'recursoId',
  })
  @Delete('recursos/:recursoId')
  @HttpCode(204)
  async excluirRecurso(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('recursoId', ParseUUIDPipe) recursoId: string,
  ): Promise<void> {
    await this.catalogo.excluirRecurso(usuario, recursoId);
  }
}
