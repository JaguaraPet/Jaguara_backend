import { Erros } from '../erros/erro-negocio';
import type { UsuarioAutenticado } from './usuario-autenticado';

/**
 * Preço é dinheiro: definir ou mudar o preço de um serviço ou produto exige a permissão
 * financeiro:configurar, que nasce só com o Proprietário (ele dá a quem quiser).
 */
export function garantirPodeMudarPreco(
  usuario: UsuarioAutenticado,
  precoAtual: number | null,
  precoNovo: number,
): void {
  if (
    precoAtual !== null &&
    Math.round(precoAtual * 100) === Math.round(precoNovo * 100)
  )
    return;
  if (!usuario.permissoes.includes('financeiro:configurar')) {
    throw Erros.semPermissao(
      'Só quem pode configurar preços define ou muda o preço. Peça ao Proprietário.',
    );
  }
}

/**
 * Ver valores (quanto falta pagar, contas, faturamento): quem lê o financeiro ou quem recebe no
 * balcão. O Proprietário decide quem tem cada uma nos perfis de acesso.
 */
export function podeVerValores(usuario: UsuarioAutenticado): boolean {
  return (
    usuario.tipo === 'TUTOR' ||
    usuario.permissoes.includes('financeiro:ler') ||
    usuario.permissoes.includes('pagamento:registrar')
  );
}
