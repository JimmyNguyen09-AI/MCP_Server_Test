import type { McpServer } from "@modelcontextprotocol/server";
import { readEnv } from "@/lib/env";
import { corsHeaders } from "@/lib/mcp/cors";
import { createMcpRoute, type McpRouteDef, type RouteHandler } from "@/lib/mcp/route";
import * as canToken from "./can-token";
import * as docDoc from "./doc-doc";
import * as ghiDemo from "./ghi-demo";
import * as hayLoi from "./hay-loi";
import * as khongCors from "./khong-cors";
import * as nhieuKieu from "./nhieu-kieu-schema";
import * as trungTen from "./trung-ten";

export interface TestServerDef {
  def: McpRouteDef;
  toolNames: readonly string[];
}

const def = (id: string, create: () => McpServer, over: Partial<McpRouteDef> = {}): McpRouteDef => ({
  id: `test:${id}`,
  auth: "none",
  cors: true,
  enabled: (env) => env.enableTestServers,
  createServer: () => create(),
  ...over,
});

/** Bảng đăng ký các server thử (MCP-040). Tên là khoá cố định: tên lạ không bao giờ vào được route. */
export const TEST_SERVERS: Record<string, TestServerDef> = Object.assign(Object.create(null), {
  "ghi-demo": { def: def("ghi-demo", ghiDemo.createGhiDemoServer), toolNames: ghiDemo.TOOL_NAMES },
  "doc-doc": { def: def("doc-doc", docDoc.createDocDocServer), toolNames: docDoc.TOOL_NAMES },
  "hay-loi": { def: def("hay-loi", hayLoi.createHayLoiServer, { intercept: (body) => hayLoi.hayLoiIntercept(body) }), toolNames: hayLoi.TOOL_NAMES },
  "nhieu-kieu-schema": { def: def("nhieu-kieu-schema", nhieuKieu.createNhieuKieuSchemaServer), toolNames: nhieuKieu.TOOL_NAMES },
  "can-token": { def: def("can-token", canToken.createCanTokenServer, { auth: "test-token" }), toolNames: canToken.TOOL_NAMES },
  "khong-cors": { def: def("khong-cors", khongCors.createKhongCorsServer, { cors: false }), toolNames: khongCors.TOOL_NAMES },
  "trung-ten": { def: def("trung-ten", trungTen.createTrungTenServer), toolNames: trungTen.TOOL_NAMES },
}) as Record<string, TestServerDef>;

type Method = "GET" | "POST" | "DELETE" | "OPTIONS";
const routes = new Map<string, ReturnType<typeof createMcpRoute>>();

/** Điểm vào duy nhất của route /api/test/[name]: cổng ENABLE_TEST_SERVERS, tên lạ → 404 JSON (có CORS để trình duyệt đọc được). */
export async function handleTestRequest(name: string, method: Method, request: Request): Promise<Response> {
  const env = readEnv();
  const entry = Object.prototype.hasOwnProperty.call(TEST_SERVERS, name) ? TEST_SERVERS[name] : undefined;
  if (!env.enableTestServers || !entry) {
    if (method === "OPTIONS") return new Response(null, { status: 404 });
    const headers = entry && !entry.def.cors ? new Headers() : corsHeaders(request.headers.get("origin"), env.allowedOrigins);
    return Response.json({ error: "not_found" }, { status: 404, headers });
  }
  let route = routes.get(name);
  if (!route) {
    route = createMcpRoute(entry.def);
    routes.set(name, route);
  }
  const handler: RouteHandler = route[method];
  return handler(request);
}

