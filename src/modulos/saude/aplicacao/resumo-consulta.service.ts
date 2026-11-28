import { Injectable } from '@nestjs/common';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import { Erros } from '../../../compartilhado/erros/erro-negocio';
import { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import { hojeBrasilia } from '../../notificacao/dominio/lembretes';
import { PoliticaAcessoPet } from '../../pet/aplicacao/politica-acesso-pet';
import { idadeEmAnos } from '../../pet/dominio/pet';
import { resumoDoCio } from '../dominio/cio';
import { tituloDoSintoma } from '../dominio/sintoma';

const DIA = 86_400_000;
const dia = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Resumo para levar ao veterinário: o que a família tem do pet numa tela só (peso e a mudança
 * no último mês, alergias, remédios em uso, vacinas, exames recentes, sintomas dos últimos 30
 * dias, alimentação e cio). É só leitura do que já está no app.
 */
@Injectable()
export class ResumoConsultaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly politicaPet: PoliticaAcessoPet,
  ) {}

  async gerar(usuario: UsuarioAutenticado, petId: string, agora = new Date()) {
    const nivel = await this.politicaPet.nivel(usuario, petId);
    if (nivel !== 'RESPONSAVEL_PRINCIPAL' && nivel !== 'RESPONSAVEL')
      throw Erros.naoEncontrado('Pet não encontrado');
    const hoje = hojeBrasilia(agora);
    const clinico = { petId, valido: true };
    const [
      pet,
      pesos,
      alergias,
      tratamentos,
      vacinas,
      exames,
      sintomas,
      plano,
      refeicoes,
      cios,
    ] = await Promise.all([
      this.prisma.pet.findUniqueOrThrow({
        where: { id: petId },
        include: { raca: { include: { especie: true } } },
      }),
      this.prisma.registroPeso.findMany({
        where: { petId },
        orderBy: { data: 'desc' },
        take: 30,
        include: { empresa: { select: { nomeFantasia: true } } },
      }),
      this.prisma.alergiaRestricao.findMany({ where: { petId } }),
      this.prisma.tratamentoMedicamentoso.findMany({
        where: { registroClinico: clinico, status: 'ATIVO' },
        orderBy: { dataInicio: 'desc' },
      }),
      this.prisma.vacinacao.findMany({
        where: { registroClinico: clinico },
        orderBy: { dataAplicacao: 'desc' },
      }),
      this.prisma.exame.findMany({
        where: {
          registroClinico: clinico,
          dataRealizacao: { gte: new Date(agora.getTime() - 180 * DIA) },
        },
        orderBy: { dataRealizacao: 'desc' },
      }),
      this.prisma.registroSintoma.findMany({
        where: {
          petId,
          dataHora: { gte: new Date(agora.getTime() - 30 * DIA) },
        },
        orderBy: { dataHora: 'desc' },
      }),
      this.prisma.planoAlimentar.findFirst({
        where: { petId, ativo: true },
        orderBy: { criadoEm: 'desc' },
      }),
      this.prisma.registroAlimentacao.findMany({
        where: {
          petId,
          dataHora: { gte: new Date(agora.getTime() - 7 * DIA) },
        },
        select: { quantidadeGramas: true },
      }),
      this.prisma.registroCio.findMany({
        where: { petId },
        orderBy: { inicio: 'desc' },
        take: 12,
      }),
    ]);

    // Peso atual e o de cerca de um mês antes, para a mudança.
    const atual = pesos[0];
    const umMes = new Date(Date.parse(hoje) - 30 * DIA)
      .toISOString()
      .slice(0, 10);
    const antes =
      pesos.find((p) => dia(p.data) <= umMes) ?? pesos[pesos.length - 1];
    // Vacinas: a mais recente de cada nome, com a próxima dose (atrasada se já passou).
    const porNome = new Map<string, (typeof vacinas)[number]>();
    for (const v of vacinas)
      if (!porNome.has(v.nomeVacina)) porNome.set(v.nomeVacina, v);
    const gramas = refeicoes.reduce(
      (s, r) => s + r.quantidadeGramas.toNumber(),
      0,
    );
    const fem = pet.sexo === 'FEMEA' && !pet.castrado;
    const resumoCio = fem
      ? resumoDoCio(
          cios.map((c) => ({
            inicio: dia(c.inicio),
            fim: c.fim && dia(c.fim),
          })),
          hoje,
        )
      : null;

    return {
      geradoEm: agora.toISOString(),
      pet: {
        nome: pet.nome,
        especie: pet.raca.especie.nome,
        raca: pet.racaDescricao ?? pet.raca.nome,
        sexo: pet.sexo,
        castrado: pet.castrado,
        idade: idadeEmAnos(pet.dataNascimento, agora),
      },
      peso: atual
        ? {
            atualKg: atual.pesoKg.toNumber(),
            data: dia(atual.data),
            naClinica: !!atual.empresaId,
            ...(antes && antes.id !== atual.id
              ? { antesKg: antes.pesoKg.toNumber(), antesData: dia(antes.data) }
              : {}),
          }
        : undefined,
      alergias: alergias.map((a) => ({
        descricao: a.descricao,
        gravidade: a.gravidade,
      })),
      remedios: tratamentos.map((t) => ({
        medicamento: t.medicamento,
        dosagem: t.dosagem,
        intervaloHoras: t.intervaloHoras,
        ...(t.dataFim ? { ate: dia(t.dataFim) } : {}),
      })),
      vacinas: [...porNome.values()].map((v) => ({
        nome: v.nomeVacina,
        ultima: dia(v.dataAplicacao),
        ...(v.dataProximaDose
          ? {
              proxima: dia(v.dataProximaDose),
              atrasada: dia(v.dataProximaDose) < hoje,
            }
          : {}),
      })),
      exames: exames.map((e) => ({
        tipo: e.tipoExame,
        data: dia(e.dataRealizacao),
        ...(e.resultado ? { resultado: e.resultado.slice(0, 300) } : {}),
      })),
      sintomas: sintomas.map((s) => ({
        titulo: tituloDoSintoma(s),
        dataHora: s.dataHora.toISOString(),
        ...(s.descricao && s.tipo !== 'OUTRO'
          ? { descricao: s.descricao }
          : {}),
      })),
      alimentacao:
        plano || refeicoes.length
          ? {
              ...(plano
                ? {
                    alimento: plano.alimento,
                    metaDiariaGramas: plano.metaDiariaGramas.toNumber(),
                  }
                : {}),
              ...(refeicoes.length
                ? { mediaDiariaGramas: Math.round(gramas / 7) }
                : {}),
            }
          : undefined,
      cio:
        resumoCio && cios.length
          ? {
              emAndamento: resumoCio.emAndamento,
              ultimoInicio: dia(cios[0].inicio),
              ...(resumoCio.mediaIntervaloDias
                ? { mediaIntervaloDias: resumoCio.mediaIntervaloDias }
                : {}),
            }
          : undefined,
    };
  }
}
