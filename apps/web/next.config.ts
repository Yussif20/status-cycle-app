import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // packages/contract ships TypeScript source with no build step (SPEC.md §4),
  // so Next has to compile it rather than treat it as a prebuilt dependency.
  transpilePackages: ['@status-cycle/contract'],
};

export default nextConfig;
