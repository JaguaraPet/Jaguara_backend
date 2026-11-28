import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Armazenamento } from '../../../compartilhado/arquivos/armazenamento';
import {
  chaveFotoDemonstracao,
  FOTOS_DEMONSTRACAO,
  FotosDemonstracao,
} from './fotos-demonstracao';

describe('Fotos da demonstração', () => {
  it('deve ter na pasta cada foto da lista', () => {
    const pasta = join(__dirname, '..', 'fotos');
    for (const arquivo of FOTOS_DEMONSTRACAO) {
      expect(existsSync(join(pasta, arquivo))).toBe(true);
    }
  });

  it('deve usar a mesma chave para todas as demonstrações', () => {
    expect(chaveFotoDemonstracao('bento.jpg')).toBe(
      'demonstracao/fotos/bento.jpg',
    );
  });

  it('deve seguir sem fotos nos testes, sem chamar o armazenamento', async () => {
    const urlEnvio = jest.fn();
    const armazenamento = { urlEnvio } as unknown as Armazenamento;
    await expect(new FotosDemonstracao(armazenamento).garantir()).resolves.toBe(
      false,
    );
    expect(urlEnvio).not.toHaveBeenCalled();
  });
});
