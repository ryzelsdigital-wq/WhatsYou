import { Module } from '@nestjs/common';
import { AssistantDebugModule } from '../assistant-debug/assistant-debug.module';
import { ContactsModule } from '../contacts/contacts.module';
import { FlowsModule } from '../flows/flows.module';
import { InboxModule } from '../inbox/inbox.module';
import { KnowledgeBaseModule } from '../knowledge-base/knowledge-base.module';
import { UsageModule } from '../usage/usage.module';
import { McpController } from './mcp.controller';
import { McpService } from './mcp.service';

@Module({
  imports: [KnowledgeBaseModule, FlowsModule, ContactsModule, InboxModule, AssistantDebugModule, UsageModule],
  controllers: [McpController],
  providers: [McpService],
})
export class McpModule {}
