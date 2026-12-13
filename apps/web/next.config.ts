import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // @upa/contracts y @upa/triage-core se consumen como TypeScript fuente (sin paso de build propio).
  transpilePackages: ["@upa/contracts", "@upa/triage-core"],
  reactStrictMode: true,
};

export default nextConfig;
