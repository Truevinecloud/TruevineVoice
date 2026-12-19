import * as nextEnv from '@next/env';
import type { NextConfig } from 'next';
import { resolve } from 'node:path';

nextEnv.loadEnvConfig(resolve(process.cwd(), '../..'));

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Do not advertise the framework in responses.
  poweredByHeader: false,
  allowedDevOrigins: ['127.0.0.1'],
};

export default nextConfig;
