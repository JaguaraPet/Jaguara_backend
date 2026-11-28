import { Module } from '@nestjs/common';
import { NotificacaoModule } from '../notificacao/notificacao.module';
import { PetModule } from '../pet/pet.module';
import { AlergiasService } from './aplicacao/alergias.service';
import { DocumentosService } from './aplicacao/documentos.service';
import { ExamesService } from './aplicacao/exames.service';
import { LinhaDoTempoService } from './aplicacao/linha-do-tempo.service';
import { PetsVinculadosService } from './aplicacao/pets-vinculados.service';
import { PoliticaSaude } from './aplicacao/politica-saude';
import { CioService } from './aplicacao/cio.service';
import { ResumoConsultaService } from './aplicacao/resumo-consulta.service';
import { SintomasService } from './aplicacao/sintomas.service';
import { TratamentosService } from './aplicacao/tratamentos.service';
import { VacinacoesService } from './aplicacao/vacinacoes.service';
import { AlergiasController } from './http/alergias.controller';
import { DocumentosController } from './http/documentos.controller';
import { ExamesController } from './http/exames.controller';
import { LinhaDoTempoController } from './http/linha-do-tempo.controller';
import { PetsVinculadosController } from './http/pets-vinculados.controller';
import { CioController } from './http/cio.controller';
import { ResumoConsultaController } from './http/resumo-consulta.controller';
import { SintomasController } from './http/sintomas.controller';
import { TratamentosController } from './http/tratamentos.controller';
import { VacinacoesController } from './http/vacinacoes.controller';

@Module({
  imports: [PetModule, NotificacaoModule],
  controllers: [
    VacinacoesController,
    TratamentosController,
    ExamesController,
    AlergiasController,
    LinhaDoTempoController,
    PetsVinculadosController,
    DocumentosController,
    SintomasController,
    CioController,
    ResumoConsultaController,
  ],
  providers: [
    PoliticaSaude,
    VacinacoesService,
    TratamentosService,
    ExamesService,
    AlergiasService,
    LinhaDoTempoService,
    PetsVinculadosService,
    DocumentosService,
    SintomasService,
    CioService,
    ResumoConsultaService,
  ],
  exports: [PoliticaSaude],
})
export class SaudeModule {}
