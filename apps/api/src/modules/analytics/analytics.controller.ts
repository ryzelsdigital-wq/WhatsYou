import { Controller, Get, Inject, Post, Query } from '@nestjs/common';
import { analyticsQuerySchema, AnalyticsQueryInput } from '@replymate/shared';
import { Roles } from '../../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { AnalyticsService } from './analytics.service';

@Controller('analytics')
export class AnalyticsController {
  constructor(
    @Inject(AnalyticsService) private readonly analyticsService: AnalyticsService,
  ) {}

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT')
  @Get('summary')
  getSummary(@Query(new ZodValidationPipe(analyticsQuerySchema)) query: AnalyticsQueryInput) {
    return this.analyticsService.getSummary(query);
  }

  @Roles('CLIENT_OWNER')
  @Post('daily-summary/trigger')
  triggerDailySummary() {
    return this.analyticsService.triggerDailySummaryNow();
  }
}
