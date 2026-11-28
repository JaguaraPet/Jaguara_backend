/**
 * Cria a primeira conta de administração (ou gera um link novo para ela).
 * Uso, no contêiner da API: node dist/criar-admin <e-mail> "<nome>"
 * Imprime o link de uso único (2 horas) para a pessoa definir a própria senha.
 */
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client';
import { criarAdministrador } from './modulos/administracao/aplicacao/criar-administrador';

async function principal(): Promise<void> {
  const [email, nome = 'Administração Jaguara'] = process.argv.slice(2);
  const urlWeb = process.env.URL_WEB;
  if (!email || !urlWeb) {
    console.error(
      'Uso: node dist/criar-admin <e-mail> "<nome>" (com URL_WEB e DATABASE_URL no ambiente)',
    );
    process.exit(1);
  }
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
  });
  try {
    const { link, nova } = await criarAdministrador(prisma, {
      email,
      nome,
      urlWeb,
    });
    console.log(
      nova
        ? `Conta de administração criada para ${email}.`
        : `A conta ${email} já existia: link novo gerado.`,
    );
    console.log('Abra o link em até 2 horas para definir a senha:');
    console.log(link);
  } finally {
    await prisma.$disconnect();
  }
}

principal().catch((erro: unknown) => {
  console.error(erro instanceof Error ? erro.message : erro);
  process.exit(1);
});
