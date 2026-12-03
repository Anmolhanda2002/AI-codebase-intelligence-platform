import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** @type {import('next').NextConfig} */
const API_URL = process.env.API_URL || 'http://localhost:4000';

const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: ['@codemind/shared-types'],
  output: process.env.NEXT_OUTPUT === 'standalone' ? 'standalone' : undefined,
  // Explicit alias: Next cannot read tsconfig paths through the TypeScript 7 (native) package.
  webpack(config) {
    config.resolve.alias['@'] = path.dirname(fileURLToPath(import.meta.url));
    return config;
  },
  // Same-origin proxy so auth cookies stay first-party and CSRF rules apply uniformly.
  async rewrites() {
    return [
      { source: '/api/:path*', destination: `${API_URL}/api/:path*` },
      { source: '/socket.io/:path*', destination: `${API_URL}/socket.io/:path*` },
    ];
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
    ];
  },
};

export default nextConfig;
