import { describe, expect, it } from "vitest";
import { checkBearer } from "@/lib/mcp/auth";

const req = (authorization?: string) =>
  new Request("http://x.test/api/db", { method: "POST", headers: authorization === undefined ? {} : { authorization } });

describe("checkBearer (MCP-005)", () => {
  it.each([
    ["đúng", "Bearer s3cret-token-xyz", "ok"],
    ["scheme viết thường", "bearer s3cret-token-xyz", "ok"],
    ["thiếu tiêu đề", undefined, "missing"],
    ["sai token", "Bearer sai-token", "invalid"],
    ["sai token cùng độ dài", "Bearer s3cret-token-xy!", "invalid"],
    ["token là tiền tố của token đúng", "Bearer s3cret", "invalid"],
    ["token dài hơn token đúng", "Bearer s3cret-token-xyz-thua", "invalid"],
    ["scheme Basic", "Basic czNjcmV0LXRva2VuLXh5eg==", "invalid"],
    ["chỉ có chữ Bearer", "Bearer", "invalid"],
    ["rỗng", "", "missing"],
  ] as const)("%s → %s", (_name, header, expected) => {
    expect(checkBearer(req(header), "s3cret-token-xyz")).toBe(expected);
  });

  it("không đặt token mong đợi thì không đòi", () => {
    expect(checkBearer(req(), undefined)).toBe("ok");
    expect(checkBearer(req("Bearer bat-ky"), undefined)).toBe("ok");
  });
});
