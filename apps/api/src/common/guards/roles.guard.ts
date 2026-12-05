import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { UserRoleType } from '@replymate/shared';
import type { AuthenticatedUser } from '../decorators/current-user.decorator';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { ROLES_KEY } from '../decorators/roles.decorator';

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(@Inject(Reflector) private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const requiredRoles = this.reflector.getAllAndOverride<UserRoleType[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    // Fail closed if a protected route does not declare @Roles(...)
    if (!requiredRoles || requiredRoles.length === 0) {
      throw new ForbiddenException('Route is missing role authorization policy.');
    }

    const request = context.switchToHttp().getRequest<{ user?: AuthenticatedUser }>();
    const user = request.user;
    if (!user) {
      throw new ForbiddenException('Missing authenticated user context.');
    }

    if (!requiredRoles.includes(user.role)) {
      throw new ForbiddenException('Insufficient permissions for this resource.');
    }

    if (user.role === 'SUPER_ADMIN' && user.tenantId !== null) {
      throw new ForbiddenException('Invalid SUPER_ADMIN tenant state.');
    }
    if (user.role !== 'SUPER_ADMIN' && !user.tenantId) {
      throw new ForbiddenException('Missing tenant context for tenant user.');
    }

    return true;
  }
}
