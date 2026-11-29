import type { ConfigService } from '@nestjs/config';
import type { PublicadorWebhook } from '../../../compartilhado/webhooks/publicador-webhook';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import { ErroNegocio, Erros } from '../../../compartilhado/erros/erro-negocio';
import type { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import { CanalTempoReal } from '../../comunicacao/aplicacao/canal-tempo-real';
import type { FilaEmailService } from '../../notificacao/aplicacao/fila-email.service';
import type { PoliticaAcessoPet } from '../../pet/aplicacao/politica-acesso-pet';
import { GatewayIndisponivel } from '../infra/gateway-mercado-pago';
import type { AssinaturasService } from './assinaturas.service';
import type { ContasService } from './contas.service';
import { EVENTO_PAGAMENTO, PagamentosService } from './pagamentos.service';
import type { RecebimentosService } from './recebimentos.service';

describe('PagamentosService (UC-44, RN39) pelo Checkout do Mercado Pago', () => {
  const tutor: UsuarioAutenticado = {
    sub: 't1',
    sid: 's1',
    tipo: 'TUTOR',
    perfil: 'Tutor',
    empresaId: null,
    permissoes: ['pagamento:realizar'],
  };
  const decimal = (v: number) => ({ toNumber: () => v });
  const base = {
    id: 'p1',
    codigoTransacao: 'aguardando-p1',
    valor: decimal(60),
    dataHora: new Date('2026-11-20T12:00:00Z'),
    metodo: 'MERCADO_PAGO' as const,
    status: 'PENDENTE' as const,
    dataConfirmacao: null,
    agendamentoId: 'a1',
    assinaturaId: null,
    assinaturaClienteId: null,
    pagadorId: 't1',
    recebedorId: 'e1',
    agendamento: { servico: { nome: 'Banho' }, pet: { nome: 'Thor' } },
    pagador: { nome: 'Ana', usuario: { email: 'ana@exemplo.com' } },
  };

  const montar = () => {
    const prisma = {
      agendamento: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'a1',
          petId: 'pet1',
          status: 'AGENDADO',
          precoContratado: decimal(60),
          servico: { nome: 'Banho', empresaId: 'e1' },
          pet: { nome: 'Thor' },
        }),
      },
      pagamento: {
        count: jest.fn().mockResolvedValue(0),
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue(base),
        update: jest.fn().mockResolvedValue(base),
        findUnique: jest.fn().mockResolvedValue(base),
        findUniqueOrThrow: jest.fn().mockResolvedValue(base),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findMany: jest.fn().mockResolvedValue([]),
      },
      usuario: {
        findUniqueOrThrow: jest
          .fn()
          .mockResolvedValue({ email: 'ana@exemplo.com' }),
      },
    };
    const gateway = {
      nome: 'teste',
      criarCheckout: jest
        .fn()
        .mockResolvedValue({ urlPagamento: 'https://mp/checkout/1' }),
      consultar: jest.fn().mockResolvedValue({
        codigoTransacao: '999',
        referencia: 'p1',
        status: 'ACEITO',
        metodo: 'PIX',
      }),
      buscarPorReferencia: jest.fn().mockResolvedValue(null),
      estornar: jest.fn().mockResolvedValue(undefined),
    };
    const politica = {
      nivel: jest.fn().mockResolvedValue('RESPONSAVEL_PRINCIPAL'),
    };
    const fila = { enviar: jest.fn().mockResolvedValue(undefined) };
    const assinaturas = {
      precoMensal: () => Promise.resolve(14.9),
      pendenteDoTutor: jest.fn().mockResolvedValue({ id: 'as1' }),
      ativar: jest.fn().mockResolvedValue(undefined),
    };
    const recebimentos = {
      vendedor: jest
        .fn()
        .mockResolvedValue({ token: 'TOKEN-EMPRESA', taxa: 3 }),
      tokenDaConta: jest.fn().mockResolvedValue('TOKEN-EMPRESA'),
      tokenDaEmpresa: jest.fn().mockResolvedValue('TOKEN-EMPRESA'),
    };
    const contas = {
      saldo: jest.fn().mockResolvedValue({
        total: 60,
        pago: 0,
        saldo: 60,
        situacao: 'A_PAGAR',
      }),
      renovarPlanoSePago: jest.fn(),
    };
    const canal = new CanalTempoReal();
    const emitir = jest.spyOn(canal, 'emitir');
    const servico = new PagamentosService(
      prisma as unknown as PrismaService,
      politica as unknown as PoliticaAcessoPet,
      fila as unknown as FilaEmailService,
      canal,
      gateway,
      assinaturas as unknown as AssinaturasService,
      { publicar: jest.fn() } as unknown as PublicadorWebhook,
      { get: () => 'https://jaguara.exemplo' } as unknown as ConfigService<
        never,
        true
      >,
      recebimentos as unknown as RecebimentosService,
      contas as unknown as ContasService,
    );
    return {
      prisma,
      gateway,
      fila,
      emitir,
      servico,
      assinaturas,
      recebimentos,
      contas,
    };
  };

  const codigo = async (promessa: Promise<unknown>) => {
    try {
      await promessa;
    } catch (erro) {
      return (erro as ErroNegocio).codigo;
    }
    return 'SEM_ERRO';
  };

  it('CT-44-01: deve abrir a página do Mercado Pago pelo que falta pagar, em nome da empresa', async () => {
    const { servico, gateway, prisma } = montar();
    const pagamento = await servico.iniciar(tutor, { agendamentoId: 'a1' });
    expect(pagamento).toMatchObject({
      status: 'PENDENTE',
      urlPagamento: 'https://mp/checkout/1',
    });
    expect(prisma.pagamento.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        metodo: 'MERCADO_PAGO',
        status: 'PENDENTE',
        valor: 60,
        recebedorId: 'e1',
        agendamentoId: 'a1',
      }) as object,
    });
    expect(gateway.criarCheckout).toHaveBeenCalledWith(
      expect.objectContaining({
        pagamentoId: 'p1',
        valor: 60,
        vendedor: { token: 'TOKEN-EMPRESA', taxa: 3 },
        urlRetorno: 'https://jaguara.exemplo/pagamento-concluido',
      }),
    );
  });

  it('deve reaproveitar a cobrança aberta do mesmo serviço', async () => {
    const { servico, prisma } = montar();
    prisma.pagamento.findFirst.mockResolvedValue(base);
    await servico.iniciar(tutor, { agendamentoId: 'a1' });
    expect(prisma.pagamento.create).not.toHaveBeenCalled();
    expect(prisma.pagamento.update).toHaveBeenCalled();
  });

  it('não deve cobrar empresa sem conta conectada nem conta já paga', async () => {
    const { servico, recebimentos, contas, gateway } = montar();
    recebimentos.vendedor.mockRejectedValueOnce(
      Erros.conflito(
        'EMPRESA_SEM_RECEBIMENTO',
        'Esta empresa ainda não recebe pelo app.',
      ),
    );
    expect(await codigo(servico.iniciar(tutor, { agendamentoId: 'a1' }))).toBe(
      'EMPRESA_SEM_RECEBIMENTO',
    );
    contas.saldo.mockResolvedValueOnce({
      total: 60,
      pago: 60,
      saldo: 0,
      situacao: 'PAGA',
    });
    expect(await codigo(servico.iniciar(tutor, { agendamentoId: 'a1' }))).toBe(
      'PAGAMENTO_JA_REALIZADO',
    );
    expect(await codigo(servico.iniciar(tutor, {}))).toBe('DADOS_INVALIDOS');
    expect(gateway.criarCheckout).not.toHaveBeenCalled();
  });

  it('deve manter o pagamento pendente quando o Mercado Pago não responde', async () => {
    const { servico, gateway } = montar();
    gateway.criarCheckout.mockRejectedValue(new GatewayIndisponivel());
    expect(await codigo(servico.iniciar(tutor, { agendamentoId: 'a1' }))).toBe(
      'GATEWAY_INDISPONIVEL',
    );
  });

  it('deve aplicar o aviso uma vez só, com o meio real, avisando tutor e empresa', async () => {
    const { servico, prisma, emitir, fila, recebimentos, gateway } = montar();
    expect(await servico.aplicarAviso('999', '777')).toBe('ACEITO');
    expect(recebimentos.tokenDaConta).toHaveBeenCalledWith('777');
    expect(gateway.consultar).toHaveBeenCalledWith('999', 'TOKEN-EMPRESA');
    expect(prisma.pagamento.updateMany).toHaveBeenCalledWith({
      where: { id: 'p1', status: 'PENDENTE' },
      data: expect.objectContaining({
        status: 'ACEITO',
        metodo: 'PIX',
        codigoTransacao: '999',
      }) as object,
    });
    expect(emitir).toHaveBeenCalledWith(
      ['usuario:t1', 'empresa:e1'],
      EVENTO_PAGAMENTO,
      expect.objectContaining({ status: 'ACEITO' }),
    );
    expect(fila.enviar).toHaveBeenCalledWith(
      'PAGAMENTO_CONFIRMADO',
      'ana@exemplo.com',
      expect.any(Object),
    );
    // Repetido: outro aviso já aplicou.
    prisma.pagamento.updateMany.mockResolvedValue({ count: 0 });
    fila.enviar.mockClear();
    await servico.aplicarAviso('999');
    expect(fila.enviar).not.toHaveBeenCalled();
  });

  it('deve conferir de hora em hora as cobranças abertas e expirar as vencidas', async () => {
    const { servico, prisma, gateway } = montar();
    prisma.pagamento.findMany.mockResolvedValue([
      { id: 'p1', recebedorId: 'e1', dataHora: new Date() },
      {
        id: 'p2',
        recebedorId: null,
        dataHora: new Date(Date.now() - 5 * 86_400_000),
      },
    ]);
    gateway.buscarPorReferencia
      .mockResolvedValueOnce({
        codigoTransacao: '1',
        referencia: 'p1',
        status: 'ACEITO',
      })
      .mockResolvedValueOnce(null);
    expect(await servico.reconciliar()).toBe(2);
    expect(gateway.buscarPorReferencia).toHaveBeenNthCalledWith(
      1,
      'p1',
      'TOKEN-EMPRESA',
    );
    expect(gateway.buscarPorReferencia).toHaveBeenNthCalledWith(
      2,
      'p2',
      undefined,
    );
  });

  it('deve cobrar o PANTERA na conta do Jaguara e ativar na confirmação', async () => {
    const { servico, gateway, assinaturas, prisma, recebimentos } = montar();
    prisma.pagamento.create.mockResolvedValue({
      ...base,
      agendamentoId: null,
      assinaturaId: 'as1',
      recebedorId: null,
    });
    gateway.criarCheckout.mockResolvedValue({
      aprovado: {
        codigoTransacao: '5',
        referencia: 'p1',
        status: 'ACEITO',
        metodo: 'PIX',
      },
    });
    prisma.pagamento.findUnique.mockResolvedValue({
      ...base,
      assinaturaId: 'as1',
      recebedorId: null,
      agendamento: null,
    });
    await servico.iniciar(tutor, { assinaturaId: 'as1' });
    expect(recebimentos.vendedor).not.toHaveBeenCalled();
    expect(gateway.criarCheckout).toHaveBeenCalledWith(
      expect.objectContaining({ valor: 14.9 }),
    );
    expect(assinaturas.ativar).toHaveBeenCalledWith('as1');
  });
});
