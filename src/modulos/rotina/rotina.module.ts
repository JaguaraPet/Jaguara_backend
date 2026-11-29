import { Module } from '@nestjs/common';
import { NotificacaoModule } from '../notificacao/notificacao.module';
import { PetModule } from '../pet/pet.module';
import { AlimentacaoService } from './aplicacao/alimentacao.service';
import { EventosService } from './aplicacao/eventos.service';
import { AlimentacaoController } from './http/alimentacao.controller';
import { EventosController } from './http/eventos.controller';
import { RotinasController } from './http/rotinas.controller';
import { HojeTutorService } from './aplicacao/hoje-tutor.service';
import { PesoService } from './aplicacao/peso.service';
import { PesoController } from './http/peso.controller';
import { PasseiosService } from './aplicacao/passeios.service';
import { PasseiosController } from './http/passeios.controller';
import { RacaoService } from './aplicacao/racao.service';
import { RacaoController } from './http/racao.controller';
import { RotinasService } from './aplicacao/rotinas.service';

@Module({
  imports: [PetModule, NotificacaoModule],
  controllers: [
    EventosController,
    AlimentacaoController,
    RotinasController,
    PesoController,
    PasseiosController,
    RacaoController,
  ],
  providers: [
    EventosService,
    AlimentacaoService,
    RotinasService,
    HojeTutorService,
    PesoService,
    PasseiosService,
    RacaoService,
  ],
})
export class RotinaModule {}
