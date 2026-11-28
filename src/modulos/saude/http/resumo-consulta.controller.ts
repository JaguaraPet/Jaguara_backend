import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import {
  Permissoes,
  SomenteTutor,
} from '../../../compartilhado/auth/permissoes';
import { UsuarioAtual } from '../../../compartilhado/auth/usuario-autenticado';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import { ResumoConsultaService } from '../aplicacao/resumo-consulta.service';

/** Resumo para levar ao veterinário: só para os responsáveis (saude:ler). */
@SomenteTutor()
@Controller('pets/:petId/resumo-consulta')
export class ResumoConsultaController {
  constructor(private readonly resumo: ResumoConsultaService) {}

  @Permissoes('saude:ler')
  @Get()
  gerar(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Param('petId', ParseUUIDPipe) petId: string,
  ) {
    return this.resumo.gerar(usuario, petId);
  }
}
