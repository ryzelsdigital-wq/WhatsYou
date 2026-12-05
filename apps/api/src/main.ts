import { createRedactedLogger } from '@replymate/core';
import { startApi } from './server';

const logger = createRedactedLogger('api-main');

startApi().catch((err) => {
  logger.error(
    { errMessage: err instanceof Error ? err.message : 'Unknown startup error' },
    'ReplyMate API failed to start',
  );
  process.exit(1);
});
