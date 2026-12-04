import { McpServer } from "@modelcontextprotocol/server";

/**
 * Dịch vụ không trạng thái (MCP-002): GET trả 405, không có luồng đứng riêng, nên không đẩy được thông báo "danh sách công cụ đổi".
 * SDK mặc định khai báo `tools.listChanged: true` khi có công cụ; ép `false` để không hứa điều không làm được.
 */
export const STATELESS_SERVER_OPTIONS = { capabilities: { tools: { listChanged: false } } } as const;

/** Tạo McpServer đúng cho dịch vụ này: mọi server (sản phẩm và thử) đi qua đây. */
export function createMcpServer(name: string, version = "0.1.0"): McpServer {
  return new McpServer({ name, version }, STATELESS_SERVER_OPTIONS);
}
