import { createMcpRoute } from "@/lib/mcp/route";
import { createSchemaServer } from "@/servers/schema/server";

export const maxDuration = 30;
export const dynamic = "force-dynamic";

const route = createMcpRoute({
  id: "schema",
  auth: "env-token",
  cors: true,
  createServer: ({ env }) => createSchemaServer({ env }),
});

export const GET = route.GET;
export const POST = route.POST;
export const DELETE = route.DELETE;
export const OPTIONS = route.OPTIONS;
