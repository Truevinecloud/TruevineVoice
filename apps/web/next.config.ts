import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Do not advertise the framework in responses.
  poweredByHeader: false,
  webpack: (config, { isServer }) => {
    if (!isServer) {
      // node:crypto is a Node.js built-in; provide a browser fallback
      config.resolve.fallback = {
        ...config.resolve.fallback,
        crypto: false, // We'll handle via a different approach
      };
      
      // Add alias to handle node:crypto imports
      config.resolve.alias = {
        ...config.resolve.alias,
        'node:crypto': 'crypto-browserify',
      };
    }
    return config;
  },
};

export default nextConfig;
