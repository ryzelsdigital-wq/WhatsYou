import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const monorepoRoot = path.join(__dirname, '../..');

// The embedded NestJS API listens on loopback; Next.js proxies /api/v1/* to it.
const apiPort = process.env.API_PORT || '4000';
const embedded = process.env.EMBEDDED_BACKEND !== 'false';

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  // Baked in at build time so the API listens on the same port the proxy targets
  env: { REPLYMATE_INTERNAL_API_PORT: apiPort },
  transpilePackages: ['@replymate/shared'],
  experimental: {
    instrumentationHook: true,
    // Keep server-only backend packages out of the webpack bundle; they are
    // required at runtime and copied into the standalone output by tracing.
    serverComponentsExternalPackages: [
      '@replymate/api',
      '@replymate/worker',
      '@replymate/database',
      '@replymate/core',
      '@prisma/client',
      '@nestjs/core',
      '@nestjs/common',
      '@nestjs/platform-express',
      '@whiskeysockets/baileys',
      'bullmq',
      'ioredis',
      'pdf-parse',
      'mammoth',
      'exceljs',
    ],
    outputFileTracingRoot: monorepoRoot,
    outputFileTracingIncludes: {
      '/**': [
        // Prisma query engine + schema (generated client)
        '../../node_modules/.pnpm/@prisma+client*/node_modules/.prisma/client/**/*',
        '../../node_modules/.prisma/client/**/*',
        // Files loaded by path at runtime
        '../api/dist/**/*',
        '../worker/dist/**/*',
        '../../packages/core/dist/**/*',
        '../../node_modules/.pnpm/pdf-parse*/node_modules/pdf-parse/lib/**/*',
        // ljharb helpers load require.mjs dynamically, which tracing misses
        '../../node_modules/.pnpm/generator-function@*/node_modules/generator-function/**/*',
        '../../node_modules/.pnpm/async-function@*/node_modules/async-function/**/*',
      ],
    },
    // SSE streams (/api/v1/*/events) must not be cut by the rewrite proxy
    proxyTimeout: 60 * 60 * 1000,
  },
  webpack(config, { isServer, nextRuntime }) {
    if (isServer && nextRuntime === 'nodejs') {
      // Load the backend with plain Node require at runtime instead of bundling it
      config.externals = [
        ...(Array.isArray(config.externals) ? config.externals : [config.externals].filter(Boolean)),
        {
          '@replymate/api': 'commonjs @replymate/api',
          '@replymate/worker': 'commonjs @replymate/worker',
        },
      ];
    }
    return config;
  },
  async rewrites() {
    if (!embedded) return [];
    return {
      beforeFiles: [
        {
          source: '/api/v1/:path*',
          destination: `http://127.0.0.1:${apiPort}/api/v1/:path*`,
        },
      ],
    };
  },
};

export default nextConfig;
