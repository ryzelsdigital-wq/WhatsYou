import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { GlobalHttpExceptionFilter } from './common/filters/http-exception.filter';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { RolesGuard } from './common/guards/roles.guard';
import { TenantContextInterceptor } from './common/interceptors/tenant-context.interceptor';
import { AdminModule } from './modules/admin/admin.module';
import { AnalyticsModule } from './modules/analytics/analytics.module';
import { AuthModule } from './modules/auth/auth.module';
import { ContactsModule } from './modules/contacts/contacts.module';
import { AssistantDebugModule } from './modules/assistant-debug/assistant-debug.module';
import { AccountModule } from './modules/account/account.module';
import { BillingModule } from './modules/billing/billing.module';
import { McpModule } from './modules/mcp/mcp.module';
import { FlowsModule } from './modules/flows/flows.module';
import { HealthModule } from './modules/health/health.module';
import { InboxModule } from './modules/inbox/inbox.module';
import { KnowledgeBaseModule } from './modules/knowledge-base/knowledge-base.module';
import { LeadsModule } from './modules/leads/leads.module';
import { SheetsModule } from './modules/sheets/sheets.module';
import { TeamModule } from './modules/team/team.module';
import { TenantModule } from './modules/tenant/tenant.module';
import { UsageModule } from './modules/usage/usage.module';
import { WhatsAppModule } from './modules/whatsapp/whatsapp.module';
import { PrismaModule } from './prisma/prisma.module';
import { QueuesModule } from './queues/queues.module';

@Module({
  imports: [
    PrismaModule,
    QueuesModule,
    HealthModule,
    UsageModule,
    AuthModule,
    AdminModule,
    TenantModule,
    WhatsAppModule,
    KnowledgeBaseModule,
    InboxModule,
    LeadsModule,
    SheetsModule,
    AnalyticsModule,
    FlowsModule,
    ContactsModule,
    AssistantDebugModule,
    AccountModule,
    BillingModule,
    McpModule,
    TeamModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_INTERCEPTOR, useClass: TenantContextInterceptor },
    { provide: APP_FILTER, useClass: GlobalHttpExceptionFilter },
  ],
})
export class AppModule {}
