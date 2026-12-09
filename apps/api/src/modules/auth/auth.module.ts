import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { UsageModule } from '../usage/usage.module';
import { AuthRateLimitGuard } from './auth-rate-limit.guard';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { SignupService } from './signup.service';

@Module({
  imports: [JwtModule.register({}), UsageModule],
  controllers: [AuthController],
  providers: [AuthService, SignupService, AuthRateLimitGuard],
  exports: [AuthService, JwtModule],
})
export class AuthModule {}
