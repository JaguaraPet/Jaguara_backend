import type { ConfigService } from '@nestjs/config';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import type { Ambiente } from '../../../compartilhado/config/ambiente';
import { Cifragem } from '../../../compartilhado/cripto/cifragem';
import type { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import { taxaDaPlataforma } from '../dominio/pagamento';
import { RecebimentosService } from './recebimentos.service';

const CHAVE = Buffer.alloc(32, 7).toString('base64');

describe('RecebimentosService (marketplace do Mercado Pago)', () => {
  const empresa = {
    sub: 'e1',
    tipo: 'EMPRESA',
    empresaId: 'e1',
    permissoes: ['empresa:editar'],
  } as unknown as UsuarioAutenticado;

  const criar = (valores: Record<string, unknown>) => {
    const prisma = {
      contaRecebimento: {
        findUnique: jest.fn().mockResolvedValue(null),
        upsert: jest.fn().mockResolvedValue({}),
        update: jest.fn(),
        deleteMany: jest.fn(),
      },
    };
    const config = {
      get: jest.fn(
        (c: string) =>
          ({
            CHAVE_CRIPTOGRAFIA: CHAVE,
            URL_WEB: 'https://app.x',
            MP_TAXA_PLATAFORMA: 2,
            ...valores,
          })[c],
      ),
    } as unknown as ConfigService<Ambiente, true>;
    return {
      prisma,
      servico: new RecebimentosService(
        prisma as unknown as PrismaService,
        config,
      ),
    };
  };
  const comMarketplace = {
    MP_CLIENT_ID: 'app',
    MP_CLIENT_SECRET: 'segredo',
    URL_API_PUBLICA: 'https://api.x',
  };

  afterEach(() => jest.restoreAllMocks());

  it('deve calcular a taxa da plataforma em reais', () => {
    expect(taxaDaPlataforma(60, 2)).toBe(1.2);
    expect(taxaDaPlataforma(99.9, 0)).toBe(0);
  });

  it('sem a aplicação de marketplace, não conecta e cobra pela conta da plataforma', async () => {
    const { servico } = criar({});
    expect(servico.marketplaceAtivo).toBe(false);
    expect(() => servico.conectar(empresa, 'e1')).toThrow();
    await expect(servico.vendedor('e1', 60)).resolves.toBeNull();
  });

  it('deve conectar pela autorização, guardar o token cifrado e cobrar em nome da empresa', async () => {
    const { servico, prisma } = criar(comMarketplace);
    const { urlAutorizacao } = servico.conectar(empresa, 'e1');
    const url = new URL(urlAutorizacao);
    expect(url.origin).toBe('https://auth.mercadopago.com');
    expect(url.searchParams.get('redirect_uri')).toBe(
      'https://api.x/v1/recebimentos/mercado-pago/retorno',
    );
    const estado = url.searchParams.get('state')!;
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          access_token: 'APP_USR-empresa',
          refresh_token: 'TG-renova',
          user_id: 42,
          expires_in: 15_552_000,
        }),
        { status: 200 },
      ),
    );
    await expect(servico.retorno('TG-codigo', estado)).resolves.toBe(
      'https://app.x/pagamentos?recebimento=conectado',
    );
    const salvo = (
      prisma.contaRecebimento.upsert.mock.calls[0] as [
        { create: { contaGatewayId: string; tokenCifrado: Uint8Array } },
      ]
    )[0];
    expect(salvo.create.contaGatewayId).toBe('42');
    expect(new Cifragem(CHAVE).decifrar(salvo.create.tokenCifrado)).toBe(
      'APP_USR-empresa',
    );

    prisma.contaRecebimento.findUnique.mockResolvedValue({
      id: 'c1',
      tokenCifrado: salvo.create.tokenCifrado,
      renovacaoCifrada: null,
      expiraEm: new Date(Date.now() + 100 * 86_400_000),
    });
    await expect(servico.vendedor('e1', 60)).resolves.toEqual({
      token: 'APP_USR-empresa',
      taxa: 1.2,
    });
  });

  it('deve recusar estado adulterado e empresa sem conta conectada', async () => {
    const { servico } = criar(comMarketplace);
    await expect(servico.retorno('TG', 'ZTE.assinatura-falsa')).resolves.toBe(
      'https://app.x/pagamentos?recebimento=erro',
    );
    await expect(servico.vendedor('e1', 60)).rejects.toMatchObject({
      codigo: 'EMPRESA_SEM_RECEBIMENTO',
    });
  });
});
