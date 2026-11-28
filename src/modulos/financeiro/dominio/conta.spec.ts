import { problemaNoRecebimento, resumoDaConta } from './conta';

describe('Conta (pago, a pagar, parcial)', () => {
  it('deve somar em centavos e dizer a situação', () => {
    expect(resumoDaConta(180, [])).toEqual({
      total: 180,
      pago: 0,
      saldo: 180,
      situacao: 'A_PAGAR',
    });
    expect(resumoDaConta(230.1, [180])).toEqual({
      total: 230.1,
      pago: 180,
      saldo: 50.1,
      situacao: 'PARCIAL',
    });
    expect(resumoDaConta(0.3, [0.1, 0.2])).toEqual({
      total: 0.3,
      pago: 0.3,
      saldo: 0,
      situacao: 'PAGA',
    });
    expect(resumoDaConta(0, [])).toEqual({
      total: 0,
      pago: 0,
      saldo: 0,
      situacao: 'SEM_VALOR',
    });
  });

  it('deve exigir o comprovante ou a justificativa e não passar do que falta', () => {
    expect(problemaNoRecebimento({ valor: 50, saldo: 50 })?.campo).toBe(
      'justificativa',
    );
    expect(
      problemaNoRecebimento({ valor: 50, saldo: 50, justificativa: 'curta' })
        ?.campo,
    ).toBe('justificativa');
    expect(
      problemaNoRecebimento({
        valor: 50,
        saldo: 50,
        justificativa: 'Pagou em dinheiro, sem recibo.',
      }),
    ).toBeNull();
    expect(
      problemaNoRecebimento({
        valor: 50,
        saldo: 50,
        comprovante: 'application/pdf',
      }),
    ).toBeNull();
    expect(
      problemaNoRecebimento({ valor: 50, saldo: 50, comprovante: 'text/plain' })
        ?.campo,
    ).toBe('comprovante');
    expect(
      problemaNoRecebimento({ valor: 60, saldo: 50, comprovante: 'image/png' })
        ?.campo,
    ).toBe('valor');
    expect(
      problemaNoRecebimento({ valor: 0, saldo: 50, comprovante: 'image/png' })
        ?.campo,
    ).toBe('valor');
  });
});
