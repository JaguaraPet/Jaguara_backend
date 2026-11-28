import { TermosPadraoService } from './aplicacao/termos-padrao.service';
import { Module } from '@nestjs/common';
import { NotificacaoModule } from '../notificacao/notificacao.module';
import { ExclusaoEmpresaService } from './aplicacao/exclusao-empresa.service';
import { PrivacidadeService } from './aplicacao/privacidade.service';
import { PrivacidadeController } from './http/privacidade.controller';

@Module({
  imports: [NotificacaoModule],
  controllers: [PrivacidadeController],
  providers: [PrivacidadeService, TermosPadraoService, ExclusaoEmpresaService],
})
export class PrivacidadeModule {}
