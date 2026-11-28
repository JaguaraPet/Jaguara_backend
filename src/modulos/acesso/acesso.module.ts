import { Module } from '@nestjs/common';
import { AtendimentoModule } from '../atendimento/atendimento.module';
import { NotificacaoModule } from '../notificacao/notificacao.module';
import { AutenticacaoService } from './aplicacao/autenticacao.service';
import { RecuperacaoSenhaService } from './aplicacao/recuperacao-senha.service';
import { CadastroService } from './aplicacao/cadastro.service';
import { CatalogoAcessoService } from './aplicacao/catalogo-acesso.service';
import { FuncionariosService } from './aplicacao/funcionarios.service';
import { AutenticacaoController } from './http/autenticacao.controller';
import { CadastroController } from './http/cadastro.controller';
import { FuncionariosController } from './http/funcionarios.controller';
import { LoginSocialService } from './aplicacao/login-social.service';
import { LoginSocialController } from './http/login-social.controller';
import { VerificadorIdentidade } from './infra/verificador-identidade';
import { ConsultaCnpj, criarConsultaCnpj } from './infra/consulta-cnpj';
import { CnpjPublicoController } from './http/cnpj-publico.controller';
import { CnpjPublicoService } from './aplicacao/cnpj-publico.service';
import { DoisFatoresService } from './aplicacao/dois-fatores.service';
import { AtividadeController } from './http/atividade.controller';
import { AtividadeService } from './aplicacao/atividade.service';
import { MinhaContaController } from './http/minha-conta.controller';
import { MinhaContaService } from './aplicacao/minha-conta.service';
import { DoisFatoresController } from './http/dois-fatores.controller';

import { PerfisService } from './aplicacao/perfis.service';
import { PerfisController } from './http/perfis.controller';

@Module({
  imports: [NotificacaoModule, AtendimentoModule],
  controllers: [
    AutenticacaoController,
    CadastroController,
    FuncionariosController,
    PerfisController,
    LoginSocialController,
    CnpjPublicoController,
    DoisFatoresController,
    MinhaContaController,
    AtividadeController,
  ],
  providers: [
    AutenticacaoService,
    RecuperacaoSenhaService,
    CadastroService,
    CatalogoAcessoService,
    FuncionariosService,
    PerfisService,
    LoginSocialService,
    CnpjPublicoService,
    DoisFatoresService,
    MinhaContaService,
    AtividadeService,
    { provide: ConsultaCnpj, useFactory: criarConsultaCnpj },
    // Fábrica: o verificador recebe o fetch no construtor (os testes trocam por um falso).
    {
      provide: VerificadorIdentidade,
      useFactory: () => new VerificadorIdentidade(),
    },
  ],
  exports: [AutenticacaoService, CatalogoAcessoService],
})
export class AcessoModule {}
