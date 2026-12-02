import {
  CategoriaServico,
  DiaSemana,
  EscopoAcesso,
  Gravidade,
  MeioColeta,
  MetodoPagamento,
  NivelLog,
  Prisma,
  Sexo,
  StatusAgendamento,
  StatusAssinatura,
  StatusAtendimento,
  StatusCompartilhamento,
  StatusConta,
  StatusConversa,
  StatusPagamento,
  StatusPet,
  StatusSolicitacao,
  TipoAlergiaRestricao,
  TipoConversa,
  TipoEmpresa,
  TipoPlano,
  TipoRecurso,
  TipoResponsavel,
  TipoTermo,
} from '../../../generated/prisma/client';
import { Cifragem } from '../../../compartilhado/cripto/cifragem';
import { PERFIS_EMPRESA_PADRAO } from '../../acesso/dominio/catalogo-permissoes';
import { sincronizarEspecies } from '../../pet/aplicacao/catalogo-especies.service';
import {
  chaveFotoDemonstracao,
  type FotoDemonstracao,
} from './fotos-demonstracao';
import {
  DIARIO_EXEMPLO,
  PERFIS_DEMONSTRACAO,
  PETS_DA_TUTORA,
  semEstadiasDaTutora,
} from '../dominio/tipos-demonstracao';
import type { TipoDemonstracao } from '../dominio/tipos-demonstracao';
import { fimDaEstadia } from '../../atendimento/dominio/estadia';
import { garantirTermosPadrao } from '../../privacidade/aplicacao/termos-padrao.service';
import {
  dataBrasilia,
  diaDaSemanaBrasilia,
  emBrasilia,
} from '../dominio/horario-sp';
import {
  cnpjAleatorio,
  cpfAleatorio,
  ehEmailDemonstracao,
  emailDemonstracao,
} from '../dominio/identificadores';

type Db = Prisma.TransactionClient;

export interface OpcoesClinica {
  agora: Date;
  /** Sufixo único dos e-mails desta clínica. */
  sufixo: string;
  cifragem: Cifragem;
  /** Hash da senha das contas que podem entrar; `null` deixa só a entrada pela demonstração. */
  senhaHash: string | null;
  /** E-mails fixos (seed local); sem eles, e-mails no domínio reservado de demonstração. */
  emails?: { empresa: string; tutor: string };
  nomeFantasia?: string;
  /** Endereço da página pública; sem ele, um endereço único da demonstração. */
  slug?: string;
  /** IP registrado no aceite dos termos das contas que entram. */
  ipOrigem?: string;
  /** As fotos da demonstração já estão no armazenamento: os pets saem com foto e álbum. */
  comFotos?: boolean;
  /** Tipo de estabelecimento da demonstração (sem ele, clínica veterinária). */
  tipo?: TipoDemonstracao;
  /**
   * Demonstração do tutor: a tutora e os pets dela já existem (criados na primeira empresa) e
   * viram clientes desta também. Rotina, vacinas, álbum, família e PANTERA não se repetem.
   */
  tutora?: { tutorId: string; pets: Record<string, string> };
  /**
   * Demonstração do tutor: os pets dela se hospedam no hotel. Fora do hotel, a agenda não os
   * usa nesses dias, e as estadias deles nas outras empresas passam para outro pet.
   */
  comHotelDaTutora?: boolean;
}

export interface ClinicaCriada {
  empresaId: string;
  tutorId: string;
  /** Os pets da tutora da demonstração, pelo nome. */
  petsDaTutora: Record<string, string>;
}

const HORARIOS = [
  '08:30',
  '09:30',
  '10:30',
  '11:30',
  '14:00',
  '15:00',
  '16:00',
  '17:00',
];

/**
 * Plantão de domingo de manhã: quem abre a demonstração num domingo também encontra a clínica
 * atendendo, em vez de uma tela Hoje vazia.
 */
const PLANTAO_DOMINGO = ['09:30', '10:30', '11:30'];

/**
 * Monta uma clínica veterinária completa e realista para demonstração: equipe, serviços,
 * clientes com pets, uma semana de agenda para trás e para frente, atendimentos, vacinas com
 * próxima dose, cobranças pagas e em aberto, solicitações pendentes e uma conversa.
 * Todas as datas são relativas a `agora`, então a demonstração nunca abre vazia.
 */
export async function criarClinicaDemonstracao(
  db: Db,
  op: OpcoesClinica,
): Promise<ClinicaCriada> {
  const { agora, sufixo, cifragem, senhaHash } = op;
  const tipoDemo = op.tipo ?? 'CLINICA_VETERINARIA';
  const foraDoHotel = Boolean(op.comHotelDaTutora) && tipoDemo !== 'HOTEL_PET';
  const perfil = foraDoHotel
    ? semEstadiasDaTutora(PERFIS_DEMONSTRACAO[tipoDemo])
    : PERFIS_DEMONSTRACAO[tipoDemo];
  await sincronizarEspecies(db);
  await garantirTermosPadrao(db);
  const termoCliente = await db.termoUso.findFirst({
    where: { tipo: TipoTermo.CONSENTIMENTO_CLIENTE },
    orderBy: { dataVigencia: 'desc' },
  });

  const perfilGlobal = async (nome: string) =>
    (
      await db.perfilAcesso.findFirstOrThrow({
        where: { nome, escopo: 'GLOBAL', empresaId: null },
      })
    ).id;
  const perfilEmpresa = await perfilGlobal('Empresa');
  const perfilTutor = await perfilGlobal('Tutor');

  const novoUsuario = (
    email: string,
    perfilId: string,
    telefone?: string,
    podeEntrar = false,
  ) =>
    db.usuario.create({
      data: {
        email,
        senhaHash: podeEntrar ? senhaHash : null,
        telefone,
        emailConfirmado: true,
        status: StatusConta.ATIVA,
        tentativasLoginFalhas: 0,
        dataCadastro: agora,
        perfilId,
      },
    });

  // Empresa e perfis
  const nomeFantasia = op.nomeFantasia ?? perfil.nomeFantasia;
  const dono = await novoUsuario(
    op.emails?.empresa ?? emailDemonstracao('clinica', sufixo),
    perfilEmpresa,
    '(11) 3333-4400',
    true,
  );
  const empresaId = dono.id;
  await db.empresaEnterprise.create({
    data: {
      id: empresaId,
      cnpj: cnpjAleatorio(),
      razaoSocial: `${nomeFantasia} ${perfil.razaoSocial}`,
      nomeFantasia,
      tipo: TipoEmpresa[perfil.tipo],
      enderecoCep: '05415-000',
      enderecoLogradouro: 'Rua dos Pinheiros',
      enderecoNumero: '820',
      enderecoBairro: 'Pinheiros',
      enderecoCidade: 'São Paulo',
      enderecoUf: 'SP',
      slug: op.slug ?? `${perfil.slug}-${sufixo}`,
      descricao: perfil.descricao,
      telefonePublico: '(11) 3333-4400',
      whatsapp: '(11) 98888-4400',
      instagram: (op.slug ?? perfil.slug).replace(/-/g, '') + perfil.instagram,
      horarioFuncionamento: perfil.horarioFuncionamento,
      formasPagamento: ['PIX', 'CARTAO_CREDITO', 'CARTAO_DEBITO', 'DINHEIRO'],
      politicaCancelamento: perfil.politicaCancelamento,
      fazEntrega: perfil.fazEntrega ?? false,
      regrasEntrega: perfil.regrasEntrega ?? null,
    },
  });
  const permissoes = new Map(
    (await db.permissao.findMany({ select: { id: true, codigo: true } })).map(
      (p) => [p.codigo, p.id],
    ),
  );
  const perfis: Record<string, string> = {};
  for (const [nome, p] of Object.entries(PERFIS_EMPRESA_PADRAO)) {
    const criado = await db.perfilAcesso.create({
      data: {
        nome,
        descricao: p.descricao,
        escopo: 'EMPRESA',
        empresaId,
        perfilPermissao: {
          create: p.permissoes
            .filter((c) => permissoes.has(c))
            .map((c) => ({ permissaoId: permissoes.get(c)! })),
        },
      },
    });
    perfis[nome] = criado.id;
  }

  // Serviços (do tipo de estabelecimento)
  const servicos = perfil.servicos;
  type ChaveServico = string;
  const idServico = {} as Record<
    ChaveServico,
    {
      id: string;
      preco: string;
      duracao: number;
      nome: string;
      categoria: string;
      entrada?: string;
      saida?: string;
    }
  >;
  for (const [chave, s] of Object.entries(servicos)) {
    const criado = await db.servico.create({
      data: {
        empresaId,
        nome: s.nome,
        descricao: s.porDiaria
          ? `${s.nome}: escolha a entrada e as diárias.`
          : `${s.nome} com hora marcada.`,
        categoria: CategoriaServico[s.categoria],
        preco: s.preco,
        duracaoMinutos: s.duracao,
        cobranca: s.porDiaria ? 'POR_DIARIA' : 'POR_ATENDIMENTO',
        ...(s.entrada && s.saida
          ? {
              horaEntrada: new Date(`1970-01-01T${s.entrada}:00Z`),
              horaSaida: new Date(`1970-01-01T${s.saida}:00Z`),
            }
          : {}),
        ativo: true,
      },
    });
    idServico[chave] = {
      id: criado.id,
      preco: s.preco,
      duracao: s.duracao,
      nome: s.nome,
      categoria: s.categoria,
      entrada: s.entrada,
      saida: s.saida,
    };
  }

  // Consultórios e equipe
  const semana = [
    DiaSemana.SEGUNDA,
    DiaSemana.TERCA,
    DiaSemana.QUARTA,
    DiaSemana.QUINTA,
    DiaSemana.SEXTA,
  ];
  const hora = (hhmm: string) => new Date(`1970-01-01T${hhmm}:00Z`);
  const consultorios: string[] = [];
  const vagasEstadia: { id: string; capacidade: number }[] = [];
  /** Turmas da creche e os pets de cada uma (postos na turma depois que os pets existem). */
  const turmas: { id: string; pets: string[] }[] = [];
  for (const sala of perfil.salas.slice(2)) {
    const r = await db.recurso.create({
      data: {
        empresaId,
        nome: sala.nome,
        tipo: TipoRecurso[sala.tipo],
        capacidade: sala.capacidade ?? 1,
        ativo: true,
      },
    });
    vagasEstadia.push({ id: r.id, capacidade: sala.capacidade ?? 1 });
    if (sala.tipo === 'TURMA') {
      turmas.push({ id: r.id, pets: sala.pets ?? [] });
      // A turma funciona de segunda a sexta das 07:00 às 19:00 e no sábado de manhã.
      for (const diaSemana of semana) {
        await db.horarioAtuacao.create({
          data: {
            recursoId: r.id,
            diaSemana,
            horaInicio: hora('07:00'),
            horaFim: hora('19:00'),
          },
        });
      }
      await db.horarioAtuacao.create({
        data: {
          recursoId: r.id,
          diaSemana: DiaSemana.SABADO,
          horaInicio: hora('08:00'),
          horaFim: hora('13:00'),
        },
      });
    }
  }
  for (const sala of perfil.salas.slice(0, 2)) {
    const r = await db.recurso.create({
      data: {
        empresaId,
        nome: sala.nome,
        tipo: TipoRecurso[sala.tipo],
        capacidade: sala.capacidade ?? 1,
        ativo: true,
      },
    });
    consultorios.push(r.id);
    for (const diaSemana of semana) {
      await db.horarioAtuacao.create({
        data: {
          recursoId: r.id,
          diaSemana,
          horaInicio: hora('08:00'),
          horaFim: hora('18:00'),
        },
      });
    }
  }
  if (consultorios.length === 1) consultorios.push(consultorios[0]);
  // O plantão de domingo usa o consultório 1.
  await db.horarioAtuacao.create({
    data: {
      recursoId: consultorios[0],
      diaSemana: DiaSemana.DOMINGO,
      horaInicio: hora('09:00'),
      horaFim: hora('13:00'),
    },
  });
  const equipe = perfil.equipe;
  const funcionario: Record<string, string> = {};
  for (const f of equipe) {
    const u = await novoUsuario(
      emailDemonstracao(f.chave, sufixo),
      perfis[f.perfil],
    );
    const cpf = cpfAleatorio();
    await db.funcionarioEnterprise.create({
      data: {
        id: u.id,
        nome: f.nome,
        cpfCifrado: cifragem.cifrar(cpf),
        cpfHash: cifragem.indiceCego(cpf),
        cargo: f.cargo,
        ativo: true,
        empresaId,
      },
    });
    funcionario[f.chave] = u.id;
    for (const diaSemana of [...semana, DiaSemana.SABADO, DiaSemana.DOMINGO]) {
      const sabado = diaSemana === DiaSemana.SABADO;
      const domingo = diaSemana === DiaSemana.DOMINGO;
      // No domingo, só os veterinários fazem o plantão.
      if (domingo && f.perfil !== 'Profissional') continue;
      await db.horarioAtuacao.create({
        data: {
          funcionarioId: u.id,
          diaSemana,
          horaInicio: hora(domingo ? '09:00' : '08:00'),
          horaFim: hora(domingo ? '13:00' : sabado ? '12:00' : '18:00'),
        },
      });
    }
  }
  const veterinarios = [funcionario.julia, funcionario.paulo];
  const nomeVet: Record<string, string> = Object.fromEntries(
    equipe.map((f) => [funcionario[f.chave], f.titulo]),
  );

  // Tutores e pets
  const raca = async (especie: string, nome: string) =>
    (
      await db.raca.findFirstOrThrow({
        where: { nome, especie: { nome: especie } },
      })
    ).id;
  const anos = (n: number, meses = 0) =>
    dataBrasilia(agora, -Math.round(n * 365 + meses * 30));
  // O Messi faz aniversário no dia da demonstração: o cartão de parabéns aparece no app.
  const aniversario = (n: number) => {
    const hoje = dataBrasilia(agora, 0);
    return new Date(
      Date.UTC(
        hoje.getUTCFullYear() - n,
        hoje.getUTCMonth(),
        hoje.getUTCDate(),
      ),
    );
  };
  const tutores = [
    {
      chave: 'marina',
      nome: 'Marina Costa',
      tel: '(11) 98888-1001',
      principal: true,
      pets: [
        {
          nome: 'Messi',
          especie: 'Cachorro',
          raca: 'Lulu da Pomerânia',
          sexo: Sexo.MACHO,
          nasc: aniversario(11),
          peso: '4.2',
          cor: 'Preto',
          foto: 'bento.jpg' as const,
          castrado: true,
        },
        {
          nome: 'Afrodite',
          especie: 'Gato',
          raca: 'Persa',
          sexo: Sexo.FEMEA,
          nasc: anos(5, 4),
          peso: '4.0',
          cor: 'Cinza',
          foto: 'luna.jpg' as const,
          castrado: true,
        },
        {
          nome: 'Doce',
          especie: 'Ave',
          raca: 'Calopsita',
          sexo: Sexo.FEMEA,
          nasc: anos(8, 3),
          peso: '0.09',
          cor: 'Cinza e amarelo',
          foto: 'kiwi.jpg' as const,
          castrado: false,
        },
        {
          nome: 'Bolota',
          especie: 'Anfíbio',
          raca: 'Axolote selvagem',
          sexo: Sexo.FEMEA,
          nasc: anos(2),
          peso: '0.12',
          cor: 'Marrom escuro',
          foto: 'bolota.jpg' as const,
          castrado: false,
        },
      ],
    },
    {
      chave: 'ana',
      nome: 'Ana Ribeiro',
      tel: '(11) 98888-1002',
      pets: [
        {
          nome: 'Julieta',
          especie: 'Cachorro',
          raca: 'Sem raça definida',
          sexo: Sexo.FEMEA,
          nasc: anos(2, 2),
          peso: '29.5',
          cor: 'Preto com peito branco',
          foto: 'thor.jpg' as const,
          castrado: false,
        },
      ],
    },
    {
      chave: 'bruno',
      nome: 'Bruno Carvalho',
      tel: '(11) 98888-1003',
      pets: [
        {
          nome: 'Lili',
          especie: 'Cachorro',
          raca: 'Yorkshire',
          sexo: Sexo.FEMEA,
          nasc: anos(10, 2),
          peso: '6.3',
          cor: 'Branco e dourado',
          foto: 'mel.jpg' as const,
          castrado: false,
        },
      ],
    },
    {
      chave: 'carla',
      nome: 'Carla Mendes',
      tel: '(11) 98888-1004',
      pets: [
        {
          nome: 'Pandora',
          especie: 'Cachorro',
          raca: 'Pit Bull',
          sexo: Sexo.FEMEA,
          nasc: anos(7, 5),
          peso: '24.0',
          cor: 'Caramelo e branca',
          foto: 'nina.jpg' as const,
          castrado: false,
        },
      ],
    },
    {
      chave: 'diego',
      nome: 'Diego Ramos',
      tel: '(11) 98888-1005',
      pets: [
        {
          nome: 'Lilica',
          especie: 'Cachorro',
          raca: 'Dachshund',
          sexo: Sexo.FEMEA,
          nasc: anos(5, 2),
          peso: '6.0',
          cor: 'Preto e castanho',
          foto: 'fred.jpg' as const,
          castrado: false,
        },
      ],
    },
    {
      chave: 'elisa',
      nome: 'Elisa Nunes',
      tel: '(11) 98888-1006',
      pets: [
        {
          nome: 'Mimi',
          especie: 'Gato',
          raca: 'Sem raça definida',
          sexo: Sexo.FEMEA,
          nasc: anos(14, 3),
          peso: '4.6',
          cor: 'Tigrado',
          foto: 'simba.jpg' as const,
          castrado: true,
        },
      ],
    },
    {
      chave: 'fabio',
      nome: 'Fábio Teixeira',
      tel: '(11) 98888-1007',
      pets: [
        {
          nome: 'Jorginho',
          especie: 'Cachorro',
          raca: 'Sem raça definida',
          sexo: Sexo.MACHO,
          nasc: anos(7, 1),
          peso: '14.5',
          cor: 'Caramelo',
          foto: 'pipoca.jpg' as const,
          castrado: true,
        },
        {
          nome: 'Jabuti',
          especie: 'Réptil',
          raca: 'Jabuti-piranga',
          sexo: Sexo.FEMEA,
          nasc: anos(12),
          peso: '3.4',
          cor: 'Marrom e amarelo',
          foto: 'dona-lenta.jpg' as const,
          castrado: false,
        },
      ],
    },
  ];
  const pet: Record<string, string> = {};
  const donoDoPet: Record<string, string> = {};
  const petsDaTutora: Record<string, string> = {};
  let tutorPrincipal = '';
  let codigoCliente = 1;
  for (const t of tutores) {
    // A tutora da demonstração do tutor já existe: só vira cliente desta empresa.
    const existente = t.principal ? op.tutora : undefined;
    const email = existente
      ? null
      : t.principal && op.emails
        ? op.emails.tutor
        : emailDemonstracao(t.chave, sufixo);
    let u: { id: string };
    if (existente) {
      u = { id: existente.tutorId };
    } else {
      u = await novoUsuario(email!, perfilTutor, t.tel, Boolean(t.principal));
      const cpf = cpfAleatorio();
      await db.tutor.create({
        data: {
          id: u.id,
          nome: t.nome,
          cpfCifrado: cifragem.cifrar(cpf),
          cpfHash: cifragem.indiceCego(cpf),
          enderecoCidade: 'São Paulo',
          enderecoUf: 'SP',
        },
      });
    }
    if (t.principal) tutorPrincipal = u.id;
    const cliente = await db.cliente.create({
      data: {
        empresaId,
        tutorId: u.id,
        codigo: `CLI-${String(codigoCliente++).padStart(4, '0')}`,
        nome: t.nome,
        // E-mails do domínio reservado não aparecem para a clínica; fica o telefone.
        email: !email || ehEmailDemonstracao(email) ? null : email,
        telefone: t.tel,
        dataVinculo: dataBrasilia(agora, -200 + codigoCliente * 17),
        ativo: true,
      },
    });
    if (termoCliente) {
      await db.consentimento.create({
        data: {
          aceito: true,
          dataAceite: dataBrasilia(agora, -190 + codigoCliente * 17),
          meioColeta: MeioColeta.LINK_DIGITAL,
          ipOrigem: op.ipOrigem ?? '127.0.0.1',
          clienteId: cliente.id,
          termoId: termoCliente.id,
        },
      });
    }
    for (const p of t.pets) {
      const criado = existente
        ? { id: existente.pets[p.nome] }
        : await db.pet.create({
            data: {
              nome: p.nome,
              racaId: await raca(p.especie, p.raca),
              sexo: p.sexo,
              dataNascimento: p.nasc,
              pesoKg: p.peso,
              cor: p.cor,
              castrado: p.castrado,
              status: StatusPet.ATIVO,
              ...(op.comFotos
                ? { fotoUrl: chaveFotoDemonstracao(p.foto) }
                : {}),
            },
          });
      pet[p.nome] = criado.id;
      donoDoPet[p.nome] = u.id;
      if (t.principal) petsDaTutora[p.nome] = criado.id;
      if (t.principal && !existente) {
        // Curva de peso: uma pesagem por mês, chegando ao peso de hoje.
        const variacao = [0.9, 0.93, 0.95, 0.97, 0.985, 1];
        await db.registroPeso.createMany({
          data: variacao.map((f, i) => ({
            petId: criado.id,
            data: dataBrasilia(agora, -30 * (variacao.length - 1 - i)),
            pesoKg: Math.round(Number(p.peso) * f * 100) / 100,
            tutorId: u.id,
          })),
        });
      }
      if (!existente) {
        await db.responsavelPet.create({
          data: {
            petId: criado.id,
            tutorId: u.id,
            tipo: TipoResponsavel.PRINCIPAL,
            dataVinculo: agora,
            ativo: true,
          },
        });
      }
      await db.clientePet.create({
        data: { clienteId: cliente.id, petId: criado.id },
      });
      await db.compartilhamentoPet.create({
        data: {
          petId: criado.id,
          empresaId,
          token: `demo-${sufixo}-${p.nome.toLowerCase()}`,
          escopos: [
            EscopoAcesso.PERFIL_BASICO,
            EscopoAcesso.VACINAS,
            EscopoAcesso.EXAMES,
            EscopoAcesso.MEDICAMENTOS,
            EscopoAcesso.ALERGIAS,
            EscopoAcesso.LINHA_DO_TEMPO,
            EscopoAcesso.PESO,
            EscopoAcesso.ALIMENTACAO,
            EscopoAcesso.ROTINAS,
            EscopoAcesso.SINTOMAS,
            EscopoAcesso.CIO,
            EscopoAcesso.EDICAO_CLINICA,
          ],
          status: StatusCompartilhamento.ATIVO,
          dataConcessao: agora,
        },
      });
    }
  }
  for (const turma of turmas) {
    for (const nome of turma.pets) {
      if (!pet[nome]) continue;
      await db.petTurma.create({
        data: { recursoId: turma.id, petId: pet[nome] },
      });
    }
  }
  await db.alergiaRestricao.create({
    data: {
      petId: pet.Julieta,
      tipo: TipoAlergiaRestricao.RESTRICAO_MEDICAMENTOSA,
      descricao: 'Reação alérgica a dipirona',
      gravidade: Gravidade.GRAVE,
      dataIdentificacao: dataBrasilia(agora, -420),
    },
  });
  await db.alergiaRestricao.create({
    data: {
      petId: pet.Mimi,
      tipo: TipoAlergiaRestricao.RESTRICAO_ALIMENTAR,
      descricao: 'Intolerância a frango',
      gravidade: Gravidade.MODERADA,
    },
  });

  // Família, álbum, rotina e tratamento da tutora: só na primeira empresa (a tutora é a mesma).
  if (!op.tutora) {
    // A família da Marina: o Pedro também cuida do Messi e da Afrodite (vê quem fez o quê)
    const pedro = await novoUsuario(
      emailDemonstracao('pedro', sufixo),
      perfilTutor,
      '(11) 98888-1008',
    );
    const cpfPedro = cpfAleatorio();
    await db.tutor.create({
      data: {
        id: pedro.id,
        nome: 'Pedro Costa',
        cpfCifrado: cifragem.cifrar(cpfPedro),
        cpfHash: cifragem.indiceCego(cpfPedro),
        enderecoCidade: 'São Paulo',
        enderecoUf: 'SP',
      },
    });
    for (const nome of ['Messi', 'Afrodite']) {
      await db.responsavelPet.create({
        data: {
          petId: pet[nome],
          tutorId: pedro.id,
          tipo: TipoResponsavel.ADICIONAL,
          dataVinculo: agora,
          ativo: true,
        },
      });
    }

    // Álbum: algumas fotos da família, que também aparecem na linha do tempo.
    if (op.comFotos) {
      const album: {
        pet: string;
        foto: FotoDemonstracao;
        legenda: string;
        diasAtras: number;
        porPedro?: boolean;
      }[] = [
        {
          pet: 'Messi',
          foto: 'bento-natal.jpg',
          legenda: 'Natal em família',
          diasAtras: 335,
        },
        {
          pet: 'Afrodite',
          foto: 'luna-oculos.jpg',
          legenda: 'Pose de estrela',
          diasAtras: 40,
          porPedro: true,
        },
        {
          pet: 'Jorginho',
          foto: 'pipoca-irmaos.jpg',
          legenda: 'Com os irmãos, no dia da adoção',
          diasAtras: 430,
        },
        {
          pet: 'Jorginho',
          foto: 'pipoca-escondida.jpg',
          legenda: 'O esconderijo favorito',
          diasAtras: 20,
        },
        {
          pet: 'Mimi',
          foto: 'simba-no-pc.jpg',
          legenda: 'Fiscal do home office',
          diasAtras: 12,
        },
      ];
      for (const a of album) {
        await db.fotoPet.create({
          data: {
            petId: pet[a.pet],
            chave: chaveFotoDemonstracao(a.foto),
            legenda: a.legenda,
            tiradaEm: dataBrasilia(agora, -a.diasAtras),
            enviadaPorId: a.porPedro ? pedro.id : donoDoPet[a.pet],
          },
        });
      }
    }

    // Rotinas e um tratamento em andamento, para a tela Hoje do tutor abrir com o dia de verdade
    const hojeData = dataBrasilia(agora, 0);
    const rotina = (
      petNome: string,
      titulo: string,
      tipo: 'PASSEIO' | 'ALIMENTACAO' | 'AREIA' | 'ANTIPULGAS',
      horarios: string[],
      frequencia: 'DIARIA' | 'MENSAL' = 'DIARIA',
    ) =>
      db.rotina.create({
        data: {
          petId: pet[petNome],
          titulo,
          tipo,
          frequencia,
          horarios,
          dataInicio: dataBrasilia(agora, frequencia === 'MENSAL' ? -30 : -20),
          criadoPorId: tutorPrincipal,
        },
      });
    const passeio = await rotina('Messi', 'Passeio', 'PASSEIO', [
      '07:00',
      '19:00',
    ]);
    const comida = await rotina('Messi', 'Comida', 'ALIMENTACAO', [
      '08:00',
      '18:00',
    ]);
    await rotina('Afrodite', 'Trocar a areia', 'AREIA', ['09:00']);
    await rotina('Messi', 'Antipulgas', 'ANTIPULGAS', ['09:00'], 'MENSAL');
    await db.registroRotina.create({
      data: {
        rotinaId: passeio.id,
        data: hojeData,
        horario: '07:00',
        feitoPorId: pedro.id,
        feitoEm: emBrasilia(agora, 0, '07:20'),
      },
    });
    await db.registroRotina.create({
      data: {
        rotinaId: comida.id,
        data: hojeData,
        horario: '08:00',
        feitoPorId: tutorPrincipal,
        feitoEm: emBrasilia(agora, 0, '08:05'),
      },
    });
    // Dia a dia que a família registra e liberou para a empresa: a aba Dia a dia da web (e o
    // histórico de cada cartão) abre com dados de verdade.
    if (perfil.clinica) {
      await db.registroPeso.create({
        data: {
          petId: pet.Messi,
          data: dataBrasilia(agora, -45),
          pesoKg: 4.04,
          empresaId,
        },
      });
    }
    await db.planoAlimentar.create({
      data: {
        petId: pet.Messi,
        alimento: 'Ração premium para raças pequenas',
        metaDiariaGramas: 90,
        limiteDiarioGramas: 110,
        refeicoesPorDia: 2,
        dataInicio: dataBrasilia(agora, -60),
        ativo: true,
      },
    });
    await db.registroAlimentacao.createMany({
      data: Array.from({ length: 10 }, (_, d) => d + 1).flatMap((d) => [
        {
          petId: pet.Messi,
          dataHora: emBrasilia(agora, -d, '08:05'),
          alimento: 'Ração premium para raças pequenas',
          quantidadeGramas: 45,
        },
        {
          petId: pet.Messi,
          dataHora: emBrasilia(agora, -d, '18:10'),
          alimento:
            d % 4 === 0
              ? 'Ração com sachê'
              : 'Ração premium para raças pequenas',
          quantidadeGramas: d % 4 === 0 ? 55 : 45,
        },
      ]),
    });
    await db.passeio.createMany({
      data: [1, 2, 3, 4, 6, 9, 12].map((d, i) => ({
        petId: pet.Messi,
        tutorId: i % 3 === 1 ? pedro.id : tutorPrincipal,
        inicio: emBrasilia(agora, -d, '19:00'),
        fim: emBrasilia(agora, -d, i % 2 ? '19:32' : '19:24'),
        duracaoSegundos: i % 2 ? 1_860 : 1_380,
        distanciaMetros: i % 2 ? 2_150 : 1_640,
      })),
    });
    await db.registroSintoma.createMany({
      data: [
        {
          petId: pet.Messi,
          dataHora: emBrasilia(agora, -5, '21:30'),
          tipo: 'COCEIRA',
          intensidade: 'LEVE',
          descricao: 'Coçando atrás da orelha esquerda.',
          tutorId: tutorPrincipal,
        },
        {
          petId: pet.Messi,
          dataHora: emBrasilia(agora, -12, '07:15'),
          tipo: 'VOMITO',
          intensidade: 'MODERADA',
          descricao: 'Vomitou depois de comer rápido; comeu normal no jantar.',
          tutorId: tutorPrincipal,
        },
      ],
    });
    await db.registroCio.createMany({
      data: [
        {
          petId: pet.Afrodite,
          inicio: dataBrasilia(agora, -190),
          fim: dataBrasilia(agora, -183),
          tutorId: tutorPrincipal,
        },
        {
          petId: pet.Afrodite,
          inicio: dataBrasilia(agora, -24),
          fim: dataBrasilia(agora, -17),
          tutorId: tutorPrincipal,
        },
      ],
    });
    const receita = await db.registroClinico.create({
      data: {
        petId: pet.Messi,
        registradoPorId: perfil.clinica ? funcionario.julia : tutorPrincipal,
        dataRegistro: emBrasilia(agora, -3, '10:40'),
        observacoes: perfil.clinica
          ? `Receitado por Dra. Júlia Andrade · ${nomeFantasia}.`
          : 'Receitado pela veterinária do Messi.',
        valido: true,
        tratamentoMedicamentoso: {
          create: {
            medicamento: 'Apoquel 16 mg',
            dosagem: '1 comprimido',
            viaAdministracao: 'Oral',
            intervaloHoras: 12,
            horaPrimeiraDose: '08:00',
            dataInicio: dataBrasilia(agora, -3),
            dataFim: dataBrasilia(agora, 7),
            status: 'ATIVO',
          },
        },
      },
    });
    await db.doseRegistrada.create({
      data: {
        tratamentoId: receita.id,
        previstaPara: emBrasilia(agora, 0, '08:00'),
        feitoPorId: pedro.id,
        feitoEm: emBrasilia(agora, 0, '08:10'),
      },
    });
    // Avisos de exemplo: dois já recebidos (dá para testar o "lembrar daqui a 15 min") e o próximo.
    const avisoDemo = (
      titulo: string,
      mensagem: string,
      quando: Date,
      enviado: boolean,
    ) => ({
      destinatarioId: tutorPrincipal,
      titulo,
      mensagem,
      canal: 'PUSH' as const,
      dataProgramada: quando,
      dataEnvio: enviado ? quando : null,
      status: enviado ? ('ENVIADA' as const) : ('AGENDADA' as const),
      tentativas: enviado ? 1 : 0,
      origemTipo: 'TRATAMENTO',
      origemId: receita.id,
    });
    await db.notificacao.createMany({
      data: [
        avisoDemo(
          'Hora do remédio de Messi',
          'Apoquel 16 mg: 1 comprimido (Oral).',
          new Date(agora.getTime() - 3 * 3_600_000),
          true,
        ),
        avisoDemo(
          'Vacina do Messi vence em breve',
          'A V10 e a antirrábica vencem nas próximas semanas. Agende pelo app.',
          new Date(agora.getTime() - 26 * 3_600_000),
          true,
        ),
        avisoDemo(
          'Hora do remédio de Messi',
          'Apoquel 16 mg: 1 comprimido (Oral).',
          emBrasilia(agora, 1, '08:00'),
          false,
        ),
      ],
    });
  }

  // Histórico de vacinas: uma atrasada, uma vencendo e as demais em dia
  const vacina = async (
    petNome: string,
    nomeVacina: string,
    aplicadaHaDias: number,
    proximaEmDias: number | null,
    vet: string,
  ) => {
    const registro = await db.registroClinico.create({
      data: {
        dataRegistro: emBrasilia(agora, -aplicadaHaDias, '10:00'),
        valido: true,
        petId: pet[petNome],
        registradoPorId: perfil.clinica ? vet : donoDoPet[petNome],
      },
    });
    await db.vacinacao.create({
      data: {
        id: registro.id,
        nomeVacina,
        fabricante:
          nomeVacina.includes('raiva') || nomeVacina.includes('antirrábica')
            ? 'Zoetis'
            : 'Boehringer Ingelheim',
        lote: `L${String(100000 + aplicadaHaDias * 7).slice(0, 6)}`,
        dataAplicacao: dataBrasilia(agora, -aplicadaHaDias),
        dataProximaDose:
          proximaEmDias === null ? null : dataBrasilia(agora, proximaEmDias),
        responsavelAplicacao: perfil.clinica
          ? `${nomeVet[vet]} · ${nomeFantasia}`
          : 'Clínica veterinária do bairro',
      },
    });
  };
  if (!perfil.clinica)
    await vacina('Lili', 'Vacina V10', 120, 245, funcionario.julia);
  // A carteira dos pets da tutora é uma só: nas outras empresas dela, as vacinas não se repetem.
  if (!op.tutora) {
    await vacina('Messi', 'Vacina V10', 340, 25, funcionario.julia);
    await vacina('Messi', 'Vacina antirrábica', 340, 25, funcionario.julia);
    await vacina('Afrodite', 'Vacina V5 felina', 380, -15, funcionario.paulo);
  }
  await vacina('Julieta', 'Vacina V10', 200, 165, funcionario.paulo);
  await vacina('Julieta', 'Vacina antirrábica', 372, -7, funcionario.paulo);
  await vacina('Pandora', 'Vacina V10', 355, 10, funcionario.julia);
  await vacina('Mimi', 'Vacina V5 felina', 90, 275, funcionario.paulo);
  await vacina('Jorginho', 'Vacina V10', 21, 0, funcionario.paulo);

  // Agenda: uma semana para trás e uma para frente
  type Slot = { pet: string; servico: ChaveServico };
  const rotacao: Slot[] = perfil.rotacao;
  // A agenda bate com a carteira: cada pet toma cada vacina uma vez só na quinzena (a dose
  // aplicada vai para a carteira, como no registro do atendimento), e quem está com a vacina
  // atrasada ou vencendo (acima) só tem a dose marcada para os próximos dias. As outras vezes em
  // que a rotação cairia na mesma vacina viram retorno ou exame.
  const VACINAS: ChaveServico[] = Object.entries(servicos)
    .filter(([, s]) => s.vacina)
    .map(([chave]) => chave);
  const doseEmAberto = new Set([
    'Afrodite:v5',
    'Julieta:raiva',
    'Jorginho:v10',
    'Pandora:v10',
  ]);
  const vacinaNaAgenda = new Set<string>();
  let trocas = 0;
  const semVacinaRepetida = (slot: Slot, futuro: boolean): Slot => {
    if (!VACINAS.includes(slot.servico)) return slot;
    const chave = `${slot.pet}:${slot.servico}`;
    const pode =
      !vacinaNaAgenda.has(chave) && (futuro || !doseEmAberto.has(chave));
    if (pode) {
      vacinaNaAgenda.add(chave);
      return slot;
    }
    return {
      pet: slot.pet,
      servico: trocas++ % 2 ? 'hemograma' : 'retorno',
    };
  };
  // Períodos das estadias do tipo (hotel, creche, cuidado diurno), para a agenda não pôr o mesmo
  // pet em dois lugares ao mesmo tempo.
  const periodosEstadia = perfil.estadias.map((e) => {
    const servicoEstadia = idServico[e.servico];
    const inicioEstadia = emBrasilia(agora, e.inicio, e.hora);
    return {
      pet: e.pet,
      inicio: inicioEstadia,
      fim: fimDaEstadia(
        {
          categoria: servicoEstadia.categoria,
          duracaoMinutos: servicoEstadia.duracao,
        },
        inicioEstadia,
        e.diarias,
      ),
    };
  });
  // Demonstração do tutor: os pets dela estão no hotel nesses dias, então fora do hotel a agenda
  // não os usa. A conta é folgada (do começo do dia da entrada ao fim do dia da saída), porque a
  // hora de entrada e de saída do hotel não é a mesma da lista: assim nada cai em cima da estadia.
  const noHotelDaTutora = foraDoHotel
    ? PERFIS_DEMONSTRACAO.HOTEL_PET.estadias
        .filter((e) => PETS_DA_TUTORA.includes(e.pet))
        .map((e) => ({
          pet: e.pet,
          inicio: emBrasilia(agora, e.inicio, '00:00'),
          fim: emBrasilia(agora, e.inicio + e.diarias, '23:59'),
        }))
    : [];
  // E os horários que os pets dela já têm nas empresas montadas antes: um pet não está em dois
  // lugares ao mesmo tempo (o banco também recusa dois agendamentos dele no mesmo horário).
  const nomeDoPetDaTutora = new Map(
    Object.entries(op.tutora?.pets ?? {}).map(([nome, id]) => [id, nome]),
  );
  const jaMarcadosDaTutora = op.tutora
    ? (
        await db.agendamento.findMany({
          where: {
            petId: { in: [...nomeDoPetDaTutora.keys()] },
            status: { not: StatusAgendamento.CANCELADO },
          },
          select: { petId: true, dataHoraInicio: true, dataHoraFim: true },
        })
      ).map((a) => ({
        pet: nomeDoPetDaTutora.get(a.petId)!,
        inicio: a.dataHoraInicio,
        fim: a.dataHoraFim,
      }))
    : [];
  const hospedadoNoHorario = (petNome: string, inicio: Date, fim: Date) =>
    [...periodosEstadia, ...noHotelDaTutora, ...jaMarcadosDaTutora].some(
      (e) => e.pet === petNome && e.inicio < fim && e.fim > inicio,
    );
  const PETS_RESERVA = ['Lilica', 'Jorginho', 'Jabuti', 'Mimi', 'Afrodite'];
  let pagamentos = 0;
  let indice = 0;
  // Um compromisso do Messi (da Marina, a tutora do "Ver como tutor") remarcado pela clínica e
  // esperando o aceite no app: mostra o fluxo de remarcação dos dois lados.
  // Na demonstração do tutor, só a primeira empresa remarca (um pedido de aceite basta).
  let remarcouDemo = Boolean(op.tutora);
  for (let d = -6; d <= 6; d++) {
    const semanaDia = diaDaSemanaBrasilia(agora, d);
    const todas =
      semanaDia === 0
        ? PLANTAO_DOMINGO
        : semanaDia === 6
          ? HORARIOS.slice(0, 3)
          : HORARIOS.filter((_, i) => (i + d + 7) % 4 !== 3);
    // Onde o forte são as estadias, a agenda de atendimentos é curta.
    const vagas =
      perfil.estadias.length > 0 ? todas.filter((_, i) => i % 3 === 1) : todas;
    // Hoje, o último horário que já começou fica esperando o atendimento: a qualquer hora do dia,
    // quem abre a demonstração tem um atendimento para registrar (o registro só vale depois do horário).
    const emAberto =
      d === 0
        ? vagas.reduce(
            (ultimo, h, i) => (emBrasilia(agora, 0, h) <= agora ? i : ultimo),
            -1,
          )
        : -1;
    for (const [i, horario] of vagas.entries()) {
      const escolhido = semVacinaRepetida(
        rotacao[indice++ % rotacao.length],
        emBrasilia(agora, d, horario) > agora,
      );
      const servico = idServico[escolhido.servico];
      const vet = veterinarios[(i + d + 13) % 2];
      const inicio = emBrasilia(agora, d, horario);
      const fim = new Date(inicio.getTime() + servico.duracao * 60_000);
      // Pet hospedado (ou na creche) nesse horário não tem outro atendimento: vai outro pet.
      const slot = hospedadoNoHorario(escolhido.pet, inicio, fim)
        ? {
            ...escolhido,
            pet:
              PETS_RESERVA.find((p) => !hospedadoNoHorario(p, inicio, fim)) ??
              escolhido.pet,
          }
        : escolhido;
      let status: StatusAgendamento =
        fim <= agora && i !== emAberto
          ? StatusAgendamento.REALIZADO
          : StatusAgendamento.AGENDADO;
      if (d === -2 && i === 1) status = StatusAgendamento.NAO_COMPARECEU;
      if (d === -4 && i === 2) status = StatusAgendamento.CANCELADO;
      const remarcado =
        !remarcouDemo &&
        d >= 2 &&
        slot.pet === 'Messi' &&
        status === StatusAgendamento.AGENDADO;
      if (remarcado) remarcouDemo = true;
      const agendamento = await db.agendamento.create({
        data: {
          dataHoraInicio: inicio,
          dataHoraFim: fim,
          precoContratado: servico.preco,
          status,
          // Metade dos próximos já confirmados pelo tutor no lembrete
          confirmadoEm:
            !remarcado &&
            status === StatusAgendamento.AGENDADO &&
            (i + d) % 2 === 0
              ? new Date(agora.getTime() - 3 * 3_600_000)
              : null,
          // Era um dia antes, no mesmo horário.
          remarcadoDe: remarcado
            ? new Date(inicio.getTime() - 86_400_000)
            : null,
          criadoEm: emBrasilia(agora, d - 5, '12:00'),
          servicoId: servico.id,
          petId: pet[slot.pet],
          profissionalId: vet,
          recursoId: consultorios[(i + d + 13) % 2],
        },
      });
      // Atividade da equipe com o mesmo texto que a API grava (auditoria.interceptor.ts): a
      // recepção aceitou o pedido e o veterinário registrou o atendimento.
      const aceiteEm = emBrasilia(agora, d - 5, '12:00');
      if (aceiteEm < agora) {
        await db.logAuditoria.create({
          data: {
            dataHora: aceiteEm,
            acao: 'POST /solicitacoes/:solicitacaoId/aceite',
            entidade: 'Atividade',
            entidadeId: agendamento.id,
            nivel: NivelLog.INFO,
            autorId: funcionario.rafael,
            empresaId,
          },
        });
      }
      if (status !== StatusAgendamento.REALIZADO) continue;
      await db.logAuditoria.create({
        data: {
          dataHora: fim,
          acao: 'POST /agendamentos/:agendamentoId/atendimento',
          entidade: 'Atividade',
          entidadeId: agendamento.id,
          nivel: NivelLog.INFO,
          autorId: vet,
          empresaId,
        },
      });

      await db.atendimento.create({
        data: {
          dataHoraInicio: inicio,
          dataHoraFim: fim,
          procedimentosRealizados: servicos[slot.servico].procedimento,
          observacoesClinicas:
            servicos[slot.servico].observacao?.(slot.pet) ?? null,
          status: StatusAtendimento.FINALIZADO,
          finalizadoEm: fim,
          agendamentoId: agendamento.id,
          petId: pet[slot.pet],
          registradoPorId: vet,
          profissionalId: vet,
          itemAtendimento: {
            create: [
              {
                quantidade: 1,
                valorUnitario: servico.preco,
                servicoId: servico.id,
              },
            ],
          },
        },
      });
      // Vacina aplicada no atendimento vai para a carteira (próxima dose em um ano).
      if (VACINAS.includes(slot.servico))
        await vacina(slot.pet, servico.nome, -d, 365 + d, vet);
      // Os outros tutores já avaliaram os atendimentos antigos; os da tutora da demonstração
      // ficam esperando a avaliação dela no app.
      if (d <= -2 && donoDoPet[slot.pet] !== tutorPrincipal) {
        const opiniao =
          perfil.opinioes[(indice + d + 20) % perfil.opinioes.length];
        await db.avaliacao.create({
          data: {
            agendamentoId: agendamento.id,
            empresaId,
            autorId: donoDoPet[slot.pet],
            nota: opiniao.nota,
            comentario: opiniao.comentario,
            criadoEm: new Date(fim.getTime() + 5 * 3_600_000),
            ...(opiniao.resposta
              ? {
                  resposta: opiniao.resposta,
                  respondidaEm: new Date(fim.getTime() + 24 * 3_600_000),
                }
              : {}),
          },
        });
      }
      // Hoje e ontem ficam contas em aberto (sem pagamento); o resto já foi pago, pelo app ou,
      // de vez em quando, no local (registrado pela recepção, com a justificativa).
      const pago = d < -1 || (d === -1 && i % 2 === 0);
      // Serviço gratuito (visita de adaptação, avaliação): não há o que pagar.
      if (!pago || Number(servico.preco) <= 0) continue;
      const noLocal = (indice + d) % 5 === 0;
      await db.pagamento.create({
        data: {
          codigoTransacao: `demo-${sufixo}-${++pagamentos}`,
          valor: servico.preco,
          dataHora: fim,
          metodo: noLocal
            ? MetodoPagamento.DINHEIRO
            : [
                MetodoPagamento.PIX,
                MetodoPagamento.CARTAO_CREDITO,
                MetodoPagamento.CARTAO_DEBITO,
              ][pagamentos % 3],
          status: StatusPagamento.ACEITO,
          dataConfirmacao: new Date(fim.getTime() + 15 * 60_000),
          pagadorId: donoDoPet[slot.pet],
          recebedorId: empresaId,
          agendamentoId: agendamento.id,
          ...(noLocal
            ? {
                noLocal: true,
                registradoPorId: funcionario.rafael,
                justificativa: 'Pagou em dinheiro no balcão, sem recibo.',
              }
            : {}),
        },
      });
    }
  }

  // Um banho de dois meses atrás: a tela Hoje do app lembra "faz 2 meses do último banho".
  const banhoAntigo = emBrasilia(agora, -62, '10:00');
  if (!op.tutora)
    await db.agendamento.create({
      data: {
        dataHoraInicio: banhoAntigo,
        dataHoraFim: new Date(banhoAntigo.getTime() + 60 * 60_000),
        precoContratado: idServico.banho.preco,
        status: StatusAgendamento.REALIZADO,
        criadoEm: emBrasilia(agora, -65, '12:00'),
        servicoId: idServico.banho.id,
        petId: pet['Messi'],
      },
    });

  // Pedidos de agendamento esperando resposta da clínica
  const pedidos = perfil.pedidosPendentes;
  for (const p of pedidos) {
    await db.solicitacaoServico.create({
      data: {
        dataSolicitacao: new Date(agora.getTime() - 40 * 60_000),
        dataHoraDesejada: emBrasilia(
          agora,
          diaUtil(agora, p.dias),
          idServico[p.servico].entrada ?? p.hora,
        ),
        status: StatusSolicitacao.PENDENTE,
        observacoes: p.obs ?? undefined,
        diarias: p.diarias ?? null,
        tutorId: donoDoPet[p.pet],
        petId: pet[p.pet],
        servicoId: idServico[p.servico].id,
        ...(p.adicionais?.length
          ? {
              adicionais: {
                create: p.adicionais.map((a, i) => ({
                  ordem: i + 1,
                  servicoId: idServico[a].id,
                })),
              },
            }
          : {}),
      },
    });
  }

  // Conversa da tutora principal com a clínica
  const conversa = await db.conversa.create({
    data: {
      tipo: TipoConversa.EMPRESA,
      dataInicio: emBrasilia(agora, -1, '18:10'),
      status: StatusConversa.ABERTA,
      tutorId: tutorPrincipal,
      empresaId,
      petId: perfil.tipo === 'CLINICA_VETERINARIA' ? pet.Afrodite : pet.Messi,
    },
  });
  const mensagens: [string | null, string, number][] = [
    [tutorPrincipal, perfil.conversa[0], 0],
    [empresaId, perfil.conversa[1], 12],
    [tutorPrincipal, perfil.conversa[2], 20],
  ];
  for (const [remetenteId, conteudo, minutos] of mensagens) {
    await db.mensagem.create({
      data: {
        conversaId: conversa.id,
        remetenteId,
        conteudo,
        dataHoraEnvio: new Date(
          emBrasilia(agora, -1, '18:10').getTime() + minutos * 60_000,
        ),
        lida: remetenteId !== tutorPrincipal,
      },
    });
  }

  // A tutora da demonstração tem o PANTERA pelos dias da demonstração, para quem testa ver o
  // assistente virtual; vale o mesmo limite diário de mensagens de qualquer assinante.
  if (!op.tutora)
    await db.assinatura.create({
      data: {
        tutorId: tutorPrincipal,
        plano: TipoPlano.PANTERA,
        status: StatusAssinatura.ATIVA,
        dataInicio: dataBrasilia(agora, 0),
        dataFim: dataBrasilia(agora, 2),
      },
    });

  await criarEstadias();
  await criarLoja();
  await criarPlanoMensal();

  // Termos vigentes já aceitos pelas contas que entram, para a demonstração abrir direto
  await aceitarTermos(
    db,
    empresaId,
    [TipoTermo.TERMOS_ENTERPRISE, TipoTermo.POLITICA_PRIVACIDADE],
    agora,
    op.ipOrigem ?? '127.0.0.1',
  );
  if (!op.tutora) {
    await aceitarTermos(
      db,
      tutorPrincipal,
      [TipoTermo.TERMOS_USO_APP, TipoTermo.POLITICA_PRIVACIDADE],
      agora,
      op.ipOrigem ?? '127.0.0.1',
    );
  }

  return { empresaId, tutorId: tutorPrincipal, petsDaTutora };

  /**
   * Plano mensal da empresa (UC-64): o primeiro serviço com hora marcada, 4 vezes por mês com
   * desconto, assinado para a Julieta com a mensalidade do mês recebida no local.
   */
  async function criarPlanoMensal() {
    const chave = Object.keys(idServico).find(
      (k) => !servicos[k]?.porDiaria && Number(idServico[k].preco) > 0,
    );
    const base = chave ? idServico[chave] : undefined;
    const thor = pet.Julieta;
    const dono = donoDoPet.Julieta ?? tutorPrincipal;
    if (!base || !thor) return;
    const valor = Math.round(Number(base.preco) * 4 * 0.85);
    const plano = await db.planoCliente.create({
      data: {
        empresaId,
        nome: `${base.nome} todo mês`,
        descricao: `4 vezes ${base.nome.toLowerCase()} por mês, com 15% de desconto.`,
        valorMensal: valor,
        itens: { create: [{ servicoId: base.id, quantidadeMes: 4 }] },
      },
    });
    const inicio = emBrasilia(agora, -10, '10:00');
    const assinatura = await db.assinaturaCliente.create({
      data: {
        planoId: plano.id,
        petId: thor,
        tutorId: dono,
        status: 'ATIVA',
        periodoInicio: inicio,
        periodoAte: new Date(inicio.getTime() + 30 * 86_400_000),
      },
    });
    await db.pagamento.create({
      data: {
        codigoTransacao: `local-demo-${sufixo}-plano`,
        valor,
        dataHora: inicio,
        metodo: MetodoPagamento.PIX,
        status: StatusPagamento.ACEITO,
        dataConfirmacao: inicio,
        pagadorId: dono,
        recebedorId: empresaId,
        assinaturaClienteId: assinatura.id,
        noLocal: true,
        registradoPorId: empresaId,
        justificativa: 'Mensalidade paga no Pix da loja, no balcão.',
      },
    });
  }

  /**
   * Hospedagem, creche e cuidado diurno: as estadias passadas (com entrada, saída, conta e
   * pagamento), as de agora (com entrada e o diário do dia) e as próximas, mais o pacote.
   */
  async function criarEstadias() {
    if (perfil.estadias.length === 0) return;
    const pacote = perfil.pacote
      ? await db.pacoteDiarias.create({
          data: {
            empresaId,
            servicoId: idServico[perfil.pacote.servico].id,
            petId: pet[perfil.pacote.pet],
            diariasTotal: perfil.pacote.diarias,
            valor: perfil.pacote.valor,
            criadoEm: emBrasilia(agora, -10, '09:00'),
          },
        })
      : null;
    if (pacote) {
      await db.pagamento.create({
        data: {
          codigoTransacao: `demo-${sufixo}-pacote`,
          valor: pacote.valor,
          dataHora: emBrasilia(agora, -10, '09:05'),
          metodo: MetodoPagamento.PIX,
          status: StatusPagamento.ACEITO,
          dataConfirmacao: emBrasilia(agora, -10, '09:06'),
          pagadorId: donoDoPet[perfil.pacote!.pet],
          recebedorId: empresaId,
          pacoteId: pacote.id,
        },
      });
    }
    let usadas = 0;
    const ocupacao = new Map<string, { inicio: Date; fim: Date }[]>();
    for (const [n, e] of perfil.estadias.entries()) {
      const servico = idServico[e.servico];
      const inicio = emBrasilia(agora, e.inicio, servico.entrada ?? e.hora);
      const fim = fimDaEstadia(
        {
          categoria: servico.categoria,
          duracaoMinutos: servico.duracao,
          horaEntrada: servico.entrada
            ? new Date(`1970-01-01T${servico.entrada}:00Z`)
            : null,
          horaSaida: servico.saida
            ? new Date(`1970-01-01T${servico.saida}:00Z`)
            : null,
        },
        inicio,
        e.diarias,
      );
      // A turma do pet, na creche; senão a primeira sala ou baia com vaga (como a API escolhe).
      const daTurma = turmas.find((t) => t.pets.includes(e.pet));
      const vaga =
        (daTurma && vagasEstadia.find((v) => v.id === daTurma.id)) ??
        vagasEstadia.find((v) => {
          const doRecurso = ocupacao.get(v.id) ?? [];
          const cruzam = doRecurso.filter(
            (o) => o.inicio < fim && o.fim > inicio,
          ).length;
          return cruzam < v.capacidade;
        }) ??
        vagasEstadia[0];
      ocupacao.set(vaga.id, [
        ...(ocupacao.get(vaga.id) ?? []),
        { inicio, fim },
      ]);
      const terminou = fim <= agora;
      const comecou = inicio <= agora;
      const pelaPacote = !!(
        e.pacote &&
        pacote &&
        usadas + e.diarias <= pacote.diariasTotal
      );
      if (pelaPacote) usadas += e.diarias;
      const preco = pelaPacote
        ? '0.00'
        : ((Math.round(Number(servico.preco) * 100) * e.diarias) / 100).toFixed(
            2,
          );
      const entradaEm = comecou
        ? new Date(inicio.getTime() + 10 * 60_000)
        : null;
      const saidaEm = terminou ? new Date(fim.getTime() - 20 * 60_000) : null;
      const agendamento = await db.agendamento.create({
        data: {
          dataHoraInicio: inicio,
          dataHoraFim: fim,
          precoContratado: preco,
          status: terminou
            ? StatusAgendamento.REALIZADO
            : StatusAgendamento.AGENDADO,
          estadia: true,
          entradaEm,
          saidaEm,
          pacoteId: pelaPacote ? pacote.id : null,
          criadoEm: emBrasilia(agora, e.inicio - 4, '12:00'),
          servicoId: servico.id,
          petId: pet[e.pet],
          recursoId: vaga.id,
        },
      });
      if (terminou) {
        await db.atendimento.create({
          data: {
            dataHoraInicio: entradaEm!,
            dataHoraFim: saidaEm!,
            procedimentosRealizados: `${servico.nome}: entrada e saída registradas.`,
            status: StatusAtendimento.FINALIZADO,
            finalizadoEm: saidaEm!,
            agendamentoId: agendamento.id,
            petId: pet[e.pet],
            registradoPorId: funcionario.rafael,
            itemAtendimento: {
              create: [
                {
                  quantidade: 1,
                  valorUnitario: preco,
                  servicoId: servico.id,
                  observacao: `${e.diarias} ${e.diarias === 1 ? 'diária' : 'diárias'}`,
                },
              ],
            },
          },
        });
        // A mais recente fica a pagar; as outras, pagas.
        if (!pelaPacote && n % 3 !== 2) {
          await db.pagamento.create({
            data: {
              codigoTransacao: `demo-${sufixo}-estadia-${n}`,
              valor: preco,
              dataHora: saidaEm!,
              metodo: MetodoPagamento.CARTAO_CREDITO,
              status: StatusPagamento.ACEITO,
              dataConfirmacao: saidaEm!,
              pagadorId: donoDoPet[e.pet],
              recebedorId: empresaId,
              agendamentoId: agendamento.id,
            },
          });
        }
      }
      // Estadia de agora: o diário do dia até o horário em que a demonstração abriu.
      if (comecou && !terminou) {
        for (const [k, r] of DIARIO_EXEMPLO.entries()) {
          const quando = emBrasilia(agora, 0, r.hora);
          if (quando > agora || quando < inicio) continue;
          await db.registroEstadia.create({
            data: {
              agendamentoId: agendamento.id,
              texto: r.texto.replace('Chegou', `${e.pet} chegou`),
              autorId:
                equipe[k % 2].chave === 'julia'
                  ? funcionario.julia
                  : funcionario.paulo,
              criadoEm: quando,
            },
          });
        }
      }
    }
    if (pacote && usadas > 0) {
      await db.pacoteDiarias.update({
        where: { id: pacote.id },
        data: { diariasUsadas: usadas },
      });
    }
  }

  /** Produtos da loja e, no pet shop, pedidos em várias situações (reserva, separado, balcão). */
  async function criarLoja() {
    if (perfil.produtos.length === 0) return;
    const produtos: { id: string; preco: string; nome: string }[] = [];
    for (const p of perfil.produtos) {
      const criado = await db.produto.create({
        data: {
          empresaId,
          nome: p.nome,
          descricao: p.descricao,
          categoria: p.categoria,
          preco: p.preco,
          estoque: p.estoque ?? null,
          // Aviso de estoque baixo com 5 ou menos (a demonstração mostra um produto nele).
          estoqueMinimo: p.estoque !== undefined ? 5 : null,
          ativo: true,
        },
      });
      produtos.push({ id: criado.id, preco: p.preco, nome: p.nome });
      // Histórico do estoque: inventário, compra, vendas e uma perda, terminando no saldo de hoje.
      if (p.estoque !== undefined) {
        const e = p.estoque;
        const passos: {
          dias: number;
          tipo: 'CONTAGEM' | 'ENTRADA' | 'VENDA' | 'SAIDA';
          quantidade: number;
          saldo: number;
          motivo: string;
        }[] = [
          {
            dias: -25,
            tipo: 'CONTAGEM',
            quantidade: e + 2,
            saldo: e + 2,
            motivo: 'Inventário do mês',
          },
          {
            dias: -12,
            tipo: 'ENTRADA',
            quantidade: 6,
            saldo: e + 8,
            motivo: 'Compra do fornecedor',
          },
          {
            dias: -5,
            tipo: 'VENDA',
            quantidade: -5,
            saldo: e + 3,
            motivo: 'Venda no balcão',
          },
          {
            dias: -2,
            tipo: 'SAIDA',
            quantidade: -3,
            saldo: e,
            motivo: 'Perda ou avaria',
          },
        ];
        await db.movimentoEstoque.createMany({
          data: passos.map((m) => ({
            produtoId: criado.id,
            tipo: m.tipo,
            quantidade: m.quantidade,
            saldo: m.saldo,
            motivo: m.motivo,
            usuarioId: empresaId,
            criadoEm: emBrasilia(agora, m.dias, '10:00'),
          })),
        });
      }
    }
    if (perfil.tipo !== 'PET_SHOP') return;
    const clienteDe = async (tutorId: string) =>
      (
        await db.cliente.findFirst({
          where: { empresaId, tutorId },
          select: { id: true },
        })
      )?.id ?? null;
    const pedido = async (
      codigo: string,
      tutorPet: string,
      itens: [number, number][],
      status: 'RESERVADO' | 'SEPARADO' | 'ENTREGUE',
      diasAtras: number,
      entrega: 'RETIRADA' | 'ENTREGA_DA_LOJA' = 'RETIRADA',
    ) => {
      const total =
        itens.reduce(
          (soma, [i, q]) =>
            soma + Math.round(Number(produtos[i].preco) * 100) * q,
          0,
        ) / 100;
      const tutorId = donoDoPet[tutorPet];
      return db.pedido.create({
        data: {
          codigo: `P-${codigo}${sufixo.slice(0, 8).toUpperCase()}`,
          status,
          entrega,
          enderecoEntrega:
            entrega === 'ENTREGA_DA_LOJA'
              ? 'Rua Fradique Coutinho, 410, ap. 32 · Pinheiros'
              : null,
          total: total.toFixed(2),
          empresaId,
          tutorId,
          clienteId: await clienteDe(tutorId),
          petId: pet[tutorPet],
          criadoEm: emBrasilia(agora, -diasAtras, '11:00'),
          itens: {
            create: itens.map(([i, q]) => ({
              produtoId: produtos[i].id,
              quantidade: q,
              valorUnitario: produtos[i].preco,
            })),
          },
        },
      });
    };
    // Reserva da Marina para retirar no banho do Messi, ainda a pagar.
    await pedido(
      'R1',
      'Messi',
      [
        [0, 1],
        [4, 2],
      ],
      'RESERVADO',
      0,
    );
    // Separado para entrega, já pago pelo app.
    const separado = await pedido(
      'S2',
      'Julieta',
      [
        [1, 1],
        [10, 1],
      ],
      'SEPARADO',
      1,
      'ENTREGA_DA_LOJA',
    );
    await db.pagamento.create({
      data: {
        codigoTransacao: `demo-${sufixo}-pedido-s2`,
        valor: separado.total,
        dataHora: emBrasilia(agora, -1, '11:05'),
        metodo: MetodoPagamento.PIX,
        status: StatusPagamento.ACEITO,
        dataConfirmacao: emBrasilia(agora, -1, '11:06'),
        pagadorId: separado.tutorId,
        recebedorId: empresaId,
        pedidoId: separado.id,
      },
    });
    // Entregue e pago no balcão, com a justificativa da recepção.
    const entregue = await pedido(
      'E3',
      'Lili',
      [
        [2, 1],
        [12, 1],
      ],
      'ENTREGUE',
      3,
    );
    await db.pagamento.create({
      data: {
        codigoTransacao: `local-demo-${sufixo}-e3`,
        valor: entregue.total,
        dataHora: emBrasilia(agora, -3, '17:30'),
        metodo: MetodoPagamento.DINHEIRO,
        status: StatusPagamento.ACEITO,
        dataConfirmacao: emBrasilia(agora, -3, '17:30'),
        pagadorId: entregue.tutorId,
        recebedorId: empresaId,
        pedidoId: entregue.id,
        noLocal: true,
        registradoPorId: funcionario.rafael,
        justificativa: 'Pagou em dinheiro na retirada; troco de R$ 5,10.',
      },
    });
  }
}

/** Deslocamento em dias até o n-ésimo dia útil (segunda a sexta) depois de hoje. */
function diaUtil(agora: Date, n: number): number {
  let dias = 0;
  let contados = 0;
  while (contados < n) {
    dias++;
    const semana = diaDaSemanaBrasilia(agora, dias);
    if (semana !== 0 && semana !== 6) contados++;
  }
  return dias;
}

async function aceitarTermos(
  db: Db,
  usuarioId: string,
  tipos: TipoTermo[],
  agora: Date,
  ipOrigem: string,
) {
  for (const tipo of tipos) {
    const termo = await db.termoUso.findFirst({
      where: { tipo, dataVigencia: { lte: agora } },
      orderBy: { dataVigencia: 'desc' },
    });
    if (!termo) continue;
    await db.consentimento.create({
      data: {
        aceito: true,
        dataAceite: agora,
        meioColeta: MeioColeta.ACEITE_NO_APP,
        ipOrigem,
        usuarioId,
        termoId: termo.id,
      },
    });
  }
}
