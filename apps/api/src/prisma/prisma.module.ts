import { Global, Injectable, Module, OnModuleDestroy } from '@nestjs/common';
import {
  disconnectPrisma,
  getRawPrismaClient,
  getTenantPrismaClient,
  PrismaClient,
  TenantScopedPrismaClient,
} from '@replymate/database';

@Injectable()
export class PrismaService implements OnModuleDestroy {
  readonly raw: PrismaClient = getRawPrismaClient();
  readonly scoped: TenantScopedPrismaClient = getTenantPrismaClient();

  async onModuleDestroy(): Promise<void> {
    await disconnectPrisma();
  }
}

@Global()
@Module({
  providers: [PrismaService],
  exports: [PrismaService],
})
export class PrismaModule {}
