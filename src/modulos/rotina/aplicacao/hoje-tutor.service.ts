import { resumoDaConta } from '../../financeiro/dominio/conta';
import { Injectable } from '@nestjs/common';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import { Erros } from '../../../compartilhado/erros/erro-negocio';
import { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import {
  hojeBrasilia,
  instanteBrasilia,
  somarDias,
} from '../../notificacao/dominio/lembretes';
import { PoliticaAcessoPet } from '../../pet/aplicacao/politica-acesso-pet';
import { ocorreEm } from '../dominio/rotina';
import { celebracoesDoDia } from '../dominio/celebracoes';
import { sugestoesDeServico } from '../dominio/sugestoes';
import { Armazenamento } from '../../../compartilhado/arquivos/armazenamento';

export interface ItemDoDia {
  tipo: 'REMEDIO' | 'ROTINA';
  /** Tratamento ou rotina */
  id: string;
  titulo: string;
  detalhe: string | null;
  /** HH:MM em Brasília; null para rotinas sem hora (ex.: banho) */
  horario: string | null;
  /** Instante previsto da dose (REMEDIO), para registrar */
  previstaPara: string | null;
  feito: boolean;
  feitoPor: string | null;
  feitoEm: string | null;
  /** Identifica a tarefa no dia, para escolher quem da família faz. */
  chave: string;
  /** Quem foi escolhido para fazer; sem ninguém, é de quem cuida do dia. */
  responsavel: Pessoa | null;
  /** PESAR: a rotina de pesagem abre o registro de peso, que marca a rotina como feita. */
  acao?: 'PESAR';
}

/** Uma pessoa da família, com o primeiro nome e a foto de perfil (URL assinada). */
export interface Pessoa {
  tutorId: string;
  nome: string;
  souEu: boolean;
  fotoUrl: string | null;
}

/** Chave de uma tarefa do dia: a rotina com o horário, ou a dose com o instante previsto. */
export const chaveDaTarefa = (
  tipo: 'ROTINA' | 'REMEDIO',
  id: string,
  quando: string,
) => `${tipo}:${id}:${quando}`;

const hora = (d: Date) =>
  d.toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'America/Sao_Paulo',
  });
const primeiroNome = (nome?: string | null) => nome?.split(' ')[0] ?? null;

/** Nome e foto de uma pessoa da família, para o "Quem cuida hoje". */
const DA_PESSOA = {
  nome: true,
  usuario: { select: { fotoUrl: true } },
} as const;
type TutorComFoto = { nome: string; usuario: { fotoUrl: string | null } };

/**
 * Tela Hoje do tutor: o que cada pet precisa hoje (remédios e rotinas, com quem já fez), os
 * próximos agendamentos e as vacinas que vencem. É o motivo para abrir o app todo dia e o que
 * evita, numa família, o remédio dado duas vezes ou nenhuma.
 */
@Injectable()
export class HojeTutorService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly politicaPet: PoliticaAcessoPet,
    private readonly armazenamento?: Armazenamento,
  ) {}

  async hoje(usuario: UsuarioAutenticado, agora = new Date()) {
    const data = hojeBrasilia(agora);
    const inicioDia = instanteBrasilia(data, '00:00');
    const fimDia = instanteBrasilia(somarDias(data, 1), '00:00');
    const hojeDate = new Date(`${data}T00:00:00Z`);
    // Os pets da família e os que a pessoa cuida como pet sitter no período aceito.
    const cuidados = await this.prisma.cuidadoTemporario.findMany({
      where: {
        tutorId: usuario.sub,
        status: 'ACEITO',
        inicio: { lte: hojeDate },
        fim: { gte: hojeDate },
      },
      select: { petId: true, fim: true },
    });
    const cuidandoAte = new Map(
      cuidados.map((c) => [c.petId, c.fim.toISOString().slice(0, 10)]),
    );
    const pets = await this.prisma.pet.findMany({
      where: {
        status: 'ATIVO',
        OR: [
          { responsavelPet: { some: { tutorId: usuario.sub, ativo: true } } },
          { id: { in: [...cuidandoAte.keys()] } },
        ],
      },
      select: {
        id: true,
        nome: true,
        fotoUrl: true,
        dataNascimento: true,
        criadoEm: true,
        raca: { select: { especie: { select: { nome: true } } } },
        responsavelPet: {
          where: { ativo: true },
          select: { tutorId: true, tutor: { select: DA_PESSOA } },
        },
        cuidadorDoDia: {
          where: { data: new Date(`${data}T00:00:00Z`) },
          select: { tutorId: true, tutor: { select: DA_PESSOA } },
        },
        tarefasDoDia: {
          where: { data: new Date(`${data}T00:00:00Z`) },
          select: {
            chave: true,
            tutorId: true,
            tutor: { select: DA_PESSOA },
          },
        },
      },
      orderBy: { nome: 'asc' },
    });
    const pessoa = (tutorId: string, tutor: TutorComFoto): Pessoa => ({
      tutorId,
      nome: tutor.nome.split(' ')[0],
      souEu: tutorId === usuario.sub,
      fotoUrl:
        tutor.usuario.fotoUrl && this.armazenamento
          ? this.armazenamento.urlLeitura(
              tutor.usuario.fotoUrl,
              agora,
              6 * 3600,
            )
          : null,
    });
    const escolhidos = new Map(
      pets.flatMap((p) =>
        p.tarefasDoDia.map((t) => [
          `${p.id}|${t.chave}`,
          pessoa(t.tutorId, t.tutor),
        ]),
      ),
    );
    const quemFaz = (petId: string, chave: string) =>
      escolhidos.get(`${petId}|${chave}`) ?? null;
    const ids = pets.map((p) => p.id);

    const [rotinas, tratamentos, agendamentos, doses] = await Promise.all([
      this.prisma.rotina.findMany({
        where: { petId: { in: ids }, ativa: true },
        include: {
          registros: {
            where: { data: new Date(data) },
            include: {
              feitoPor: { select: { tutor: { select: { nome: true } } } },
            },
          },
        },
      }),
      this.prisma.tratamentoMedicamentoso.findMany({
        where: {
          status: 'ATIVO',
          dataInicio: { lte: new Date(data) },
          OR: [{ dataFim: null }, { dataFim: { gte: new Date(data) } }],
          registroClinico: { petId: { in: ids }, valido: true },
        },
        include: {
          registroClinico: { select: { petId: true } },
          doseRegistrada: {
            where: { previstaPara: { gte: inicioDia, lt: fimDia } },
            include: {
              feitoPor: { select: { tutor: { select: { nome: true } } } },
            },
          },
        },
      }),
      this.prisma.agendamento.findMany({
        where: {
          petId: { in: ids },
          status: 'AGENDADO',
          dataHoraInicio: {
            gte: agora,
            lt: new Date(agora.getTime() + 14 * 86_400_000),
          },
        },
        include: {
          pet: { select: { nome: true } },
          servico: {
            select: { nome: true, empresa: { select: { nomeFantasia: true } } },
          },
          pagamento: { where: { status: 'ACEITO' }, select: { valor: true } },
        },
        orderBy: { dataHoraInicio: 'asc' },
        take: 6,
      }),
      this.prisma.vacinacao.findMany({
        where: { registroClinico: { petId: { in: ids }, valido: true } },
        select: {
          nomeVacina: true,
          dataProximaDose: true,
          dataAplicacao: true,
          registroClinico: { select: { petId: true } },
        },
        orderBy: { dataAplicacao: 'desc' },
      }),
    ]);

    const itensPorPet = new Map<string, ItemDoDia[]>(ids.map((id) => [id, []]));
    for (const r of rotinas) {
      if (
        !ocorreEm(
          {
            frequencia: r.frequencia,
            intervaloDias: r.intervaloDias,
            diasSemana: r.diasSemana,
            dataInicio: r.dataInicio.toISOString().slice(0, 10),
          },
          data,
        )
      )
        continue;
      const horarios = r.horarios.length ? r.horarios : [''];
      for (const h of horarios) {
        const feito = r.registros.find((g) => g.horario === h);
        const chave = chaveDaTarefa('ROTINA', r.id, h);
        itensPorPet.get(r.petId)!.push({
          chave,
          responsavel: quemFaz(r.petId, chave),
          tipo: 'ROTINA',
          id: r.id,
          titulo: r.titulo,
          ...(r.tipo === 'PESAGEM' ? { acao: 'PESAR' as const } : {}),
          detalhe: null,
          horario: h || null,
          previstaPara: null,
          feito: !!feito,
          feitoPor: primeiroNome(feito?.feitoPor.tutor?.nome),
          feitoEm: feito?.feitoEm.toISOString() ?? null,
        });
      }
    }
    for (const t of tratamentos) {
      const passo = t.intervaloHoras * 3_600_000;
      const primeira = instanteBrasilia(
        t.dataInicio.toISOString().slice(0, 10),
        t.horaPrimeiraDose,
      ).getTime();
      const ultimo = t.dataFim
        ? instanteBrasilia(
            somarDias(t.dataFim.toISOString().slice(0, 10), 1),
            '00:00',
          ).getTime()
        : Number.POSITIVE_INFINITY;
      // Primeira dose do dia: avança do início do tratamento em passos do intervalo.
      let instante =
        primeira >= inicioDia.getTime()
          ? primeira
          : primeira +
            Math.ceil((inicioDia.getTime() - primeira) / passo) * passo;
      for (
        ;
        instante < fimDia.getTime() && instante < ultimo;
        instante += passo
      ) {
        const prevista = new Date(instante);
        const dada = t.doseRegistrada.find(
          (d) => d.previstaPara.getTime() === instante,
        );
        const chave = chaveDaTarefa('REMEDIO', t.id, prevista.toISOString());
        itensPorPet.get(t.registroClinico.petId)?.push({
          chave,
          responsavel: quemFaz(t.registroClinico.petId, chave),
          tipo: 'REMEDIO',
          id: t.id,
          titulo: t.medicamento,
          detalhe: `${t.dosagem} · ${t.viaAdministracao}`,
          horario: hora(prevista),
          previstaPara: prevista.toISOString(),
          feito: !!dada,
          feitoPor: primeiroNome(dada?.feitoPor.tutor?.nome),
          feitoEm: dada?.feitoEm.toISOString() ?? null,
        });
      }
    }

    // Vacinas: a dose mais nova de cada vacina decide; atrasadas (até 1 ano) ou nos próximos 30 dias.
    const vistas = new Set<string>();
    const limite = new Date(`${somarDias(data, 30)}T00:00:00Z`);
    const antigo = new Date(`${somarDias(data, -365)}T00:00:00Z`);
    const vacinas: {
      petId: string;
      vacina: string;
      proximaDose: string;
      atrasada: boolean;
    }[] = [];
    for (const v of doses) {
      const chave = `${v.registroClinico.petId}|${v.nomeVacina.toLowerCase()}`;
      if (vistas.has(chave)) continue;
      vistas.add(chave);
      if (
        !v.dataProximaDose ||
        v.dataProximaDose > limite ||
        v.dataProximaDose < antigo
      )
        continue;
      const proxima = v.dataProximaDose.toISOString().slice(0, 10);
      vacinas.push({
        petId: v.registroClinico.petId,
        vacina: v.nomeVacina,
        proximaDose: proxima,
        atrasada: proxima < data,
      });
    }

    return {
      data,
      pets: pets.map((p) => ({
        id: p.id,
        nome: p.nome,
        especie: p.raca.especie.nome,
        fotoUrl:
          p.fotoUrl && this.armazenamento
            ? this.armazenamento.urlLeitura(p.fotoUrl, agora, 6 * 3600)
            : null,
        itens: (itensPorPet.get(p.id) ?? []).sort((a, b) =>
          (a.horario ?? '99').localeCompare(b.horario ?? '99'),
        ),
        // "Quem cuida hoje": só faz sentido quando há mais de um responsável.
        responsaveis: p.responsavelPet.map((r) => {
          const { tutorId, nome, fotoUrl } = pessoa(r.tutorId, r.tutor);
          return { tutorId, nome, fotoUrl };
        }),
        cuidadorHoje: p.cuidadorDoDia[0]
          ? pessoa(p.cuidadorDoDia[0].tutorId, p.cuidadorDoDia[0].tutor)
          : null,
        // Pet que a pessoa cuida como pet sitter: até quando.
        ...(cuidandoAte.has(p.id)
          ? { cuidandoAte: cuidandoAte.get(p.id) }
          : {}),
      })),
      agendamentos: agendamentos.map((a) => ({
        id: a.id,
        petId: a.petId,
        petNome: a.pet.nome,
        servicoNome: a.servico.nome,
        empresaNome: a.servico.empresa.nomeFantasia,
        inicio: a.dataHoraInicio.toISOString(),
        confirmado: a.confirmadoEm !== null,
        remarcadoDe: a.remarcadoDe?.toISOString() ?? null,
        estadia: a.estadia,
        situacaoPagamento: resumoDaConta(
          a.precoContratado.toNumber(),
          a.pagamento.map((p) => p.valor.toNumber()),
        ).situacao,
      })),
      vacinas: vacinas.sort((a, b) =>
        a.proximaDose.localeCompare(b.proximaDose),
      ),
      sugestoes: await this.sugestoes(ids, agora),
      celebracoes: celebracoesDoDia(
        pets.map((p) => ({
          id: p.id,
          nome: p.nome,
          nascimento: p.dataNascimento?.toISOString().slice(0, 10) ?? null,
          cadastroEm: hojeBrasilia(p.criadoEm),
        })),
        data,
      ),
    };
  }

  /** Lembretes do tipo "faz 2 meses do último banho", a partir do que o tutor já agendou. */
  private async sugestoes(petIds: string[], agora: Date) {
    if (petIds.length === 0) return [];
    const desde = new Date(agora.getTime() - 730 * 86_400_000);
    const [feitos, marcados] = await Promise.all([
      this.prisma.agendamento.findMany({
        where: {
          petId: { in: petIds },
          status: 'REALIZADO',
          dataHoraInicio: { gte: desde },
        },
        select: {
          petId: true,
          dataHoraInicio: true,
          pet: { select: { nome: true } },
          servico: {
            select: {
              id: true,
              nome: true,
              categoria: true,
              ativo: true,
              empresa: { select: { nomeFantasia: true } },
            },
          },
        },
      }),
      this.prisma.agendamento.findMany({
        where: {
          petId: { in: petIds },
          status: 'AGENDADO',
          dataHoraInicio: { gte: agora },
        },
        select: { petId: true, servico: { select: { categoria: true } } },
      }),
    ]);
    return sugestoesDeServico(
      feitos
        .filter((f) => f.servico.ativo)
        .map((f) => ({
          petId: f.petId,
          petNome: f.pet.nome,
          categoria: f.servico.categoria,
          servicoId: f.servico.id,
          servicoNome: f.servico.nome,
          empresaNome: f.servico.empresa.nomeFantasia,
          feitoEm: f.dataHoraInicio,
        })),
      new Set(marcados.map((m) => `${m.petId}:${m.servico.categoria}`)),
      agora,
    );
  }

  /** "Quem cuida hoje": o próprio tutor ou outro responsável ativo fica com o dia do pet. */
  async definirCuidador(
    usuario: UsuarioAutenticado,
    petId: string,
    tutorId?: string,
    agora = new Date(),
  ) {
    const nivel = await this.politicaPet.nivel(usuario, petId);
    if (nivel !== 'RESPONSAVEL_PRINCIPAL' && nivel !== 'RESPONSAVEL') {
      throw Erros.semPermissao();
    }
    const quem = tutorId ?? usuario.sub;
    const responsavel = await this.prisma.responsavelPet.findFirst({
      where: { petId, tutorId: quem, ativo: true },
      select: { tutor: { select: { nome: true } } },
    });
    if (!responsavel) {
      throw Erros.dadosInvalidos(
        'tutorId',
        'Escolha um dos responsáveis pelo pet.',
      );
    }
    const data = new Date(`${hojeBrasilia(agora)}T00:00:00Z`);
    await this.prisma.cuidadorDoDia.upsert({
      where: { petId_data: { petId, data } },
      create: { petId, data, tutorId: quem },
      update: { tutorId: quem, definidoEm: new Date() },
    });
    // Passou o dia para outra pessoa: ela fica sabendo na hora.
    if (quem !== usuario.sub) {
      await this.avisar(
        quem,
        petId,
        'O dia é seu',
        `${await this.primeiroNomeDe(usuario.sub)} passou para você os cuidados de hoje com ${await this.nomeDoPet(petId)}.`,
        agora,
      );
    }
    return {
      tutorId: quem,
      nome: responsavel.tutor.nome.split(' ')[0],
      souEu: quem === usuario.sub,
    };
  }

  /**
   * Quem da família faz uma tarefa de hoje (o passeio das 19h, a dose das 20h). Sem tutorId, fica
   * com quem pediu; com `limpar`, a tarefa volta a ser de quem cuida do dia.
   */
  async definirResponsavelTarefa(
    usuario: UsuarioAutenticado,
    petId: string,
    dados: { chave: string; tutorId?: string; limpar?: boolean },
    agora = new Date(),
  ) {
    const nivel = await this.politicaPet.nivel(usuario, petId);
    if (nivel !== 'RESPONSAVEL_PRINCIPAL' && nivel !== 'RESPONSAVEL') {
      throw Erros.semPermissao();
    }
    if (!/^(ROTINA|REMEDIO):[0-9a-f-]{36}:.{0,40}$/.test(dados.chave)) {
      throw Erros.dadosInvalidos('chave', 'Tarefa não reconhecida.');
    }
    const data = new Date(`${hojeBrasilia(agora)}T00:00:00Z`);
    const id = { petId_data_chave: { petId, data, chave: dados.chave } };
    if (dados.limpar) {
      await this.prisma.tarefaDoDia.deleteMany({
        where: { petId, data, chave: dados.chave },
      });
      return null;
    }
    const quem = dados.tutorId ?? usuario.sub;
    const responsavel = await this.prisma.responsavelPet.findFirst({
      where: { petId, tutorId: quem, ativo: true },
      select: { tutor: { select: { nome: true } } },
    });
    if (!responsavel) {
      throw Erros.dadosInvalidos(
        'tutorId',
        'Escolha um dos responsáveis pelo pet.',
      );
    }
    await this.prisma.tarefaDoDia.upsert({
      where: id,
      create: { petId, data, chave: dados.chave, tutorId: quem },
      update: { tutorId: quem, definidoEm: new Date() },
    });
    if (quem !== usuario.sub) {
      await this.avisar(
        quem,
        petId,
        'Uma tarefa para você',
        `${await this.primeiroNomeDe(usuario.sub)} pediu que você faça ${await this.tituloDaTarefa(dados.chave)} de ${await this.nomeDoPet(petId)} hoje.`,
        agora,
      );
    }
    return {
      tutorId: quem,
      nome: responsavel.tutor.nome.split(' ')[0],
      souEu: quem === usuario.sub,
    };
  }

  /** Aviso na hora para outra pessoa da família (no celular e na lista de avisos do app). */
  private async avisar(
    tutorId: string,
    petId: string,
    titulo: string,
    mensagem: string,
    agora: Date,
  ) {
    await this.prisma.notificacao.create({
      data: {
        destinatarioId: tutorId,
        titulo,
        mensagem,
        canal: 'PUSH',
        dataProgramada: agora,
        status: 'AGENDADA',
        tentativas: 0,
        origemTipo: 'ROTINA',
        origemId: petId,
      },
    });
  }

  private async primeiroNomeDe(tutorId: string) {
    const t = await this.prisma.tutor.findUnique({
      where: { id: tutorId },
      select: { nome: true },
    });
    return t?.nome.split(' ')[0] ?? 'Alguém da família';
  }

  private async nomeDoPet(petId: string) {
    const p = await this.prisma.pet.findUnique({
      where: { id: petId },
      select: { nome: true },
    });
    return p?.nome ?? 'o pet';
  }

  private async tituloDaTarefa(chave: string) {
    // TIPO:id:quando (o "quando" pode ter dois-pontos, como em 19:00 ou no instante ISO).
    const i = chave.indexOf(':');
    const j = chave.indexOf(':', i + 1);
    const tipo = chave.slice(0, i);
    const id = chave.slice(i + 1, j);
    const quando = chave.slice(j + 1);
    if (tipo === 'ROTINA') {
      const r = await this.prisma.rotina.findUnique({
        where: { id },
        select: { titulo: true },
      });
      return `${r?.titulo ?? 'a tarefa'}${quando ? ` das ${quando}` : ''}`;
    }
    const t = await this.prisma.tratamentoMedicamentoso.findUnique({
      where: { id },
      select: { medicamento: true },
    });
    const hora = quando
      ? new Date(quando).toLocaleTimeString('pt-BR', {
          hour: '2-digit',
          minute: '2-digit',
          timeZone: 'America/Sao_Paulo',
        })
      : '';
    return `a dose de ${t?.medicamento ?? 'remédio'}${hora ? ` das ${hora}` : ''}`;
  }

  /** "Dei": registra a dose do remédio e quem deu. */
  async registrarDose(
    usuario: UsuarioAutenticado,
    tratamentoId: string,
    previstaPara: string,
  ) {
    const t = await this.prisma.tratamentoMedicamentoso.findUnique({
      where: { id: tratamentoId },
      include: { registroClinico: { select: { petId: true } } },
    });
    if (!t) throw Erros.naoEncontrado('Tratamento não encontrado');
    const nivel = await this.politicaPet.nivel(
      usuario,
      t.registroClinico.petId,
    );
    if (
      nivel !== 'RESPONSAVEL_PRINCIPAL' &&
      nivel !== 'RESPONSAVEL' &&
      nivel !== 'CUIDADOR'
    ) {
      throw Erros.naoEncontrado('Tratamento não encontrado');
    }
    const quando = new Date(previstaPara);
    if (Number.isNaN(quando.getTime())) {
      throw Erros.dadosInvalidos('previstaPara', 'Informe o horário da dose.');
    }
    const dose = await this.prisma.doseRegistrada.upsert({
      where: {
        tratamentoId_previstaPara: { tratamentoId, previstaPara: quando },
      },
      create: { tratamentoId, previstaPara: quando, feitoPorId: usuario.sub },
      update: {},
    });
    return {
      tratamentoId,
      previstaPara: dose.previstaPara.toISOString(),
      feitoEm: dose.feitoEm.toISOString(),
    };
  }

  /** Desfaz a dose marcada por engano. */
  async desfazerDose(
    usuario: UsuarioAutenticado,
    tratamentoId: string,
    previstaPara: string,
  ) {
    const t = await this.prisma.tratamentoMedicamentoso.findUnique({
      where: { id: tratamentoId },
      include: { registroClinico: { select: { petId: true } } },
    });
    if (!t) throw Erros.naoEncontrado('Tratamento não encontrado');
    const nivel = await this.politicaPet.nivel(
      usuario,
      t.registroClinico.petId,
    );
    if (
      nivel !== 'RESPONSAVEL_PRINCIPAL' &&
      nivel !== 'RESPONSAVEL' &&
      nivel !== 'CUIDADOR'
    ) {
      throw Erros.naoEncontrado('Tratamento não encontrado');
    }
    await this.prisma.doseRegistrada.deleteMany({
      where: { tratamentoId, previstaPara: new Date(previstaPara) },
    });
  }
}
