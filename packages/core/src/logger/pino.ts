import pino, { DestinationStream, Logger, LoggerOptions } from 'pino';

export const REDACTED_LOG_PATHS = [
  'password',
  'passwordHash',
  'newPassword',
  'apiKey',
  'encryptedApiKey',
  'secret',
  'token',
  'accessToken',
  'refreshToken',
  'challengeToken',
  'inviteToken',
  'otp',
  'otpCode',
  'code',
  'authorization',
  'cookie',
  'content',
  'message',
  'messages',
  'transcript',
  'body',
  '*.password',
  '*.passwordHash',
  '*.apiKey',
  '*.encryptedApiKey',
  '*.secret',
  '*.token',
  '*.accessToken',
  '*.refreshToken',
  '*.challengeToken',
  '*.inviteToken',
  '*.otp',
  '*.otpCode',
  '*.authorization',
  '*.cookie',
  '*.content',
  '*.message',
  '*.messages',
  '*.transcript',
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
];

export function createRedactedLogger(
  serviceName: string,
  options?: Partial<LoggerOptions>,
  destination?: DestinationStream,
): Logger {
  const opts: LoggerOptions = {
    name: serviceName,
    level: process.env.LOG_LEVEL ?? 'info',
    redact: {
      paths: REDACTED_LOG_PATHS,
      censor: '[REDACTED]',
    },
    ...options,
  };

  return destination ? pino(opts, destination) : pino(opts);
}
