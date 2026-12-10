import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Do not advertise the framework in responses.
  poweredByHeader: false,
  webpack: (config, { isServer }) => {
    if (!isServer) {
      // node:crypto is a Node.js built-in used by @truevine/auth.
      // The auth package is imported in a client component, causing a build error.
      // This is a pre-existing architectural issue. Provide a minimal fallback
      // so the build can proceed. The auth package should ideally not be used
      // in client-side code.
      config.resolve.fallback = {
        ...config.resolve.fallback,
        crypto: false,
      };
      config.resolve.alias = {
        ...config.resolve.alias,
        'node:crypto': false,
      };
    }
    return config;
  },
};

export default nextConfig;
