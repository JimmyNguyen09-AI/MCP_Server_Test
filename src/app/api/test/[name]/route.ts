import { handleTestRequest } from "@/servers/test/registry";

// Server thử (MCP-040): chỉ phục vụ khi ENABLE_TEST_SERVERS=true. Vercel Hobby: tối đa 300 s; slow_call tối đa 55 s.
export const maxDuration = 60;
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ name: string }> };

export async function GET(request: Request, ctx: Ctx) {
  return handleTestRequest((await ctx.params).name, "GET", request);
}
export async function POST(request: Request, ctx: Ctx) {
  return handleTestRequest((await ctx.params).name, "POST", request);
}
export async function DELETE(request: Request, ctx: Ctx) {
  return handleTestRequest((await ctx.params).name, "DELETE", request);
}
export async function OPTIONS(request: Request, ctx: Ctx) {
  return handleTestRequest((await ctx.params).name, "OPTIONS", request);
}
