import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Ip,
  ParseArrayPipe,
  Post,
  Put,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  ExclusaoAgendada,
  ExclusaoEmpresaService,
} from '../aplicacao/exclusao-empresa.service';
import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import {
  Autenticado,
  Permissoes,
} from '../../../compartilhado/auth/permissoes';
import {
  Publica,
  UsuarioAtual,
} from '../../../compartilhado/auth/usuario-autenticado';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import {
  PrivacidadeService,
  SituacaoConsentimento,
  Termo,
} from '../aplicacao/privacidade.service';
import type { TipoSolicitacao } from '../aplicacao/privacidade.service';

export class AlteracaoConsentimentoDto {
  @IsUUID('all', { message: 'Escolha o termo' })
  termoId: string;

  @IsBoolean({ message: 'Informe se aceita' })
  aceito: boolean;
}

export class SolicitacaoDto {
  @IsIn(['EXPORTACAO_DADOS', 'EXCLUSAO_DADOS', 'CORRECAO_DADOS'], {
    message: 'Escolha o tipo de solicitação',
  })
  tipo: TipoSolicitacao;

  /** Obrigatória para a exclusão (UC-46, FA2). */
  @IsOptional()
  @IsString()
  @MaxLength(128)
  senha?: string;

  /** Exclusão da conta da empresa: o nome da empresa digitado, para confirmar. */
  @IsOptional()
  @IsString()
  @MaxLength(255)
  confirmacao?: string;
}

@Controller()
export class PrivacidadeController {
  constructor(
    private readonly privacidade: PrivacidadeService,
    private readonly exclusoes: ExclusaoEmpresaService,
  ) {}

  /** RN42: versões vigentes, também antes do login (cadastro). */
  @Publica()
  @Get('termos/vigentes')
  termos(): Promise<Termo[]> {
    return this.privacidade.termosVigentes();
  }

  @Autenticado()
  @Get('privacidade/consentimentos')
  consentimentos(
    @UsuarioAtual() usuario: UsuarioAutenticado,
  ): Promise<SituacaoConsentimento[]> {
    return this.privacidade.consentimentos(usuario);
  }

  @Autenticado()
  @Put('privacidade/consentimentos')
  @HttpCode(204)
  async atualizar(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Body(new ParseArrayPipe({ items: AlteracaoConsentimentoDto }))
    alteracoes: AlteracaoConsentimentoDto[],
    @Ip() ip: string,
  ): Promise<void> {
    await this.privacidade.atualizar(usuario, alteracoes, ip);
  }

  /** Direitos do titular: exportação, exclusão e correção (LGPD art. 18). */
  @Permissoes('privacidade:solicitar')
  @Post('privacidade/solicitacoes')
  @HttpCode(202)
  solicitar(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Body() dto: SolicitacaoDto,
    @Ip() ip: string,
  ) {
    // A conta da empresa tem prazo de arrependimento de 30 dias (UC-46, FA2).
    if (dto.tipo === 'EXCLUSAO_DADOS' && usuario.tipo === 'EMPRESA') {
      return this.exclusoes
        .agendar(usuario, dto.senha, dto.confirmacao, ip)
        .then((e) => ({ ...e, tipo: dto.tipo, status: 'ABERTA' }));
    }
    return this.privacidade.solicitar(usuario, dto.tipo, dto.senha, ip);
  }

  /** Exclusão da conta da empresa marcada e ainda não feita (204 quando não há). */
  @Permissoes('privacidade:solicitar')
  @Get('privacidade/exclusao')
  async exclusao(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Res({ passthrough: true }) resposta: Response,
  ): Promise<ExclusaoAgendada | undefined> {
    const pendente = await this.exclusoes.situacao(usuario);
    if (!pendente) {
      resposta.status(204);
      return undefined;
    }
    return pendente;
  }

  /** Arrependimento: desfaz a exclusão marcada antes do prazo. */
  @Permissoes('privacidade:solicitar')
  @Delete('privacidade/exclusao')
  @HttpCode(204)
  async desistir(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Ip() ip: string,
  ): Promise<void> {
    await this.exclusoes.desistir(usuario, ip);
  }

  @Permissoes('privacidade:solicitar')
  @Get('privacidade/exportacao')
  exportar(@UsuarioAtual() usuario: UsuarioAutenticado) {
    return this.privacidade.exportar(usuario);
  }
}
