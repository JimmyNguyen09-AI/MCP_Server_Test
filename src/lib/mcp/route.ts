import { createMcpHandler, type McpServer } from "@modelcontextprotocol/server";
import { readEnv, type Env } from "@/lib/env";
import { checkBearer } from "./auth";
import { corsHeaders, originAllowed, preflightResponse } from "./cors";
import { LIMITS } from "./limits";

export type RouteHandler = (request: Request) => Promise<Response>;

export interface McpRouteDef {
  /** Tên ngắn, chỉ dùng cho log. */
  id: string;
  /** Chạy MỖI yêu cầu (không trạng thái). Đăng ký công cụ ở đây, không dùng chung một thể hiện. */
  createServer(ctx: { env: Env }): McpServer | Promise<McpServer>;
  /** "env-token": MCP_AUTH_TOKEN (không đặt = không đòi). "test-token": TEST_SERVER_TOKEN (không đặt = không ai vào được). */
  auth: "env-token" | "test-token" | "none";
  /** false = cố ý không gửi tiêu đề CORS nào (server thử khong-cors). */
  cors: boolean;
  /** false → 404 JSON (có CORS). */
  enabled?(env: Env): boolean;
  responseMode?: "auto" | "json" | "sse";
  /** Chen vào trước giao thức (server thử hay-loi). Trả Response để thay hẳn phản hồi. */
  intercept?(body: unknown, request: Request): Response | undefined | Promise<Response | undefined>;
}

function withHeaders(res: Response, extra: Headers): Response {
  const headers = new Headers(res.headers);
  for (const [k, v] of extra) headers.set(k, v);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

export function createMcpRoute(def: McpRouteDef): {
  GET: RouteHandler;
  POST: RouteHandler;
  DELETE: RouteHandler;
  OPTIONS: RouteHandler;
} {
  const handler = createMcpHandler(() => def.createServer({ env: readEnv() }), {
    maxRequestBodySize: LIMITS.MAX_BODY_BYTES,
    ...(def.responseMode ? { responseMode: def.responseMode } : {}),
    onerror: () => {
      // Không ghi nội dung lỗi của giao thức (có thể chứa tham số của người dùng).
    },
  });

  const cors = (origin: string | null, env: Env): Headers => (def.cors ? corsHeaders(origin, env.allowedOrigins) : new Headers());

  const json = (status: number, body: unknown, origin: string | null, env: Env, extra: Record<string, string> = {}) =>
    withHeaders(Response.json(body, { status }), (() => {
      const h = cors(origin, env);
      for (const [k, v] of Object.entries(extra)) h.set(k, v);
      return h;
    })());

  const serve: RouteHandler = async (request) => {
    const env = readEnv();
    const origin = request.headers.get("origin");
    try {
      if (def.cors && !originAllowed(origin, env.allowedOrigins)) {
        return Response.json({ error: "origin_not_allowed" }, { status: 403 });
      }
      if (def.enabled && !def.enabled(env)) return json(404, { error: "not_found" }, origin, env);

      if (def.auth !== "none") {
        const expected = def.auth === "env-token" ? env.authToken : (env.testServerToken ?? "\u0000chua-dat");
        const verdict = def.auth === "test-token" && !env.testServerToken ? "invalid" : checkBearer(request, expected);
        if (verdict !== "ok") {
          return json(401, { error: "unauthorized" }, origin, env, { "WWW-Authenticate": 'Bearer realm="jn-mcp"' });
        }
      }

      const length = Number(request.headers.get("content-length") ?? "0");
      if (length > LIMITS.MAX_BODY_BYTES) return json(413, { error: "payload_too_large" }, origin, env);

      if (def.intercept && request.method === "POST") {
        const text = await request.clone().text();
        let body: unknown;
        try {
          body = JSON.parse(text);
        } catch {
          body = undefined;
        }
        if (body !== undefined && text.length <= LIMITS.MAX_BODY_BYTES) {
          const replaced = await def.intercept(body, request);
          if (replaced) return withHeaders(replaced, cors(origin, env));
        }
      }

      return withHeaders(await handler.fetch(request), cors(origin, env));
    } catch (err) {
      console.error(`[mcp:${def.id}] lỗi nội bộ:`, err instanceof Error ? err.name : "unknown");
      return json(500, { error: "server_error", message: "Lỗi nội bộ của máy chủ hoặc cấu hình sai." }, origin, env);
    }
  };

  const options: RouteHandler = async (request) => {
    const env = readEnv();
    if (!def.cors) return new Response(null, { status: 405, headers: { Allow: "POST" } });
    if (def.enabled && !def.enabled(env)) return json(404, { error: "not_found" }, request.headers.get("origin"), env);
    return preflightResponse(request, env.allowedOrigins);
  };

  return { GET: serve, POST: serve, DELETE: serve, OPTIONS: options };
}
