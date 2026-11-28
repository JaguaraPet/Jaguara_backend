import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { IsIn } from 'class-validator';
import {
  Permissoes,
  SomenteEnterprise,
} from '../../../compartilhado/auth/permissoes';
import {
  UsuarioAtual,
  type UsuarioAutenticado,
} from '../../../compartilhado/auth/usuario-autenticado';
import { Auditar } from '../../../compartilhado/auditoria/auditoria.interceptor';
import { PlanosEmpresaService } from '../aplicacao/planos-empresa.service';
import type { PlanoEmpresa } from '../dominio/plano-empresa';

export class AssinarPlanoDto {
  @IsIn(['ESSENCIAL', 'EQUIPE', 'CLINICA'], { message: 'Escolha um plano' })
  plano: PlanoEmpresa;
}

/** Plano da empresa: situação, limites e assinatura mensal. */
@Controller('empresas/:empresaId/plano')
export class PlanosEmpresaController {
  constructor(private readonly planos: PlanosEmpresaService) {}

  @SomenteEnterprise()
  @Permissoes('empresa:editar')
  @Get()
  ler(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('empresaId', ParseUUIDPipe) empresaId: string,
  ) {
    return this.planos.ler(usuario, empresaId);
  }

  @SomenteEnterprise()
  @Permissoes('empresa:editar')
  @Auditar({
    acao: 'PLANO_ASSINADO',
    entidade: 'AssinaturaEmpresa',
    nivel: 'INFO',
  })
  @Post('assinatura')
  assinar(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('empresaId', ParseUUIDPipe) empresaId: string,
    @Body() dto: AssinarPlanoDto,
  ) {
    return this.planos.assinar(usuario, empresaId, dto.plano);
  }
}
