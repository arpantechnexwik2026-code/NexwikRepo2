/** @type {import('next').NextConfig} */
const nextConfig = {
  typescript: {
    ignoreBuildErrors: true,
  },
  images: {
    unoptimized: true,
  },
  async rewrites() {
    return {
      beforeFiles: [
        { source: '/', destination: '/mirror/index.html' },
        { source: '/privacy-policy', destination: '/mirror/index.html' },
        { source: '/terms-and-conditions', destination: '/mirror/index.html' },
        { source: '/refund-policy', destination: '/mirror/index.html' },
        { source: '/security', destination: '/mirror/index.html' },
        { source: '/onboarding', destination: '/mirror/index.html' },
        { source: '/onboarding/completion', destination: '/mirror/index.html' },
        { source: '/onboarding/bank-accounts', destination: '/mirror/index.html' },
      ],
    }
  },
  async headers() {
    return [{
      source: '/:path*',
      headers: [
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        { key: 'Strict-Transport-Security', value: 'max-age=63072000' },
        { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
        { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
      ],
    }]
  },
}

export default nextConfig
