/* eslint-disable @typescript-eslint/no-unsafe-assignment -- expect.objectContaining e expect.any devolvem any */
import type { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import type { AutenticacaoService } from '../../acesso/aplicacao/autenticacao.service';
import { criarClinicaDemonstracao } from './clinica-demonstracao';
import { DemonstracaoService } from './demonstracao.service';
import type { FotosDemonstracao } from './fotos-demonstracao';

jest.mock('./clinica-demonstracao', () => ({
  criarClinicaDemonstracao: jest.fn(),
}));
const criarEmpresa = jest.mocked(criarClinicaDemonstracao);

function montar(habilitada = true) {
  let n = 0;
  criarEmpresa.mockReset();
  criarEmpresa.mockImplementation(() =>
    Promise.resolve({
      empresaId: `e${++n}`,
      tutorId: 't1',
      petsDaTutora: { Messi: 'p1' },
    }),
  );
  const tx = { demonstracao: { create: jest.fn() } };
  const prisma = {
    $transaction: jest.fn((f: (t: typeof tx) => unknown) => f(tx)),
    demonstracao: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const ambiente: Record<string, unknown> = {
    CHAVE_CRIPTOGRAFIA: Buffer.alloc(32, 7).toString('base64'),
    DEMONSTRACAO_HABILITADA: habilitada,
    DEMONSTRACAO_HORAS: 48,
    URL_TUTOR_WEB: 'https://tutor',
  };
  const config = { get: jest.fn((chave: string) => ambiente[chave]) };
  const autenticacao = {
    abrirSessao: jest.fn().mockResolvedValue({ accessToken: 'a' }),
  };
  const fotos = { garantir: jest.fn().mockResolvedValue(false) };
  const servico = new DemonstracaoService(
    prisma as unknown as PrismaService,
    autenticacao as unknown as AutenticacaoService,
    config as never,
    fotos as unknown as FotosDemonstracao,
  );
  return { servico, tx, autenticacao };
}

describe('DemonstracaoService (empresa de demonstração)', () => {
  it('deve criar só a empresa escolhida e entrar nela', async () => {
    const { servico, tx, autenticacao } = montar();
    const r = await servico.criar('1.1.1.1', 'PET_SHOP');
    expect(criarEmpresa).toHaveBeenCalledTimes(1);
    expect(criarEmpresa.mock.calls[0][1]).toMatchObject({
      tipo: 'PET_SHOP',
      comHotelDaTutora: false,
    });
    expect(tx.demonstracao.create).toHaveBeenCalledTimes(1);
    expect(autenticacao.abrirSessao).toHaveBeenCalledWith('e1', 'Demonstração');
    expect(r).toMatchObject({
      urlTutor: 'https://tutor',
      formularioOpiniao: null,
    });
  });

  it('deve pôr a tutora como cliente de uma empresa de cada tipo na demonstração do tutor', async () => {
    const { servico, tx, autenticacao } = montar();
    await servico.criar(undefined, 'CLINICA_VETERINARIA', true);
    expect(criarEmpresa.mock.calls.map((c) => c[1].tipo)).toEqual([
      'CLINICA_VETERINARIA',
      'PET_SHOP',
      'HOTEL_PET',
      'CRECHE',
      'CASA_DE_CUIDADO',
    ]);
    for (const [, op] of criarEmpresa.mock.calls.slice(1)) {
      expect(op).toMatchObject({
        tutora: { tutorId: 't1', pets: { Messi: 'p1' } },
        comHotelDaTutora: true,
      });
    }
    // Cada empresa tem o seu registro (expira junto), todos da mesma tutora.
    expect(tx.demonstracao.create).toHaveBeenCalledTimes(5);
    expect(tx.demonstracao.create).toHaveBeenLastCalledWith({
      data: expect.objectContaining({ empresaId: 'e5', tutorId: 't1' }),
    });
    expect(autenticacao.abrirSessao).toHaveBeenCalledWith('e1', 'Demonstração');
  });

  it('deve responder 404 onde a demonstração não está habilitada', async () => {
    const { servico } = montar(false);
    await expect(servico.criar()).rejects.toMatchObject({ status: 404 });
  });
});
