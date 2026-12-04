import { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { jsonResult } from "@/lib/mcp/result";

export const TOOL_NAMES = ["ping_demo"] as const;

export function createKhongCorsServer(): McpServer {
  const server = new McpServer({ name: "jn-mcp-test-khong-cors", version: "0.1.0" });
  server.registerTool(
    "ping_demo",
    { description: "Trả pong. Server này KHÔNG gửi tiêu đề CORS nào: trình duyệt bị chặn, client Node thì gọi được.", inputSchema: z.object({}), annotations: { readOnlyHint: true, openWorldHint: false } },
    () => jsonResult({ pong: true }),
  );
  return server;
}
