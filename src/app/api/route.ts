import { readEnv } from "@/lib/env";
import { corsHeaders } from "@/lib/mcp/cors";
import { SERVER_INDEX } from "@/servers/index";

export const dynamic = "force-dynamic";

/** Chỉ mục các server đang phục vụ (MCP-002). Không chứa bí mật; tên công cụ lấy từ khai báo tĩnh (có test khớp tools/list thật). */
export async function GET(request: Request): Promise<Response> {
  const env = readEnv();
  const origin = request.headers.get("origin");
  return Response.json(SERVER_INDEX(env), { headers: corsHeaders(origin, env.allowedOrigins) });
}

export async function OPTIONS(request: Request): Promise<Response> {
  const { preflightResponse } = await import("@/lib/mcp/cors");
  return preflightResponse(request, readEnv().allowedOrigins);
}
