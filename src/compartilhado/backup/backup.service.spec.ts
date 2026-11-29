import type { Armazenamento } from '../arquivos/armazenamento';
import type { AuditoriaService } from '../auditoria/auditoria.service';
import {
  BANCO_RESTAURACAO,
  BackupService,
  chaveDoBackup,
  enderecoDoBanco,
} from './backup.service';
import type { Executar } from './backup.service';

const CHAVE = Buffer.alloc(32, 9).toString('base64');
const URL_BANCO =
  'postgresql://jaguara:segredo@postgres:5432/jaguara?schema=public';

function montar(opcoes: { falharRestauracao?: boolean } = {}) {
  const guardados = new Map<string, Buffer>();
  const chamadas: {
    programa: string;
    argumentos: string[];
    entrada?: Buffer;
  }[] = [];
  const executar: Executar = (programa, argumentos, entrada) => {
    chamadas.push({ programa, argumentos, entrada });
    if (programa === 'pg_dump')
      return Promise.resolve(Buffer.from('COPIA DO BANCO'));
    if (programa === 'pg_restore' && opcoes.falharRestauracao)
      return Promise.reject(new Error('pg_restore terminou com 1'));
    if (programa === 'psql' && argumentos.includes('-tAc'))
      return Promise.resolve(Buffer.from('89\n'));
    return Promise.resolve(Buffer.alloc(0));
  };
  const http = jest.fn((url: string, init?: RequestInit) => {
    const chave = new URL(url).pathname;
    if (init?.method === 'PUT') {
      guardados.set(chave, Buffer.from(init.body as Uint8Array));
      return Promise.resolve(new Response(null, { status: 200 }));
    }
    const dados = guardados.get(chave);
    return Promise.resolve(
      dados
        ? new Response(new Uint8Array(dados))
        : new Response(null, { status: 404 }),
    );
  }) as unknown as typeof fetch;
  const armazenamento = {
    urlEnvio: (chave: string) => `https://s3.local/bucket/${chave}`,
    urlLeitura: (chave: string) => `https://s3.local/bucket/${chave}`,
  } as unknown as Armazenamento;
  const auditoria = { registrar: jest.fn().mockResolvedValue(undefined) };
  const config = {
    get: (k: string) => (k === 'CHAVE_CRIPTOGRAFIA' ? CHAVE : URL_BANCO),
  };
  const servico = new BackupService(
    config as never,
    armazenamento,
    auditoria as unknown as AuditoriaService,
    executar,
    http,
  );
  return { servico, guardados, chamadas, auditoria };
}

describe('Backup diário do banco (RNF07, JAG-210)', () => {
  const agora = new Date('2026-11-29T06:30:00Z');

  it('um arquivo por dia do mês (30 dias de cópias) e o endereço sem os parâmetros do Prisma', () => {
    expect(chaveDoBackup(agora)).toBe('backups/jaguara-dia-29.dump.enc');
    expect(enderecoDoBanco(URL_BANCO)).toBe(
      'postgresql://jaguara:segredo@postgres:5432/jaguara',
    );
    expect(enderecoDoBanco(URL_BANCO, BANCO_RESTAURACAO)).toBe(
      'postgresql://jaguara:segredo@postgres:5432/jaguara_restauracao',
    );
  });

  it('guarda a cópia cifrada, restaura num banco descartável e registra na auditoria', async () => {
    const { servico, guardados, chamadas, auditoria } = montar();
    const resultado = await servico.fazer(agora);
    expect(resultado).toMatchObject({
      chave: 'backups/jaguara-dia-29.dump.enc',
      tabelasRestauradas: 89,
    });

    // A cópia vai cifrada: o conteúdo do banco não aparece no arquivo guardado.
    const guardado = guardados.get('/bucket/backups/jaguara-dia-29.dump.enc')!;
    expect(guardado.toString()).not.toContain('COPIA DO BANCO');

    expect(chamadas[0]).toMatchObject({
      programa: 'pg_dump',
      argumentos: [
        '--format=custom',
        '--no-owner',
        '--no-privileges',
        '--dbname=postgresql://jaguara:segredo@postgres:5432/jaguara',
      ],
    });
    // A restauração recebe a cópia já decifrada, no banco de teste, e o banco é apagado no fim.
    const restauracao = chamadas.find((c) => c.programa === 'pg_restore')!;
    expect(restauracao.entrada?.toString()).toBe('COPIA DO BANCO');
    expect(restauracao.argumentos).toContain(
      `--dbname=postgresql://jaguara:segredo@postgres:5432/${BANCO_RESTAURACAO}`,
    );
    expect(chamadas.at(-1)?.argumentos).toContain(
      `DROP DATABASE IF EXISTS ${BANCO_RESTAURACAO}`,
    );

    expect(auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({
        acao: 'BACKUP_FEITO',
        nivel: 'INFO',
        entidadeId: 'backups/jaguara-dia-29.dump.enc',
      }),
    );
  });

  it('restauração que falha vira alerta crítico na auditoria e o banco de teste é apagado', async () => {
    const { servico, chamadas, auditoria } = montar({
      falharRestauracao: true,
    });
    await expect(servico.fazer(agora)).rejects.toThrow('pg_restore');
    expect(chamadas.at(-1)?.argumentos).toContain(
      `DROP DATABASE IF EXISTS ${BANCO_RESTAURACAO}`,
    );
    expect(auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({ acao: 'BACKUP_FALHOU', nivel: 'CRITICO' }),
    );
  });
});
