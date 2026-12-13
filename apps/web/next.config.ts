import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // @upa/contracts se consume como TypeScript fuente (sin paso de build propio).
  transpilePackages: ["@upa/contracts"],
  reactStrictMode: true,
};

export default nextConfig;
