import { z } from 'zod';

/** File name that marks the hidden knowledge document built from the owner's FAQs. */
export const ASSISTANT_FAQ_FILE_NAME = 'assistant-faqs.md';
export const MAX_ASSISTANT_FAQS = 300;
export const MAX_ASSISTANT_IMPROVEMENTS = 100;

export const assistantFaqInputSchema = z.object({
  question: z.string().trim().min(3, 'Write the question.').max(400),
  answer: z.string().trim().min(1, 'Write the answer.').max(3000),
});
export type AssistantFaqInput = z.infer<typeof assistantFaqInputSchema>;

export const IMPROVEMENT_KINDS = ['ALIAS', 'NOTE'] as const;
export type ImprovementKind = (typeof IMPROVEMENT_KINDS)[number];

export const assistantImprovementInputSchema = z
  .object({
    kind: z.enum(IMPROVEMENT_KINDS),
    /** ALIAS only: the words customers use, comma separated. */
    phrase: z.string().trim().max(120).optional().nullable(),
    /** ALIAS: what they mean. NOTE: the instruction. */
    text: z.string().trim().min(2, 'Write what the assistant should know.').max(600),
    enabled: z.boolean().optional(),
  })
  .superRefine((v, ctx) => {
    if (v.kind === 'ALIAS' && !(v.phrase ?? '').trim()) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['phrase'], message: 'Write what customers say.' });
    }
  });
export type AssistantImprovementInput = z.infer<typeof assistantImprovementInputSchema>;

export interface AssistantFaqDto {
  id: string;
  question: string;
  answer: string;
  updatedAt: string;
}

export interface AssistantFaqListDto {
  items: AssistantFaqDto[];
  /** State of the knowledge document the FAQs are indexed into. */
  indexStatus: 'NONE' | 'PENDING' | 'PROCESSING' | 'READY' | 'FAILED';
}

export interface AssistantImprovementDto {
  id: string;
  kind: ImprovementKind;
  phrase: string | null;
  text: string;
  enabled: boolean;
  updatedAt: string;
}
