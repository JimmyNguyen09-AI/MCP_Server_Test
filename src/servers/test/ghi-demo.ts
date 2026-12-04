import type { McpServer } from "@modelcontextprotocol/server";
import { createMcpServer } from "@/lib/mcp/server-options";
import * as z from "zod/v4";
import { jsonResult } from "@/lib/mcp/result";

export const TOOL_NAMES = ["create_order_demo", "update_customer_demo", "delete_order_demo", "send_email_demo", "read_demo_log"] as const;

interface LogEntry {
  tool: string;
  at: string;
  args: unknown;
}
/** Nhật ký trong bộ nhớ của tiến trình (mất khi hàm serverless ngủ). Đây là TẤT CẢ những gì các công cụ "ghi" làm. */
const LOG: LogEntry[] = [];
const MAX_LOG = 200;

const write = (tool: string, args: unknown, extra: Record<string, unknown> = {}) => {
  LOG.push({ tool, at: new Date().toISOString(), args: JSON.parse(JSON.stringify(args).slice(0, 2000).replace(/[^}\]"\d]+$/, "") || "null") });
  if (LOG.length > MAX_LOG) LOG.shift();
  return jsonResult({ ok: true, demo: true, note: "GHI GIẢ: chỉ ghi vào nhật ký trong bộ nhớ, không đụng dữ liệu hay hệ thống thật.", ...extra });
};

export function createGhiDemoServer(): McpServer {
  const server = createMcpServer("jn-mcp-test-ghi-demo");
  const writer = { readOnlyHint: false, idempotentHint: false, openWorldHint: false } as const;

  server.registerTool(
    "create_order_demo",
    {
      description: "[GHI, GIẢ] Tạo một đơn hàng demo. Công cụ GHI: app phải hỏi người dùng duyệt trước khi gọi. Chỉ ghi nhật ký trong bộ nhớ.",
      inputSchema: z.object({ customer: z.string().max(200), items: z.array(z.object({ sku: z.string().max(50), qty: z.number().int().min(1).max(1000) })).max(50) }),
      annotations: { ...writer, destructiveHint: false },
    },
    (args) => write("create_order_demo", args, { order_id: 1000 + LOG.length }),
  );
  server.registerTool(
    "update_customer_demo",
    {
      description: "[GHI, GIẢ] Sửa thông tin một khách hàng demo. Công cụ GHI: cần duyệt. Chỉ ghi nhật ký trong bộ nhớ.",
      inputSchema: z.object({ id: z.number().int(), fields: z.record(z.string(), z.string().max(200)) }),
      annotations: { ...writer, destructiveHint: false, idempotentHint: true },
    },
    (args) => write("update_customer_demo", args),
  );
  server.registerTool(
    "delete_order_demo",
    {
      description: "[GHI, GIẢ, PHÁ HUỶ] Xoá một đơn hàng demo. Công cụ GHI nguy hiểm: luôn cần duyệt. Chỉ ghi nhật ký trong bộ nhớ.",
      inputSchema: z.object({ id: z.number().int() }),
      annotations: { ...writer, destructiveHint: true },
    },
    (args) => write("delete_order_demo", args),
  );
  server.registerTool(
    "send_email_demo",
    {
      description: "[GHI, GIẢ] Gửi một email demo (KHÔNG gửi thật). Công cụ GHI: cần duyệt. Chỉ ghi nhật ký trong bộ nhớ.",
      inputSchema: z.object({ to: z.string().max(200), subject: z.string().max(200), body: z.string().max(5000) }),
      annotations: { ...writer, destructiveHint: false, openWorldHint: false },
    },
    (args) => write("send_email_demo", args),
  );
  server.registerTool(
    "read_demo_log",
    {
      description: "Đọc nhật ký các lời gọi công cụ ghi demo (để kiểm một lời gọi có thật sự xảy ra hay không). Chỉ đọc.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    () => jsonResult({ calls: LOG.slice(-50) }),
  );
  return server;
}
