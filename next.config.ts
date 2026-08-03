import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  serverExternalPackages: ["@prisma/client", ".prisma/client"],
  typescript: {
    // Type errors must fail the build. Never relax this.
    ignoreBuildErrors: false,
  },
};

export default nextConfig;
