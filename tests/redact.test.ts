import { describe, expect, it } from "vitest";
import { connectionSecrets, maskHost, redact } from "@/lib/redact";

const URL_FAKE = "postgresql://app_user_x:HUNTER2pass@ep-cool-123-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require&channel_binding=require";

describe("redact (MCP-008)", () => {
  it("gỡ chuỗi kết nối đầy đủ, mật khẩu, tên người dùng, host; nhiều lần xuất hiện", () => {
    const text = `lỗi: ${URL_FAKE} và lại ${URL_FAKE}; user app_user_x pass HUNTER2pass host ep-cool-123-pooler.us-east-2.aws.neon.tech`;
    const out = redact(text, connectionSecrets(URL_FAKE));
    for (const s of ["HUNTER2pass", "app_user_x", "ep-cool-123-pooler", "postgresql://"]) expect(out).not.toContain(s);
    expect(out).toContain("***");
  });

  it("gỡ cả dạng mã hoá URL của mật khẩu có ký tự đặc biệt", () => {
    const url = "postgresql://u12345:p%40ss%2Fw0rd!@host.example/db";
    const out = redact("bị lỗi p%40ss%2Fw0rd! và p@ss/w0rd!", connectionSecrets(url));
    expect(out).not.toContain("p%40ss%2Fw0rd!");
    expect(out).not.toContain("p@ss/w0rd!");
  });

  it("bí mật rỗng / undefined / quá ngắn (< 6 ký tự) bị bỏ qua để khỏi phá chữ thường", () => {
    expect(redact("abc def", ["", undefined, "abc"])).toBe("abc def");
  });

  it("connectionSecrets không ném lỗi với chuỗi không phải URL và trả mảng rỗng", () => {
    expect(connectionSecrets("không phải url")).toEqual(["không phải url"]);
    expect(connectionSecrets(undefined)).toEqual([]);
  });
});

describe("maskHost", () => {
  it("không chứa user, mật khẩu, host đầy đủ", () => {
    const masked = maskHost(URL_FAKE);
    expect(masked).not.toContain("HUNTER2pass");
    expect(masked).not.toContain("app_user_x");
    expect(masked).not.toContain("cool-123");
    expect(masked.endsWith("neon.tech")).toBe(true);
  });
  it("không rõ → '(không rõ)'", () => {
    expect(maskHost(undefined)).toBe("(không rõ)");
    expect(maskHost("rác")).toBe("(không rõ)");
  });
});
