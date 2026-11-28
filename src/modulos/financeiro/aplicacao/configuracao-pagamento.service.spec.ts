/* eslint-disable @typescript-eslint/no-unsafe-assignment -- expect.objectContaining e expect.any devolvem any */
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import type { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import { GatewayAssinaturasMercadoPago } from '../infra/gateway-assinaturas';
import { ConfiguracaoPagamentoService } from './configuracao-pagamento.service';
import type { CredenciaisPagamentoService } from './credenciais-pagamento.service';

const admin: UsuarioAutenticado = {
  sub: 'adm1',
  sid: 's',
  tipo: 'ADMINISTRADOR',
  perfil: 'Administrador da plataforma',
  empresaId: null,
  permissoes: ['admin:financeiro'],
};

function resposta(ok: boolean, corpo: object = {}) {
  return { ok, json: () => Promise.resolve(corpo) } as unknown as Response;
}

function montar(
  atual: { accessToken?: string; origem?: string } = {},
  salvo: object | null = null,
) {
  const prisma = {
    configuracaoPagamento: {
      findUnique: jest.fn().mockResolvedValue(salvo),
      upsert: jest.fn().mockResolvedValue({}),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    assinatura: {
      count: jest.fn().mockResolvedValue(2),
      findMany: jest
        .fn()
        .mockResolvedValue([{ id: 'as1', gatewayId: 'g1', status: 'ATIVA' }]),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    assinaturaEmpresa: {
      count: jest.fn().mockResolvedValue(1),
      findMany: jest.fn().mockResolvedValue([{ id: 'ae1', gatewayId: 'g2' }]),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const credenciais = {
    atual: jest.fn().mockResolvedValue({
      origem: atual.origem ?? (atual.accessToken ? 'ADMINISTRACAO' : 'NENHUMA'),
      accessToken: atual.accessToken,
      webhookSegredo: 'seg',
      clientId: 'cli',
      clientSecret: undefined,
      taxaPlataforma: 0,
    }),
    cifrar: jest.fn((v: string) => `cifrado(${v.length})`),
    esquecer: jest.fn(),
  };
  const config = { get: jest.fn().mockReturnValue('https://api.jaguara/') };
  const servico = new ConfiguracaoPagamentoService(
    prisma as unknown as PrismaService,
    credenciais as unknown as CredenciaisPagamentoService,
    config as never,
  );
  const buscar = jest
    .fn()
    .mockResolvedValue(resposta(true, { id: 77, nickname: 'JAGUARA' }));
  servico.buscar = buscar;
  return { servico, prisma, credenciais, buscar };
}

describe('ConfiguracaoPagamentoService (conta Mercado Pago do Jaguara)', () => {
  afterEach(() => jest.restoreAllMocks());

  it('deve mostrar a origem, os endereços para o painel e as assinaturas na conta', async () => {
    const { servico } = montar(
      { accessToken: 'APP_USR-1' },
      {
        contaNome: 'JAGUARA',
        contaId: '77',
        atualizadoEm: new Date('2026-11-25T12:00:00Z'),
        configuradaPor: { email: 'adm@x.com' },
      },
    );
    expect(await servico.ler()).toMatchObject({
      origem: 'ADMINISTRACAO',
      simulado: false,
      contaNome: 'JAGUARA',
      temAccessToken: true,
      temWebhookSegredo: true,
      temClientSecret: false,
      urlWebhook: 'https://api.jaguara/v1/webhooks/pagamentos',
      urlRetornoEmpresas:
        'https://api.jaguara/v1/recebimentos/mercado-pago/retorno',
      assinaturasNaConta: { pantera: 2, enterprise: 1 },
      configuradaPor: 'adm@x.com',
    });
  });

  it('deve conferir o token no Mercado Pago e salvar cifrado', async () => {
    const { servico, prisma, credenciais, buscar } = montar();
    await servico.salvar(admin, {
      accessToken: ' APP_USR-novo ',
      webhookSegredo: 'segredo',
      clientId: ' 123 ',
      clientSecret: 'sec',
      taxaPlataforma: 0,
    });
    expect(buscar).toHaveBeenCalledWith(
      'https://api.mercadopago.com/users/me',
      expect.objectContaining({
        headers: { Authorization: 'Bearer APP_USR-novo' },
      }),
    );
    expect(prisma.configuracaoPagamento.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          id: 1,
          contaNome: 'JAGUARA',
          contaId: '77',
          clientId: '123',
        }),
      }),
    );
    expect(credenciais.esquecer).toHaveBeenCalled();
  });

  it('deve desfazer as renovações da conta antiga ao trocar de conta', async () => {
    const cancelar = jest
      .spyOn(GatewayAssinaturasMercadoPago.prototype, 'cancelar')
      .mockRejectedValueOnce(new Error('fora'))
      .mockResolvedValue(undefined);
    const { servico, prisma } = montar(
      { accessToken: 'APP_USR-antigo' },
      { contaId: '10', accessTokenCifrado: 'x', atualizadoEm: new Date() },
    );
    await servico.salvar(admin, {
      accessToken: 'APP_USR-novo',
      taxaPlataforma: 0,
    });
    expect(cancelar).toHaveBeenCalledTimes(2);
    expect(prisma.assinatura.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { gatewayId: null } }),
    );
    expect(prisma.assinaturaEmpresa.updateMany).toHaveBeenCalled();
  });

  it('deve recusar token inválido, falta de token e Mercado Pago fora do ar', async () => {
    const semToken = montar();
    await expect(
      semToken.servico.salvar(admin, { taxaPlataforma: 0 }),
    ).rejects.toMatchObject({ status: 422 });

    const recusado = montar();
    recusado.buscar.mockResolvedValueOnce(resposta(false));
    await expect(
      recusado.servico.salvar(admin, {
        accessToken: 'ruim',
        taxaPlataforma: 0,
      }),
    ).rejects.toMatchObject({ status: 422 });

    const fora = montar();
    fora.buscar.mockRejectedValueOnce(new Error('rede'));
    await expect(
      fora.servico.salvar(admin, { accessToken: 'x', taxaPlataforma: 0 }),
    ).rejects.toMatchObject({ status: 503 });
  });

  it('deve testar a conta atual e remover a conta salva', async () => {
    jest
      .spyOn(GatewayAssinaturasMercadoPago.prototype, 'cancelar')
      .mockResolvedValue(undefined);
    expect(await montar().servico.testar()).toMatchObject({ ok: false });
    const { servico, buscar, prisma } = montar({ accessToken: 'APP_USR-1' });
    expect(await servico.testar()).toEqual({
      ok: true,
      contaNome: 'JAGUARA',
      mensagem: 'Conectado à conta JAGUARA.',
    });
    buscar.mockResolvedValueOnce(resposta(false));
    expect(await servico.testar()).toMatchObject({ ok: false });
    await servico.remover();
    expect(prisma.configuracaoPagamento.deleteMany).toHaveBeenCalledWith({
      where: { id: 1 },
    });
  });
});
