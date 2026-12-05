import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { Request } from 'express';
import { runWithoutTenantScope } from '@replymate/database';
import { AUTH_COOKIE_NAMES, type UserRoleType } from '@replymate/shared';
import { getApiEnv } from '../../config/env.schema';
import { PrismaService } from '../../prisma/prisma.module';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import type { AuthenticatedUser } from '../decorators/current-user.decorator';

interface JwtAccessPayload {
  sub: string;
  role: UserRoleType;
  tenantId: string | null;
  type: 'access';
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(JwtService) private readonly jwtService: JwtService,
    @Inject(PrismaService) private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest<Request & { user?: AuthenticatedUser }>();
    const token = this.extractToken(request);
    if (!token) {
      throw new UnauthorizedException('Authentication required.');
    }

    const env = getApiEnv();
    let payload: JwtAccessPayload;
    try {
      payload = await this.jwtService.verifyAsync<JwtAccessPayload>(token, {
        secret: env.JWT_ACCESS_SECRET,
      });
    } catch {
      throw new UnauthorizedException('Invalid or expired access token.');
    }

    if (payload.type !== 'access' || !payload.sub) {
      throw new UnauthorizedException('Invalid access token payload.');
    }

    const user = await runWithoutTenantScope({ role: 'SYSTEM_WORKER' }, () =>
      this.prisma.raw.user.findUnique({
        where: { id: payload.sub },
        select: {
          id: true,
          email: true,
          name: true,
          role: true,
          status: true,
          tenantId: true,
          tenant: {
            select: {
              id: true,
              status: true,
            },
          },
        },
      }),
    );

    if (!user || user.status !== 'ACTIVE') {
      throw new UnauthorizedException('Account is inactive or unavailable.');
    }

    if (user.role !== 'SUPER_ADMIN') {
      if (!user.tenantId || !user.tenant) {
        throw new ForbiddenException('Tenant association missing.');
      }
      if (user.tenant.status === 'SUSPENDED' || user.tenant.status === 'CANCELLED') {
        throw new ForbiddenException('Your workspace has been suspended. Please contact support.');
      }
    }

    request.user = {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      tenantId: user.tenantId,
    };

    return true;
  }

  private extractToken(request: Request): string | null {
    const cookieToken = (request.cookies as Record<string, string | undefined> | undefined)?.[
      AUTH_COOKIE_NAMES.ACCESS_TOKEN
    ];
    if (cookieToken) {
      return cookieToken;
    }
    const authHeader = request.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      return authHeader.slice(7).trim();
    }
    return null;
  }
}
