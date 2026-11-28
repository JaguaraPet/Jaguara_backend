import { emailDoPagador } from './pagador';

describe('emailDoPagador', () => {
  it('deve usar o e-mail da conta quando não há pagador de teste', () => {
    expect(emailDoPagador('ana@exemplo.com')).toBe('ana@exemplo.com');
    expect(emailDoPagador('ana@exemplo.com', '  ')).toBe('ana@exemplo.com');
  });

  it('deve trocar pelo pagador de teste no ambiente de teste do gateway', () => {
    expect(emailDoPagador('ana@exemplo.com', 'test_user_1@testuser.com')).toBe(
      'test_user_1@testuser.com',
    );
  });
});
