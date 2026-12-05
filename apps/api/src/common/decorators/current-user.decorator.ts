import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { UserRoleType } from '@replymate/shared';

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  role: UserRoleType;
  tenantId: string | null;
}

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthenticatedUser => {
    const request = ctx.switchToHttp().getRequest<{ user?: AuthenticatedUser }>();
    if (!request.user) {
      throw new Error('CurrentUser accessed on an unauthenticated request.');
    }
    return request.user;
  },
);
