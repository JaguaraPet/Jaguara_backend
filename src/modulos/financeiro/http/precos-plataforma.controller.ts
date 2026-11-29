import { Body, Controller, Get, Put } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsNumber, IsOptional, Max, Min } from 'class-validator';
import { Auditar } from '../../../compartilhado/auditoria/auditoria.interceptor';
import { ExigeDoisFatoresNaHora } from '../../../compartilhado/auth/dois-fatores.guard';
import {
  Permissoes,
  SomenteAdministrador,
} from '../../../compartilhado/auth/permissoes';
import {
  Publica,
  UsuarioAtual,
  type UsuarioAutenticado,
} from '../../../compartilhado/auth/usuario-autenticado';
import {
  PRECO_MAXIMO,
  PRECO_MINIMO,
  PrecosPlataformaService,
} from '../aplicacao/precos-plataforma.service';

const preco = () => (alvo: object, campo: string) => {
  IsOptional()(alvo, campo);
  Type(() => Number)(alvo, campo);
  IsNumber(
    { maxDecimalPlaces: 2 },
    { message: 'Informe o preço em reais, com até 2 casas' },
  )(alvo, campo);
  Min(PRECO_MINIMO, { message: `O preço mínimo é R$ ${PRECO_MINIMO}` })(
    alvo,
    campo,
  );
  Max(PRECO_MAXIMO, { message: `O preço máximo é R$ ${PRECO_MAXIMO}` })(
    alvo,
    campo,
  );
};

/** Preços mensais novos; o que não vier fica como está. */
export class PrecosPlataformaDto {
  @preco() pantera?: number;
  @preco() essencial?: number;
  @preco() equipe?: number;
  @preco() clinica?: number;
}

/** Preços das assinaturas do Jaguara: o site e o app leem; a administração muda. */
@Controller()
export class PrecosPlataformaController {
  constructor(private readonly precos: PrecosPlataformaService) {}

  /** Site (planos do Enterprise) e app (PANTERA): sempre o preço atual. */
  @Publica()
  @Get('precos-plataforma')
  publico() {
    return this.precos.todos();
  }

  @SomenteAdministrador()
  @Permissoes('admin:financeiro')
  @Get('admin/precos-plataforma')
  ler() {
    return this.precos.todos();
  }

  @SomenteAdministrador()
  @Permissoes('admin:financeiro')
  @Auditar({
    acao: 'PRECOS_PLATAFORMA_ALTERADOS',
    entidade: 'PrecoPlataforma',
    nivel: 'ALERTA',
  })
  @ExigeDoisFatoresNaHora()
  @Put('admin/precos-plataforma')
  salvar(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Body() dto: PrecosPlataformaDto,
  ) {
    return this.precos.salvar(usuario, dto);
  }
}
