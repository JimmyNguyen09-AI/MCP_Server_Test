import { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { jsonResult } from "@/lib/mcp/result";

export const TOOL_NAMES = ["whoami_demo"] as const;

export function createCanTokenServer(): McpServer {
  const server = new McpServer({ name: "jn-mcp-test-can-token", version: "0.1.0" });
  server.registerTool(
    "whoami_demo",
    { description: "Trả về xác nhận đã xác thực. Server này đòi Authorization: Bearer <TEST_SERVER_TOKEN>.", inputSchema: z.object({}), annotations: { readOnlyHint: true, openWorldHint: false } },
    () => jsonResult({ authenticated: true, who: "khách thử (giả)" }),
  );
  return server;
}
