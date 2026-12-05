import { z } from 'zod';

export const inviteTeamMemberSchema = z.object({
  name: z.string().trim().min(2, 'Name is required').max(120),
  email: z.string().trim().toLowerCase().email('Valid email is required'),
});
export type InviteTeamMemberInput = z.infer<typeof inviteTeamMemberSchema>;

export const updateTeamMemberStatusSchema = z.object({
  status: z.enum(['ACTIVE', 'SUSPENDED']),
});
export type UpdateTeamMemberStatusInput = z.infer<typeof updateTeamMemberStatusSchema>;

export interface TeamMemberDto {
  id: string;
  name: string;
  email: string;
  role: 'CLIENT_OWNER' | 'CLIENT_AGENT';
  status: 'PENDING_INVITE' | 'ACTIVE' | 'SUSPENDED';
  lastLoginAt: string | null;
  createdAt: string;
}

export interface TeamSummaryDto {
  maxTeamMembers: number;
  members: TeamMemberDto[];
}
