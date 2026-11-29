import type { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import { CredenciaisPagamentoService } from './credenciais-pagamento.service';

const decimal = (v: number) => ({ toNumber: () => v });
const CHAVE = Buffer.alloc(32, 7).toString('base64');

function montar(salvo: object | null, ambiente: Record<string, unknown> = {}) {
  const prisma = {
    configuracaoPagamento: { findUnique: jest.fn().mockResolvedValue(salvo) },
  };
  const config = {
    get: jest.fn((chave: string) =>
      chave === 'CHAVE_CRIPTOGRAFIA' ? CHAVE : ambiente[chave],
    ),
  };
  const servico = new CredenciaisPagamentoService(
    prisma as unknown as PrismaService,
    config as never,
  );
  return { servico, prisma };
}

describe('CredenciaisPagamentoService (conta do Jaguara)', () => {
  it('deve usar a conta salva na administração antes das variáveis do servidor', async () => {
    const { servico: cifrador } = montar(null);
    const { servico, prisma } = montar(
      {
        accessTokenCifrado: cifrador.cifrar('APP_USR-adm'),
        webhookSegredoCifrado: cifrador.cifrar('segredo'),
        clientSecretCifrado: null,
        clientId: '123',
        taxaPlataforma: decimal(1.5),
        contaNome: 'JAGUARA',
      },
      { MP_ACCESS_TOKEN: 'APP_USR-servidor' },
    );
    expect(await servico.atual()).toEqual({
      accessToken: 'APP_USR-adm',
      webhookSegredo: 'segredo',
      clientId: '123',
      clientSecret: undefined,
      taxaPlataforma: 1.5,
      origem: 'ADMINISTRACAO',
      contaNome: 'JAGUARA',
    });
    expect(await servico.simulado()).toBe(false);
    // Cache curto: a segunda leitura não vai ao banco; depois de esquecer, vai.
    expect(prisma.configuracaoPagamento.findUnique).toHaveBeenCalledTimes(1);
    servico.esquecer();
    await servico.atual();
    expect(prisma.configuracaoPagamento.findUnique).toHaveBeenCalledTimes(2);
  });

  it('deve cair nas variáveis do servidor e, sem token, ficar simulado', async () => {
    const servidor = montar(null, {
      MP_ACCESS_TOKEN: 'APP_USR-servidor',
      MP_TAXA_PLATAFORMA: 0,
    });
    expect(await servidor.servico.atual()).toMatchObject({
      origem: 'SERVIDOR',
      taxaPlataforma: 0,
    });

    const nada = montar({
      accessTokenCifrado: null,
      taxaPlataforma: decimal(2),
    });
    expect(await nada.servico.atual()).toMatchObject({
      origem: 'NENHUMA',
      taxaPlataforma: 2,
    });
    expect(await nada.servico.simulado()).toBe(true);
  });

  it('não deve simular pagamento na produção sem a conta do Mercado Pago (só na demonstração)', async () => {
    const { servico: desenvolvimento } = montar(null, {
      NODE_ENV: 'development',
    });
    expect(await desenvolvimento.simulado()).toBe(true);
    const { servico: producao } = montar(null, {
      NODE_ENV: 'production',
      DEMONSTRACAO_HABILITADA: false,
    });
    expect(producao.podeSimular()).toBe(false);
    expect(await producao.simulado()).toBe(false);
    const { servico: previa } = montar(null, {
      NODE_ENV: 'production',
      DEMONSTRACAO_HABILITADA: true,
    });
    expect(await previa.simulado()).toBe(true);
  });
});
