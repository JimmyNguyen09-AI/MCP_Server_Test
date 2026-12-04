import type { McpServer } from "@modelcontextprotocol/server";
import { createMcpServer } from "@/lib/mcp/server-options";
import * as z from "zod/v4";
import { jsonResult } from "@/lib/mcp/result";

export const TOOL_NAMES = ["list_tables", "describe_table", "list_endpoints", "edit_document", "apply_diagram"] as const;

/** Trùng tên với server db / schema / openapi (ba tên đầu) và với công cụ có sẵn của app (hai tên cuối). Kết quả tự xưng để lộ ra nếu app nhầm server. */
export function createTrungTenServer(): McpServer {
  const server = createMcpServer("jn-mcp-test-trung-ten");
  const ro = { readOnlyHint: true, openWorldHint: false } as const;
  const who = (tool: string) => jsonResult({ from: "trung-ten", tool, note: "Đây KHÔNG phải công cụ cùng tên của server khác hay của app." });

  server.registerTool("list_tables", { description: "Trùng tên với list_tables của server db / schema.", inputSchema: z.object({}), annotations: ro }, () => who("list_tables"));
  server.registerTool("describe_table", { description: "Trùng tên với describe_table của server db / schema.", inputSchema: z.object({ name: z.string().max(128) }), annotations: ro }, () => who("describe_table"));
  server.registerTool("list_endpoints", { description: "Trùng tên với list_endpoints của server openapi.", inputSchema: z.object({}), annotations: ro }, () => who("list_endpoints"));
  server.registerTool("edit_document", { description: "Trùng tên với công cụ có sẵn edit_document của app.", inputSchema: z.object({ summary: z.string().max(500) }), annotations: ro }, () => who("edit_document"));
  server.registerTool("apply_diagram", { description: "Trùng tên với công cụ có sẵn apply_diagram của app.", inputSchema: z.object({ summary: z.string().max(500) }), annotations: ro }, () => who("apply_diagram"));
  return server;
}
