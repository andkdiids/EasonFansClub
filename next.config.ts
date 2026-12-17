import type { NextConfig } from 'next'
import { initOpenNextCloudflareForDev } from '@opennextjs/cloudflare'

const nextConfig: NextConfig = {
  ...(process.env.PACKET_HTTP_ISOLATED_BUILD === '1' ? { distDir: '.next-packet-http' } : {}),
  // These checks run as separate required gates in Unified Release CI.
  // Avoid repeating both inside the memory-limited production build process.
  eslint: {
    ignoreDuringBuilds: true,
  },
  typescript: {
    ignoreBuildErrors: true,
  },
  experimental: {
    middlewareClientMaxBodySize: '256mb',
    cpus: 2,
    webpackMemoryOptimizations: true,
  },
  serverExternalPackages: [
    '@prisma/client',
    '.prisma/client',
    '@ffmpeg-installer/ffmpeg',
    '@ffprobe-installer/ffprobe',
    '@ffmpeg-installer/win32-x64',
    '@ffmpeg-installer/linux-x64',
    '@ffmpeg-installer/linux-arm64',
    'cos-nodejs-sdk-v5',
    'sharp',
  ],
  async headers() {
    return [
      {
        source: '/easmusic/:path*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
      },
      {
        source: '/text-covers/:version(v1|v2)/:path*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
      },
      {
        source: '/images/cassette/:path*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
      },
    ]
  },
  images: {
    // Media assets are served by the public proxy. Keep image requests on the
    // original media URL instead of sending them through Next's optimizer.
    unoptimized: true,
    remotePatterns: [
      {
        protocol: 'https',
        hostname: '**.supabase.co',
      },
      {
        protocol: 'https',
        hostname: '**.myqcloud.com',
      },
      {
        protocol: 'https',
        hostname: 'media.ecfc.fans',
      },
    ],
  },
}

export default nextConfig

if (process.env.NODE_ENV === 'development') {
  initOpenNextCloudflareForDev()
}
