import {
  Injectable,
  UnauthorizedException,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { firstValueFrom, isObservable } from 'rxjs';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import type { AuthenticatedUser, TenantContext } from '../types';

@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  constructor(private readonly reflector: Reflector) {
    super();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const result = super.canActivate(context);
    const allowed = isObservable(result) ? await firstValueFrom(result) : await result;

    const request = context
      .switchToHttp()
      .getRequest<{ user?: AuthenticatedUser; tenant?: TenantContext }>();

    // El token solo es válido para el tenant que se está invocando.
    if (request.user && request.tenant && request.user.tenantId !== request.tenant.id) {
      throw new UnauthorizedException('El token no pertenece al tenant indicado');
    }

    return allowed;
  }
}
