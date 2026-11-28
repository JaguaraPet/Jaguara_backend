import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request } from 'express';
import { Observable, tap } from 'rxjs';
import type { UsuarioAutenticado } from '../auth/usuario-autenticado';
import { AuditoriaService, NivelLog } from './auditoria.service';

export const CHAVE_AUDITAR = 'auditar';

interface ConfigAuditoria {
  acao: string;
  entidade: string;
  nivel: NivelLog;
  /** Parâmetro da rota com o identificador; sem ele, usa o `id` da resposta. */
  parametro?: string;
}

/** Marca a rota para gravar `LogAuditoria` depois que ela termina com sucesso (RN31). */
export const Auditar = (config: ConfigAuditoria) =>
  SetMetadata(CHAVE_AUDITAR, config);

/** Interceptor global da camada de acesso (ADR-012, passo 6). */
@Injectable()
export class AuditoriaInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly auditoria: AuditoriaService,
  ) {}

  intercept(
    contexto: ExecutionContext,
    proximo: CallHandler,
  ): Observable<unknown> {
    const config = this.reflector.get<ConfigAuditoria | undefined>(
      CHAVE_AUDITAR,
      contexto.getHandler(),
    );
    const requisicao = contexto
      .switchToHttp()
      .getRequest<Request & { usuario?: UsuarioAutenticado }>();
    if (!config) return this.registrarAtividade(requisicao, proximo);
    return proximo.handle().pipe(
      tap((resposta) => {
        const id =
          (config.parametro
            ? requisicao.params[config.parametro]
            : undefined) ??
          (resposta as { id?: string } | undefined)?.id ??
          '-';
        // Sem await: a auditoria não atrasa a resposta.
        void this.auditoria.registrar({
          acao: config.acao,
          entidade: config.entidade,
          entidadeId: String(id),
          nivel: config.nivel,
          autorId: requisicao.usuario?.sub,
          empresaId: requisicao.usuario?.empresaId,
          ip: requisicao.ip,
        });
      }),
    );
  }

  /**
   * Atividade da equipe: toda ação que muda dados, feita pela conta da empresa ou por um
   * funcionário, fica registrada com quem fez, a rota e a empresa. A descrição legível é montada
   * na leitura (dominio/descricao-atividade.ts).
   */
  private registrarAtividade(
    requisicao: Request & { usuario?: UsuarioAutenticado },
    proximo: CallHandler,
  ): Observable<unknown> {
    const usuario = requisicao.usuario;
    const rota = (requisicao.route as { path?: string } | undefined)?.path;
    if (
      !usuario?.empresaId ||
      (usuario.tipo !== 'EMPRESA' && usuario.tipo !== 'FUNCIONARIO') ||
      !METODOS_QUE_MUDAM.has(requisicao.method) ||
      !rota ||
      ROTAS_SEM_REGISTRO.some((r) => rota.includes(r))
    ) {
      return proximo.handle();
    }
    return proximo.handle().pipe(
      tap((resposta) => {
        const parametros = Object.values(requisicao.params ?? {});
        void this.auditoria.registrar({
          acao: `${requisicao.method} ${rota.replace(/^\/v\d+/, '')}`,
          entidade: 'Atividade',
          entidadeId: String(
            parametros[parametros.length - 1] ??
              (resposta as { id?: string } | undefined)?.id ??
              '-',
          ),
          nivel: 'INFO',
          autorId: usuario.sub,
          empresaId: usuario.empresaId,
          ip: requisicao.ip,
        });
      }),
    );
  }
}

const METODOS_QUE_MUDAM = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** Rotas técnicas que não interessam à equipe (renovação de sessão, aparelhos do push). */
const ROTAS_SEM_REGISTRO = [
  '/auth/renovacao',
  '/dispositivos',
  '/lidas',
  '/leitura',
];
