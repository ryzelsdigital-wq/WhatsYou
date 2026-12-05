import { z } from 'zod';

export const passwordPolicySchema = z
  .string()
  .min(10, 'Password must be at least 10 characters.')
  .max(128, 'Password must not exceed 128 characters.')
  .regex(/[A-Z]/, 'Password must include at least one uppercase letter.')
  .regex(/[a-z]/, 'Password must include at least one lowercase letter.')
  .regex(/[0-9]/, 'Password must include at least one number.');

export const loginSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
  password: z.string().min(1, 'Password is required.').max(128),
});

export const verifyOtpSchema = z.object({
  challengeToken: z.string().min(16).max(256),
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'OTP must be a 6-digit numeric code.'),
});

export const resendOtpSchema = z.object({
  challengeToken: z.string().min(16).max(256),
});

export const acceptInviteSchema = z.object({
  token: z.string().min(16).max(256),
  name: z.string().trim().min(2).max(100).optional(),
  password: passwordPolicySchema,
});

export type LoginInput = z.infer<typeof loginSchema>;
export type VerifyOtpInput = z.infer<typeof verifyOtpSchema>;
export type ResendOtpInput = z.infer<typeof resendOtpSchema>;
export type AcceptInviteInput = z.infer<typeof acceptInviteSchema>;
