import { Module } from '@nestjs/common';
import { AssistantDebugController } from './assistant-debug.controller';
import { AssistantDebugService } from './assistant-debug.service';

@Module({
  controllers: [AssistantDebugController],
  providers: [AssistantDebugService],
})
export class AssistantDebugModule {}
