import { createMcpRoute } from "@/lib/mcp/route";
import { createOpenApiServer } from "@/servers/openapi/server";

export const maxDuration = 30;
export const dynamic = "force-dynamic";

const route = createMcpRoute({
  id: "openapi",
  auth: "env-token",
  cors: true,
  createServer: ({ env }) => createOpenApiServer({ env }),
});

export const GET = route.GET;
export const POST = route.POST;
export const DELETE = route.DELETE;
export const OPTIONS = route.OPTIONS;
