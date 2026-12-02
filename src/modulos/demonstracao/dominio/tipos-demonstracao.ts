/**
 * O que muda na demonstração conforme o tipo de estabelecimento escolhido: nome, serviços, salas
 * e baias, equipe, a rotação da agenda, as estadias, os produtos e a conversa com a tutora. Os
 * tutores e os pets são os mesmos em todos os tipos.
 */

export type TipoDemonstracao =
  | 'CLINICA_VETERINARIA'
  | 'PET_SHOP'
  | 'HOTEL_PET'
  | 'CRECHE'
  | 'CASA_DE_CUIDADO';

export const TIPOS_DEMONSTRACAO: TipoDemonstracao[] = [
  'CLINICA_VETERINARIA',
  'PET_SHOP',
  'HOTEL_PET',
  'CRECHE',
  'CASA_DE_CUIDADO',
];

export type CategoriaDemo =
  | 'CONSULTA'
  | 'EXAME'
  | 'CIRURGIA'
  | 'VACINACAO'
  | 'BANHO_TOSA'
  | 'HOSPEDAGEM'
  | 'PET_SITTER'
  | 'CRECHE'
  | 'OUTRO';

export interface ServicoDemo {
  nome: string;
  categoria: CategoriaDemo;
  preco: string;
  duracao: number;
  porDiaria?: boolean;
  /** Diária: entrada a partir de e saída até (check-in e check-out), "HH:MM". */
  entrada?: string;
  saida?: string;
  /** Vacina: a dose aplicada no atendimento vai para a carteira. */
  vacina?: boolean;
  procedimento: string;
  observacao?: (pet: string) => string | null;
}

export interface SalaDemo {
  nome: string;
  tipo: 'SALA' | 'EQUIPAMENTO' | 'BAIA' | 'VEICULO' | 'OUTRO' | 'TURMA';
  capacidade?: number;
  /** Turma da creche: os pets dela (a diária usa o horário da turma). */
  pets?: string[];
}

export interface EstadiaDemo {
  pet: string;
  servico: string;
  /** Dias a partir de hoje (negativo: começou antes). */
  inicio: number;
  diarias: number;
  hora: string;
  /** Sai pelo pacote de diárias do pet. */
  pacote?: boolean;
}

export interface ProdutoDemo {
  nome: string;
  categoria:
    | 'ALIMENTACAO'
    | 'PETISCO'
    | 'HIGIENE'
    | 'ACESSORIO'
    | 'BRINQUEDO'
    | 'MEDICAMENTO'
    | 'OUTRO';
  preco: string;
  estoque?: number;
  descricao: string;
}

export interface PerfilDemonstracao {
  tipo: TipoDemonstracao;
  nomeFantasia: string;
  razaoSocial: string;
  slug: string;
  instagram: string;
  descricao: string;
  horarioFuncionamento: string;
  politicaCancelamento: string;
  fazEntrega?: boolean;
  regrasEntrega?: string;
  /** A equipe é de veterinários: vacinas e receitas saem registradas por ela. */
  clinica: boolean;
  servicos: Record<string, ServicoDemo>;
  /** As duas primeiras recebem os atendimentos da agenda; as outras, as estadias. */
  salas: SalaDemo[];
  /** Dois profissionais e um atendente. */
  equipe: {
    chave: string;
    nome: string;
    cargo: string;
    perfil: 'Profissional' | 'Atendente';
    titulo: string;
  }[];
  rotacao: { pet: string; servico: string }[];
  estadias: EstadiaDemo[];
  /** Pacote de diárias vendido para um pet (creche e hotel). */
  pacote?: { pet: string; servico: string; diarias: number; valor: string };
  pedidosPendentes: {
    pet: string;
    servico: string;
    dias: number;
    hora: string;
    obs: string | null;
    diarias?: number;
    /** Serviços pedidos junto (na estadia, durante ela: a empresa escolhe o horário ao aceitar). */
    adicionais?: string[];
  }[];
  conversa: [string, string, string];
  /**
   * Na demonstração do tutor, os pets da tutora só ficam no hotel: nas outras empresas de
   * estadia, a conversa dela não fala de um pet que está lá.
   */
  conversaSemEstadia?: [string, string, string];
  produtos: ProdutoDemo[];
  opinioes: { nota: number; comentario: string | null; resposta?: string }[];
}

const BANHO_COMUM: ServicoDemo = {
  nome: 'Banho',
  categoria: 'BANHO_TOSA',
  preco: '70.00',
  duracao: 60,
  procedimento:
    'Banho com shampoo neutro, secagem, escovação e limpeza de ouvidos.',
};

const clinica: PerfilDemonstracao = {
  tipo: 'CLINICA_VETERINARIA',
  nomeFantasia: 'Clínica Vida Animal',
  razaoSocial: 'Serviços Veterinários Ltda.',
  slug: 'vida-animal',
  instagram: '.vet',
  descricao:
    'Clínica veterinária em Pinheiros com atendimento clínico, vacinas e exames no mesmo lugar. Dois veterinários na equipe e um consultório só para gatos.',
  horarioFuncionamento:
    'Segunda a sexta, das 8h às 18h · Sábado, das 8h às 12h · Domingo, plantão das 9h às 13h',
  politicaCancelamento:
    'Cancele ou remarque pelo app até 2 horas antes, sem custo. Faltas sem aviso podem exigir pagamento antecipado no próximo agendamento.',
  clinica: true,
  servicos: {
    consulta: {
      nome: 'Consulta clínica',
      categoria: 'CONSULTA',
      preco: '180.00',
      duracao: 40,
      procedimento:
        'Anamnese, exame físico completo, ausculta cardíaca e pulmonar, aferição de temperatura e peso.',
      observacao: (pet) =>
        `${pet} em bom estado geral. Orientado retorno em 30 dias se os sintomas voltarem.`,
    },
    retorno: {
      nome: 'Retorno de consulta',
      categoria: 'CONSULTA',
      preco: '90.00',
      duracao: 20,
      procedimento: 'Reavaliação clínica após tratamento; lesões em regressão.',
    },
    v10: {
      nome: 'Vacina V10',
      categoria: 'VACINACAO',
      preco: '120.00',
      duracao: 20,
      vacina: true,
      procedimento:
        'Avaliação clínica pré-vacinal e aplicação da vacina por via subcutânea.',
    },
    raiva: {
      nome: 'Vacina antirrábica',
      categoria: 'VACINACAO',
      preco: '90.00',
      duracao: 15,
      vacina: true,
      procedimento:
        'Avaliação clínica pré-vacinal e aplicação da vacina por via subcutânea.',
    },
    v5: {
      nome: 'Vacina V5 felina',
      categoria: 'VACINACAO',
      preco: '140.00',
      duracao: 20,
      vacina: true,
      procedimento:
        'Avaliação clínica pré-vacinal e aplicação da vacina por via subcutânea.',
    },
    hemograma: {
      nome: 'Hemograma completo',
      categoria: 'EXAME',
      preco: '95.00',
      duracao: 20,
      procedimento: 'Coleta de sangue para hemograma completo.',
      observacao: () => 'Resultado disponível em até 24 horas.',
    },
    ultrassom: {
      nome: 'Ultrassom abdominal',
      categoria: 'EXAME',
      preco: '220.00',
      duracao: 40,
      procedimento: 'Ultrassonografia abdominal completa.',
    },
    banho: {
      nome: 'Banho terapêutico',
      categoria: 'BANHO_TOSA',
      preco: '80.00',
      duracao: 60,
      procedimento: 'Banho com shampoo terapêutico receitado e secagem.',
    },
  },
  salas: [
    { nome: 'Consultório 1', tipo: 'SALA' },
    { nome: 'Consultório 2', tipo: 'SALA' },
  ],
  equipe: [
    {
      chave: 'julia',
      nome: 'Júlia Andrade',
      cargo: 'Médica-veterinária',
      perfil: 'Profissional',
      titulo: 'Dra. Júlia Andrade',
    },
    {
      chave: 'paulo',
      nome: 'Paulo Lima',
      cargo: 'Médico-veterinário',
      perfil: 'Profissional',
      titulo: 'Dr. Paulo Lima',
    },
    {
      chave: 'rafael',
      nome: 'Rafael Souza',
      cargo: 'Recepcionista',
      perfil: 'Atendente',
      titulo: 'Rafael Souza',
    },
  ],
  rotacao: [
    { pet: 'Julieta', servico: 'consulta' },
    { pet: 'Lili', servico: 'v10' },
    { pet: 'Messi', servico: 'consulta' },
    { pet: 'Pandora', servico: 'hemograma' },
    { pet: 'Afrodite', servico: 'v5' },
    { pet: 'Mimi', servico: 'consulta' },
    { pet: 'Lilica', servico: 'retorno' },
    { pet: 'Jorginho', servico: 'v10' },
    { pet: 'Pandora', servico: 'ultrassom' },
    { pet: 'Julieta', servico: 'raiva' },
  ],
  estadias: [],
  pedidosPendentes: [
    {
      pet: 'Afrodite',
      servico: 'v5',
      dias: 1,
      hora: '10:00',
      obs: 'A vacina dela está atrasada.',
    },
    {
      pet: 'Lilica',
      servico: 'consulta',
      dias: 2,
      hora: '15:00',
      obs: 'Está coçando muito as orelhas.',
    },
    { pet: 'Jorginho', servico: 'raiva', dias: 3, hora: '09:00', obs: null },
  ],
  conversa: [
    'Oi! A Afrodite pode tomar a vacina mesmo tendo espirrado um pouco ontem?',
    'Oi, Marina! Se ela estiver comendo bem e sem febre, pode sim. A Dra. Júlia avalia antes de aplicar.',
    'Perfeito, pedi o horário de amanhã pelo app.',
  ],
  produtos: [
    {
      nome: 'Ração terapêutica renal 2 kg',
      categoria: 'ALIMENTACAO',
      preco: '189.90',
      estoque: 6,
      descricao: 'Só com indicação da veterinária.',
    },
    {
      nome: 'Antipulgas mastigável (cães 4 a 10 kg)',
      categoria: 'MEDICAMENTO',
      preco: '89.90',
      estoque: 14,
      descricao: 'Proteção por 1 mês. Dose única mensal.',
    },
    {
      nome: 'Vermífugo para gatos',
      categoria: 'MEDICAMENTO',
      preco: '42.00',
      estoque: 10,
      descricao: 'Comprimido palatável.',
    },
    {
      nome: 'Colar elizabetano M',
      categoria: 'ACESSORIO',
      preco: '35.00',
      estoque: 4,
      descricao: 'Para o pós-operatório.',
    },
    {
      nome: 'Shampoo dermatológico 250 ml',
      categoria: 'HIGIENE',
      preco: '64.00',
      descricao: 'Para pele sensível.',
    },
  ],
  opinioes: [
    {
      nota: 5,
      comentario: 'Atendimento muito carinhoso, explicaram tudo com calma.',
      resposta: 'Obrigado! Até a próxima.',
    },
    { nota: 5, comentario: 'Pontuais e atenciosos. Recebi o resumo no app.' },
    {
      nota: 4,
      comentario: 'Gostei muito, só esperei uns minutos na recepção.',
    },
    { nota: 5, comentario: null },
    {
      nota: 3,
      comentario: 'Bom atendimento, mas o estacionamento é difícil.',
      resposta:
        'Obrigado pelo retorno! Temos convênio com o estacionamento ao lado.',
    },
    { nota: 5, comentario: 'Melhor clínica do bairro.' },
  ],
};

const petShop: PerfilDemonstracao = {
  tipo: 'PET_SHOP',
  nomeFantasia: 'Pet Shop Patas Felizes',
  razaoSocial: 'Comércio de Artigos para Animais Ltda.',
  slug: 'patas-felizes',
  instagram: '.petshop',
  descricao:
    'Banho e tosa com hora marcada e loja com ração, petiscos, higiene e acessórios. Reserve pelo app e retire na loja, ou receba em casa pela nossa entrega.',
  horarioFuncionamento: 'Segunda a sábado, das 9h às 19h',
  politicaCancelamento:
    'Banho e tosa: cancele ou remarque pelo app até 2 horas antes. Reservas de produtos ficam separadas por 2 dias.',
  fazEntrega: true,
  regrasEntrega:
    'Entrega feita pela própria loja, de segunda a sábado, em Pinheiros, Vila Madalena e Butantã. Grátis acima de R$ 150; abaixo disso, R$ 12. Pedidos até as 15h saem no mesmo dia.',
  clinica: false,
  servicos: {
    banho: { ...BANHO_COMUM, nome: 'Banho', preco: '70.00' },
    banhoTosa: {
      nome: 'Banho e tosa completa',
      categoria: 'BANHO_TOSA',
      preco: '120.00',
      duracao: 90,
      procedimento:
        'Banho, secagem, tosa na tesoura e máquina, corte de unhas e perfume.',
      observacao: (pet) => `${pet} ficou tranquilo durante a tosa.`,
    },
    higienica: {
      nome: 'Tosa higiênica',
      categoria: 'BANHO_TOSA',
      preco: '50.00',
      duracao: 30,
      procedimento: 'Tosa das patas, barriga e região íntima.',
    },
    hidratacao: {
      nome: 'Hidratação de pelagem',
      categoria: 'BANHO_TOSA',
      preco: '45.00',
      duracao: 30,
      procedimento: 'Máscara hidratante com escovação.',
    },
    unhas: {
      nome: 'Corte de unhas',
      categoria: 'OUTRO',
      preco: '25.00',
      duracao: 15,
      procedimento: 'Corte e lixamento das unhas.',
    },
  },
  salas: [
    { nome: 'Box de banho 1', tipo: 'SALA' },
    { nome: 'Box de banho 2', tipo: 'SALA' },
  ],
  equipe: [
    {
      chave: 'julia',
      nome: 'Júlia Andrade',
      cargo: 'Banhista e tosadora',
      perfil: 'Profissional',
      titulo: 'Júlia',
    },
    {
      chave: 'paulo',
      nome: 'Paulo Lima',
      cargo: 'Tosador',
      perfil: 'Profissional',
      titulo: 'Paulo',
    },
    {
      chave: 'rafael',
      nome: 'Rafael Souza',
      cargo: 'Atendente da loja',
      perfil: 'Atendente',
      titulo: 'Rafael',
    },
  ],
  rotacao: [
    { pet: 'Julieta', servico: 'banhoTosa' },
    { pet: 'Lili', servico: 'banho' },
    { pet: 'Messi', servico: 'banhoTosa' },
    { pet: 'Pandora', servico: 'higienica' },
    { pet: 'Lilica', servico: 'banho' },
    { pet: 'Jorginho', servico: 'hidratacao' },
    { pet: 'Julieta', servico: 'unhas' },
    { pet: 'Lili', servico: 'banhoTosa' },
  ],
  estadias: [],
  pedidosPendentes: [
    {
      pet: 'Messi',
      servico: 'banhoTosa',
      dias: 1,
      hora: '10:00',
      obs: 'Ele está com o pelo muito embaraçado.',
    },
    { pet: 'Lilica', servico: 'banho', dias: 2, hora: '15:00', obs: null },
    {
      pet: 'Jorginho',
      servico: 'unhas',
      dias: 3,
      hora: '09:00',
      obs: 'Ela tem medo do secador.',
    },
  ],
  conversa: [
    'Oi! Vocês têm a ração do Messi (filhote, raças pequenas) de 3 kg?',
    'Oi, Marina! Temos sim. Já está no app em Produtos; se reservar, separamos e você retira quando vier no banho dele.',
    'Ótimo, reservei para retirar amanhã.',
  ],
  produtos: [
    {
      nome: 'Ração filhote raças pequenas 3 kg',
      categoria: 'ALIMENTACAO',
      preco: '129.90',
      estoque: 12,
      descricao: 'Para cães até 12 meses. Frango e arroz.',
    },
    {
      nome: 'Ração adulto raças médias 10,1 kg',
      categoria: 'ALIMENTACAO',
      preco: '219.90',
      estoque: 8,
      descricao: 'Para cães adultos de 10 a 25 kg.',
    },
    {
      nome: 'Ração gatos castrados 1,5 kg',
      categoria: 'ALIMENTACAO',
      preco: '74.90',
      estoque: 15,
      descricao: 'Controle de peso e saúde urinária.',
    },
    {
      nome: 'Sachê para gatos (caixa com 12)',
      categoria: 'ALIMENTACAO',
      preco: '39.90',
      estoque: 20,
      descricao: 'Sabores sortidos.',
    },
    {
      nome: 'Bifinho de carne 500 g',
      categoria: 'PETISCO',
      preco: '24.90',
      estoque: 30,
      descricao: 'Petisco macio para treinos.',
    },
    {
      nome: 'Osso de couro natural',
      categoria: 'PETISCO',
      preco: '14.90',
      estoque: 25,
      descricao: 'Para roer e limpar os dentes.',
    },
    {
      nome: 'Shampoo neutro 500 ml',
      categoria: 'HIGIENE',
      preco: '32.90',
      estoque: 18,
      descricao: 'Para banhos em casa entre as visitas.',
    },
    {
      nome: 'Tapete higiênico (30 unidades)',
      categoria: 'HIGIENE',
      preco: '59.90',
      estoque: 10,
      descricao: 'Absorção rápida, 60 x 60 cm.',
    },
    {
      nome: 'Areia sanitária 4 kg',
      categoria: 'HIGIENE',
      preco: '29.90',
      estoque: 0,
      descricao: 'Granulada, controle de odor.',
    },
    {
      nome: 'Coleira ajustável com plaquinha',
      categoria: 'ACESSORIO',
      preco: '49.90',
      estoque: 9,
      descricao: 'Gravamos o nome e o telefone na hora.',
    },
    {
      nome: 'Peitoral acolchoado M',
      categoria: 'ACESSORIO',
      preco: '69.90',
      estoque: 6,
      descricao: 'Não aperta o pescoço no passeio.',
    },
    {
      nome: 'Cama redonda antiestresse',
      categoria: 'ACESSORIO',
      preco: '149.90',
      estoque: 3,
      descricao: 'Pelúcia lavável, 60 cm.',
    },
    {
      nome: 'Bolinha que quica',
      categoria: 'BRINQUEDO',
      preco: '19.90',
      estoque: 40,
      descricao: 'Borracha atóxica.',
    },
    {
      nome: 'Varinha com penas para gatos',
      categoria: 'BRINQUEDO',
      preco: '22.90',
      estoque: 14,
      descricao: 'Para brincar junto.',
    },
  ],
  opinioes: [
    {
      nota: 5,
      comentario: 'A Julieta voltou cheirosa e com a tosa perfeita.',
      resposta: 'Que bom! Ele é um amor.',
    },
    { nota: 5, comentario: 'Reservei a ração pelo app e já estava separada.' },
    { nota: 4, comentario: 'Gostei, mas atrasou uns 10 minutos.' },
    { nota: 5, comentario: null },
    { nota: 5, comentario: 'A entrega chegou no mesmo dia.' },
    { nota: 4, comentario: 'Bom preço na ração.' },
  ],
};

const hotel: PerfilDemonstracao = {
  tipo: 'HOTEL_PET',
  nomeFantasia: 'Hotel Pet Recanto',
  razaoSocial: 'Hospedagem de Animais Ltda.',
  slug: 'recanto',
  instagram: '.hotelpet',
  descricao:
    'Hospedagem para cães e gatos com quartos individuais, área verde e monitoras 24 horas. Você acompanha o dia do seu pet pelo diário da estadia no app.',
  horarioFuncionamento: 'Entradas e saídas todos os dias, das 8h às 20h',
  politicaCancelamento:
    'Cancele até 48 horas antes da entrada, sem custo. Depois disso, a primeira diária é cobrada.',
  clinica: false,
  servicos: {
    hospedagem: {
      nome: 'Hospedagem (diária)',
      categoria: 'HOSPEDAGEM',
      preco: '110.00',
      duracao: 30,
      porDiaria: true,
      entrada: '14:00',
      saida: '12:00',
      procedimento: 'Estadia com alimentação, passeios e acompanhamento.',
    },
    hospedagemGato: {
      nome: 'Hospedagem de gato (diária)',
      categoria: 'HOSPEDAGEM',
      preco: '90.00',
      duracao: 30,
      porDiaria: true,
      entrada: '14:00',
      saida: '12:00',
      procedimento: 'Estadia em quarto só para gatos.',
    },
    banho: {
      ...BANHO_COMUM,
      nome: 'Banho de saída',
      preco: '60.00',
      procedimento: 'Banho no dia da saída, para voltar cheiroso para casa.',
    },
    adaptacao: {
      nome: 'Visita de adaptação',
      categoria: 'OUTRO',
      preco: '0.00',
      duracao: 40,
      procedimento:
        'Visita para o pet conhecer o espaço antes da primeira estadia.',
    },
  },
  salas: [
    { nome: 'Recepção', tipo: 'SALA' },
    { nome: 'Box de banho', tipo: 'SALA' },
    { nome: 'Quarto 1', tipo: 'BAIA' },
    { nome: 'Quarto 2', tipo: 'BAIA' },
    { nome: 'Quarto 3', tipo: 'BAIA' },
    { nome: 'Gatil', tipo: 'BAIA', capacidade: 3 },
    { nome: 'Área coletiva', tipo: 'SALA', capacidade: 4 },
  ],
  equipe: [
    {
      chave: 'julia',
      nome: 'Júlia Andrade',
      cargo: 'Monitora',
      perfil: 'Profissional',
      titulo: 'Júlia',
    },
    {
      chave: 'paulo',
      nome: 'Paulo Lima',
      cargo: 'Monitor',
      perfil: 'Profissional',
      titulo: 'Paulo',
    },
    {
      chave: 'rafael',
      nome: 'Rafael Souza',
      cargo: 'Recepcionista',
      perfil: 'Atendente',
      titulo: 'Rafael',
    },
  ],
  rotacao: [
    { pet: 'Julieta', servico: 'banho' },
    { pet: 'Lilica', servico: 'adaptacao' },
    { pet: 'Lili', servico: 'banho' },
  ],
  estadias: [
    // A Julieta tem o pacote de 10 diárias: esta estadia sai por ele.
    {
      pet: 'Julieta',
      servico: 'hospedagem',
      inicio: -9,
      diarias: 4,
      hora: '09:00',
      pacote: true,
    },
    {
      pet: 'Mimi',
      servico: 'hospedagemGato',
      inicio: -6,
      diarias: 3,
      hora: '10:00',
    },
    {
      pet: 'Messi',
      servico: 'hospedagem',
      inicio: -2,
      diarias: 5,
      hora: '09:00',
    },
    {
      pet: 'Pandora',
      servico: 'hospedagem',
      inicio: -1,
      diarias: 3,
      hora: '18:00',
    },
    {
      pet: 'Afrodite',
      servico: 'hospedagemGato',
      inicio: 3,
      diarias: 4,
      hora: '10:00',
    },
    {
      pet: 'Lili',
      servico: 'hospedagem',
      inicio: 5,
      diarias: 2,
      hora: '09:00',
    },
  ],
  pacote: {
    pet: 'Julieta',
    servico: 'hospedagem',
    diarias: 10,
    valor: '990.00',
  },
  pedidosPendentes: [
    {
      pet: 'Jorginho',
      servico: 'hospedagem',
      dias: 4,
      hora: '09:00',
      obs: 'Primeira vez dela em hotel.',
      diarias: 3,
    },
    {
      pet: 'Lilica',
      servico: 'hospedagem',
      dias: 6,
      hora: '10:00',
      obs: null,
      diarias: 7,
    },
  ],
  conversa: [
    'Oi! O Messi está se adaptando bem? É a primeira vez que ele dorme fora.',
    'Oi, Marina! Ele brincou a manhã toda e almoçou tudo. Coloquei fotos no diário da estadia.',
    'Que alívio! Vi as fotos, obrigada.',
  ],
  produtos: [
    {
      nome: 'Petisco para a estadia (pacote)',
      categoria: 'PETISCO',
      preco: '19.90',
      estoque: 20,
      descricao: 'Mimos durante a hospedagem.',
    },
    {
      nome: 'Brinquedo de pelúcia',
      categoria: 'BRINQUEDO',
      preco: '29.90',
      estoque: 10,
      descricao: 'Para o pet levar de lembrança.',
    },
  ],
  opinioes: [
    {
      nota: 5,
      comentario: 'Amei o diário com fotos todos os dias.',
      resposta: 'Obrigada! A Julieta é muito querida.',
    },
    { nota: 5, comentario: 'Voltou feliz e cansado de tanto brincar.' },
    { nota: 4, comentario: 'Ótimo, só achei a saída um pouco demorada.' },
    { nota: 5, comentario: null },
    { nota: 5, comentario: 'Equipe atenciosa e quartos limpos.' },
  ],
};

const creche: PerfilDemonstracao = {
  tipo: 'CRECHE',
  nomeFantasia: 'Creche Pet Bagunça Boa',
  razaoSocial: 'Recreação Animal Ltda.',
  slug: 'bagunca-boa',
  instagram: '.creche',
  descricao:
    'Creche para cães de segunda a sexta, com recreação monitorada, soneca e lanche. Pacotes de diárias com desconto e diário do dia no app.',
  horarioFuncionamento: 'Segunda a sexta, das 7h30 às 19h',
  politicaCancelamento:
    'Avise pelo app até as 20h do dia anterior. Diária de pacote não usada volta para o pacote.',
  clinica: false,
  servicos: {
    diaria: {
      nome: 'Diária da creche',
      categoria: 'CRECHE',
      preco: '75.00',
      duracao: 600,
      porDiaria: true,
      entrada: '07:00',
      saida: '19:00',
      procedimento: 'Dia de recreação monitorada, soneca e lanche.',
    },
    meiaDiaria: {
      nome: 'Meia diária (até 5 horas)',
      categoria: 'CRECHE',
      preco: '50.00',
      duracao: 300,
      porDiaria: true,
      procedimento: 'Meio período de recreação monitorada.',
    },
    banho: { ...BANHO_COMUM, nome: 'Banho na creche', preco: '55.00' },
    avaliacao: {
      nome: 'Avaliação de comportamento',
      categoria: 'OUTRO',
      preco: '0.00',
      duracao: 60,
      procedimento:
        'Primeiro dia de teste com a turma, para ver a socialização.',
    },
  },
  salas: [
    { nome: 'Recepção', tipo: 'SALA' },
    { nome: 'Box de banho', tipo: 'SALA' },
    {
      nome: 'Turma dos pequenos',
      tipo: 'TURMA',
      capacidade: 8,
      pets: ['Messi', 'Jorginho', 'Lilica', 'Lili'],
    },
    {
      nome: 'Turma dos grandes',
      tipo: 'TURMA',
      capacidade: 10,
      pets: ['Julieta'],
    },
  ],
  equipe: [
    {
      chave: 'julia',
      nome: 'Júlia Andrade',
      cargo: 'Monitora de recreação',
      perfil: 'Profissional',
      titulo: 'Júlia',
    },
    {
      chave: 'paulo',
      nome: 'Paulo Lima',
      cargo: 'Adestrador',
      perfil: 'Profissional',
      titulo: 'Paulo',
    },
    {
      chave: 'rafael',
      nome: 'Rafael Souza',
      cargo: 'Recepcionista',
      perfil: 'Atendente',
      titulo: 'Rafael',
    },
  ],
  rotacao: [
    { pet: 'Lilica', servico: 'banho' },
    { pet: 'Jorginho', servico: 'avaliacao' },
    { pet: 'Lili', servico: 'banho' },
  ],
  estadias: [
    // O Messi vai pelo pacote quase todo dia útil; a Julieta e a Pandora, avulso.
    {
      pet: 'Messi',
      servico: 'diaria',
      inicio: -6,
      diarias: 1,
      hora: '08:00',
      pacote: true,
    },
    {
      pet: 'Messi',
      servico: 'diaria',
      inicio: -5,
      diarias: 1,
      hora: '08:00',
      pacote: true,
    },
    {
      pet: 'Messi',
      servico: 'diaria',
      inicio: -3,
      diarias: 1,
      hora: '08:00',
      pacote: true,
    },
    {
      pet: 'Messi',
      servico: 'diaria',
      inicio: 0,
      diarias: 1,
      hora: '08:00',
      pacote: true,
    },
    {
      pet: 'Messi',
      servico: 'diaria',
      inicio: 2,
      diarias: 1,
      hora: '08:00',
      pacote: true,
    },
    {
      pet: 'Julieta',
      servico: 'diaria',
      inicio: -4,
      diarias: 1,
      hora: '08:30',
    },
    { pet: 'Julieta', servico: 'diaria', inicio: 0, diarias: 1, hora: '08:30' },
    {
      pet: 'Pandora',
      servico: 'meiaDiaria',
      inicio: -1,
      diarias: 1,
      hora: '13:00',
    },
    {
      pet: 'Pandora',
      servico: 'meiaDiaria',
      inicio: 0,
      diarias: 1,
      hora: '13:00',
    },
    { pet: 'Lili', servico: 'diaria', inicio: 1, diarias: 1, hora: '09:00' },
    { pet: 'Lilica', servico: 'diaria', inicio: 3, diarias: 1, hora: '08:00' },
  ],
  pacote: { pet: 'Messi', servico: 'diaria', diarias: 10, valor: '650.00' },
  pedidosPendentes: [
    {
      pet: 'Jorginho',
      servico: 'diaria',
      dias: 1,
      hora: '08:00',
      obs: 'Primeiro dia dela depois da avaliação. Dá para dar um banho antes de eu buscar?',
      diarias: 1,
      adicionais: ['banho'],
    },
    {
      pet: 'Lilica',
      servico: 'meiaDiaria',
      dias: 2,
      hora: '13:00',
      obs: null,
      diarias: 1,
    },
  ],
  conversa: [
    'Oi! O Messi pode ficar até as 19h hoje? Vou me atrasar.',
    'Oi, Marina! Pode sim, ele está ótimo. Acabou de tirar a soneca, está no diário.',
    'Obrigada! Chego umas 18h45.',
  ],
  conversaSemEstadia: [
    'Oi! Quando o Messi voltar do hotel, queria experimentar uma diária com a turma. Tem vaga na quinta?',
    'Oi, Marina! Tem sim. A primeira diária já inclui a adaptação; é só pedir o horário pelo app.',
    'Combinado, vou pedir pelo app.',
  ],
  produtos: [
    {
      nome: 'Lanche extra da creche',
      categoria: 'PETISCO',
      preco: '9.90',
      descricao: 'Petisco natural no meio da tarde.',
    },
    {
      nome: 'Coleira de identificação da turma',
      categoria: 'ACESSORIO',
      preco: '29.90',
      estoque: 15,
      descricao: 'Com o nome do pet e a cor da turma.',
    },
  ],
  opinioes: [
    {
      nota: 5,
      comentario: 'O Messi chega em casa exausto e feliz.',
      resposta: 'Ele é o mais animado da turma!',
    },
    { nota: 5, comentario: 'O pacote de diárias vale muito a pena.' },
    { nota: 4, comentario: 'Gostei, mas queria mais fotos no diário.' },
    { nota: 5, comentario: null },
  ],
};

const casaDeCuidado: PerfilDemonstracao = {
  tipo: 'CASA_DE_CUIDADO',
  nomeFantasia: 'Casa de Cuidado Bom Retiro',
  razaoSocial: 'Cuidados com Animais Ltda.',
  slug: 'bom-retiro',
  instagram: '.cuidados',
  descricao:
    'Cuidado de rotina para pets idosos, em recuperação ou que precisam de remédio na hora certa: cuidado diurno na nossa casa, visitas e passeios. Tudo registrado no app.',
  horarioFuncionamento:
    'Segunda a sábado, das 8h às 18h · Visitas também aos domingos',
  politicaCancelamento:
    'Cancele até 12 horas antes, sem custo. Cuidado diurno de pacote não usado volta para o pacote.',
  clinica: false,
  servicos: {
    cuidadoDiurno: {
      nome: 'Cuidado diurno (diária)',
      categoria: 'OUTRO',
      preco: '95.00',
      duracao: 540,
      porDiaria: true,
      entrada: '08:00',
      saida: '17:00',
      procedimento:
        'Dia de cuidados: alimentação, remédios no horário, passeio leve e descanso.',
    },
    visita: {
      nome: 'Visita de cuidado em casa',
      categoria: 'PET_SITTER',
      preco: '70.00',
      duracao: 60,
      procedimento:
        'Visita na casa do tutor: comida, água, remédio, limpeza e companhia.',
      observacao: (pet) => `${pet} comeu bem e tomou o remédio no horário.`,
    },
    remedio: {
      nome: 'Aplicação de medicamento',
      categoria: 'OUTRO',
      preco: '35.00',
      duracao: 20,
      procedimento: 'Remédio da receita aplicado no horário, com registro.',
    },
    passeio: {
      nome: 'Passeio assistido',
      categoria: 'PET_SITTER',
      preco: '45.00',
      duracao: 45,
      procedimento: 'Passeio curto no ritmo do pet.',
    },
    banho: {
      ...BANHO_COMUM,
      nome: 'Banho com cuidado especial',
      preco: '75.00',
    },
  },
  salas: [
    { nome: 'Sala de cuidados', tipo: 'SALA' },
    { nome: 'Carro de visitas', tipo: 'VEICULO' },
    { nome: 'Espaço de descanso', tipo: 'SALA', capacidade: 6 },
  ],
  equipe: [
    {
      chave: 'julia',
      nome: 'Júlia Andrade',
      cargo: 'Cuidadora',
      perfil: 'Profissional',
      titulo: 'Júlia',
    },
    {
      chave: 'paulo',
      nome: 'Paulo Lima',
      cargo: 'Cuidador e passeador',
      perfil: 'Profissional',
      titulo: 'Paulo',
    },
    {
      chave: 'rafael',
      nome: 'Rafael Souza',
      cargo: 'Recepcionista',
      perfil: 'Atendente',
      titulo: 'Rafael',
    },
  ],
  rotacao: [
    { pet: 'Jabuti', servico: 'visita' },
    { pet: 'Julieta', servico: 'passeio' },
    { pet: 'Mimi', servico: 'remedio' },
    { pet: 'Lilica', servico: 'visita' },
    { pet: 'Lili', servico: 'passeio' },
    { pet: 'Messi', servico: 'remedio' },
  ],
  estadias: [
    {
      pet: 'Julieta',
      servico: 'cuidadoDiurno',
      inicio: -5,
      diarias: 1,
      hora: '08:30',
    },
    {
      pet: 'Julieta',
      servico: 'cuidadoDiurno',
      inicio: -2,
      diarias: 1,
      hora: '08:30',
    },
    {
      pet: 'Messi',
      servico: 'cuidadoDiurno',
      inicio: 0,
      diarias: 1,
      hora: '08:00',
      pacote: true,
    },
    {
      pet: 'Messi',
      servico: 'cuidadoDiurno',
      inicio: 1,
      diarias: 1,
      hora: '08:00',
      pacote: true,
    },
    {
      pet: 'Pandora',
      servico: 'cuidadoDiurno',
      inicio: 2,
      diarias: 2,
      hora: '09:00',
    },
  ],
  pacote: {
    pet: 'Messi',
    servico: 'cuidadoDiurno',
    diarias: 8,
    valor: '680.00',
  },
  pedidosPendentes: [
    {
      pet: 'Afrodite',
      servico: 'visita',
      dias: 1,
      hora: '10:00',
      obs: 'Vou viajar e preciso de alguém para dar a comida dela.',
    },
    {
      pet: 'Lilica',
      servico: 'remedio',
      dias: 2,
      hora: '15:00',
      obs: 'Colírio duas vezes ao dia.',
    },
  ],
  conversa: [
    'Oi! O Messi precisa tomar o Apoquel às 20h. Dá para dar antes dele ir embora?',
    'Oi, Marina! Damos sim, às 18h com o lanche, e fica registrado no app para você ver.',
    'Perfeito, obrigada!',
  ],
  conversaSemEstadia: [
    'Oi! Vou viajar no fim do mês. Vocês fazem visita para dar comida para a Afrodite?',
    'Oi, Marina! Fazemos sim: a visita dura 30 minutos e as fotos ficam no app. É só pedir o horário.',
    'Ótimo, já pedi pelo app.',
  ],
  produtos: [],
  opinioes: [
    {
      nota: 5,
      comentario: 'Cuidam da minha jabuti idosa com muito carinho.',
      resposta: 'A Jabuti é a rainha da casa!',
    },
    { nota: 5, comentario: 'Os remédios ficam registrados certinho no app.' },
    { nota: 4, comentario: null },
    { nota: 5, comentario: 'Visitas pontuais enquanto eu viajava.' },
  ],
};

export const PERFIS_DEMONSTRACAO: Record<TipoDemonstracao, PerfilDemonstracao> =
  {
    CLINICA_VETERINARIA: clinica,
    PET_SHOP: petShop,
    HOTEL_PET: hotel,
    CRECHE: creche,
    CASA_DE_CUIDADO: casaDeCuidado,
  };

/** Os pets da Marina, a tutora da demonstração (a do "Ver como tutor"). */
export const PETS_DA_TUTORA = ['Messi', 'Afrodite', 'Doce', 'Bolota'];

/**
 * Na demonstração do tutor, ele é cliente de uma empresa de cada tipo, e os pets dele só se
 * hospedam no hotel. Nas outras empresas, as estadias e o pacote dos pets dele passam para a Lilica
 * (de outro tutor, sem estadia nesses tipos), e a conversa vira a que não fala de estadia.
 */
export function semEstadiasDaTutora(
  perfil: PerfilDemonstracao,
): PerfilDemonstracao {
  const troca = <T extends { pet: string }>(item: T): T =>
    PETS_DA_TUTORA.includes(item.pet) ? { ...item, pet: 'Lilica' } : item;
  return {
    ...perfil,
    estadias: perfil.estadias.map(troca),
    pacote: perfil.pacote && troca(perfil.pacote),
    conversa: perfil.conversaSemEstadia ?? perfil.conversa,
  };
}

/** Diário de exemplo das estadias em andamento. */
export const DIARIO_EXEMPLO = [
  { hora: '09:15', texto: 'Chegou animado e já foi cheirar a turma toda.' },
  { hora: '12:30', texto: 'Almoçou tudo e está descansando na caminha.' },
  { hora: '16:00', texto: 'Brincou de bolinha no quintal por meia hora.' },
];
