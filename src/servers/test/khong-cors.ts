import type { McpServer } from "@modelcontextprotocol/server";
import { createMcpServer } from "@/lib/mcp/server-options";
import * as z from "zod/v4";
import { jsonResult } from "@/lib/mcp/result";

export const TOOL_NAMES = ["ping_demo"] as const;

export function createKhongCorsServer(): McpServer {
  const server = createMcpServer("jn-mcp-test-khong-cors");
  server.registerTool(
    "ping_demo",
    { description: "Trả pong. Server này KHÔNG gửi tiêu đề CORS nào: trình duyệt bị chặn, client Node thì gọi được.", inputSchema: z.object({}), annotations: { readOnlyHint: true, openWorldHint: false } },
    () => jsonResult({ pong: true }),
  );
  return server;
}
