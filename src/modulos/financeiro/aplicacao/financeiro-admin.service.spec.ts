import type { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import type { CredenciaisPagamentoService } from './credenciais-pagamento.service';
import { FinanceiroAdminService } from './financeiro-admin.service';

const decimal = (v: number) => ({ toNumber: () => v });

function montar(accessToken?: string) {
  const prisma = {
    assinatura: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'as1',
          plano: 'PANTERA',
          status: 'ATIVA',
          gatewayId: 'g1',
          dataInicio: new Date('2026-11-01T12:00:00Z'),
          dataFim: null,
          tutor: { nome: 'Ana', usuario: { email: 'ana@x.com' } },
        },
        {
          id: 'as2',
          plano: 'PANTERA',
          status: 'CANCELADA',
          gatewayId: null,
          dataInicio: new Date('2026-01-01T12:00:00Z'),
          dataFim: new Date('2026-02-01T12:00:00Z'),
          tutor: { nome: 'Bia', usuario: { email: 'bia@x.com' } },
        },
      ]),
    },
    assinaturaEmpresa: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'ae1',
          plano: 'EQUIPE',
          status: 'ATIVA',
          gatewayId: 'g2',
          periodoAte: new Date('2026-12-10T12:00:00Z'),
          testeAte: null,
          criadoEm: new Date('2026-10-01T12:00:00Z'),
          empresa: { nomeFantasia: 'Patas', usuario: { email: 'p@x.com' } },
        },
        {
          id: 'ae2',
          plano: 'ESSENCIAL',
          status: 'TESTE',
          gatewayId: null,
          periodoAte: null,
          testeAte: new Date('2026-12-01T12:00:00Z'),
          criadoEm: new Date('2026-11-20T12:00:00Z'),
          empresa: { nomeFantasia: 'Vet', usuario: { email: 'v@x.com' } },
        },
      ]),
    },
    pagamento: {
      aggregate: jest
        .fn()
        .mockResolvedValueOnce({ _sum: { valor: decimal(14.9) } })
        .mockResolvedValueOnce({ _sum: { valor: decimal(1000) } }),
    },
  };
  const config = { get: jest.fn().mockReturnValue(14.9) };
  const credenciais = {
    atual: jest.fn().mockResolvedValue({ accessToken, taxaPlataforma: 2.5 }),
  };
  const servico = new FinanceiroAdminService(
    prisma as unknown as PrismaService,
    config as never,
    credenciais as unknown as CredenciaisPagamentoService,
  );
  return { servico, prisma };
}

describe('FinanceiroAdminService (receita do Jaguara)', () => {
  it('deve somar PANTERA, Enterprise e a taxa sobre o que as empresas receberam no mês', async () => {
    const { servico } = montar('APP_USR-jaguara');
    const r = await servico.resumo('2026-11');
    expect(r.modo).toBe('REAL');
    expect(r.pantera).toEqual({
      precoMensal: 14.9,
      ativos: 1,
      automaticos: 1,
      receitaMes: 14.9,
    });
    expect(r.enterprise.planos.find((p) => p.plano === 'EQUIPE')).toMatchObject(
      { ativas: 1 },
    );
    expect(
      r.enterprise.planos.find((p) => p.plano === 'ESSENCIAL'),
    ).toMatchObject({ emTeste: 1 });
    expect(r.empresas).toEqual({
      recebidoPeloApp: 1000,
      taxaPercentual: 2.5,
      taxaEstimada: 25,
    });
    expect(
      r.assinaturas.map((a) => [a.tipo, a.renovacaoAutomatica, a.fimPeriodo]),
    ).toEqual([
      ['PANTERA', true, undefined],
      ['ENTERPRISE', true, '2026-12-10'],
      ['ENTERPRISE', false, '2026-12-01'],
    ]);
  });

  it('deve avisar quando está simulado e recusar mês fora do formato', async () => {
    const { servico } = montar();
    expect((await servico.resumo()).modo).toBe('SIMULADO');
    await expect(servico.resumo('2026-13')).rejects.toMatchObject({
      status: 422,
    });
  });
});
