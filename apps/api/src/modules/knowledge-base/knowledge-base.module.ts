import { Module } from '@nestjs/common';
import { UsageModule } from '../usage/usage.module';
import { AssistantTrainingController } from './assistant-training.controller';
import { AssistantTrainingService } from './assistant-training.service';
import { KnowledgeBaseController } from './knowledge-base.controller';
import { KnowledgeBaseService } from './knowledge-base.service';

@Module({
  imports: [UsageModule],
  controllers: [KnowledgeBaseController, AssistantTrainingController],
  providers: [KnowledgeBaseService, AssistantTrainingService],
  exports: [KnowledgeBaseService, AssistantTrainingService],
})
export class KnowledgeBaseModule {}

