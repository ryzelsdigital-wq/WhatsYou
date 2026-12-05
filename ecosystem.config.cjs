// Single-process setup: the web app starts the API and worker itself
// (apps/web/src/instrumentation.ts). Run exactly one instance.
module.exports = {
  apps: [
    {
      name: 'replymate',
      cwd: './apps/web/.next/standalone',
      script: 'server.js',
      instances: 1,
      exec_mode: 'fork',
      env: {
        NODE_ENV: 'production',
        PORT: 3000,
      },
      max_memory_restart: '1G',
    },
  ],
};
