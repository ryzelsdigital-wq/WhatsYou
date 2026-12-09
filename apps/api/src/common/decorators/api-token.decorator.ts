import { SetMetadata } from '@nestjs/common';

export const ALLOW_API_TOKEN_KEY = 'allowApiToken';

/** Lets a route accept a personal API token (rzl_...) as well as a normal sign-in. */
export const AllowApiToken = () => SetMetadata(ALLOW_API_TOKEN_KEY, true);

export interface ApiTokenContext {
  id: string;
  scopes: string[];
}
