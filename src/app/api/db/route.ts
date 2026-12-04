import { createMcpRoute } from "@/lib/mcp/route";
import { createDbServer } from "@/servers/db/server";
import { createNeonClient } from "@/servers/db/client";

// Vercel Hobby: tối đa 300 s; ta đặt 30 s (mỗi truy vấn đã có hết giờ 5 s).
export const maxDuration = 30;
export const dynamic = "force-dynamic";

const route = createMcpRoute({
  id: "db",
  auth: "env-token",
  cors: true,
  createServer: ({ env }) => createDbServer({ db: createNeonClient(env), env }),
});

export const GET = route.GET;
export const POST = route.POST;
export const DELETE = route.DELETE;
export const OPTIONS = route.OPTIONS;
