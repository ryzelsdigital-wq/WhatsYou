import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const monorepoRoot = path.join(__dirname, '../..');

// /api/v1/* is served in-process by the embedded NestJS API (scripts/http-bridge.cjs).

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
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
      ],
    },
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
};

export default nextConfig;
