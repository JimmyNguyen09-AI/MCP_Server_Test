import type { McpServer } from "@modelcontextprotocol/server";
import { createMcpRoute } from "@/lib/mcp/route";
import { connectRoute } from "./route-client";

/** Nối client SDK vào một McpServer qua đúng lớp route thật (không mở cổng). */
export async function connectServer(createServer: () => McpServer | Promise<McpServer>) {
  const route = createMcpRoute({ id: "test", auth: "none", cors: true, createServer });
  return connectRoute(route);
}
