import { describe, expect, it } from "vitest";
import { corsHeaders, originAllowed, preflightResponse } from "@/lib/mcp/cors";

describe("originAllowed (MCP-004)", () => {
  it.each([
    ["không có Origin (gọi giữa máy chủ)", null, ["https://a.test"], true],
    ["khớp tuyệt đối", "https://a.test", ["https://a.test"], true],
    ["khác cổng so với mục tuyệt đối", "https://a.test:8443", ["https://a.test"], false],
    ["dấu sao cho mọi nơi", "https://bat-ky.test", ["*"], true],
    ["cổng thay thế khớp", "http://localhost:3000", ["http://localhost:*"], true],
    ["cổng thay thế khớp khi không có cổng", "http://localhost", ["http://localhost:*"], true],
    ["cổng thay thế không khớp tên miền giả", "http://localhost.evil.test", ["http://localhost:*"], false],
    ["cổng thay thế không khớp tên miền giả có cổng", "http://localhost.evil.test:80", ["http://localhost:*"], false],
    ["cổng thay thế phải là chữ số", "http://localhost:abc", ["http://localhost:*"], false],
    ["danh sách rỗng chặn trình duyệt", "https://a.test", [], false],
    ["khác giao thức", "http://a.test", ["https://a.test"], false],
    ["Origin chuỗi 'null' bị chặn", "null", ["https://a.test"], false],
  ] as const)("%s", (_name, origin, allowed, expected) => {
    expect(originAllowed(origin, [...allowed])).toBe(expected);
  });
});

describe("corsHeaders", () => {
  it("phản chiếu Origin được phép kèm Vary và Expose-Headers, không bao giờ Allow-Credentials", () => {
    const h = corsHeaders("https://a.test", ["https://a.test"]);
    expect(h.get("access-control-allow-origin")).toBe("https://a.test");
    expect(h.get("vary")).toBe("Origin");
    expect(h.get("access-control-expose-headers")).toBe("Mcp-Session-Id, Mcp-Protocol-Version, WWW-Authenticate");
    expect(h.get("access-control-allow-credentials")).toBeNull();
  });
  it("'*' chỉ khi cấu hình là *", () => {
    expect(corsHeaders("https://x.test", ["*"]).get("access-control-allow-origin")).toBe("*");
  });
  it("Origin lạ hoặc không có Origin thì không có tiêu đề CORS", () => {
    expect([...corsHeaders("https://x.test", ["https://a.test"]).keys()]).toEqual([]);
    expect([...corsHeaders(null, ["https://a.test"]).keys()]).toEqual([]);
  });
});

function preflight(origin: string | null, extra: Record<string, string> = {}) {
  const headers: Record<string, string> = { "access-control-request-method": "POST", ...extra };
  if (origin) headers.origin = origin;
  return new Request("http://x.test/api/db", { method: "OPTIONS", headers });
}

describe("preflightResponse", () => {
  it("origin được phép → 204 đủ tiêu đề, không cần token", async () => {
    const res = preflightResponse(preflight("https://a.test"), ["https://a.test"]);
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe("https://a.test");
    expect(res.headers.get("access-control-allow-methods")).toBe("POST, GET, DELETE, OPTIONS");
    expect(res.headers.get("access-control-allow-headers")).toBe(
      "Content-Type, Accept, Authorization, Mcp-Session-Id, Mcp-Protocol-Version, Mcp-Method, Mcp-Name, Last-Event-ID",
    );
    expect(res.headers.get("access-control-max-age")).toBe("600");
  });

  it("phản chiếu tiêu đề mcp-* được xin, không phản chiếu tiêu đề khác", () => {
    const res = preflightResponse(
      preflight("https://a.test", { "access-control-request-headers": "content-type, x-evil, mcp-new-thing, Mcp-Param-Foo" }),
      ["https://a.test"],
    );
    const allow = res.headers.get("access-control-allow-headers")!;
    expect(allow).toContain("mcp-new-thing");
    expect(allow).toContain("mcp-param-foo");
    expect(allow).not.toContain("x-evil");
  });

  it("chỉ trả Allow-Private-Network khi preflight xin", () => {
    const yes = preflightResponse(preflight("https://a.test", { "access-control-request-private-network": "true" }), ["https://a.test"]);
    expect(yes.headers.get("access-control-allow-private-network")).toBe("true");
    const no = preflightResponse(preflight("https://a.test"), ["https://a.test"]);
    expect(no.headers.get("access-control-allow-private-network")).toBeNull();
  });

  it("origin lạ → 403 không có Access-Control-Allow-Origin", async () => {
    const res = preflightResponse(preflight("https://evil.test"), ["https://a.test"]);
    expect(res.status).toBe(403);
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
    expect(await res.json()).toEqual({ error: "origin_not_allowed" });
  });

  it("không có Origin (không phải trình duyệt) → 204 không CORS", () => {
    const res = preflightResponse(preflight(null), ["https://a.test"]);
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  });
});
