import type { CredenciaisPagamentoService } from '../aplicacao/credenciais-pagamento.service';
import { GatewayAssinaturasRoteado } from './gateway-assinaturas';
import { GatewayIndisponivel } from './gateway-mercado-pago';
import { GatewayRoteado } from './gateway.provider';

const credenciais = (podeSimular: boolean) =>
  ({
    atual: jest
      .fn()
      .mockResolvedValue({ taxaPlataforma: 0, origem: 'NENHUMA' }),
    podeSimular: () => podeSimular,
  }) as unknown as CredenciaisPagamentoService;

const checkout = {
  pagamentoId: 'p1',
  valor: 80,
  descricao: 'Banho',
  emailPagador: 'ana@exemplo.com',
  urlRetorno: 'https://app/pagamento-concluido',
};

describe('Gateway sem a conta do Mercado Pago', () => {
  it('na produção, deve recusar em vez de aprovar sem dinheiro de verdade', async () => {
    await expect(
      new GatewayRoteado(credenciais(false), undefined).criarCheckout(checkout),
    ).rejects.toBeInstanceOf(GatewayIndisponivel);
    await expect(
      new GatewayAssinaturasRoteado(credenciais(false)).cancelar('x'),
    ).rejects.toBeInstanceOf(GatewayIndisponivel);
  });

  it('na demonstração, deve continuar aprovando na hora (simulado)', async () => {
    const r = await new GatewayRoteado(
      credenciais(true),
      undefined,
    ).criarCheckout(checkout);
    expect(r).toMatchObject({ aprovado: { status: 'ACEITO' } });
  });
});
