import type { Armazenamento } from '../../../compartilhado/arquivos/armazenamento';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import { ErroNegocio } from '../../../compartilhado/erros/erro-negocio';
import type { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import type { PoliticaAcessoPet } from '../../pet/aplicacao/politica-acesso-pet';
import { problemaNoSintoma, tituloDoSintoma } from '../dominio/sintoma';
import { SintomasService } from './sintomas.service';

describe('SintomasService (diário de sintomas)', () => {
  const tutor = { sub: 't1', tipo: 'TUTOR' } as UsuarioAutenticado;
  const agora = new Date('2026-11-26T15:00:00Z');
  const salvo = {
    id: 's1',
    dataHora: new Date('2026-11-26T12:00:00Z'),
    tipo: 'VOMITO' as const,
    intensidade: 'FORTE' as const,
    descricao: null,
    fotoChave: 'pets/p1/sintomas/x.jpg',
    tutor: { nome: 'Marina Costa' },
  };

  const montar = (nivel = 'RESPONSAVEL') => {
    const prisma = {
      registroSintoma: {
        create: jest.fn().mockResolvedValue(salvo),
        findMany: jest.fn().mockResolvedValue([salvo]),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    const armazenamento = {
      urlEnvio: jest.fn().mockReturnValue('https://s3/envio'),
      urlLeitura: jest.fn().mockReturnValue('https://s3/ler'),
    };
    const servico = new SintomasService(
      prisma as unknown as PrismaService,
      {
        nivel: jest.fn().mockResolvedValue(nivel),
      } as unknown as PoliticaAcessoPet,
      armazenamento as unknown as Armazenamento,
    );
    return { prisma, servico };
  };

  const codigo = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (e) {
      return (e as ErroNegocio).codigo;
    }
    return 'SEM_ERRO';
  };

  it('deve anotar o sintoma com a foto e devolver a URL de envio', async () => {
    const { prisma, servico } = montar();
    const r = await servico.registrar(
      tutor,
      'p1',
      {
        tipo: 'VOMITO',
        intensidade: 'FORTE',
        dataHora: '2026-11-26T12:00:00Z',
        foto: { nomeArquivo: 'vomito.JPG', tamanhoBytes: 2000 },
      },
      agora,
    );
    expect(r).toMatchObject({
      tipo: 'VOMITO',
      fotoUrl: 'https://s3/ler',
      quem: 'Marina',
      urlEnvio: 'https://s3/envio',
    });
    const [{ data }] = prisma.registroSintoma.create.mock.calls[0] as [
      { data: { fotoChave: string; tutorId: string } },
    ];
    expect(data.fotoChave).toMatch(/^pets\/p1\/sintomas\/.+\.jpg$/);
    expect(data.tutorId).toBe('t1');
  });

  it('deve recusar foto ruim, sintoma no futuro, Outro sem descrição e quem não é responsável', async () => {
    const { servico } = montar();
    expect(
      await codigo(
        servico.registrar(
          tutor,
          'p1',
          {
            tipo: 'COCEIRA',
            intensidade: 'LEVE',
            foto: { nomeArquivo: 'a.gif', tamanhoBytes: 10 },
          },
          agora,
        ),
      ),
    ).toBe('DADOS_INVALIDOS');
    expect(
      await codigo(
        servico.registrar(
          tutor,
          'p1',
          {
            tipo: 'TOSSE',
            intensidade: 'LEVE',
            dataHora: '2026-11-27T12:00:00Z',
          },
          agora,
        ),
      ),
    ).toBe('DADOS_INVALIDOS');
    expect(
      problemaNoSintoma({ tipo: 'OUTRO', dataHora: agora }, agora)?.campo,
    ).toBe('descricao');
    expect(await codigo(montar('EMPRESA').servico.listar(tutor, 'p1'))).toBe(
      'NAO_ENCONTRADO',
    );
  });

  it('deve excluir só o sintoma do próprio pet', async () => {
    const { prisma, servico } = montar();
    await servico.excluir(tutor, 'p1', 's1');
    expect(prisma.registroSintoma.deleteMany).toHaveBeenCalledWith({
      where: { id: 's1', petId: 'p1' },
    });
    prisma.registroSintoma.deleteMany.mockResolvedValueOnce({ count: 0 });
    expect(await codigo(servico.excluir(tutor, 'p1', 's9'))).toBe(
      'NAO_ENCONTRADO',
    );
  });

  it('deve dar um título curto com a intensidade', () => {
    expect(tituloDoSintoma({ tipo: 'VOMITO', intensidade: 'FORTE' })).toBe(
      'Vômito (forte)',
    );
    expect(
      tituloDoSintoma({
        tipo: 'OUTRO',
        intensidade: 'LEVE',
        descricao: 'Olho vermelho',
      }),
    ).toBe('Olho vermelho (leve)');
  });
});
