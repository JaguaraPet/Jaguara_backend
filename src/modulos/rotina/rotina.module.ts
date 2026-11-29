import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Ambiente } from '../../compartilhado/config/ambiente';
import { NotificacaoModule } from '../notificacao/notificacao.module';
import { PetModule } from '../pet/pet.module';
import { AlimentacaoService } from './aplicacao/alimentacao.service';
import { CalendarioExternoService } from './aplicacao/calendario-externo.service';
import { EventosService } from './aplicacao/eventos.service';
import { AlimentacaoController } from './http/alimentacao.controller';
import { CalendarioExternoController } from './http/calendario-externo.controller';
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
import {
  CalendarioGoogle,
  CalendarioIndisponivel,
  CalendarioSimulado,
  PROVEDOR_CALENDARIO,
} from './infra/provedor-calendario';

@Module({
  imports: [PetModule, NotificacaoModule],
  controllers: [
    EventosController,
    AlimentacaoController,
    CalendarioExternoController,
    RotinasController,
    PesoController,
    PasseiosController,
    RacaoController,
  ],
  providers: [
    EventosService,
    AlimentacaoService,
    CalendarioExternoService,
    RotinasService,
    HojeTutorService,
    PesoService,
    PasseiosService,
    RacaoService,
    {
      // Sem as credenciais do Google, o calendário é simulado no desenvolvimento, nos testes e na
      // demonstração; na produção ele fica indisponível, sem conectar uma conta de exemplo.
      provide: PROVEDOR_CALENDARIO,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Ambiente, true>) => {
        const id = config.get('GOOGLE_CLIENT_ID', { infer: true });
        const segredo = config.get('GOOGLE_CLIENT_SECRET', { infer: true });
        if (id && segredo) return new CalendarioGoogle(id, segredo);
        const producao =
          config.get('NODE_ENV', { infer: true }) === 'production';
        const demonstracao = config.get('DEMONSTRACAO_HABILITADA', {
          infer: true,
        });
        return producao && !demonstracao
          ? new CalendarioIndisponivel()
          : new CalendarioSimulado();
      },
    },
  ],
})
export class RotinaModule {}
