import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // На мобильном экране индикатор перекрывает кнопку вложений в чате.
  devIndicators: false,
  // Боевой образ: .next/standalone — сервер без полного node_modules (web/Dockerfile).
  output: "standalone",
};

export default nextConfig;
