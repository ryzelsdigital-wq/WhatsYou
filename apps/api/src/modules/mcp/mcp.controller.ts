import { Body, Controller, Delete, Get, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AllowApiToken, type ApiTokenContext } from '../../common/decorators/api-token.decorator';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { McpService } from './mcp.service';

/**
 * Model Context Protocol endpoint (Streamable HTTP, stateless JSON responses).
 * Claude Desktop / Claude Code connect with: Authorization: Bearer rzl_...
 */
@Controller('mcp')
@AllowApiToken()
export class McpController {
  constructor(@Inject(McpService) private readonly mcp: McpService) {}

  @Roles('CLIENT_OWNER')
  @Post()
  @HttpCode(200)
  async rpc(
    @CurrentUser() actor: AuthenticatedUser,
    @Req() req: Request & { apiToken?: ApiTokenContext },
    @Body() body: unknown,
    @Res() res: Response,
  ) {
    // A signed-in owner in the browser gets read-only access (useful for checking the connection)
    const token = req.apiToken ?? { id: 'session', scopes: ['read'] };
    const out = await this.mcp.handle(body, actor, token);
    if (out === null) {
      res.status(202).end();
      return;
    }
    res.status(200).json(out);
  }

  /** No server-sent stream: every reply comes back on the POST. */
  @Roles('CLIENT_OWNER')
  @Get()
  stream(@Res() res: Response) {
    res.status(405).set('Allow', 'POST').json({ error: 'Use POST.' });
  }

  @Roles('CLIENT_OWNER')
  @Delete()
  end(@Res() res: Response) {
    res.status(405).set('Allow', 'POST').end();
  }
}
