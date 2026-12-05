import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { createRedactedLogger } from '@replymate/core';
import { TenantScopeViolationError } from '@replymate/database';

const logger = createRedactedLogger('api-exception-filter');

@Catch()
export class GlobalHttpExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    if (exception instanceof TenantScopeViolationError) {
      logger.warn(
        { path: request.url, method: request.method },
        'Blocked tenant scope violation',
      );
      response.status(HttpStatus.FORBIDDEN).json({
        statusCode: HttpStatus.FORBIDDEN,
        message: 'Access denied: tenant isolation boundary violation.',
      });
      return;
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      response.status(status).json(
        typeof body === 'string'
          ? { statusCode: status, message: body }
          : { statusCode: status, ...(body as Record<string, unknown>) },
      );
      return;
    }

    // Handle Prisma unique/not-found errors safely without leaking schema internals
    const maybeCode = (exception as { code?: string })?.code;
    if (maybeCode === 'P2002') {
      response.status(HttpStatus.CONFLICT).json({
        statusCode: HttpStatus.CONFLICT,
        message: 'A record with that unique value already exists.',
      });
      return;
    }
    if (maybeCode === 'P2025') {
      response.status(HttpStatus.NOT_FOUND).json({
        statusCode: HttpStatus.NOT_FOUND,
        message: 'Requested resource was not found.',
      });
      return;
    }

    logger.error(
      {
        path: request.url,
        method: request.method,
        errName: exception instanceof Error ? exception.name : 'UnknownError',
      },
      'Unhandled API exception',
    );

    response.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      message: 'An unexpected error occurred.',
    });
  }
}
