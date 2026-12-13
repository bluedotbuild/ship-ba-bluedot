import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // @upa/contracts y @upa/triage-core se consumen como TypeScript fuente (sin paso de build propio).
  transpilePackages: ["@upa/contracts", "@upa/triage-core", "@upa/ui-generativa"],
  // El proveedor de Claude Code (CLI local) no se usa en Vercel: que no entre al bundle.
  serverExternalPackages: ["ai-sdk-provider-claude-code", "@anthropic-ai/claude-agent-sdk"],
  reactStrictMode: true,
};

export default nextConfig;
