import {
  CallHandler,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable } from 'rxjs';
import { runWithoutTenantScope, runWithTenantContext } from '@replymate/database';
import type { AuthenticatedUser } from '../decorators/current-user.decorator';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';

@Injectable()
export class TenantContextInterceptor implements NestInterceptor {
  constructor(@Inject(Reflector) private readonly reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const request = context.switchToHttp().getRequest<{ user?: AuthenticatedUser }>();
    const user = request.user;

    if (isPublic && !user) {
      return new Observable((subscriber) => {
        const sub = runWithoutTenantScope({ role: 'SYSTEM_WORKER' }, () =>
          next.handle().subscribe(subscriber),
        );
        return () => sub.unsubscribe();
      });
    }

    if (!user) {
      throw new ForbiddenException('Missing user while binding tenant context.');
    }

    if (user.role === 'SUPER_ADMIN') {
      return new Observable((subscriber) => {
        const sub = runWithoutTenantScope(
          { userId: user.id, role: 'SUPER_ADMIN' },
          () => next.handle().subscribe(subscriber),
        );
        return () => sub.unsubscribe();
      });
    }

    if (!user.tenantId) {
      throw new ForbiddenException('Tenant user is missing tenantId.');
    }

    const tenantId = user.tenantId;
    return new Observable((subscriber) => {
      const sub = runWithTenantContext(
        {
          tenantId,
          userId: user.id,
          role: user.role,
        },
        () => next.handle().subscribe(subscriber),
      );
      return () => sub.unsubscribe();
    });
  }
}
