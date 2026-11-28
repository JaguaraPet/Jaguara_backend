import { Injectable, Logger } from '@nestjs/common';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Armazenamento } from '../../../compartilhado/arquivos/armazenamento';

/** Fotos dos pets da demonstração, cedidas pelo time; ficam em `demonstracao/fotos`. */
export const FOTOS_DEMONSTRACAO = [
  'bento.jpg',
  'bento-natal.jpg',
  'luna.jpg',
  'luna-oculos.jpg',
  'kiwi.jpg',
  'bolota.jpg',
  'thor.jpg',
  'mel.jpg',
  'nina.jpg',
  'fred.jpg',
  'simba.jpg',
  'simba-no-pc.jpg',
  'pipoca.jpg',
  'pipoca-escondida.jpg',
  'pipoca-irmaos.jpg',
  'dona-lenta.jpg',
] as const;

export type FotoDemonstracao = (typeof FOTOS_DEMONSTRACAO)[number];

/** Chave da foto no armazenamento; todas as demonstrações usam a mesma cópia. */
export const chaveFotoDemonstracao = (arquivo: FotoDemonstracao) =>
  `demonstracao/fotos/${arquivo}`;

/**
 * Envia as fotos ao armazenamento na primeira demonstração depois que a API sobe. Se o envio
 * falhar, a demonstração segue sem fotos e a próxima tenta de novo.
 */
@Injectable()
export class FotosDemonstracao {
  private readonly logger = new Logger(FotosDemonstracao.name);
  private envio?: Promise<boolean>;

  constructor(private readonly armazenamento: Armazenamento) {}

  garantir(): Promise<boolean> {
    // Os testes não têm armazenamento: a demonstração sai sem fotos.
    if (process.env.NODE_ENV === 'test') return Promise.resolve(false);
    this.envio ??= this.enviar().catch((erro: unknown) => {
      this.logger.warn(`Fotos da demonstração não enviadas: ${String(erro)}`);
      this.envio = undefined;
      return false;
    });
    return this.envio;
  }

  private async enviar(): Promise<boolean> {
    const pasta = join(__dirname, '..', 'fotos');
    for (const arquivo of FOTOS_DEMONSTRACAO) {
      const conteudo = await readFile(join(pasta, arquivo));
      const resposta = await fetch(
        this.armazenamento.urlEnvio(chaveFotoDemonstracao(arquivo)),
        {
          method: 'PUT',
          headers: { 'Content-Type': 'image/jpeg' },
          body: new Blob([new Uint8Array(conteudo)], { type: 'image/jpeg' }),
        },
      );
      if (!resposta.ok) {
        throw new Error(
          `armazenamento respondeu ${resposta.status} (${arquivo})`,
        );
      }
    }
    return true;
  }
}
