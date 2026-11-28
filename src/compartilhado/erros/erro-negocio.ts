import { HttpStatus } from '@nestjs/common';

/**
 * Erro de negócio com código estável, devolvido no formato application/problem+json
 * (RFC 9457) com o campo `codigo` (ARQ-01, OpenAPI).
 */
export class ErroNegocio extends Error {
  constructor(
    readonly status: HttpStatus,
    readonly codigo: string,
    readonly titulo: string,
    readonly detalhe?: string,
    readonly campos?: { campo: string; mensagem: string }[],
  ) {
    super(detalhe ?? titulo);
  }
}

export const Erros = {
  credenciaisInvalidas: () =>
    new ErroNegocio(
      HttpStatus.UNAUTHORIZED,
      'CREDENCIAIS_INVALIDAS',
      'E-mail ou senha incorretos',
    ),
  contaBloqueada: (ate: Date) =>
    new ErroNegocio(
      HttpStatus.LOCKED,
      'RN03_CONTA_BLOQUEADA',
      'Conta bloqueada temporariamente',
      `Muitas tentativas sem sucesso. Tente de novo depois de ${ate.toISOString()}.`,
    ),
  emailNaoConfirmado: () =>
    new ErroNegocio(
      HttpStatus.FORBIDDEN,
      'RN02_EMAIL_NAO_CONFIRMADO',
      'Confirme seu e-mail para entrar',
    ),
  contaInativa: () =>
    new ErroNegocio(
      HttpStatus.FORBIDDEN,
      'CONTA_INDISPONIVEL',
      'Esta conta não está ativa',
    ),
  naoAutenticado: (detalhe?: string) =>
    new ErroNegocio(
      HttpStatus.UNAUTHORIZED,
      'NAO_AUTENTICADO',
      'Autenticação necessária',
      detalhe,
    ),
  semPermissao: (detalhe?: string) =>
    new ErroNegocio(
      HttpStatus.FORBIDDEN,
      'SEM_PERMISSAO',
      'Acesso negado',
      detalhe,
    ),
  dadosInvalidos: (campo: string, mensagem: string) =>
    new ErroNegocio(
      HttpStatus.UNPROCESSABLE_ENTITY,
      'DADOS_INVALIDOS',
      'Dados inválidos',
      mensagem,
      [{ campo, mensagem }],
    ),
  conflito: (codigo: string, titulo: string) =>
    new ErroNegocio(HttpStatus.CONFLICT, codigo, titulo),
  naoEncontrado: (titulo: string) =>
    new ErroNegocio(HttpStatus.NOT_FOUND, 'NAO_ENCONTRADO', titulo),
  linkExpirado: () =>
    new ErroNegocio(
      HttpStatus.GONE,
      'LINK_EXPIRADO',
      'Link inválido ou expirado',
      'Peça um novo link.',
    ),
  sessaoExpirada: () =>
    new ErroNegocio(
      HttpStatus.UNAUTHORIZED,
      'RN04_SESSAO_EXPIRADA',
      'Sessão encerrada por inatividade',
      'Entre de novo para continuar.',
    ),
  assinaturaNecessaria: () =>
    new ErroNegocio(
      HttpStatus.PAYMENT_REQUIRED,
      'RN25_ASSINATURA_PANTERA',
      'Recurso do plano PANTERA',
      'Assine o PANTERA para conversar com a Pantera, a assistente virtual.',
    ),
  gatewayIndisponivel: () =>
    new ErroNegocio(
      HttpStatus.SERVICE_UNAVAILABLE,
      'GATEWAY_INDISPONIVEL',
      'Pagamento indisponível no momento',
      'Não conseguimos falar com o meio de pagamento. Nada foi cobrado; tente de novo em instantes.',
    ),
  limiteAssistente: (limite: number) =>
    new ErroNegocio(
      HttpStatus.TOO_MANY_REQUESTS,
      'ASSISTENTE_LIMITE_DIARIO',
      'Limite diário da Pantera atingido',
      `A Pantera responde até ${limite} mensagens por dia. Volte amanhã.`,
    ),
};
