import type { McpServer } from "@modelcontextprotocol/server";
import { createMcpServer } from "@/lib/mcp/server-options";
import * as z from "zod/v4";
import { LIMITS } from "@/lib/mcp/limits";
import { errorResult, jsonResult } from "@/lib/mcp/result";

export const TOOL_NAMES = ["slow_call", "always_fail", "big_result", "drop_connection", "server_error_500", "broken_json"] as const;

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new Error("đã huỷ"));
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(new Error("đã huỷ"));
    }, { once: true });
  });
}

export function createHayLoiServer(): McpServer {
  const server = createMcpServer("jn-mcp-test-hay-loi");
  const ro = { readOnlyHint: true, openWorldHint: false } as const;

  server.registerTool(
    "slow_call",
    {
      description: `Chờ ms mili giây rồi trả lời (0–${LIMITS.SLOW_MAX_MS}); dừng sớm nếu yêu cầu bị huỷ. Để kiểm hết giờ và nút Dừng.`,
      inputSchema: z.object({ ms: z.number().int().min(0).max(LIMITS.SLOW_MAX_MS).default(1000) }),
      annotations: ro,
    },
    async ({ ms }, ctx) => {
      await sleep(ms, ctx.mcpReq.signal);
      return jsonResult({ waited_ms: ms });
    },
  );
  server.registerTool("always_fail", { description: "Luôn trả lỗi (isError).", inputSchema: z.object({}), annotations: ro }, () => errorResult("db_error", "Lỗi cố ý của server thử hay-loi."));
  server.registerTool(
    "big_result",
    {
      description: `Trả về một văn bản đúng bytes byte ASCII (mặc định ${LIMITS.BIG_RESULT_DEFAULT_BYTES}, tối đa ${LIMITS.BIG_RESULT_MAX_BYTES} vì giới hạn thân phản hồi 4,5 MB của Vercel). Để kiểm app cắt kết quả quá lớn.`,
      inputSchema: z.object({ bytes: z.number().int().min(1).max(LIMITS.BIG_RESULT_MAX_BYTES).default(LIMITS.BIG_RESULT_DEFAULT_BYTES) }),
      annotations: ro,
    },
    ({ bytes }) => ({ content: [{ type: "text", text: "x".repeat(bytes) }] }),
  );
  // Ba công cụ lỗi mức HTTP: lời gọi thật bị chặn ở `intercept` trước khi tới giao thức; hàm dưới đây chỉ để chúng có mặt trong tools/list.
  for (const [name, description] of [
    ["drop_connection", "Gửi một phần phản hồi rồi ngắt luồng giữa chừng. Để kiểm app khi kết nối đứt."],
    ["server_error_500", "Trả HTTP 500 (HTML). Để kiểm app khi server lỗi."],
    ["broken_json", "Trả HTTP 200 với JSON bị cụt. Để kiểm app khi phản hồi hỏng."],
  ] as const) {
    server.registerTool(name, { description, inputSchema: z.object({}), annotations: ro }, () => errorResult("rejected", "Lời gọi này lẽ ra bị chặn ở tầng HTTP."));
  }
  return server;
}

const enc = new TextEncoder();

/** Lỗi mức HTTP của hay-loi (MCP-043). `body` là JSON-RPC đã đọc. */
export function hayLoiIntercept(body: unknown): Response | undefined {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return undefined;
  const msg = body as { id?: unknown; method?: unknown; params?: { name?: unknown } };
  if (msg.method !== "tools/call") return undefined;
  const id = typeof msg.id === "number" || typeof msg.id === "string" ? JSON.stringify(msg.id) : "null";
  switch (msg.params?.name) {
    case "server_error_500":
      return new Response("<html><body><h1>500 Internal Server Error</h1></body></html>", { status: 500, headers: { "content-type": "text/html" } });
    case "broken_json":
      return new Response(`{"jsonrpc":"2.0","id":${id},"result":{"content":[{"type":"te`, { status: 200, headers: { "content-type": "application/json" } });
    case "drop_connection":
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(enc.encode(`event: message\ndata: {"jsonrpc":"2.0","id":${id},"result":{"content":[{"type":"text","text":"phản hồi đang gửi dở`));
            setTimeout(() => controller.error(new Error("kết nối bị ngắt (cố ý)")), 40);
          },
        }),
        { status: 200, headers: { "content-type": "text/event-stream", "cache-control": "no-store" } },
      );
    default:
      return undefined;
  }
}
