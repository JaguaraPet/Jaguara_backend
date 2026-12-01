import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Post,
  Put,
} from '@nestjs/common';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  Max,
  Min,
} from 'class-validator';
import {
  Autenticado,
  Permissoes,
} from '../../../compartilhado/auth/permissoes';
import { UsuarioAtual } from '../../../compartilhado/auth/usuario-autenticado';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import {
  ConfiguracoesNotificacaoService,
  Notificacao,
} from '../aplicacao/configuracoes-notificacao.service';
import {
  ADIAMENTO_MAXIMO,
  ADIAMENTO_MINIMO,
  ANTECEDENCIA_MAXIMA,
  MAXIMO_ANTECEDENCIAS,
  TIPOS_EVENTO,
} from '../dominio/programacao';
import type { Canal, Configuracao, TipoEvento } from '../dominio/programacao';

export class ConfiguracaoDto {
  @IsArray({ message: 'Informe os canais' })
  @ArrayMinSize(1, { message: 'Escolha no celular, por e-mail ou os dois' })
  @IsIn(['PUSH', 'EMAIL', 'SMS'], {
    each: true,
    message: 'Escolha no celular ou por e-mail',
  })
  canais: Canal[];

  @IsArray({ message: 'Informe as antecedências em minutos' })
  @ArrayMinSize(1, { message: 'Escolha ao menos um horário de aviso' })
  @ArrayMaxSize(MAXIMO_ANTECEDENCIAS, {
    message: `Escolha até ${MAXIMO_ANTECEDENCIAS} horários de aviso`,
  })
  @IsInt({ each: true, message: 'Informe a antecedência em minutos' })
  @Min(0, { each: true, message: 'A antecedência mínima é zero' })
  @Max(ANTECEDENCIA_MAXIMA, {
    each: true,
    message: 'A antecedência máxima é de 7 dias',
  })
  antecedencias: number[];

  @IsBoolean({ message: 'Informe se a notificação fica ligada' })
  ativa: boolean;
}

export class AdiamentoDto {
  @IsInt({ message: 'Informe os minutos' })
  @Min(ADIAMENTO_MINIMO, { message: 'Adie ao menos 5 minutos' })
  @Max(ADIAMENTO_MAXIMO, { message: 'Adie no máximo 1 dia' })
  minutos: number;
}

const TIPO = Object.fromEntries(TIPOS_EVENTO.map((t) => [t, t]));

@Controller('notificacoes')
export class NotificacoesController {
  constructor(
    private readonly configuracoes: ConfiguracoesNotificacaoService,
  ) {}

  @Autenticado()
  @Get()
  listar(@UsuarioAtual() usuario: UsuarioAutenticado): Promise<Notificacao[]> {
    return this.configuracoes.notificacoes(usuario);
  }

  /** Número do sino e do ícone do app (avisos recebidos e ainda não abertos). */
  @Autenticado()
  @Get('nao-lidas')
  naoLidas(
    @UsuarioAtual() usuario: UsuarioAutenticado,
  ): Promise<{ total: number }> {
    return this.configuracoes.naoLidas(usuario);
  }

  @Autenticado()
  @Post('leitura')
  marcarTodas(
    @UsuarioAtual() usuario: UsuarioAutenticado,
  ): Promise<{ total: number }> {
    return this.configuracoes.marcarTodasLidas(usuario);
  }

  /** "Apagar as lidas": limpa da lista os avisos que a pessoa já abriu. */
  @Autenticado()
  @Delete('lidas')
  apagarLidas(
    @UsuarioAtual() usuario: UsuarioAutenticado,
  ): Promise<{ total: number; apagadas: number }> {
    return this.configuracoes.apagarLidas(usuario);
  }

  /** Apaga um aviso recebido da lista; devolve o novo número do sino. */
  @Autenticado()
  @Delete(':notificacaoId')
  apagar(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('notificacaoId', ParseUUIDPipe) notificacaoId: string,
  ): Promise<{ total: number }> {
    return this.configuracoes.apagar(usuario, notificacaoId);
  }

  @Autenticado()
  @Post(':notificacaoId/leitura')
  marcarLida(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('notificacaoId', ParseUUIDPipe) notificacaoId: string,
  ): Promise<{ total: number }> {
    return this.configuracoes.marcarLida(usuario, notificacaoId);
  }

  @Permissoes('notificacao:configurar')
  @Get('configuracoes')
  configuracoesDoUsuario(
    @UsuarioAtual() usuario: UsuarioAutenticado,
  ): Promise<Configuracao[]> {
    return this.configuracoes.listar(usuario);
  }

  /** RN37: canais, antecedências e liga/desliga por tipo de compromisso. */
  @Permissoes('notificacao:configurar')
  @Put('configuracoes/:tipoEvento')
  salvar(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('tipoEvento', new ParseEnumPipe(TIPO)) tipoEvento: TipoEvento,
    @Body() dto: ConfiguracaoDto,
  ): Promise<Configuracao> {
    return this.configuracoes.salvar(usuario, tipoEvento, dto);
  }

  /** "Lembrar daqui a 15 min": o aviso recebido volta mais tarde. */
  @Autenticado()
  @Post(':notificacaoId/adiamento')
  adiar(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('notificacaoId', ParseUUIDPipe) notificacaoId: string,
    @Body() dto: AdiamentoDto,
  ): Promise<Notificacao> {
    return this.configuracoes.adiar(usuario, notificacaoId, dto.minutos);
  }
}
