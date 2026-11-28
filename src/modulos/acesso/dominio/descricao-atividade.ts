/**
 * Transforma a rota gravada na auditoria ("POST /solicitacoes/:id/aceite") numa frase para a
 * atividade da equipe ("Aceitou um pedido de agendamento"). Feita na leitura, para que uma rota
 * nova ganhe nome sem mexer nos registros antigos.
 */
const OBJETOS: Record<string, string> = {
  agendamentos: 'um agendamento',
  atendimento: 'um atendimento',
  atendimentos: 'um atendimento',
  clientes: 'um cliente',
  pets: 'um pet',
  servicos: 'um serviço',
  funcionarios: 'um funcionário',
  perfis: 'um perfil de acesso',
  'perfil-publico': 'o perfil da empresa',
  vacinacoes: 'uma vacina na carteira do pet',
  exames: 'um exame na carteira do pet',
  tratamentos: 'uma receita',
  reembolsos: 'um pedido de reembolso',
  horarios: 'um horário de atendimento',
  recursos: 'uma sala ou equipamento',
  avaliacoes: 'uma avaliação',
  mensagens: 'uma mensagem para um tutor',
  conversas: 'uma conversa',
  solicitacoes: 'um pedido de agendamento',
  cobrancas: 'uma cobrança',
  pagamentos: 'um pagamento',
  conta: 'os próprios dados',
  'dois-fatores': 'a verificação em duas etapas',
  logo: 'a logo da empresa',
  importacao: 'uma importação de clientes',
  termo: 'um termo de consentimento',
  consentimento: 'um consentimento',
  bloqueios: 'um bloqueio de agenda',
  assinatura: 'a assinatura do plano',
  plano: 'o plano',
  recebimentos: 'o recebimento pelo Mercado Pago',
  campanhas: 'uma campanha',
  estoque: 'o estoque de um produto',
  produtos: 'um produto',
  turma: 'a turma de um pet',
};

const VERBOS_DA_ROTA: Record<string, string> = {
  aceite: 'Aceitou',
  recusa: 'Recusou',
  cancelamento: 'Cancelou',
  confirmacao: 'Confirmou',
  resposta: 'Respondeu',
  ativacao: 'Ativou',
  desativacao: 'Desativou',
  revogacao: 'Registrou a revogação de',
  remarcacao: 'Remarcou',
  reenvio: 'Reenviou',
  configuracao: 'Configurou',
};

const VERBO_DO_METODO: Record<string, string> = {
  POST: 'Registrou',
  PUT: 'Alterou',
  PATCH: 'Alterou',
  DELETE: 'Excluiu',
};

export function descreverAtividade(acao: string): string {
  const [metodo, caminho = ''] = acao.split(' ');
  const partes = caminho
    .split('/')
    .filter(
      (p) => p && !p.startsWith(':') && !/^v\d+$/.test(p) && p !== 'empresas',
    );
  const ultima = partes[partes.length - 1] ?? '';
  if (VERBOS_DA_ROTA[ultima]) {
    const objeto = OBJETOS[partes[partes.length - 2] ?? ''] ?? 'um registro';
    return `${VERBOS_DA_ROTA[ultima]} ${objeto}`;
  }
  const objeto = OBJETOS[ultima] ?? 'um registro';
  return `${VERBO_DO_METODO[metodo] ?? 'Alterou'} ${objeto}`;
}
