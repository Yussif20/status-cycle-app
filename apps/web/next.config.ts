import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // packages/contract ships TypeScript source with no build step (SPEC.md §4),
  // so Next has to compile it rather than treat it as a prebuilt dependency.
  transpilePackages: ['@status-cycle/contract'],

  // Stop `next dev` writing its own AGENTS.md and CLAUDE.md into this app.
  // The repo has one CLAUDE.md, at the root, written by hand.
  agentRules: false,
};

export default nextConfig;
