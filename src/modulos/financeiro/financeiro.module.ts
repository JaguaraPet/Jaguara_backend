import { Module } from '@nestjs/common';
import { ComunicacaoModule } from '../comunicacao/comunicacao.module';
import { NotificacaoModule } from '../notificacao/notificacao.module';
import { PetModule } from '../pet/pet.module';
import { ConsultaPagamentosService } from './aplicacao/consulta-pagamentos.service';
import { DespesasService } from './aplicacao/despesas.service';
import { AssinaturasService } from './aplicacao/assinaturas.service';
import { PagamentosService } from './aplicacao/pagamentos.service';
import { RelatorioDespesasService } from './aplicacao/relatorio-despesas.service';
import { AssinaturasController } from './http/assinaturas.controller';
import { ConsultaPagamentosController } from './http/consulta-pagamentos.controller';
import { DespesasController } from './http/despesas.controller';
import { PagamentosController } from './http/pagamentos.controller';
import { RelatoriosController } from './http/relatorios.controller';
import { provedorGateway } from './infra/gateway.provider';
import { provedorGatewayAssinaturas } from './infra/gateway-assinaturas';
import { PlanosEmpresaService } from './aplicacao/planos-empresa.service';
import { PlanosEmpresaController } from './http/planos-empresa.controller';

@Module({
  imports: [PetModule, NotificacaoModule, ComunicacaoModule],
  controllers: [
    PagamentosController,
    DespesasController,
    AssinaturasController,
    RelatoriosController,
    ConsultaPagamentosController,
    PlanosEmpresaController,
  ],
  providers: [
    PagamentosService,
    AssinaturasService,
    DespesasService,
    RelatorioDespesasService,
    ConsultaPagamentosService,
    provedorGateway,
    provedorGatewayAssinaturas,
    PlanosEmpresaService,
  ],
  exports: [PagamentosService],
})
export class FinanceiroModule {}
