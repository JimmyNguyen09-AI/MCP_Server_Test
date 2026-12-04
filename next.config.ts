import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Tệp mẫu trong data/ được đọc lúc chạy bằng fs: phải đóng gói cùng hàm serverless.
  outputFileTracingIncludes: {
    "/api/schema": ["./data/**/*"],
    "/api/openapi": ["./data/**/*"],
  },
};

export default nextConfig;
