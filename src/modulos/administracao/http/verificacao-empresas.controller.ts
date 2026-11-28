import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';
import {
  Permissoes,
  SomenteAdministrador,
} from '../../../compartilhado/auth/permissoes';
import { Auditar } from '../../../compartilhado/auditoria/auditoria.interceptor';
import { VerificacaoEmpresasService } from '../aplicacao/verificacao-empresas.service';

export class DecisaoVerificacaoDto {
  @IsBoolean()
  aprovada: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  motivo?: string;
}

/** Cadastro seguro: o administrador verifica empresas e resolve contestações de CNPJ. */
@Controller('admin/verificacoes')
export class VerificacaoEmpresasController {
  constructor(private readonly verificacoes: VerificacaoEmpresasService) {}

  @SomenteAdministrador()
  @Permissoes('admin:empresas')
  @Get()
  pendentes() {
    return this.verificacoes.pendentes();
  }

  @SomenteAdministrador()
  @Permissoes('admin:empresas')
  @Auditar({
    acao: 'EMPRESA_VERIFICADA',
    entidade: 'EmpresaEnterprise',
    nivel: 'ALERTA',
    parametro: 'empresaId',
  })
  @Post('empresas/:empresaId')
  @HttpCode(204)
  async decidir(
    @Param('empresaId', ParseUUIDPipe) empresaId: string,
    @Body() dto: DecisaoVerificacaoDto,
  ): Promise<void> {
    await this.verificacoes.decidir(empresaId, dto.aprovada, dto.motivo);
  }

  @SomenteAdministrador()
  @Permissoes('admin:empresas')
  @Post('contestacoes/:id/resolucao')
  @HttpCode(204)
  async resolver(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.verificacoes.resolverContestacao(id);
  }
}
