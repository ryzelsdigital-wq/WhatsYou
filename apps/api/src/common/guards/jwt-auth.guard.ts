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
import { ALLOW_API_TOKEN_KEY, type ApiTokenContext } from '../decorators/api-token.decorator';
import { sha256Hex } from '@replymate/core';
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

    const request = context.switchToHttp().getRequest<Request & { user?: AuthenticatedUser; apiToken?: ApiTokenContext }>();

    // Personal API tokens (used by Claude through MCP) only work on routes that allow them
    const bearer = request.headers.authorization?.startsWith('Bearer ') ? request.headers.authorization.slice(7).trim() : '';
    if (bearer.startsWith('rzl_')) {
      const allowed = this.reflector.getAllAndOverride<boolean>(ALLOW_API_TOKEN_KEY, [context.getHandler(), context.getClass()]);
      if (!allowed) throw new UnauthorizedException('API tokens can only be used with the MCP connection.');
      return this.authenticateApiToken(request, bearer);
    }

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

  private async authenticateApiToken(
    request: Request & { user?: AuthenticatedUser; apiToken?: ApiTokenContext },
    raw: string,
  ): Promise<boolean> {
    const row = await runWithoutTenantScope({ role: 'SYSTEM_WORKER' }, () =>
      this.prisma.raw.apiToken.findUnique({
        where: { tokenHash: sha256Hex(raw) },
        include: {
          user: { select: { id: true, email: true, name: true, role: true, status: true, tenantId: true } },
          tenant: { select: { status: true } },
        },
      }),
    );
    if (!row || row.revokedAt || (row.expiresAt && row.expiresAt.getTime() < Date.now())) {
      throw new UnauthorizedException('This token is not valid. Create a new one in Settings → Developers.');
    }
    if (row.user.status !== 'ACTIVE' || row.user.role !== 'CLIENT_OWNER' || row.user.tenantId !== row.tenantId) {
      throw new UnauthorizedException('The person who created this token no longer has owner access.');
    }
    if (row.tenant.status === 'SUSPENDED' || row.tenant.status === 'CANCELLED') {
      throw new ForbiddenException('Your workspace has been suspended. Please contact support.');
    }
    request.user = { id: row.user.id, email: row.user.email, name: row.user.name, role: row.user.role, tenantId: row.tenantId };
    request.apiToken = { id: row.id, scopes: Array.isArray(row.scopes) ? (row.scopes as string[]) : [] };
    // Record use at most once a minute
    if (!row.lastUsedAt || Date.now() - row.lastUsedAt.getTime() > 60_000) {
      void runWithoutTenantScope({ role: 'SYSTEM_WORKER' }, () =>
        this.prisma.raw.apiToken.update({ where: { id: row.id }, data: { lastUsedAt: new Date() } }),
      ).catch(() => {});
    }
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
