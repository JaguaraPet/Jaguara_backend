import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Ambiente } from '../../../compartilhado/config/ambiente';
import { Erros } from '../../../compartilhado/erros/erro-negocio';
import { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import { inicioDoDiaBrasilia } from '../../atendimento/dominio/disponibilidade';
import {
  ContextoPet,
  excedeuLimite,
  idadeAproximada,
  prepararHistorico,
  PROVEDOR_ASSISTENTE,
  RESPOSTA_INDISPONIVEL,
} from '../dominio/assistente';
import type { ProvedorAssistente } from '../dominio/assistente';
import { assinaturaVigente } from '../dominio/conversa';
import { AssistenteIndisponivel } from '../infra/assistente-anthropic';

/** Assistente virtual do UC-43: elegibilidade, limite diário e respostas do provedor de IA. */
@Injectable()
export class AssistenteService {
  private readonly log = new Logger(AssistenteService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Ambiente, true>,
    @Inject(PROVEDOR_ASSISTENTE) private readonly provedor: ProvedorAssistente,
  ) {}

  /** RN25: só com a assinatura PANTERA ativa e dentro do prazo. */
  async temPantera(tutorId: string): Promise<boolean> {
    const assinaturas = await this.prisma.assinatura.findMany({
      where: {
        tutorId,
        plano: 'PANTERA',
        status: { in: ['ATIVA', 'CANCELADA'] },
      },
    });
    const hoje = new Date();
    return assinaturas.some((a) => assinaturaVigente(a, hoje));
  }

  /** Confere a assinatura de novo e o limite de mensagens do dia (ARQ-03, seção 3.5). */
  async garantirEnvio(tutorId: string): Promise<void> {
    if (!(await this.temPantera(tutorId))) throw Erros.assinaturaNecessaria();
    const hoje = new Date().toLocaleDateString('sv-SE', {
      timeZone: 'America/Sao_Paulo',
    });
    const enviadas = await this.prisma.mensagem.count({
      where: {
        remetenteId: tutorId,
        dataHoraEnvio: { gte: inicioDoDiaBrasilia(hoje) },
        conversa: { tipo: 'ASSISTENTE_VIRTUAL' },
      },
    });
    const limite = this.config.get('IA_LIMITE_DIARIO', { infer: true });
    if (excedeuLimite(enviadas, limite)) throw Erros.limiteAssistente(limite);
  }

  /** Gera a resposta à última mensagem do tutor; falha vira aviso na conversa. */
  async responder(conversa: {
    id: string;
    petId: string | null;
    tutorId?: string;
  }): Promise<string> {
    const [mensagens, pet, todos] = await Promise.all([
      this.prisma.mensagem.findMany({
        where: { conversaId: conversa.id },
        orderBy: { dataHoraEnvio: 'desc' },
        take: 30,
      }),
      this.contextoPet(conversa.petId),
      conversa.petId || !conversa.tutorId
        ? Promise.resolve([])
        : // Sem o contexto dos pets a Pantera ainda responde, só que de forma geral.
          this.contextoDeTodos(conversa.tutorId).catch(() => []),
    ]);
    const historico = prepararHistorico(
      mensagens.reverse().map((m) => ({
        papel: m.remetenteId ? ('tutor' as const) : ('assistente' as const),
        texto: m.conteudo,
      })),
    );
    if (historico.length === 0) return RESPOSTA_INDISPONIVEL;
    try {
      return await this.provedor.responder({ historico, pet, todos });
    } catch (erro) {
      if (!(erro instanceof AssistenteIndisponivel)) {
        this.log.error(`Falha no assistente: ${String(erro)}`);
      }
      return RESPOSTA_INDISPONIVEL;
    }
  }

  /** Conversa sobre todos os pets: o contexto de cada pet ativo do tutor (até 6). */
  private async contextoDeTodos(tutorId: string): Promise<ContextoPet[]> {
    const pets = await this.prisma.pet.findMany({
      where: {
        status: 'ATIVO',
        responsavelPet: { some: { tutorId, ativo: true } },
      },
      orderBy: { nome: 'asc' },
      take: 6,
      select: { id: true },
    });
    const contextos = await Promise.all(
      pets.map((p) => this.contextoPet(p.id)),
    );
    return contextos.filter((c): c is ContextoPet => c !== null);
  }

  /**
   * Contexto do pet para o provedor (ARQ-02): dados do animal e da rotina de cuidados, sem
   * dado pessoal do tutor (nome, CPF, contato ou endereço nunca saem).
   */
  private async contextoPet(petId: string | null): Promise<ContextoPet | null> {
    if (!petId) return null;
    const agora = new Date();
    const pet = await this.prisma.pet.findUnique({
      where: { id: petId },
      include: {
        raca: { include: { especie: true } },
        alergiaRestricao: { select: { descricao: true, gravidade: true } },
        rotina: {
          where: { ativa: true },
          select: { titulo: true, frequencia: true },
        },
        agendamento: {
          where: { status: 'AGENDADO', dataHoraInicio: { gte: agora } },
          orderBy: { dataHoraInicio: 'asc' },
          take: 3,
          select: {
            dataHoraInicio: true,
            servico: {
              select: {
                nome: true,
                empresa: { select: { nomeFantasia: true } },
              },
            },
          },
        },
      },
    });
    if (!pet) return null;
    const [vacinas, tratamentos] = await Promise.all([
      this.prisma.vacinacao.findMany({
        where: { registroClinico: { petId } },
        orderBy: { dataAplicacao: 'desc' },
        take: 20,
      }),
      this.prisma.tratamentoMedicamentoso.findMany({
        where: { registroClinico: { petId }, status: 'ATIVO' },
        take: 10,
      }),
    ]);
    const dia = (d: Date) =>
      d.toISOString().slice(0, 10).split('-').reverse().join('/');
    const ultimas = new Map<string, (typeof vacinas)[number]>();
    for (const v of vacinas)
      if (!ultimas.has(v.nomeVacina)) ultimas.set(v.nomeVacina, v);
    return {
      nome: pet.nome,
      especie: pet.raca.especie.nome,
      raca: pet.racaDescricao ?? pet.raca.nome,
      idade: idadeAproximada(pet.dataNascimento, agora),
      alergias: pet.alergiaRestricao.map(
        (a) => `${a.descricao} (gravidade ${a.gravidade.toLowerCase()})`,
      ),
      sexo: pet.sexo === 'FEMEA' ? 'fêmea' : 'macho',
      castrado: pet.castrado,
      pesoKg: pet.pesoKg?.toNumber(),
      vacinas: [...ultimas.values()].map((v) => ({
        nome: v.nomeVacina,
        aplicadaEm: dia(v.dataAplicacao),
        proximaDose: v.dataProximaDose ? dia(v.dataProximaDose) : undefined,
      })),
      medicamentos: tratamentos.map((t) => ({
        nome: t.medicamento,
        dosagem: t.dosagem,
        intervaloHoras: t.intervaloHoras,
      })),
      rotinas: pet.rotina.map(
        (r) => `${r.titulo} (${r.frequencia.toLowerCase().replace('_', ' ')})`,
      ),
      agendamentos: pet.agendamento.map((a) => ({
        servico: a.servico.nome,
        quando: dia(a.dataHoraInicio),
        empresa: a.servico.empresa.nomeFantasia,
      })),
    };
  }
}
