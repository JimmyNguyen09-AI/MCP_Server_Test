import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Dịch vụ MCP không phục vụ ảnh: tắt tối ưu ảnh để không bao giờ nạp sharp / libvips (LGPL) của Next.
  images: { unoptimized: true },
  // Cố định gốc truy vết là thư mục dự án (tránh Next đoán nhầm khi thư mục cha có package-lock.json khác).
  outputFileTracingRoot: path.resolve(process.cwd()),
  // Tệp mẫu trong data/ được đọc lúc chạy bằng fs: phải đóng gói cùng hàm serverless.
  outputFileTracingIncludes: {
    "/api/schema": ["./data/**/*"],
    "/api/openapi": ["./data/**/*"],
  },
};

export default nextConfig;
