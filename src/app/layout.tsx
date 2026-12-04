import type { ReactNode } from "react";

export const metadata = {
  title: "JN MCP servers",
  description: "Các MCP server dùng chung (không trạng thái, chạy trên Vercel).",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="vi">
      <body>{children}</body>
    </html>
  );
}
