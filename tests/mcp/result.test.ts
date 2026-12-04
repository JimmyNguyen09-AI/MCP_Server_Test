import { describe, expect, it } from "vitest";
import { byteLength, capList, errorResult, jsonResult } from "@/lib/mcp/result";

describe("jsonResult / errorResult (MCP-007)", () => {
  it("jsonResult: text là JSON gọn và structuredContent là cùng đối tượng", () => {
    const r = jsonResult({ a: 1, b: ["x"] });
    expect(r.isError).toBeUndefined();
    expect(r.content).toEqual([{ type: "text", text: '{"a":1,"b":["x"]}' }]);
    expect(r.structuredContent).toEqual({ a: 1, b: ["x"] });
  });

  it("errorResult: isError và {error:{code,message,…}}", () => {
    const r = errorResult("not_found", "Không có bảng.", { suggestions: ["a", "b"] });
    expect(r.isError).toBe(true);
    const parsed = JSON.parse((r.content[0] as { text: string }).text);
    expect(parsed).toEqual({ error: { code: "not_found", message: "Không có bảng.", suggestions: ["a", "b"] } });
    expect(r.structuredContent).toEqual(parsed);
  });
});

describe("byteLength", () => {
  it("đếm byte UTF-8, không đếm ký tự", () => {
    expect(byteLength("abc")).toBe(3);
    expect(byteLength("đ")).toBe(2);
    expect(byteLength("⟦")).toBe(3);
  });
});

describe("capList (MCP-006)", () => {
  it("1 000 chuỗi 100 byte, trần 10 000 → bị cắt, omitted đúng", () => {
    const items = Array.from({ length: 1000 }, (_, i) => `${i}`.padEnd(100, "x"));
    const r = capList(items, 10_000);
    expect(r.truncated).toBe(true);
    expect(r.total).toBe(1000);
    expect(r.items.length).toBeLessThan(100);
    expect(r.items.length).toBeGreaterThan(80);
    expect(r.omitted).toBe(1000 - r.items.length);
    expect(byteLength(JSON.stringify(r.items))).toBeLessThanOrEqual(10_000);
  });

  it("danh sách rỗng và danh sách vừa trần không bị cắt", () => {
    expect(capList([], 100)).toEqual({ items: [], total: 0, truncated: false, omitted: 0 });
    const r = capList(["a", "b"], 100);
    expect(r).toEqual({ items: ["a", "b"], total: 2, truncated: false, omitted: 0 });
  });

  it("một phần tử to hơn trần → 0 phần tử, truncated", () => {
    const r = capList(["x".repeat(500)], 100);
    expect(r.items).toEqual([]);
    expect(r.truncated).toBe(true);
    expect(r.omitted).toBe(1);
  });
});
