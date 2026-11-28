import type { Armazenamento } from '../../../compartilhado/arquivos/armazenamento';
import type { AuditoriaService } from '../../../compartilhado/auditoria/auditoria.service';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import type { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import { ContasService } from './contas.service';

const decimal = (v: number) => ({ toNumber: () => v });

const recepcao: UsuarioAutenticado = {
  sub: 'f1',
  sid: 's',
  tipo: 'FUNCIONARIO',
  perfil: 'Atendente',
  empresaId: 'e1',
  permissoes: ['pagamento:registrar', 'financeiro:ler'],
};

function montar(agendamento: object | null = {}) {
  const prisma = {
    agendamento: {
      findUnique: jest.fn().mockResolvedValue(
        agendamento && {
          status: 'REALIZADO',
          petId: 'p1',
          servico: { empresaId: 'e1' },
          ...agendamento,
        },
      ),
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'ag1',
          precoContratado: decimal(180),
          // Atendimento com um adicional (produto de 50): a conta passa a 230.
          atendimento: {
            itemAtendimento: [
              { quantidade: 1, valorUnitario: decimal(180) },
              { quantidade: 1, valorUnitario: decimal(50) },
            ],
          },
          pagamento: [{ valor: decimal(180) }],
        },
      ]),
    },
    responsavelPet: {
      findFirst: jest.fn().mockResolvedValue({ tutorId: 't1' }),
    },
    pagamento: { create: jest.fn().mockResolvedValue({}) },
  };
  const auditoria = { registrar: jest.fn().mockResolvedValue(undefined) };
  const armazenamento = {
    urlEnvio: jest.fn().mockReturnValue('https://s3/envio'),
  };
  const servico = new ContasService(
    prisma as unknown as PrismaService,
    auditoria as unknown as AuditoriaService,
    armazenamento as unknown as Armazenamento,
  );
  return { prisma, auditoria, servico };
}

describe('ContasService (recebimento no local e adicionais)', () => {
  it('deve somar os adicionais do atendimento e cobrar só o que falta', async () => {
    const { servico } = montar();
    const resumo = await servico.saldo({ agendamentoId: 'ag1' });
    expect(resumo).toEqual({
      total: 230,
      pago: 180,
      saldo: 50,
      situacao: 'PARCIAL',
    });
  });

  it('deve registrar o recebimento no local com o comprovante e mandar para a auditoria', async () => {
    const { servico, prisma, auditoria } = montar();
    const r = await servico.registrarNoLocal(recepcao, {
      agendamentoId: 'ag1',
      valor: 50,
      metodo: 'DINHEIRO',
      comprovante: 'image/jpeg',
    });
    expect(r.urlEnvioComprovante).toBe('https://s3/envio');
    const gravado = (
      prisma.pagamento.create.mock.calls[0] as [
        { data: Record<string, unknown> },
      ]
    )[0].data;
    expect(gravado).toEqual(
      expect.objectContaining({
        valor: 50,
        metodo: 'DINHEIRO',
        status: 'ACEITO',
        noLocal: true,
        registradoPorId: 'f1',
        pagadorId: 't1',
        recebedorId: 'e1',
        agendamentoId: 'ag1',
      }),
    );
    expect(String(gravado.comprovanteUrl)).toMatch(
      /^empresas\/e1\/comprovantes\/.+\.jpg$/,
    );
    expect(auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({ acao: 'PAGAMENTO_NO_LOCAL', autorId: 'f1' }),
    );
  });

  it('deve recusar sem prova, acima do que falta, de outra empresa ou cancelado', async () => {
    const codigo = (p: Promise<unknown>) =>
      p.then(
        () => 'ok',
        (e: { codigo?: string; campo?: string }) => e.codigo ?? 'erro',
      );
    expect(
      await codigo(
        montar().servico.registrarNoLocal(recepcao, {
          agendamentoId: 'ag1',
          valor: 50,
          metodo: 'PIX',
        }),
      ),
    ).not.toBe('ok');
    expect(
      await codigo(
        montar().servico.registrarNoLocal(recepcao, {
          agendamentoId: 'ag1',
          valor: 60,
          metodo: 'PIX',
          justificativa: 'Pagou no Pix da recepção.',
        }),
      ),
    ).not.toBe('ok');
    expect(
      await codigo(
        montar({ servico: { empresaId: 'e9' } }).servico.registrarNoLocal(
          recepcao,
          {
            agendamentoId: 'ag1',
            valor: 50,
            metodo: 'PIX',
            justificativa: 'Pagou no Pix da recepção.',
          },
        ),
      ),
    ).not.toBe('ok');
    expect(
      await codigo(
        montar({ status: 'CANCELADO' }).servico.registrarNoLocal(recepcao, {
          agendamentoId: 'ag1',
          valor: 50,
          metodo: 'PIX',
          justificativa: 'Pagou no Pix da recepção.',
        }),
      ),
    ).toBe('COBRANCA_CANCELADA');
  });
});
