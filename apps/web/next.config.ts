import path from 'node:path';
import type { NextConfig } from 'next';

const isStandaloneBuild = process.env.NEXT_OUTPUT_STANDALONE === 'true';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  ...(isStandaloneBuild
    ? {
        output: 'standalone' as const,
        outputFileTracingRoot: path.join(__dirname, '../../'),
      }
    : {}),
  transpilePackages: ['@eventx/shared-types'],
};

export default nextConfig;
