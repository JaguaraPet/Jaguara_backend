import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';

/**
 * Verificação em duas etapas por aplicativo autenticador (Google Authenticator, Microsoft
 * Authenticator, Authy...): TOTP da RFC 6238, com HMAC-SHA1, passo de 30 s e 6 dígitos.
 */

const ALFABETO = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const PASSO_SEGUNDOS = 30;
export const DIGITOS = 6;

export function base32(bytes: Buffer): string {
  let bits = 0;
  let valor = 0;
  let saida = '';
  for (const byte of bytes) {
    valor = (valor << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      saida += ALFABETO[(valor >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) saida += ALFABETO[(valor << (5 - bits)) & 31];
  return saida;
}

export function deBase32(texto: string): Buffer {
  const limpo = texto.replace(/[\s=]/g, '').toUpperCase();
  let bits = 0;
  let valor = 0;
  const bytes: number[] = [];
  for (const letra of limpo) {
    const i = ALFABETO.indexOf(letra);
    if (i < 0) throw new Error('Segredo inválido');
    valor = (valor << 5) | i;
    bits += 5;
    if (bits >= 8) {
      bytes.push((valor >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/** Segredo novo de 160 bits, em base32 (o que o aplicativo guarda). */
export const novoSegredo = () => base32(randomBytes(20));

/** Código de 6 dígitos do segredo no instante informado. */
export function codigoTotp(segredo: string, instante: Date): string {
  const contador = Math.floor(instante.getTime() / 1000 / PASSO_SEGUNDOS);
  const mensagem = Buffer.alloc(8);
  mensagem.writeBigUInt64BE(BigInt(contador));
  const hmac = createHmac('sha1', deBase32(segredo)).update(mensagem).digest();
  const deslocamento = hmac[hmac.length - 1] & 0xf;
  const numero = (hmac.readUInt32BE(deslocamento) & 0x7fffffff) % 10 ** DIGITOS;
  return String(numero).padStart(DIGITOS, '0');
}

/** Aceita o código do passo atual e de um passo antes ou depois (relógio do celular adiantado ou atrasado). */
export function codigoConfere(
  segredo: string,
  codigo: string,
  agora: Date,
): boolean {
  const digitado = codigo.replace(/\D/g, '');
  if (digitado.length !== DIGITOS) return false;
  return [-1, 0, 1].some((passo) => {
    const esperado = codigoTotp(
      segredo,
      new Date(agora.getTime() + passo * PASSO_SEGUNDOS * 1000),
    );
    return timingSafeEqual(Buffer.from(esperado), Buffer.from(digitado));
  });
}

/** Endereço que o aplicativo lê pelo QR Code. */
export function urlOtpauth(email: string, segredo: string): string {
  const conta = encodeURIComponent(`Jaguara:${email}`);
  return `otpauth://totp/${conta}?secret=${segredo}&issuer=Jaguara&algorithm=SHA1&digits=${DIGITOS}&period=${PASSO_SEGUNDOS}`;
}

/** Dez códigos de recuperação de uso único, no formato "abcd-efgh". */
export function novosCodigosRecuperacao(): string[] {
  return Array.from({ length: 10 }, () => {
    const t = base32(randomBytes(5)).toLowerCase();
    return `${t.slice(0, 4)}-${t.slice(4, 8)}`;
  });
}

export const hashCodigoRecuperacao = (codigo: string) =>
  createHash('sha256').update(codigo.trim().toLowerCase()).digest('hex');
