import { hojeBrasilia } from '../../notificacao/dominio/lembretes';
import { resumoDoCio } from '../dominio/cio';
import { Injectable } from '@nestjs/common';
import { garantirMesmaEmpresa } from '../../../compartilhado/auth/escopo-empresa';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import { Erros } from '../../../compartilhado/erros/erro-negocio';
import { Armazenamento } from '../../../compartilhado/arquivos/armazenamento';
import { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import { idadeEmAnos } from '../../pet/dominio/pet';
import { tituloDoSintoma } from '../dominio/sintoma';
import {
  motivosDoVinculo,
  regraDaRotina,
  secoesLiberadas,
} from '../dominio/perfil-empresa';
import type { MotivoVinculo, SecaoPerfil } from '../dominio/perfil-empresa';

export interface PetVinculado {
  id: string;
  nome: string;
  especie: string;
  raca: string;
  fotoUrl?: string;
  sexo: string;
  idade?: number;
  status: string;
  /** Nome do cliente na empresa ou, sem cadastro, do tutor responsável no app. */
  tutorNome?: string;
  motivos: MotivoVinculo[];
  secoes: SecaoPerfil[];
}

const dia = (d: Date) => d.toISOString().slice(0, 10);

/** Pets vinculados à empresa (UC-20) e o perfil com as seções liberadas (UC-22). */
@Injectable()
export class PetsVinculadosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly armazenamento?: Armazenamento,
  ) {}

  /** CT-20-01: só pets com compartilhamento ativo, agendamento ou de clientes da empresa (RN24). */
  async listar(
    usuario: UsuarioAutenticado,
    empresaId: string,
  ): Promise<PetVinculado[]> {
    this.garantirAcesso(usuario, empresaId);
    const agora = new Date();
    const pets = await this.prisma.pet.findMany({
      where: {
        OR: [
          {
            compartilhamentoPet: {
              some: this.compartilhamentoAtivo(empresaId, agora),
            },
          },
          { agendamento: { some: { servico: { empresaId } } } },
          { clientePet: { some: { cliente: { empresaId, ativo: true } } } },
        ],
      },
      include: this.incluir(empresaId, agora),
      orderBy: { nome: 'asc' },
    });
    return pets.map((p) => this.resposta(p));
  }

  /** CT-22-01 e CT-22-02: o perfil com as seções que o tutor liberou (RN26). */
  async perfil(
    usuario: UsuarioAutenticado,
    empresaId: string,
    petId: string,
    /** Histórico completo (a janela de cada cartão): sem o corte de 7 e 90 dias, e com cada passeio. */
    completo = false,
  ) {
    this.garantirAcesso(usuario, empresaId);
    const agora = new Date();
    const pet = await this.prisma.pet.findUnique({
      where: { id: petId },
      include: this.incluir(empresaId, agora),
    });
    const vinculado = pet && this.resposta(pet);
    if (!pet || !vinculado || vinculado.motivos.length === 0) {
      throw Erros.semPermissao(
        'O tutor não liberou este pet para a sua empresa.',
      );
    }
    const clinico = { petId, valido: true };
    const liberada = (s: SecaoPerfil) => vinculado.secoes.includes(s);
    const semanaPassada = new Date(agora.getTime() - 7 * 86_400_000);
    const anoPassado = new Date(agora.getTime() - 365 * 86_400_000);
    const [
      vacinas,
      exames,
      medicamentos,
      alergias,
      pesos,
      plano,
      refeicoes,
      rotinas,
      sintomas,
      cios,
      passeios,
    ] = await Promise.all([
      liberada('vacinas')
        ? this.prisma.vacinacao.findMany({
            where: { registroClinico: clinico },
            orderBy: { dataAplicacao: 'asc' },
          })
        : null,
      liberada('exames')
        ? this.prisma.exame.findMany({
            where: { registroClinico: clinico },
            orderBy: { dataRealizacao: 'desc' },
          })
        : null,
      liberada('medicamentos')
        ? this.prisma.tratamentoMedicamentoso.findMany({
            where: { registroClinico: clinico },
            orderBy: { dataInicio: 'desc' },
          })
        : null,
      liberada('alergias')
        ? this.prisma.alergiaRestricao.findMany({ where: { petId } })
        : null,
      // Dia a dia: só com o escopo que o tutor liberou, e só para ler.
      liberada('peso')
        ? this.prisma.registroPeso.findMany({
            where: { petId },
            orderBy: { data: 'asc' },
            include: { empresa: { select: { nomeFantasia: true } } },
          })
        : null,
      liberada('alimentacao')
        ? this.prisma.planoAlimentar.findFirst({
            where: { petId, ativo: true },
            orderBy: { criadoEm: 'desc' },
          })
        : null,
      liberada('alimentacao')
        ? this.prisma.registroAlimentacao.findMany({
            where: {
              petId,
              dataHora: { gte: completo ? anoPassado : semanaPassada },
            },
            orderBy: { dataHora: 'desc' },
            take: completo ? 1000 : 50,
          })
        : null,
      liberada('rotinas')
        ? this.prisma.rotina.findMany({
            where: { petId, ativa: true },
            orderBy: { titulo: 'asc' },
          })
        : null,
      // Sintomas dos últimos 90 dias, com a foto (só com o escopo SINTOMAS).
      liberada('sintomas')
        ? this.prisma.registroSintoma.findMany({
            where: {
              petId,
              ...(completo
                ? {}
                : {
                    dataHora: {
                      gte: new Date(agora.getTime() - 90 * 86_400_000),
                    },
                  }),
            },
            orderBy: { dataHora: 'desc' },
            take: completo ? 500 : 50,
          })
        : null,
      liberada('cio')
        ? this.prisma.registroCio.findMany({
            where: { petId },
            orderBy: { inicio: 'desc' },
            take: completo ? 100 : 12,
          })
        : null,
      // Passeios da semana: só o resumo (o trajeto mostra onde a família mora).
      liberada('rotinas')
        ? this.prisma.passeio.findMany({
            where: {
              petId,
              inicio: { gte: completo ? anoPassado : semanaPassada },
            },
            orderBy: { inicio: 'desc' },
            take: completo ? 500 : undefined,
            select: {
              inicio: true,
              duracaoSegundos: true,
              distanciaMetros: true,
            },
          })
        : null,
    ]);
    // Turma da creche em que a empresa pôs o pet (a diária usa o horário dela).
    const turma = await this.prisma.petTurma.findFirst({
      where: {
        petId,
        recurso: { empresaId, tipo: 'TURMA', excluidoEm: null },
      },
      include: { recurso: { select: { id: true, nome: true } } },
    });
    return {
      ...vinculado,
      ...(turma
        ? { turma: { id: turma.recurso.id, nome: turma.recurso.nome } }
        : {}),
      vacinas: vacinas?.map((v) => ({
        nomeVacina: v.nomeVacina,
        dataAplicacao: dia(v.dataAplicacao),
        dataProximaDose: v.dataProximaDose ? dia(v.dataProximaDose) : undefined,
      })),
      exames: exames?.map((e) => ({
        id: e.id,
        tipoExame: e.tipoExame,
        dataRealizacao: dia(e.dataRealizacao),
        resultado: e.resultado ?? undefined,
      })),
      medicamentos: medicamentos?.map((t) => ({
        medicamento: t.medicamento,
        dosagem: t.dosagem,
        status: t.status,
        dataInicio: dia(t.dataInicio),
      })),
      alergias: alergias?.map((a) => ({
        id: a.id,
        tipo: a.tipo,
        descricao: a.descricao,
        gravidade: a.gravidade,
      })),
      pesos: pesos?.map((p) => ({
        data: dia(p.data),
        pesoKg: p.pesoKg.toNumber(),
        origem: p.empresaId ? ('EMPRESA' as const) : ('FAMILIA' as const),
        ...(p.empresa ? { quem: p.empresa.nomeFantasia } : {}),
      })),
      alimentacao: refeicoes
        ? {
            plano: plano
              ? {
                  alimento: plano.alimento,
                  metaDiariaGramas: plano.metaDiariaGramas.toNumber(),
                  limiteDiarioGramas: plano.limiteDiarioGramas?.toNumber(),
                  refeicoesPorDia: plano.refeicoesPorDia,
                }
              : undefined,
            refeicoes: refeicoes.map((r) => ({
              dataHora: r.dataHora.toISOString(),
              alimento: r.alimento,
              quantidadeGramas: r.quantidadeGramas.toNumber(),
            })),
          }
        : undefined,
      rotinas: rotinas?.map((r) => ({
        titulo: r.titulo,
        tipo: r.tipo,
        regra: regraDaRotina(r),
      })),
      passeiosDaSemana: passeios
        ? (() => {
            const semana = passeios.filter((p) => p.inicio >= semanaPassada);
            return {
              passeios: semana.length,
              metros: semana.reduce((s, p) => s + p.distanciaMetros, 0),
              segundos: semana.reduce((s, p) => s + p.duracaoSegundos, 0),
            };
          })()
        : undefined,
      // No histórico completo, cada passeio (data, tempo e distância), ainda sem o trajeto.
      ...(completo && passeios
        ? {
            passeios: passeios.map((p) => ({
              inicio: p.inicio.toISOString(),
              duracaoSegundos: p.duracaoSegundos,
              distanciaMetros: p.distanciaMetros,
            })),
          }
        : {}),
      cio: cios
        ? {
            ciclos: cios.map((c) => ({
              inicio: dia(c.inicio),
              fim: c.fim ? dia(c.fim) : undefined,
            })),
            resumo: resumoDoCio(
              cios.map((c) => ({
                inicio: dia(c.inicio),
                fim: c.fim && dia(c.fim),
              })),
              hojeBrasilia(agora),
            ),
          }
        : undefined,
      sintomas: sintomas?.map((s) => ({
        dataHora: s.dataHora.toISOString(),
        titulo: tituloDoSintoma(s),
        intensidade: s.intensidade,
        descricao: s.descricao ?? undefined,
        fotoUrl:
          s.fotoChave && this.armazenamento
            ? this.armazenamento.urlLeitura(s.fotoChave, agora, 6 * 3600)
            : undefined,
      })),
    };
  }

  /** Empresa e funcionários com cliente:ler ou atendimento:ler, só da própria empresa. */
  private garantirAcesso(usuario: UsuarioAutenticado, empresaId: string) {
    garantirMesmaEmpresa(usuario, empresaId);
    if (
      !usuario.permissoes.includes('cliente:ler') &&
      !usuario.permissoes.includes('atendimento:ler')
    ) {
      throw Erros.semPermissao();
    }
  }

  private compartilhamentoAtivo(empresaId: string, agora: Date) {
    return {
      empresaId,
      status: 'ATIVO' as const,
      OR: [{ dataExpiracao: null }, { dataExpiracao: { gt: agora } }],
    };
  }

  private incluir(empresaId: string, agora: Date) {
    return {
      raca: { include: { especie: true } },
      compartilhamentoPet: {
        where: this.compartilhamentoAtivo(empresaId, agora),
        select: { escopos: true },
      },
      agendamento: {
        where: { servico: { empresaId } },
        select: { id: true },
        take: 1,
      },
      clientePet: {
        where: { cliente: { empresaId, ativo: true } },
        select: { cliente: { select: { tutorId: true, nome: true } } },
      },
      responsavelPet: {
        where: { ativo: true },
        select: { tutor: { select: { nome: true } } },
        orderBy: { dataVinculo: 'asc' as const },
        take: 1,
      },
    };
  }

  private resposta(p: {
    id: string;
    nome: string;
    sexo: string;
    status: string;
    dataNascimento: Date | null;
    fotoUrl?: string | null;
    racaDescricao?: string | null;
    raca: { nome: string; especie: { nome: string } };
    compartilhamentoPet: { escopos: string[] }[];
    agendamento: { id: string }[];
    clientePet: { cliente: { tutorId: string | null; nome?: string } }[];
    responsavelPet?: { tutor: { nome: string } }[];
  }): PetVinculado {
    const escopos = p.compartilhamentoPet.flatMap((c) => c.escopos);
    return {
      id: p.id,
      nome: p.nome,
      especie: p.raca.especie.nome,
      raca: p.racaDescricao ?? p.raca.nome,
      fotoUrl:
        p.fotoUrl && this.armazenamento
          ? this.armazenamento.urlLeitura(p.fotoUrl, new Date(), 6 * 3600)
          : undefined,
      sexo: p.sexo,
      idade: idadeEmAnos(p.dataNascimento, new Date()),
      status: p.status,
      tutorNome:
        p.clientePet[0]?.cliente.nome ?? p.responsavelPet?.[0]?.tutor.nome,
      motivos: motivosDoVinculo({
        compartilhado: p.compartilhamentoPet.length > 0,
        agendado: p.agendamento.length > 0,
        cliente: p.clientePet.length > 0,
      }),
      secoes: secoesLiberadas({
        escopos,
        clienteSemConta: p.clientePet.some((c) => c.cliente.tutorId === null),
      }),
    };
  }
}
