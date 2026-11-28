import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsIn,
  IsInt,
  Max,
  Min,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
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
import {
  Agendamento,
  AgendamentosService,
} from '../aplicacao/agendamentos.service';
import {
  Solicitacao,
  SolicitacoesService,
} from '../aplicacao/solicitacoes.service';
import type { StatusSolicitacao } from '../aplicacao/solicitacoes.service';

export class DataDto {
  @IsDateString(
    { strict: true },
    { message: 'Informe a data no formato AAAA-MM-DD' },
  )
  data: string;
}

/** Filtros opcionais da agenda da empresa: só os horários em que este profissional, sala e pet estão livres. */
export class HorariosDto extends DataDto {
  @IsOptional()
  @IsUUID('all', { message: 'Profissional inválido' })
  profissionalId?: string;

  @IsOptional()
  @IsUUID('all', { message: 'Recurso inválido' })
  recursoId?: string;

  @IsOptional()
  @IsUUID('all', { message: 'Pet inválido' })
  petId?: string;

  /** Estadia: as diárias pedidas, para conferir a vaga do período inteiro. */
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Escolha as diárias' })
  @Min(1)
  @Max(60)
  diarias?: number;

  /** Serviços feitos logo depois, na mesma visita: o horário precisa caber todos. */
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    Array.isArray(value)
      ? value
      : typeof value === 'string'
        ? value.split(',')
        : value,
  )
  @IsArray()
  @ArrayMaxSize(5, { message: 'Escolha até 5 serviços a mais' })
  @IsUUID('all', { each: true, message: 'Escolha serviços válidos' })
  adicionais?: string[];
}

export class NovaSolicitacaoDto {
  @IsUUID('all', { message: 'Escolha o serviço' })
  servicoId: string;

  @IsUUID('all', { message: 'Escolha o pet' })
  petId: string;

  @IsDateString({}, { message: 'Escolha um horário disponível' })
  dataHoraDesejada: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  observacoes?: string;

  /** Hospedagem e creche: quantas diárias (a saída é a entrada mais as diárias). */
  @IsOptional()
  @IsInt({ message: 'Escolha as diárias' })
  @Min(1)
  @Max(60)
  diarias?: number;

  /** Serviços feitos logo depois do principal, na mesma visita (ex.: banho, depois tosa). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5, { message: 'Escolha até 5 serviços a mais' })
  @IsUUID('all', { each: true, message: 'Escolha serviços válidos' })
  adicionais?: string[];
}

/** Quem faz cada serviço adicional da visita, na ordem pedida. */
export class AdicionalAceiteDto {
  @IsOptional()
  @IsUUID('all', { message: 'Escolha o profissional' })
  profissionalId?: string;

  @IsOptional()
  @IsUUID('all', { message: 'Escolha o recurso' })
  recursoId?: string;

  /** Na estadia: quando o serviço acontece, escolhido pela empresa dentro do período. */
  @IsOptional()
  @IsDateString({}, { message: 'Escolha o horário do serviço' })
  dataHora?: string;
}

export class AceiteDto {
  @IsOptional()
  @IsUUID('all', { message: 'Escolha o profissional' })
  profissionalId?: string;

  @IsOptional()
  @IsUUID('all', { message: 'Escolha o recurso' })
  recursoId?: string;

  /** Profissionais a mais no mesmo intervalo (até 4): cirurgia com anestesista, tosa a quatro mãos. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(4, { message: 'Escolha até 4 profissionais a mais' })
  @IsUUID('all', { each: true, message: 'Escolha profissionais válidos' })
  profissionaisExtras?: string[];

  /** Recursos a mais no mesmo intervalo (até 5), além dos que o serviço já exige. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5, { message: 'Escolha até 5 recursos a mais' })
  @IsUUID('all', { each: true, message: 'Escolha recursos válidos' })
  recursosExtras?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @ValidateNested({ each: true })
  @Type(() => AdicionalAceiteDto)
  adicionais?: AdicionalAceiteDto[];

  /**
   * Outro horário, quando o pedido não cabe no que o tutor escolheu: o agendamento nasce
   * esperando o tutor aceitar o novo horário no app (como numa remarcação).
   */
  @IsOptional()
  @IsDateString({}, { message: 'Escolha o novo horário' })
  dataHora?: string;
}

export class RecusaDto {
  @IsString({ message: 'Explique ao tutor o motivo da recusa' })
  @MinLength(3, { message: 'Explique ao tutor o motivo da recusa' })
  @MaxLength(500)
  motivo: string;
}

export class FiltroSolicitacoesDto {
  @IsOptional()
  @IsIn([
    'PENDENTE',
    'ACEITA',
    'RECUSADA',
    'CANCELADA',
    'CONCLUIDA',
    'ENCERRADA',
  ])
  status?: StatusSolicitacao;
}

@Controller()
export class SolicitacoesController {
  constructor(
    private readonly solicitacoes: SolicitacoesService,
    private readonly agendamentos: AgendamentosService,
  ) {}

  /** RN40: horários livres do serviço no dia. */
  @Autenticado()
  @Get('servicos/:servicoId/horarios-disponiveis')
  horarios(
    @Param('servicoId', ParseUUIDPipe) servicoId: string,
    @Query() query: HorariosDto,
  ): Promise<string[]> {
    return this.solicitacoes.horariosDisponiveis(
      servicoId,
      query.data.slice(0, 10),
      {
        profissionalId: query.profissionalId,
        recursoId: query.recursoId,
        petId: query.petId,
        diarias: query.diarias,
        adicionais: query.adicionais,
      },
    );
  }

  /** UC-40: o tutor solicita; a empresa confirma ou recusa depois (RN40). */
  @SomenteTutor()
  @Permissoes('solicitacao:criar')
  @Post('solicitacoes')
  solicitar(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Body() dto: NovaSolicitacaoDto,
  ): Promise<Solicitacao> {
    return this.solicitacoes.solicitar(usuario, dto);
  }

  /** UC-42 (tutor) e UC-41 (empresa). */
  @Autenticado()
  @Get('solicitacoes')
  listar(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Query() filtro: FiltroSolicitacoesDto,
  ): Promise<Solicitacao[]> {
    return this.solicitacoes.listar(usuario, filtro.status);
  }

  /** UC-41, CT-41-01: aceitar cria o agendamento e avisa o tutor (DS-03). */
  @SomenteEnterprise()
  @Permissoes('agenda:editar')
  @Post('solicitacoes/:solicitacaoId/aceite')
  @HttpCode(200)
  aceitar(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('solicitacaoId', ParseUUIDPipe) solicitacaoId: string,
    @Body() dto: AceiteDto,
  ): Promise<Agendamento> {
    return this.agendamentos.aceitarSolicitacao(usuario, solicitacaoId, dto);
  }

  /** UC-41, CT-41-02: recusar exige o motivo. */
  @SomenteEnterprise()
  @Permissoes('agenda:editar')
  @Post('solicitacoes/:solicitacaoId/recusa')
  @HttpCode(204)
  async recusar(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('solicitacaoId', ParseUUIDPipe) solicitacaoId: string,
    @Body() dto: RecusaDto,
  ): Promise<void> {
    await this.solicitacoes.recusar(usuario, solicitacaoId, dto.motivo);
    await this.agendamentos.avisarResposta(
      solicitacaoId,
      false,
      dto.motivo.trim(),
    );
  }
}
