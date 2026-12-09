import type { TenantStatusType, UserRoleType, UserStatusType } from '../constants/roles';

export interface EffectiveLimitsDto {
  monthlyReplies: number;
  maxDocuments: number;
  maxNumbers: number;
  dailySendCapPerNumber: number;
}

export interface TenantUsageDto {
  periodKey: string;
  aiRepliesUsed: number;
  documentsCount: number;
  numbersCount: number;
  limitReachedNotifiedAt: string | null;
}

export interface AuthUserDto {
  id: string;
  email: string;
  name: string;
  role: UserRoleType;
  status: UserStatusType;
  tenantId: string | null;
  tenant: {
    id: string;
    name: string;
    slug: string;
    businessName: string;
    status: TenantStatusType;
    plan: {
      id: string;
      name: string;
      slug: string;
    };
    limits: EffectiveLimitsDto;
    usage: TenantUsageDto;
    /** Set while the workspace is on a free trial. */
    trialEndsAt?: string | null;
    subscriptionStatus?: string | null;
    /** False when the trial ended or the subscription stopped: the assistant stays quiet. */
    canReply?: boolean;
  } | null;
}

export interface NotificationDto {
  id: string;
  type: string;
  title: string;
  body: string;
  isRead: boolean;
  readAt: string | null;
  createdAt: string;
}
