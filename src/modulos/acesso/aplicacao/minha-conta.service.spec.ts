import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import { ErroNegocio } from '../../../compartilhado/erros/erro-negocio';
import type { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import type { Armazenamento } from '../../../compartilhado/arquivos/armazenamento';
import { MinhaContaService } from './minha-conta.service';

describe('MinhaContaService (dados da própria conta)', () => {
  const funcionario = {
    sub: 'f1',
    tipo: 'FUNCIONARIO',
    perfil: 'Veterinário',
    empresaId: 'e1',
    permissoes: [],
  } as unknown as UsuarioAutenticado;
  const tutor = {
    ...funcionario,
    sub: 't1',
    tipo: 'TUTOR',
    perfil: 'Tutor',
    empresaId: null,
  } as UsuarioAutenticado;

  const montar = () => {
    const tx = {
      usuario: { update: jest.fn() },
      tutor: { update: jest.fn() },
      funcionarioEnterprise: { update: jest.fn() },
    };
    const prisma = {
      usuario: {
        findUnique: jest.fn().mockResolvedValue({
          email: 'paulo@clinica.com',
          telefone: '11988884400',
          tutor: null,
          funcionarioEnterprise: {
            nome: 'Paulo Lima',
            cargo: 'Veterinário',
            empresa: { nomeFantasia: 'Vida Animal' },
          },
          empresaEnterprise: null,
        }),
      },
      $transaction: jest.fn((fn: (t: typeof tx) => Promise<void>) => fn(tx)),
    };
    return {
      servico: new MinhaContaService(prisma as unknown as PrismaService),
      tx,
    };
  };

  it('deve dizer quem está logado, com o nome, o cargo e a empresa', async () => {
    const { servico } = montar();
    await expect(servico.ler(funcionario)).resolves.toEqual(
      expect.objectContaining({
        nome: 'Paulo Lima',
        email: 'paulo@clinica.com',
        perfil: 'Veterinário',
        cargo: 'Veterinário',
        empresaNome: 'Vida Animal',
      }),
    );
  });

  it('deve mudar o nome do tutor e guardar o telefone só com números', async () => {
    const { servico, tx } = montar();
    await servico.atualizar(tutor, {
      nome: '  Ana Ribeiro ',
      telefone: '(11) 98888-4400',
    });
    expect(tx.tutor.update).toHaveBeenCalledWith({
      where: { id: 't1' },
      data: { nome: 'Ana Ribeiro' },
    });
    expect(tx.usuario.update).toHaveBeenCalledWith({
      where: { id: 't1' },
      data: { telefone: '11988884400' },
    });
    expect(tx.funcionarioEnterprise.update).not.toHaveBeenCalled();
  });

  it('deve recusar nome curto e telefone sem DDD', async () => {
    const { servico } = montar();
    await expect(
      servico.atualizar(tutor, { nome: 'A' }),
    ).rejects.toBeInstanceOf(ErroNegocio);
    await expect(
      servico.atualizar(tutor, { telefone: '98888' }),
    ).rejects.toBeInstanceOf(ErroNegocio);
  });

  it('deve guardar a foto de perfil com chave nova, mostrar a URL e tirar a foto', async () => {
    const update = jest.fn().mockResolvedValue({});
    const findUnique = jest.fn().mockResolvedValue({
      email: 'ana@exemplo.com',
      telefone: null,
      fotoUrl: 'contas/t1/foto-a.jpg',
      tutor: { nome: 'Ana Ribeiro' },
      funcionarioEnterprise: null,
      empresaEnterprise: null,
    });
    const armazenamento = {
      urlEnvio: jest.fn((chave: string) => `https://s3/envio/${chave}`),
      urlLeitura: jest.fn((chave: string) => `https://s3/leitura/${chave}`),
    };
    const servico = new MinhaContaService(
      { usuario: { update, findUnique } } as unknown as PrismaService,
      armazenamento as unknown as Armazenamento,
    );
    const { urlEnvio } = await servico.prepararFoto(tutor, {
      nomeArquivo: 'eu.JPG',
      tamanhoBytes: 2048,
    });
    const chave = (update.mock.calls[0] as [{ data: { fotoUrl: string } }])[0]
      .data.fotoUrl;
    expect(chave).toMatch(/^contas\/t1\/foto-[0-9a-f-]+\.jpg$/);
    expect(urlEnvio).toBe(`https://s3/envio/${chave}`);
    await expect(servico.ler(tutor)).resolves.toMatchObject({
      nome: 'Ana Ribeiro',
      fotoUrl: 'https://s3/leitura/contas/t1/foto-a.jpg',
    });
    await expect(
      servico.prepararFoto(tutor, { nomeArquivo: 'eu.gif', tamanhoBytes: 10 }),
    ).rejects.toBeInstanceOf(ErroNegocio);
    await servico.removerFoto(tutor);
    expect(update).toHaveBeenLastCalledWith({
      where: { id: 't1' },
      data: { fotoUrl: null },
    });
  });
});
