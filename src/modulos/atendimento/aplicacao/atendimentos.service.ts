import { hojeBrasilia } from '../../notificacao/dominio/lembretes';
import { problemaNoPeso } from '../../rotina/dominio/peso';
import { movimentarEstoque } from './estoque';
import { Injectable } from '@nestjs/common';
import { AuditoriaService } from '../../../compartilhado/auditoria/auditoria.service';
import { garantirMesmaEmpresa } from '../../../compartilhado/auth/escopo-empresa';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import { Erros } from '../../../compartilhado/erros/erro-negocio';
import { AvaliacoesService } from './avaliacoes.service';
import { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import { PublicadorWebhook } from '../../../compartilhado/webhooks/publicador-webhook';
import {
  alteracoes,
  horarioDoAtendimentoValido,
  podeAtender,
  totalDosItens,
  valorDoItem,
} from '../dominio/atendimento';
import type { ItemCobrado } from '../dominio/atendimento';

export interface Atendimento {
  id: string;
  agendamentoId?: string;
  petId: string;
  status: 'EM_ANDAMENTO' | 'FINALIZADO';
  procedimentosRealizados: string;
  observacoesClinicas?: string;
  total: number;
  finalizadoEm?: string;
  itens: ItemCobrado[];
}

const COM_ITENS = { itemAtendimento: true } as const;

/** Registro de serviços e atendimento pela empresa (UC-23, DS-04). */
@Injectable()
export class AtendimentosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
    private readonly webhooks: PublicadorWebhook,
    private readonly avaliacoes?: AvaliacoesService,
  ) {}

  /**
   * CT-23-01: grava o atendimento já finalizado, com o serviço agendado pelo preço contratado
   * (RN27), e marca o agendamento como REALIZADO, tudo numa transação.
   */
  async registrar(
    usuario: UsuarioAutenticado,
    agendamentoId: string,
    dados: {
      atendidoEm?: string;
      procedimentosRealizados: string;
      observacoesClinicas?: string;
      pesoKg?: number;
      itens: {
        servicoId?: string;
        produtoId?: string;
        quantidade: number;
        observacao?: string;
      }[];
    },
  ): Promise<Atendimento> {
    const agendamento = await this.prisma.agendamento.findUnique({
      where: { id: agendamentoId },
      include: { servico: true, atendimento: { select: { id: true } } },
    });
    if (!agendamento) throw Erros.naoEncontrado('Agendamento não encontrado');
    garantirMesmaEmpresa(usuario, agendamento.servico.empresaId);
    if (agendamento.atendimento) {
      throw Erros.conflito(
        'ATENDIMENTO_JA_REGISTRADO',
        'Este agendamento já tem atendimento registrado.',
      );
    }
    if (agendamento.status !== 'AGENDADO') {
      throw Erros.conflito(
        'AGENDAMENTO_INATIVO',
        'Só agendamentos ativos recebem atendimento.',
      );
    }
    if (!podeAtender(agendamento.dataHoraInicio, new Date())) {
      throw Erros.conflito(
        'AGENDAMENTO_NAO_OCORREU',
        'O atendimento pode ser registrado a partir do dia agendado.',
      );
    }
    const atendidoEm = dados.atendidoEm ? new Date(dados.atendidoEm) : null;
    if (
      atendidoEm &&
      !horarioDoAtendimentoValido(
        atendidoEm,
        agendamento.dataHoraInicio,
        new Date(),
      )
    ) {
      throw Erros.dadosInvalidos(
        'atendidoEm',
        'O horário do atendimento não pode ser futuro nem antes do dia agendado.',
      );
    }

    const empresaId = agendamento.servico.empresaId;
    const diaDoAtendimento = hojeBrasilia(atendidoEm ?? new Date());
    if (dados.pesoKg !== undefined) {
      const problema = problemaNoPeso(
        dados.pesoKg,
        diaDoAtendimento,
        hojeBrasilia(),
      );
      if (problema) throw Erros.dadosInvalidos('pesoKg', problema.mensagem);
      if (!(await this.podeRegistrarNaSaude(agendamento.petId, empresaId))) {
        throw Erros.semPermissao(
          'Para o peso ir para o app do tutor, peça a ele para liberar a edição clínica para a clínica.',
        );
      }
    }
    const itens = await this.itensCobrados(dados.itens, empresaId, {
      servicoId: agendamento.servicoId,
      precoContratado: agendamento.precoContratado.toNumber(),
    });

    const agora = new Date();
    const criado = await this.prisma.$transaction(async (tx) => {
      const novo = await tx.atendimento.create({
        data: {
          agendamentoId,
          petId: agendamento.petId,
          registradoPorId: usuario.sub,
          profissionalId: agendamento.profissionalId,
          // Horário real do atendimento: o informado, o agendado (se já passou) ou agora.
          dataHoraInicio:
            atendidoEm ??
            (agendamento.dataHoraInicio <= agora
              ? agendamento.dataHoraInicio
              : agora),
          dataHoraFim: atendidoEm && atendidoEm > agora ? atendidoEm : agora,
          procedimentosRealizados: dados.procedimentosRealizados.trim(),
          observacoesClinicas: dados.observacoesClinicas?.trim() || null,
          status: 'FINALIZADO',
          finalizadoEm: agora,
          itemAtendimento: { create: itens },
        },
        include: COM_ITENS,
      });
      await tx.agendamento.update({
        where: { id: agendamentoId },
        data: { status: 'REALIZADO' },
      });
      // Produto com estoque controlado: sai do estoque na venda, com o registro no histórico.
      for (const i of itens.filter((x) => x.produtoId)) {
        await movimentarEstoque(tx, {
          produtoId: i.produtoId!,
          tipo: 'VENDA',
          quantidade: -i.quantidade,
          motivo: 'Vendido no atendimento',
          usuarioId: usuario.sub,
          atendimentoId: novo.id,
        });
      }
      return novo;
    });
    if (dados.pesoKg !== undefined)
      await this.pesoDaClinica(
        agendamento.petId,
        empresaId,
        diaDoAtendimento,
        dados.pesoKg,
      );
    const resposta = this.resposta(criado);
    await this.webhooks.publicar('atendimento.finalizado', {
      atendimentoId: criado.id,
      agendamentoId,
      empresaId: agendamento.servico.empresaId,
      total: resposta.total,
      finalizadoEm: resposta.finalizadoEm,
    });
    // Duas horas depois, os responsáveis recebem o pedido de avaliação.
    await this.avaliacoes?.pedirAvaliacao(agendamentoId);
    return resposta;
  }

  /** Como vacina e exame, o peso só vai para o app com a edição clínica (ou cliente sem conta). */
  private async podeRegistrarNaSaude(petId: string, empresaId: string) {
    const agora = new Date();
    const [edicao, semConta] = await Promise.all([
      this.prisma.compartilhamentoPet.count({
        where: {
          petId,
          empresaId,
          status: 'ATIVO',
          escopos: { has: 'EDICAO_CLINICA' },
          OR: [{ dataExpiracao: null }, { dataExpiracao: { gt: agora } }],
        },
      }),
      this.prisma.clientePet.count({
        where: { petId, cliente: { empresaId, ativo: true, tutorId: null } },
      }),
    ]);
    return edicao > 0 || semConta > 0;
  }

  /**
   * O peso pesado no atendimento entra na curva do tutor (um por dia; troca o do mesmo dia), com
   * a marca da clínica, e vira o peso do cadastro se for o mais recente.
   */
  private async pesoDaClinica(
    petId: string,
    empresaId: string,
    dia: string,
    pesoKg: number,
  ) {
    const data = new Date(`${dia}T00:00:00Z`);
    const valores = { pesoKg, empresaId, tutorId: null, observacao: null };
    await this.prisma.registroPeso.upsert({
      where: { petId_data: { petId, data } },
      create: { petId, data, ...valores },
      update: valores,
    });
    const ultimo = await this.prisma.registroPeso.findFirst({
      where: { petId },
      orderBy: { data: 'desc' },
      select: { pesoKg: true },
    });
    if (ultimo)
      await this.prisma.pet.update({
        where: { id: petId },
        data: { pesoKg: ultimo.pesoKg },
      });
  }

  /** Consulta pela empresa do agendamento. */
  async doAgendamento(
    usuario: UsuarioAutenticado,
    agendamentoId: string,
  ): Promise<Atendimento> {
    const atendimento = await this.prisma.atendimento.findUnique({
      where: { agendamentoId },
      include: {
        ...COM_ITENS,
        agendamento: { include: { servico: { select: { empresaId: true } } } },
      },
    });
    if (!atendimento?.agendamento)
      throw Erros.naoEncontrado('Atendimento não encontrado');
    garantirMesmaEmpresa(usuario, atendimento.agendamento.servico.empresaId);
    return this.resposta(atendimento);
  }

  /**
   * CT-23-02: atendimento finalizado só muda com justificativa, e a alteração vai para o log
   * de auditoria com o antes e o depois (RN28, DS-04).
   */
  async alterar(
    usuario: UsuarioAutenticado,
    atendimentoId: string,
    dados: {
      observacoesClinicas?: string;
      procedimentosRealizados?: string;
      justificativa: string;
    },
  ): Promise<Atendimento> {
    const atual = await this.prisma.atendimento.findUnique({
      where: { id: atendimentoId },
      include: {
        agendamento: { include: { servico: { select: { empresaId: true } } } },
      },
    });
    if (!atual?.agendamento)
      throw Erros.naoEncontrado('Atendimento não encontrado');
    garantirMesmaEmpresa(usuario, atual.agendamento.servico.empresaId);

    const mudancas = alteracoes(
      {
        observacoesClinicas: atual.observacoesClinicas,
        procedimentosRealizados: atual.procedimentosRealizados,
      },
      {
        observacoesClinicas: dados.observacoesClinicas?.trim(),
        procedimentosRealizados: dados.procedimentosRealizados?.trim(),
      },
    );
    if (mudancas.length === 0) {
      throw Erros.dadosInvalidos(
        'observacoesClinicas',
        'Altere as observações ou os procedimentos.',
      );
    }
    const alterado = await this.prisma.atendimento.update({
      where: { id: atendimentoId },
      data: Object.fromEntries(mudancas.map((m) => [m.campo, m.depois])),
      include: COM_ITENS,
    });
    await this.auditoria.registrar({
      acao: 'ATENDIMENTO_ALTERADO',
      entidade: 'Atendimento',
      entidadeId: atendimentoId,
      nivel: 'CRITICO',
      autorId: usuario.sub,
      detalhes: JSON.stringify({
        justificativa: dados.justificativa.trim(),
        alteracoes: mudancas,
      }),
    });
    return this.resposta(alterado);
  }

  /**
   * Itens da conta do atendimento: serviços (o agendado pelo preço contratado, RN27; os extras
   * pelo preço atual) e produtos vendidos na hora, todos da empresa. Produto com estoque
   * controlado não pode passar do que tem.
   */
  async itensCobrados(
    pedidos: {
      servicoId?: string;
      produtoId?: string;
      quantidade: number;
      observacao?: string;
    }[],
    empresaId: string,
    agendado: { servicoId: string; precoContratado: number },
  ): Promise<ItemCobrado[]> {
    const idsServico = [
      ...new Set(pedidos.flatMap((i) => (i.servicoId ? [i.servicoId] : []))),
    ];
    const idsProduto = [
      ...new Set(pedidos.flatMap((i) => (i.produtoId ? [i.produtoId] : []))),
    ];
    const [servicos, produtos] = await Promise.all([
      this.prisma.servico.findMany({ where: { id: { in: idsServico } } }),
      this.prisma.produto.findMany({ where: { id: { in: idsProduto } } }),
    ]);
    const servicoPorId = new Map(servicos.map((s) => [s.id, s]));
    const produtoPorId = new Map(produtos.map((p) => [p.id, p]));
    return pedidos.map((item, indice) => {
      if (!item.servicoId === !item.produtoId) {
        throw Erros.dadosInvalidos(
          `itens[${indice}]`,
          'Cada item é um serviço ou um produto.',
        );
      }
      if (item.produtoId) {
        const produto = produtoPorId.get(item.produtoId);
        if (!produto || produto.empresaId !== empresaId || produto.excluidoEm) {
          throw Erros.dadosInvalidos(
            `itens[${indice}].produtoId`,
            'Escolha um produto da sua empresa.',
          );
        }
        if (produto.estoque !== null && produto.estoque < item.quantidade) {
          throw Erros.conflito(
            'PRODUTO_SEM_ESTOQUE',
            `Só há ${produto.estoque} de ${produto.nome} no estoque.`,
          );
        }
        return {
          produtoId: produto.id,
          quantidade: item.quantidade,
          observacao: item.observacao,
          valorUnitario: produto.preco.toNumber(),
        };
      }
      const servico = servicoPorId.get(item.servicoId!);
      if (!servico || servico.empresaId !== empresaId) {
        throw Erros.dadosInvalidos(
          `itens[${indice}].servicoId`,
          'Escolha um serviço da sua empresa.',
        );
      }
      return {
        servicoId: servico.id,
        quantidade: item.quantidade,
        observacao: item.observacao,
        valorUnitario: valorDoItem(item, agendado, servico.preco.toNumber()),
      };
    });
  }

  private resposta(a: {
    id: string;
    agendamentoId: string | null;
    petId: string;
    status: 'EM_ANDAMENTO' | 'FINALIZADO';
    procedimentosRealizados: string;
    observacoesClinicas: string | null;
    finalizadoEm: Date | null;
    itemAtendimento: {
      servicoId: string | null;
      produtoId: string | null;
      quantidade: number;
      valorUnitario: { toNumber(): number };
      observacao: string | null;
    }[];
  }): Atendimento {
    const itens = a.itemAtendimento.map((i) => ({
      servicoId: i.servicoId ?? undefined,
      produtoId: i.produtoId ?? undefined,
      quantidade: i.quantidade,
      valorUnitario: i.valorUnitario.toNumber(),
      observacao: i.observacao ?? undefined,
    }));
    return {
      id: a.id,
      agendamentoId: a.agendamentoId ?? undefined,
      petId: a.petId,
      status: a.status,
      procedimentosRealizados: a.procedimentosRealizados,
      observacoesClinicas: a.observacoesClinicas ?? undefined,
      total: totalDosItens(itens),
      finalizadoEm: a.finalizadoEm?.toISOString(),
      itens,
    };
  }
}
