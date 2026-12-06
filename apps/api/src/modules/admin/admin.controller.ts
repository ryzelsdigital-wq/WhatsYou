import { Body, Controller, Get, Inject, Param, Patch, Post, Query } from '@nestjs/common';
import {
  guardDefaultsSchema,
  type GuardDefaultsInput,
  createTenantSchema,
  CreateTenantInput,
  listTenantsQuerySchema,
  ListTenantsQuery,
  updatePlanSchema,
  UpdatePlanInput,
  updateTenantSchema,
  UpdateTenantInput,
  updateTenantStatusSchema,
  UpdateTenantStatusInput,
} from '@replymate/shared';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { AdminService } from './admin.service';

@Roles('SUPER_ADMIN')
@Controller('admin')
export class AdminController {
  constructor(@Inject(AdminService) private readonly adminService: AdminService) {}

  @Get('plans')
  listPlans() {
    return this.adminService.listPlans();
  }

  @Patch('plans/:id')
  updatePlan(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updatePlanSchema)) body: UpdatePlanInput,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.adminService.updatePlan(id, body, actor);
  }

  @Get('tenants')
  listTenants(@Query(new ZodValidationPipe(listTenantsQuerySchema)) query: ListTenantsQuery) {
    return this.adminService.listTenants(query);
  }

  @Post('tenants')
  createTenant(
    @Body(new ZodValidationPipe(createTenantSchema)) body: CreateTenantInput,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.adminService.createTenant(body, actor);
  }

  @Get('tenants/:id')
  getTenant(@Param('id') id: string) {
    return this.adminService.getTenant(id);
  }

  @Patch('tenants/:id')
  updateTenant(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateTenantSchema)) body: UpdateTenantInput,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.adminService.updateTenant(id, body, actor);
  }

  @Patch('tenants/:id/status')
  updateTenantStatus(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateTenantStatusSchema)) body: UpdateTenantStatusInput,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.adminService.updateTenantStatus(id, body, actor);
  }

  @Post('tenants/:id/resend-invite')
  resendInvite(@Param('id') id: string, @CurrentUser() actor: AuthenticatedUser) {
    return this.adminService.resendOwnerInvite(id, actor);
  }

  @Post('tenants/:id/reset-2fa')
  resetTwoFactor(@Param('id') id: string, @CurrentUser() actor: AuthenticatedUser) {
    return this.adminService.resetTenantTwoFactor(id, actor);
  }

  @Get('tenants/:id/usage')
  getTenantUsage(@Param('id') id: string) {
    return this.adminService.getTenantUsage(id);
  }

  @Get('guard')
  getGuard(@Query('days') days?: string) {
    return this.adminService.getGuardOverview(Number(days) || 7);
  }

  @Patch('guard')
  updateGuard(
    @Body(new ZodValidationPipe(guardDefaultsSchema)) body: GuardDefaultsInput,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.adminService.updateGuardDefaults(body, actor);
  }
}
