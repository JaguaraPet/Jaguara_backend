import { PerfilPublicoService } from './aplicacao/perfil-publico.service';
import { PerfilPublicoController } from './http/perfil-publico.controller';
import { LembretesAgendamentoService } from './aplicacao/lembretes-agendamento.service';
import { ResumoDoDiaService } from './aplicacao/resumo-do-dia.service';
import { ResumoDoDiaController } from './http/resumo-do-dia.controller';
import { Module } from '@nestjs/common';
import { ContasService } from '../financeiro/aplicacao/contas.service';
import { EstadiasService } from './aplicacao/estadias.service';
import { PedidosService } from './aplicacao/pedidos.service';
import { ProdutosService } from './aplicacao/produtos.service';
import { EstadiasController } from './http/estadias.controller';
import { LojaController } from './http/loja.controller';
import { AvaliacoesService } from './aplicacao/avaliacoes.service';
import { AvaliacoesController } from './http/avaliacoes.controller';
import { criarGeocodificador, Geocodificador } from './infra/geocodificador';
import { NotificacaoModule } from '../notificacao/notificacao.module';
import { PetModule } from '../pet/pet.module';
import { AcompanhamentoSolicitacoesService } from './aplicacao/acompanhamento-solicitacoes.service';
import { AgendamentosService } from './aplicacao/agendamentos.service';
import { AtendimentosService } from './aplicacao/atendimentos.service';
import { CatalogoService } from './aplicacao/catalogo.service';
import { ClientesService } from './aplicacao/clientes.service';
import { EmpresasPublicasService } from './aplicacao/empresas-publicas.service';
import { HorariosService } from './aplicacao/horarios.service';
import { SolicitacoesService } from './aplicacao/solicitacoes.service';
import { AcompanhamentoController } from './http/acompanhamento.controller';
import { AgendamentosController } from './http/agendamentos.controller';
import { AtendimentosController } from './http/atendimentos.controller';
import { CatalogoController } from './http/catalogo.controller';
import {
  ClientesController,
  ConsentimentoClienteController,
} from './http/clientes.controller';
import { EmpresasPublicasController } from './http/empresas-publicas.controller';
import { HorariosController } from './http/horarios.controller';
import { SolicitacoesController } from './http/solicitacoes.controller';

@Module({
  imports: [NotificacaoModule, PetModule],
  controllers: [
    EmpresasPublicasController,
    CatalogoController,
    ClientesController,
    ConsentimentoClienteController,
    HorariosController,
    SolicitacoesController,
    AcompanhamentoController,
    AgendamentosController,
    AtendimentosController,
    ResumoDoDiaController,
    PerfilPublicoController,
    AvaliacoesController,
    LojaController,
    EstadiasController,
  ],
  providers: [
    CatalogoService,
    EmpresasPublicasService,
    ClientesService,
    HorariosService,
    SolicitacoesService,
    AgendamentosService,
    AtendimentosService,
    AcompanhamentoSolicitacoesService,
    ResumoDoDiaService,
    LembretesAgendamentoService,
    PerfilPublicoService,
    AvaliacoesService,
    ProdutosService,
    PedidosService,
    EstadiasService,
    ContasService,
    { provide: Geocodificador, useFactory: criarGeocodificador },
  ],
  exports: [CatalogoService, ClientesService, HorariosService],
})
export class AtendimentoModule {}
