import type { McpServer } from "@modelcontextprotocol/server";
import { createMcpServer } from "@/lib/mcp/server-options";
import * as z from "zod/v4";
import { jsonResult } from "@/lib/mcp/result";

export const TOOL_NAMES = ["whoami_demo"] as const;

export function createCanTokenServer(): McpServer {
  const server = createMcpServer("jn-mcp-test-can-token");
  server.registerTool(
    "whoami_demo",
    { description: "Trả về xác nhận đã xác thực. Server này đòi Authorization: Bearer <TEST_SERVER_TOKEN>.", inputSchema: z.object({}), annotations: { readOnlyHint: true, openWorldHint: false } },
    () => jsonResult({ authenticated: true, who: "khách thử (giả)" }),
  );
  return server;
}
