export const USER_ROLES = ['SUPER_ADMIN', 'CLIENT_OWNER', 'CLIENT_AGENT'] as const;
export type UserRoleType = (typeof USER_ROLES)[number];

export const USER_STATUSES = ['PENDING_INVITE', 'ACTIVE', 'SUSPENDED'] as const;
export type UserStatusType = (typeof USER_STATUSES)[number];

export const TENANT_STATUSES = ['TRIAL', 'ACTIVE', 'SUSPENDED', 'CANCELLED'] as const;
export type TenantStatusType = (typeof TENANT_STATUSES)[number];

export const AUTH_COOKIE_NAMES = {
  ACCESS_TOKEN: 'rm_access_token',
  REFRESH_TOKEN: 'rm_refresh_token',
} as const;
