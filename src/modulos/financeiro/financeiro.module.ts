import { CredenciaisPagamentoService } from './aplicacao/credenciais-pagamento.service';
import { ConfiguracaoPagamentoService } from './aplicacao/configuracao-pagamento.service';
import { FinanceiroAdminService } from './aplicacao/financeiro-admin.service';
import { FinanceiroAdminController } from './http/financeiro-admin.controller';
import { ConfiguracaoPagamentoController } from './http/configuracao-pagamento.controller';
import { PlanosClienteService } from './aplicacao/planos-cliente.service';
import { PlanosClienteController } from './http/planos-cliente.controller';
import { ContasController } from './http/contas.controller';
import { ContasService } from './aplicacao/contas.service';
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
import { PrecosPlataformaService } from './aplicacao/precos-plataforma.service';
import { PrecosPlataformaController } from './http/precos-plataforma.controller';
import { PlanosEmpresaController } from './http/planos-empresa.controller';
import { RecebimentosService } from './aplicacao/recebimentos.service';
import { RecebimentosController } from './http/recebimentos.controller';

@Module({
  imports: [PetModule, NotificacaoModule, ComunicacaoModule],
  controllers: [
    PrecosPlataformaController,
    PagamentosController,
    DespesasController,
    AssinaturasController,
    RelatoriosController,
    ConsultaPagamentosController,
    PlanosEmpresaController,
    PlanosClienteController,
    FinanceiroAdminController,
    ConfiguracaoPagamentoController,
    RecebimentosController,
    ContasController,
  ],
  providers: [
    PrecosPlataformaService,
    ContasService,
    PagamentosService,
    AssinaturasService,
    DespesasService,
    RelatorioDespesasService,
    ConsultaPagamentosService,
    provedorGateway,
    provedorGatewayAssinaturas,
    PlanosEmpresaService,
    PlanosClienteService,
    CredenciaisPagamentoService,
    ConfiguracaoPagamentoService,
    FinanceiroAdminService,
    RecebimentosService,
  ],
  exports: [PagamentosService, ContasService],
})
export class FinanceiroModule {}
