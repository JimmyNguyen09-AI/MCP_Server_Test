import { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMcpRoute } from "@/lib/mcp/route";
import { LIST_TOOLS_RPC, connectRoute, rpcRequest, toolText } from "../helpers/route-client";

function echoServer(): McpServer {
  const s = new McpServer({ name: "echo", version: "0.0.1" });
  s.registerTool(
    "echo",
    { description: "Trả lại chữ", inputSchema: z.object({ text: z.string() }), annotations: { readOnlyHint: true } },
    async ({ text }) => ({ content: [{ type: "text", text }] }),
  );
  return s;
}

const ORIGIN = "https://app.test";

function stubEnv(extra: Record<string, string> = {}) {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("ALLOWED_ORIGINS", ORIGIN);
  for (const [k, v] of Object.entries(extra)) vi.stubEnv(k, v);
}
afterEach(() => vi.unstubAllEnvs());

describe("createMcpRoute: giao thức không trạng thái (MCP-003)", () => {
  it("client SDK initialize + tools/list + tools/call qua POST", async () => {
    stubEnv();
    const route = createMcpRoute({ id: "t", auth: "none", cors: true, createServer: () => echoServer() });
    const { client, close } = await connectRoute(route, { headers: { origin: ORIGIN } });
    expect((await client.listTools()).tools.map((t) => t.name)).toEqual(["echo"]);
    const res = await client.callTool({ name: "echo", arguments: { text: "xin chào" } });
    expect(toolText(res)).toBe("xin chào");
    await close();
  });

  it("GET và DELETE trả 405 (không có luồng đứng riêng)", async () => {
    stubEnv();
    const route = createMcpRoute({ id: "t", auth: "none", cors: true, createServer: () => echoServer() });
    for (const method of ["GET", "DELETE"] as const) {
      const res = await route[method](new Request("http://route.test/api/x", { method, headers: { origin: ORIGIN } }));
      expect(res.status).toBe(405);
      expect(res.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    }
  });

  it("mỗi yêu cầu dựng một McpServer mới", async () => {
    stubEnv();
    const factory = vi.fn(() => echoServer());
    const route = createMcpRoute({ id: "t", auth: "none", cors: true, createServer: factory });
    await route.POST(rpcRequest(LIST_TOOLS_RPC));
    await route.POST(rpcRequest(LIST_TOOLS_RPC));
    expect(factory.mock.calls.length).toBeGreaterThanOrEqual(2);
  });
});

describe("createMcpRoute: xác thực Bearer (MCP-005)", () => {
  it("thiếu / sai token → 401 CÓ CORS và WWW-Authenticate; đúng token → qua", async () => {
    stubEnv({ MCP_AUTH_TOKEN: "tok-test-123456" });
    const route = createMcpRoute({ id: "t", auth: "env-token", cors: true, createServer: () => echoServer() });

    for (const headers of [{ origin: ORIGIN }, { origin: ORIGIN, authorization: "Bearer sai" }] as Record<string, string>[]) {
      const res = await route.POST(rpcRequest(LIST_TOOLS_RPC, headers));
      expect(res.status).toBe(401);
      expect(res.headers.get("www-authenticate")).toBe('Bearer realm="jn-mcp"');
      expect(res.headers.get("access-control-allow-origin")).toBe(ORIGIN);
      expect(await res.json()).toEqual({ error: "unauthorized" });
    }

    const { client, close } = await connectRoute(route, { headers: { origin: ORIGIN, authorization: "Bearer tok-test-123456" } });
    expect((await client.listTools()).tools).toHaveLength(1);
    await close();
  });

  it("preflight không cần token kể cả khi route đòi token", async () => {
    stubEnv({ MCP_AUTH_TOKEN: "tok-test-123456" });
    const route = createMcpRoute({ id: "t", auth: "env-token", cors: true, createServer: () => echoServer() });
    const res = await route.OPTIONS(
      new Request("http://route.test/api/x", {
        method: "OPTIONS",
        headers: { origin: ORIGIN, "access-control-request-method": "POST", "access-control-request-headers": "authorization, content-type" },
      }),
    );
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe(ORIGIN);
  });

  it("auth 'test-token': không đặt TEST_SERVER_TOKEN thì không ai vào được; đặt thì đúng token vào được", async () => {
    stubEnv();
    const route = createMcpRoute({ id: "t", auth: "test-token", cors: true, createServer: () => echoServer() });
    expect((await route.POST(rpcRequest(LIST_TOOLS_RPC, { authorization: "Bearer bat-ky" }))).status).toBe(401);
    vi.stubEnv("TEST_SERVER_TOKEN", "test-only-token-1");
    expect((await route.POST(rpcRequest(LIST_TOOLS_RPC, { authorization: "Bearer test-only-token-1" }))).status).toBe(200);
    expect((await route.POST(rpcRequest(LIST_TOOLS_RPC, { authorization: "Bearer khac" }))).status).toBe(401);
  });
});

describe("createMcpRoute: origin, giới hạn cỡ, lỗi (MCP-004, 006)", () => {
  it("Origin lạ → 403 không CORS", async () => {
    stubEnv();
    const route = createMcpRoute({ id: "t", auth: "none", cors: true, createServer: () => echoServer() });
    const res = await route.POST(rpcRequest(LIST_TOOLS_RPC, { origin: "https://evil.test" }));
    expect(res.status).toBe(403);
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
    expect(await res.json()).toEqual({ error: "origin_not_allowed" });
  });

  it("production không đặt ALLOWED_ORIGINS thì trình duyệt nào cũng bị chặn, gọi không Origin vẫn qua", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ALLOWED_ORIGINS", "");
    const route = createMcpRoute({ id: "t", auth: "none", cors: true, createServer: () => echoServer() });
    expect((await route.POST(rpcRequest(LIST_TOOLS_RPC, { origin: ORIGIN }))).status).toBe(403);
    expect((await route.POST(rpcRequest(LIST_TOOLS_RPC))).status).toBe(200);
  });

  it("thân > 1 MiB → 413 CÓ CORS", async () => {
    stubEnv();
    const route = createMcpRoute({ id: "t", auth: "none", cors: true, createServer: () => echoServer() });
    const big = JSON.stringify({ ...LIST_TOOLS_RPC, params: { pad: "x".repeat(1_048_576 + 10) } });
    const res = await route.POST(rpcRequest(big, { origin: ORIGIN }));
    expect(res.status).toBe(413);
    expect(res.headers.get("access-control-allow-origin")).toBe(ORIGIN);
  });

  it("thân không phải JSON → lỗi 4xx của giao thức, có CORS", async () => {
    stubEnv();
    const route = createMcpRoute({ id: "t", auth: "none", cors: true, createServer: () => echoServer() });
    const res = await route.POST(rpcRequest("{không phải json", { origin: ORIGIN }));
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
    expect(res.headers.get("access-control-allow-origin")).toBe(ORIGIN);
  });

  it("lỗi ném trong createServer → 500 JSON chung, không lộ stack / đường dẫn / thông điệp gốc", async () => {
    stubEnv();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const route = createMcpRoute({
      id: "t",
      auth: "none",
      cors: true,
      createServer: () => {
        throw new Error("lỗi nội bộ tại /home/bi-mat/duong-dan SECRET123");
      },
    });
    const res = await route.POST(rpcRequest(LIST_TOOLS_RPC, { origin: ORIGIN }));
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(text).not.toContain("SECRET123");
    expect(text).not.toContain("/home/");
    expect(text).not.toContain("at ");
    expect(res.headers.get("access-control-allow-origin")).toBe(ORIGIN);
  });
});

describe("createMcpRoute: cors=false (khong-cors) và cổng bật/tắt", () => {
  it("không có tiêu đề access-control-* ở 200, 401, 405, OPTIONS (kể cả khi có Origin)", async () => {
    stubEnv({ TEST_SERVER_TOKEN: "test-only-token-1" });
    const route = createMcpRoute({ id: "t", auth: "test-token", cors: false, createServer: () => echoServer() });
    const responses = [
      await route.POST(rpcRequest(LIST_TOOLS_RPC, { origin: ORIGIN, authorization: "Bearer test-only-token-1" })),
      await route.POST(rpcRequest(LIST_TOOLS_RPC, { origin: ORIGIN })),
      await route.GET(new Request("http://route.test/api/x", { method: "GET", headers: { origin: ORIGIN, authorization: "Bearer test-only-token-1" } })),
      await route.OPTIONS(new Request("http://route.test/api/x", { method: "OPTIONS", headers: { origin: ORIGIN, "access-control-request-method": "POST" } })),
    ];
    expect(responses.map((r) => r.status)).toEqual([200, 401, 405, 405]);
    for (const r of responses) {
      expect([...r.headers.keys()].filter((k) => k.startsWith("access-control-"))).toEqual([]);
    }
  });

  it("enabled() trả false → 404 JSON CÓ CORS, không chạm vào createServer", async () => {
    stubEnv();
    const factory = vi.fn(() => echoServer());
    const route = createMcpRoute({ id: "t", auth: "none", cors: true, enabled: () => false, createServer: factory });
    const res = await route.POST(rpcRequest(LIST_TOOLS_RPC, { origin: ORIGIN }));
    expect(res.status).toBe(404);
    expect(res.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(await res.json()).toEqual({ error: "not_found" });
    expect(factory).not.toHaveBeenCalled();
  });
});
