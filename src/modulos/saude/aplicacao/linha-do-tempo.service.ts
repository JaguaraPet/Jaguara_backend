import { Injectable } from '@nestjs/common';
import type { UsuarioAutenticado } from '../../../compartilhado/auth/usuario-autenticado';
import { Armazenamento } from '../../../compartilhado/arquivos/armazenamento';
import { PrismaService } from '../../../compartilhado/prisma/prisma.service';
import { ordenarLinhaDoTempo } from '../dominio/linha-do-tempo';
import type { ItemLinhaDoTempo } from '../dominio/linha-do-tempo';
import { PoliticaSaude } from './politica-saude';

/**
 * Linha do tempo do pet (UC-35): vacinas, exames, tratamentos, compromissos e atendimentos
 * em ordem cronológica. A empresa só vê com o escopo LINHA_DO_TEMPO (RN26, CT-35-02).
 */
/**
 * Datas sem hora (vacina, exame, início do tratamento, foto) vão ao meio-dia UTC: à meia-noite UTC
 * elas apareciam um dia antes no horário de Brasília.
 */
function doDia(data: Date): string {
  return `${data.toISOString().slice(0, 10)}T12:00:00.000Z`;
}

/** O nome da vacina às vezes já começa com "Vacina" ("Vacina V10"): não repete a palavra. */
function tituloDaVacina(nome: string): string {
  return /^vacina\b/i.test(nome) ? nome : `Vacina ${nome}`;
}

@Injectable()
export class LinhaDoTempoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly politica: PoliticaSaude,
    private readonly armazenamento?: Armazenamento,
  ) {}

  async consultar(
    usuario: UsuarioAutenticado,
    petId: string,
  ): Promise<ItemLinhaDoTempo[]> {
    await this.politica.garantir(usuario, petId, 'LINHA_DO_TEMPO', 'ler');
    const clinico = { petId, valido: true };
    // As fotos do álbum são da família: a empresa não vê.
    const daFamilia = usuario.tipo === 'TUTOR';
    const [vacinas, exames, tratamentos, eventos, atendimentos, fotos] =
      await Promise.all([
        this.prisma.vacinacao.findMany({
          where: { registroClinico: clinico },
          select: { id: true, nomeVacina: true, dataAplicacao: true },
        }),
        this.prisma.exame.findMany({
          where: { registroClinico: clinico },
          select: { id: true, tipoExame: true, dataRealizacao: true },
        }),
        this.prisma.tratamentoMedicamentoso.findMany({
          where: { registroClinico: clinico },
          select: { id: true, medicamento: true, dataInicio: true },
        }),
        this.prisma.eventoCalendario.findMany({
          where: { petId },
          select: { id: true, titulo: true, dataHoraInicio: true },
        }),
        this.prisma.atendimento.findMany({
          where: { petId, status: 'FINALIZADO' },
          select: {
            id: true,
            finalizadoEm: true,
            dataHoraInicio: true,
            agendamento: {
              select: {
                servico: {
                  select: {
                    nome: true,
                    empresa: { select: { nomeFantasia: true } },
                  },
                },
              },
            },
          },
        }),
        daFamilia
          ? this.prisma.fotoPet.findMany({
              where: { petId },
              select: { id: true, chave: true, legenda: true, tiradaEm: true },
              orderBy: { tiradaEm: 'desc' },
              take: 100,
            })
          : Promise.resolve([]),
      ]);

    return ordenarLinhaDoTempo([
      ...fotos.map((f) => ({
        data: doDia(f.tiradaEm),
        tipo: 'FOTO' as const,
        titulo: f.legenda ?? 'Foto',
        referenciaId: f.id,
        imagemUrl: this.armazenamento?.urlLeitura(
          f.chave,
          new Date(),
          6 * 3600,
        ),
      })),
      ...vacinas.map((v) => ({
        data: doDia(v.dataAplicacao),
        tipo: 'VACINACAO' as const,
        titulo: tituloDaVacina(v.nomeVacina),
        referenciaId: v.id,
      })),
      ...exames.map((e) => ({
        data: doDia(e.dataRealizacao),
        tipo: 'EXAME' as const,
        titulo: `Exame: ${e.tipoExame}`,
        referenciaId: e.id,
      })),
      ...tratamentos.map((t) => ({
        data: doDia(t.dataInicio),
        tipo: 'TRATAMENTO' as const,
        titulo: `Início do tratamento: ${t.medicamento}`,
        referenciaId: t.id,
      })),
      ...eventos.map((e) => ({
        data: e.dataHoraInicio.toISOString(),
        tipo: 'EVENTO' as const,
        titulo: e.titulo,
        referenciaId: e.id,
      })),
      ...atendimentos.map((a) => {
        const servico = a.agendamento?.servico;
        return {
          data: (a.finalizadoEm ?? a.dataHoraInicio).toISOString(),
          tipo: 'ATENDIMENTO' as const,
          titulo: servico
            ? `${servico.nome} em ${servico.empresa.nomeFantasia}`
            : 'Atendimento',
          referenciaId: a.id,
        };
      }),
    ]);
  }
}
