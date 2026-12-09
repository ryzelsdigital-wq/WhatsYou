import { z } from 'zod';

export const updatePlanSchema = z.object({
  name: z.string().trim().min(2).max(64).optional(),
  description: z.string().trim().max(500).nullable().optional(),
  priceMonthlyCents: z.number().int().min(0).max(10_000_000).optional(),
  monthlyReplies: z.number().int().min(0).max(10_000_000).optional(),
  maxDocuments: z.number().int().min(0).max(100_000).optional(),
  maxNumbers: z.number().int().min(1).max(100).optional(),
  dailySendCapPerNumber: z.number().int().min(1).max(100_000).optional(),
  isActive: z.boolean().optional(),
  priceYearlyCents: z.number().int().min(0).max(100_000_000).optional(),
  /** Paddle price ids (pri_...) for online checkout. */
  paddlePriceIdMonthly: z.string().trim().regex(/^pri_[a-z0-9]+$/i, 'Paddle price ids start with pri_').nullable().optional().or(z.literal('').transform(() => null)),
  paddlePriceIdYearly: z.string().trim().regex(/^pri_[a-z0-9]+$/i, 'Paddle price ids start with pri_').nullable().optional().or(z.literal('').transform(() => null)),
  /** The plan new sign-ups start their trial on. */
  isSignupDefault: z.boolean().optional(),
});

export type UpdatePlanInput = z.infer<typeof updatePlanSchema>;
