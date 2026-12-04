import { afterEach, describe, expect, it, vi } from "vitest";
import { TEST_SERVERS, handleTestRequest } from "@/servers/test/registry";
import { LIST_TOOLS_RPC, connectRoute, rpcRequest, type RouteHandlers } from "../helpers/route-client";

afterEach(() => vi.unstubAllEnvs());

const ORIGIN = "https://app.test";
const NAMES = ["ghi-demo", "doc-doc", "hay-loi", "nhieu-kieu-schema", "can-token", "khong-cors", "trung-ten"];

function enable(extra: Record<string, string> = {}) {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("ALLOWED_ORIGINS", ORIGIN);
  vi.stubEnv("ENABLE_TEST_SERVERS", "true");
  vi.stubEnv("TEST_SERVER_TOKEN", "test-only-token-1");
  for (const [k, v] of Object.entries(extra)) vi.stubEnv(k, v);
}

describe("bộ server thử: cổng ENABLE_TEST_SERVERS (MCP-040)", () => {
  it("đăng ký đúng 7 server", () => {
    expect(Object.keys(TEST_SERVERS).sort()).toEqual([...NAMES].sort());
  });

  it("cổng tắt (mặc định): mọi server thử đều 404 JSON, có CORS (trừ khong-cors), kể cả OPTIONS", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ALLOWED_ORIGINS", ORIGIN);
    vi.stubEnv("ENABLE_TEST_SERVERS", "");
    for (const name of [...NAMES, "khong-ton-tai"]) {
      const res = await handleTestRequest(name, "POST", rpcRequest(LIST_TOOLS_RPC, { origin: ORIGIN, authorization: "Bearer test-only-token-1" }));
      expect(res.status, name).toBe(404);
      expect(await res.json()).toEqual({ error: "not_found" });
      // khong-cors KHÔNG bao giờ gửi tiêu đề CORS, kể cả khi cổng tắt; các server còn lại có để trình duyệt đọc được mã 404.
      expect(res.headers.get("access-control-allow-origin"), name).toBe(name === "khong-cors" ? null : ORIGIN);
      const pre = await handleTestRequest(name, "OPTIONS", new Request("http://x.test/api/test/x", { method: "OPTIONS", headers: { origin: ORIGIN, "access-control-request-method": "POST" } }));
      expect(pre.status, `${name} OPTIONS`).toBe(404);
    }
  });

  it("cổng bật nhưng tên lạ → 404", async () => {
    enable();
    const res = await handleTestRequest("../etc/passwd", "POST", rpcRequest(LIST_TOOLS_RPC, { origin: ORIGIN }));
    expect(res.status).toBe(404);
    expect((await handleTestRequest("constructor", "POST", rpcRequest(LIST_TOOLS_RPC))).status).toBe(404);
    expect((await handleTestRequest("__proto__", "POST", rpcRequest(LIST_TOOLS_RPC))).status).toBe(404);
  });

  it("cổng bật: TOOL_NAMES khai báo khớp tools/list thật của từng server", async () => {
    enable();
    for (const name of NAMES) {
      const handlers: RouteHandlers = { POST: (r) => handleTestRequest(name, "POST", r), GET: (r) => handleTestRequest(name, "GET", r), DELETE: (r) => handleTestRequest(name, "DELETE", r) };
      const { client, close } = await connectRoute(handlers, { headers: { authorization: "Bearer test-only-token-1" } });
      expect((await client.listTools()).tools.map((t) => t.name).sort(), name).toEqual([...TEST_SERVERS[name].toolNames].sort());
      await close();
    }
  });
});
