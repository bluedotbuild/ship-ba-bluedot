import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // @upa/contracts y @upa/triage-core se consumen como TypeScript fuente (sin paso de build propio).
  transpilePackages: ["@upa/contracts", "@upa/triage-core", "@upa/ui-generativa", "@upa/harness"],
  // El proveedor de Claude Code (CLI local) no se usa en Vercel: que no entre al bundle.
  serverExternalPackages: ["ai-sdk-provider-claude-code", "@anthropic-ai/claude-agent-sdk"],
  reactStrictMode: true,
  // /harness: SPA de @upa/harness (Vite). scripts/copy-ui-assets.mjs deja su build en public/harness.
  async rewrites() {
    return [{ source: "/harness", destination: "/harness/index.html" }];
  },
};

export default nextConfig;
