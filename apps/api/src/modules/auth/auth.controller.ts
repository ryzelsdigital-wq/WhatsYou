import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Param, Post, Req, Res, UseGuards } from '@nestjs/common';
import { Request, Response } from 'express';
import {
  acceptInviteSchema,
  AcceptInviteInput,
  AUTH_COOKIE_NAMES,
  loginSchema,
  LoginInput,
  resendOtpSchema,
  ResendOtpInput,
  signupSchema,
  type SignupInput,
  verifyOtpSchema,
  VerifyOtpInput,
} from '@replymate/shared';
import { CurrentUser, AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { getApiEnv } from '../../config/env.schema';
import { AuthRateLimitGuard } from './auth-rate-limit.guard';
import { AuthService } from './auth.service';
import { SignupService } from './signup.service';

@Controller('auth')
export class AuthController {
  constructor(
    @Inject(AuthService) private readonly authService: AuthService,
    @Inject(SignupService) private readonly signupService: SignupService,
  ) {}

  @Public()
  @Get('signup')
  signupConfig() {
    return this.signupService.config();
  }

  @Public()
  @UseGuards(AuthRateLimitGuard)
  @Post('signup')
  @HttpCode(HttpStatus.OK)
  signup(@Body(new ZodValidationPipe(signupSchema)) body: SignupInput, @Req() req: Request) {
    return this.signupService.signup(body, { ipAddress: req.ip });
  }

  @Public()
  @UseGuards(AuthRateLimitGuard)
  @Post('login')
  @HttpCode(HttpStatus.OK)
  login(
    @Body(new ZodValidationPipe(loginSchema)) body: LoginInput,
    @Req() req: Request,
  ) {
    return this.authService.login(body, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  @Public()
  @UseGuards(AuthRateLimitGuard)
  @Post('resend-otp')
  @HttpCode(HttpStatus.OK)
  resendOtp(@Body(new ZodValidationPipe(resendOtpSchema)) body: ResendOtpInput) {
    return this.authService.resendOtp(body);
  }

  @Public()
  @UseGuards(AuthRateLimitGuard)
  @Post('verify-otp')
  @HttpCode(HttpStatus.OK)
  async verifyOtp(
    @Body(new ZodValidationPipe(verifyOtpSchema)) body: VerifyOtpInput,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.verifyOtp(body, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
    this.setAuthCookies(res, result.accessToken, result.refreshToken);
    return { user: result.user };
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const refreshToken = (req.cookies as Record<string, string | undefined> | undefined)?.[
      AUTH_COOKIE_NAMES.REFRESH_TOKEN
    ];
    const result = await this.authService.refresh(refreshToken, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
    this.setAuthCookies(res, result.accessToken, result.refreshToken);
    return { user: result.user };
  }

  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const refreshToken = (req.cookies as Record<string, string | undefined> | undefined)?.[
      AUTH_COOKIE_NAMES.REFRESH_TOKEN
    ];
    await this.authService.logout(refreshToken);
    this.clearAuthCookies(res);
    return { success: true };
  }

  @Public()
  @Get('invite/:token')
  previewInvite(@Param('token') token: string) {
    return this.authService.previewInvite(token);
  }

  @Public()
  @UseGuards(AuthRateLimitGuard)
  @Post('accept-invite')
  @HttpCode(HttpStatus.OK)
  acceptInvite(
    @Body(new ZodValidationPipe(acceptInviteSchema)) body: AcceptInviteInput,
    @Req() req: Request,
  ) {
    return this.authService.acceptInvite(body, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  @Roles('SUPER_ADMIN', 'CLIENT_OWNER', 'CLIENT_AGENT')
  @Get('me')
  me(@CurrentUser() user: AuthenticatedUser) {
    return this.authService.getMe(user);
  }

  private setAuthCookies(res: Response, accessToken: string, refreshToken: string): void {
    const env = getApiEnv();
    const baseOptions = {
      httpOnly: true,
      sameSite: 'lax' as const,
      secure: env.COOKIE_SECURE,
      path: '/',
      ...(env.COOKIE_DOMAIN ? { domain: env.COOKIE_DOMAIN } : {}),
    };

    res.cookie(AUTH_COOKIE_NAMES.ACCESS_TOKEN, accessToken, {
      ...baseOptions,
      maxAge: 15 * 60 * 1000,
    });

    res.cookie(AUTH_COOKIE_NAMES.REFRESH_TOKEN, refreshToken, {
      ...baseOptions,
      maxAge: env.JWT_REFRESH_EXPIRES_DAYS * 24 * 60 * 60 * 1000,
    });
  }

  private clearAuthCookies(res: Response): void {
    const env = getApiEnv();
    const baseOptions = {
      httpOnly: true,
      sameSite: 'lax' as const,
      secure: env.COOKIE_SECURE,
      path: '/',
      ...(env.COOKIE_DOMAIN ? { domain: env.COOKIE_DOMAIN } : {}),
    };

    res.clearCookie(AUTH_COOKIE_NAMES.ACCESS_TOKEN, baseOptions);
    res.clearCookie(AUTH_COOKIE_NAMES.REFRESH_TOKEN, baseOptions);
  }
}
