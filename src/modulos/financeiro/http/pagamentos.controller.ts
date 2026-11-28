import { AssinaturasService } from '../aplicacao/assinaturas.service';
import { CredenciaisPagamentoService } from '../aplicacao/credenciais-pagamento.service';
import { PlanosClienteService } from '../aplicacao/planos-cliente.service';
import { PlanosEmpresaService } from '../aplicacao/planos-empresa.service';
import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Post,
  Query,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IsOptional, IsUUID } from 'class-validator';
import {
  Permissoes,
  SomenteTutor,
} from '../../../compartilhado/auth/permissoes';
import {
  Publica,
  UsuarioAtual,
} from '../../../compartilhado/auth/usuario-autenticado';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import type { Ambiente } from '../../../compartilhado/config/ambiente';
import { Erros } from '../../../compartilhado/erros/erro-negocio';
import { Pagamento, PagamentosService } from '../aplicacao/pagamentos.service';
import { assinaturaValida } from '../dominio/pagamento';

export class NovoPagamentoDto {
  @IsOptional()
  @IsUUID('all', { message: 'Escolha o agendamento' })
  agendamentoId?: string;

  @IsOptional()
  @IsUUID('all', { message: 'Escolha a assinatura' })
  assinaturaId?: string;

  @IsOptional()
  @IsUUID('all', { message: 'Escolha o pedido' })
  pedidoId?: string;

  @IsOptional()
  @IsUUID('all', { message: 'Escolha o pacote' })
  pacoteId?: string;

  @IsOptional()
  @IsUUID('all', { message: 'Escolha o plano' })
  assinaturaClienteId?: string;
}

@Controller()
export class PagamentosController {
  constructor(
    private readonly pagamentos: PagamentosService,
    private readonly config: ConfigService<Ambiente, true>,
    private readonly planos: PlanosEmpresaService,
    private readonly assinaturas: AssinaturasService,
    private readonly planosCliente: PlanosClienteService,
    private readonly credenciais: CredenciaisPagamentoService,
  ) {}

  /**
   * UC-44: o tutor paga um serviço agendado, um pedido de produtos, um pacote de diárias ou a
   * assinatura com PIX, cartão ou boleto.
   */
  @SomenteTutor()
  @Permissoes('pagamento:realizar')
  @Post('pagamentos')
  iniciar(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Body() dto: NovoPagamentoDto,
  ): Promise<Pagamento> {
    return this.pagamentos.iniciar(usuario, dto);
  }

  /**
   * Webhook do gateway (ARQ-03, seção 3.1): a assinatura é conferida antes de tudo (RN36) e o
   * status vem de nova consulta ao gateway, nunca do corpo do evento.
   */
  @Publica()
  @Post('webhooks/pagamentos')
  @HttpCode(200)
  async webhook(
    @Headers('x-signature') assinatura: string | undefined,
    @Headers('x-request-id') requestId: string | undefined,
    @Query() consulta: Record<string, unknown>,
    @Body()
    corpo:
      | { type?: unknown; data?: { id?: unknown }; user_id?: unknown }
      | undefined,
  ): Promise<{ recebido: true }> {
    const idConsulta = consulta['data.id'];
    const dataId =
      typeof idConsulta === 'string'
        ? idConsulta
        : typeof corpo?.data?.id === 'string' ||
            typeof corpo?.data?.id === 'number'
          ? String(corpo.data.id)
          : undefined;
    const { webhookSegredo: segredo } = await this.credenciais.atual();
    if (!assinaturaValida(segredo, { assinatura, requestId }, dataId)) {
      throw Erros.naoAutenticado('Assinatura do webhook inválida.');
    }
    const tipo = consulta.type ?? corpo?.type;
    // Pagamento feito na página do Mercado Pago: consulta com o token da conta que recebeu.
    if (tipo === 'payment' && dataId) {
      const conta =
        typeof corpo?.user_id === 'string' || typeof corpo?.user_id === 'number'
          ? String(corpo.user_id)
          : undefined;
      await this.pagamentos.aplicarAviso(dataId, conta);
    }
    if (
      (tipo === 'subscription_preapproval' || tipo === 'preapproval') &&
      dataId
    )
      // PANTERA no cartão, plano de uma empresa para o cliente ou plano Enterprise.
      if (
        !(await this.assinaturas.sincronizar(dataId)) &&
        !(await this.planosCliente.sincronizar(dataId))
      )
        await this.planos.sincronizar(dataId);
    return { recebido: true };
  }
}
