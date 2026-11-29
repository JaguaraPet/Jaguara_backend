import { spawn } from 'node:child_process';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Ambiente } from '../config/ambiente';
import { Armazenamento } from '../arquivos/armazenamento';
import { AuditoriaService } from '../auditoria/auditoria.service';

/** Roda um programa (pg_dump, pg_restore, psql) e devolve o que ele escreveu na saída. */
export type Executar = (
  programa: string,
  argumentos: string[],
  entrada?: Buffer,
) => Promise<Buffer>;

export const EXECUTAR = Symbol('EXECUTAR');
/** fetch trocável nos testes. */
export const BUSCAR = Symbol('BUSCAR');

/** Banco descartável onde a cópia é restaurada para conferir que ela volta inteira. */
export const BANCO_RESTAURACAO = 'jaguara_restauracao';

const FUSO = 'America/Sao_Paulo';

export const executarPrograma: Executar = (programa, argumentos, entrada) =>
  new Promise((resolver, rejeitar) => {
    const processo = spawn(programa, argumentos, {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const saida: Buffer[] = [];
    const erros: Buffer[] = [];
    processo.stdout.on('data', (p: Buffer) => saida.push(p));
    processo.stderr.on('data', (p: Buffer) => erros.push(p));
    processo.on('error', rejeitar);
    processo.on('close', (codigo) => {
      if (codigo === 0) resolver(Buffer.concat(saida));
      else
        rejeitar(
          new Error(
            `${programa} terminou com ${codigo}: ${Buffer.concat(erros).toString().slice(0, 500)}`,
          ),
        );
    });
    processo.stdin.end(entrada);
  });

/** Endereço do banco sem os parâmetros que só o Prisma entende (ex.: ?schema=public). */
export function enderecoDoBanco(url: string, banco?: string): string {
  const u = new URL(url);
  u.search = '';
  if (banco) u.pathname = `/${banco}`;
  return u.toString();
}

/** Um arquivo por dia do mês: o de hoje substitui o do mês passado (30 dias de cópias, RNF07). */
export function chaveDoBackup(agora: Date): string {
  const dia = agora.toLocaleDateString('pt-BR', {
    day: '2-digit',
    timeZone: FUSO,
  });
  return `backups/jaguara-dia-${dia}.dump.enc`;
}

export interface ResultadoBackup {
  chave: string;
  bytes: number;
  tabelasRestauradas: number;
}

/**
 * Backup diário do banco (RNF07, JAG-210): cópia completa com o pg_dump, cifrada com AES-256-GCM
 * (a mesma chave das colunas restritas) e guardada no armazenamento de arquivos. Logo depois, a
 * cópia é baixada de volta e restaurada num banco descartável para conferir que ela volta inteira
 * (teste de restauração diário). Tudo fica no log de auditoria, que a administração vê em Logs.
 */
@Injectable()
export class BackupService {
  private readonly log = new Logger(BackupService.name);
  private readonly chave: Buffer;
  private readonly url: string;

  constructor(
    config: ConfigService<Ambiente, true>,
    private readonly armazenamento: Armazenamento,
    private readonly auditoria: AuditoriaService,
    @Optional()
    @Inject(EXECUTAR)
    private readonly executar: Executar = executarPrograma,
    @Optional()
    @Inject(BUSCAR)
    private readonly http: typeof fetch = (e, o) => globalThis.fetch(e, o),
  ) {
    const chaveBase64: string = config.get('CHAVE_CRIPTOGRAFIA', {
      infer: true,
    });
    this.chave = Buffer.from(chaveBase64, 'base64');
    this.url = config.get('DATABASE_URL', { infer: true });
  }

  async fazer(agora = new Date()): Promise<ResultadoBackup> {
    const chave = chaveDoBackup(agora);
    try {
      const copia = await this.executar('pg_dump', [
        '--format=custom',
        '--no-owner',
        '--no-privileges',
        `--dbname=${enderecoDoBanco(this.url)}`,
      ]);
      const cifrada = this.cifrar(copia);
      const envio = await this.http(this.armazenamento.urlEnvio(chave, agora), {
        method: 'PUT',
        body: new Uint8Array(cifrada),
      });
      if (!envio.ok) throw new Error(`Armazenamento respondeu ${envio.status}`);
      const tabelas = await this.testarRestauracao(chave, agora);
      const resultado = {
        chave,
        bytes: cifrada.length,
        tabelasRestauradas: tabelas,
      };
      await this.auditoria.registrar({
        acao: 'BACKUP_FEITO',
        entidade: 'Banco',
        entidadeId: chave,
        nivel: 'INFO',
        detalhes: `Cópia de ${(cifrada.length / 1_048_576).toFixed(1)} MB guardada e restaurada num banco de teste com ${tabelas} tabelas.`,
      });
      this.log.log(
        `Backup ${chave}: ${cifrada.length} bytes, ${tabelas} tabelas restauradas`,
      );
      return resultado;
    } catch (erro) {
      this.log.error(`Backup ${chave} falhou: ${String(erro)}`);
      await this.auditoria.registrar({
        acao: 'BACKUP_FALHOU',
        entidade: 'Banco',
        entidadeId: chave,
        nivel: 'CRITICO',
        detalhes: String(erro).slice(0, 500),
      });
      throw erro;
    }
  }

  /** Baixa a cópia guardada, restaura num banco descartável e devolve quantas tabelas voltaram. */
  async testarRestauracao(chave: string, agora = new Date()): Promise<number> {
    const resposta = await this.http(
      this.armazenamento.urlLeitura(chave, agora),
    );
    if (!resposta.ok)
      throw new Error(`Cópia não encontrada (${resposta.status})`);
    const copia = this.decifrar(Buffer.from(await resposta.arrayBuffer()));
    const principal = enderecoDoBanco(this.url);
    const teste = enderecoDoBanco(this.url, BANCO_RESTAURACAO);
    const apagar = `DROP DATABASE IF EXISTS ${BANCO_RESTAURACAO}`;
    await this.executar('psql', [
      principal,
      '-v',
      'ON_ERROR_STOP=1',
      '-c',
      apagar,
      '-c',
      `CREATE DATABASE ${BANCO_RESTAURACAO}`,
    ]);
    try {
      await this.executar(
        'pg_restore',
        [
          '--no-owner',
          '--no-privileges',
          '--exit-on-error',
          `--dbname=${teste}`,
        ],
        copia,
      );
      const total = await this.executar('psql', [
        teste,
        '-tAc',
        "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name <> '_prisma_migrations'",
      ]);
      return Number(total.toString().trim());
    } finally {
      await this.executar('psql', [principal, '-c', apagar]).catch(
        () => undefined,
      );
    }
  }

  private cifrar(dados: Buffer): Buffer {
    const iv = randomBytes(12);
    const cifra = createCipheriv('aes-256-gcm', this.chave, iv);
    const conteudo = Buffer.concat([cifra.update(dados), cifra.final()]);
    return Buffer.concat([iv, cifra.getAuthTag(), conteudo]);
  }

  private decifrar(dados: Buffer): Buffer {
    const decifra = createDecipheriv(
      'aes-256-gcm',
      this.chave,
      dados.subarray(0, 12),
    );
    decifra.setAuthTag(dados.subarray(12, 28));
    return Buffer.concat([decifra.update(dados.subarray(28)), decifra.final()]);
  }
}
