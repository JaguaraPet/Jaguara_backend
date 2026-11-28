import { Module } from '@nestjs/common';
import { CatalogoEspeciesService } from './aplicacao/catalogo-especies.service';
import { NotificacaoModule } from '../notificacao/notificacao.module';
import { CompartilhamentosService } from './aplicacao/compartilhamentos.service';
import { PetsService } from './aplicacao/pets.service';
import { PoliticaAcessoPet } from './aplicacao/politica-acesso-pet';
import { ResponsaveisService } from './aplicacao/responsaveis.service';
import { CompartilhamentosController } from './http/compartilhamentos.controller';
import { PetsController } from './http/pets.controller';
import { FotosPetService } from './aplicacao/fotos-pet.service';
import { FotosPetController } from './http/fotos-pet.controller';
import { PetPerdidoService } from './aplicacao/pet-perdido.service';
import { PetPerdidoController } from './http/pet-perdido.controller';
import { ResponsaveisController } from './http/responsaveis.controller';
import { CuidadosService } from './aplicacao/cuidados.service';
import { CuidadosController } from './http/cuidados.controller';

@Module({
  imports: [NotificacaoModule],
  controllers: [
    PetsController,
    CompartilhamentosController,
    ResponsaveisController,
    FotosPetController,
    PetPerdidoController,
    CuidadosController,
  ],
  providers: [
    PetsService,
    PoliticaAcessoPet,
    CompartilhamentosService,
    ResponsaveisService,
    CatalogoEspeciesService,
    FotosPetService,
    PetPerdidoService,
    CuidadosService,
  ],
  exports: [PetsService, PoliticaAcessoPet],
})
export class PetModule {}
