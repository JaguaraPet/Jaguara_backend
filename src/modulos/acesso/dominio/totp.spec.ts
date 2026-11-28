import {
  base32,
  codigoConfere,
  codigoTotp,
  deBase32,
  novosCodigosRecuperacao,
  urlOtpauth,
} from './totp';

describe('TOTP (RFC 6238)', () => {
  // Segredo do apêndice B da RFC 6238 ("12345678901234567890" em ASCII).
  const segredo = base32(Buffer.from('12345678901234567890'));

  it('deve gerar os códigos dos vetores de teste da RFC', () => {
    expect(codigoTotp(segredo, new Date(59_000))).toBe('287082');
    expect(codigoTotp(segredo, new Date(1_111_111_109_000))).toBe('081804');
    expect(codigoTotp(segredo, new Date(2_000_000_000_000))).toBe('279037');
  });

  it('deve aceitar o passo anterior e o seguinte, e mais nada', () => {
    const agora = new Date(1_111_111_109_000);
    const anterior = codigoTotp(segredo, new Date(agora.getTime() - 30_000));
    const longe = codigoTotp(segredo, new Date(agora.getTime() - 120_000));
    expect(codigoConfere(segredo, anterior, agora)).toBe(true);
    expect(codigoConfere(segredo, '081 804', agora)).toBe(true);
    expect(codigoConfere(segredo, longe, agora)).toBe(false);
    expect(codigoConfere(segredo, '12345', agora)).toBe(false);
  });

  it('deve ir e voltar do base32 e montar o otpauth', () => {
    expect(deBase32(segredo).toString()).toBe('12345678901234567890');
    expect(urlOtpauth('ana@x.com', 'ABC')).toBe(
      'otpauth://totp/Jaguara%3Aana%40x.com?secret=ABC&issuer=Jaguara&algorithm=SHA1&digits=6&period=30',
    );
    const codigos = novosCodigosRecuperacao();
    expect(new Set(codigos).size).toBe(10);
    expect(codigos[0]).toMatch(/^[a-z2-7]{4}-[a-z2-7]{4}$/);
  });
});
