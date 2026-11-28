import { Body, Controller, Get, Patch } from '@nestjs/common';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { Autenticado } from '../../../compartilhado/auth/permissoes';
import {
  UsuarioAtual,
  type UsuarioAutenticado,
} from '../../../compartilhado/auth/usuario-autenticado';
import { MinhaContaService } from '../aplicacao/minha-conta.service';

export class MinhaContaDto {
  @IsOptional()
  @IsString()
  @MaxLength(255)
  nome?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  telefone?: string;
}

/** Dados da própria conta: quem está logado e o nome e telefone que cada um muda. */
@Controller('conta')
export class MinhaContaController {
  constructor(private readonly conta: MinhaContaService) {}

  @Autenticado()
  @Get()
  ler(@UsuarioAtual() usuario: UsuarioAutenticado) {
    return this.conta.ler(usuario);
  }

  @Autenticado()
  @Patch()
  atualizar(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Body() dto: MinhaContaDto,
  ) {
    return this.conta.atualizar(usuario, dto);
  }
}
