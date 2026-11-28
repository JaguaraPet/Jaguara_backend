import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Patch,
  Post,
} from '@nestjs/common';
import { IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';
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

export class FotoContaDto {
  @IsString({ message: 'Informe o nome do arquivo' })
  @MaxLength(255)
  nomeArquivo: string;

  @IsInt({ message: 'Informe o tamanho do arquivo' })
  @Min(1)
  tamanhoBytes: number;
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

  /** Foto de perfil: devolve a URL para o app enviar o arquivo. */
  @Autenticado()
  @Post('foto')
  prepararFoto(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Body() dto: FotoContaDto,
  ) {
    return this.conta.prepararFoto(usuario, dto);
  }

  @Autenticado()
  @Delete('foto')
  @HttpCode(204)
  removerFoto(@UsuarioAtual() usuario: UsuarioAutenticado): Promise<void> {
    return this.conta.removerFoto(usuario);
  }
}
