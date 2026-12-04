import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

export type RouteHandler = (request: Request) => Promise<Response>;
export interface RouteHandlers {
  GET?: RouteHandler;
  POST: RouteHandler;
  DELETE?: RouteHandler;
  OPTIONS?: RouteHandler;
}

/** fetch giả: đưa yêu cầu của client MCP thẳng vào hàm route (không cần mở cổng). */
export function fetchVia(handlers: RouteHandlers, extraHeaders: Record<string, string> = {}): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input as string | URL, init);
    for (const [k, v] of Object.entries(extraHeaders)) if (!request.headers.has(k)) request.headers.set(k, v);
    const handler = handlers[request.method as keyof RouteHandlers];
    if (!handler) return new Response("method not allowed", { status: 405 });
    return handler(request);
  }) as typeof fetch;
}

export async function connectRoute(
  handlers: RouteHandlers,
  opts: { url?: string; headers?: Record<string, string> } = {},
): Promise<{ client: Client; close(): Promise<void> }> {
  const client = new Client({ name: "test-client", version: "0.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(opts.url ?? "http://route.test/api/x"), {
    fetch: fetchVia(handlers, opts.headers),
  });
  await client.connect(transport);
  return { client, close: () => client.close() };
}

/** Gọi thẳng một hàm route bằng JSON-RPC thô (để kiểm mã trạng thái và tiêu đề). */
export function rpcRequest(
  body: unknown,
  headers: Record<string, string> = {},
  url = "http://route.test/api/x",
): Request {
  return new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

export const LIST_TOOLS_RPC = { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} };

export function toolText(result: { content?: unknown }): string {
  const first = (result.content as Array<{ type: string; text?: string }> | undefined)?.[0];
  return first?.text ?? "";
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- kết quả JSON tuỳ công cụ, test tự khẳng định hình dạng
export function toolJson(result: { content?: unknown }): any {
  return JSON.parse(toolText(result));
}
