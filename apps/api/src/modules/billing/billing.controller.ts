import { Body, Controller, Get, Headers, HttpCode, Inject, Param, Post, Req } from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';
import { startCheckoutSchema, type StartCheckoutInput } from '@replymate/shared';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { BillingService } from './billing.service';

@Controller('billing')
export class BillingController {
  constructor(@Inject(BillingService) private readonly billing: BillingService) {}

  @Roles('CLIENT_OWNER', 'CLIENT_AGENT')
  @Get()
  overview() {
    return this.billing.overview();
  }

  @Roles('CLIENT_OWNER')
  @Post('checkout')
  checkout(@CurrentUser() actor: AuthenticatedUser, @Body(new ZodValidationPipe(startCheckoutSchema)) body: StartCheckoutInput) {
    return this.billing.checkout(actor, body);
  }

  @Roles('CLIENT_OWNER')
  @Post('portal')
  portal() {
    return this.billing.portal();
  }

  @Roles('CLIENT_OWNER')
  @Get('invoices/:id')
  invoice(@Param('id') id: string) {
    return this.billing.invoice(id);
  }

  /** Paddle notification destination. */
  @Public()
  @Post('paddle/webhook')
  @HttpCode(200)
  webhook(@Req() req: RawBodyRequest<Request>, @Headers('paddle-signature') signature?: string) {
    return this.billing.handleWebhook(req.rawBody, signature);
  }
}
