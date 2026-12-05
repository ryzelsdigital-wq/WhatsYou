import { createRedactedLogger } from '@replymate/core';
import { startWorker } from './start';

const logger = createRedactedLogger('worker-main');

startWorker().catch((err) => {
  logger.error(
    { errMessage: err instanceof Error ? err.message : 'Unknown error' },
    'Worker bootstrap failed',
  );
  process.exit(1);
});
