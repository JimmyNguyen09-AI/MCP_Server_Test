import { describe, expect, it } from "vitest";
import { LIMITS } from "@/lib/mcp/limits";
import { SpecError, loadSpec } from "@/servers/openapi/loader";
import { resolveRefs, type DerefOptions } from "@/servers/openapi/deref";
import { buildEndpointIndex, findEndpoint } from "@/servers/openapi/index-endpoints";

const MINI_YAML = `
openapi: 3.1.0
info: { title: Mẫu, version: "1" }
paths:
  /san-pham:
    get: { operationId: listSanPham, summary: Danh sách, responses: { "200": { description: ok } } }
  /san-pham/{id}:
    parameters: [ { name: id, in: path, required: true, schema: { type: string } } ]
    get: { responses: { "200": { description: ok } } }
    delete: { operationId: xoaSanPham, responses: { "204": { description: xong } } }
`;
const MINI_JSON = JSON.stringify({
  openapi: "3.0.3",
  info: { title: "Mẫu", version: "1" },
  paths: { "/san-pham": { get: { operationId: "listSanPham", responses: { "200": { description: "ok" } } } } },
});

describe("loadSpec (MCP-030)", () => {
  it("đọc được cả YAML và JSON", () => {
    expect(Object.keys(loadSpec(MINI_YAML).paths)).toEqual(["/san-pham", "/san-pham/{id}"]);
    expect(Object.keys(loadSpec(MINI_JSON).paths)).toEqual(["/san-pham"]);
    expect(loadSpec("  \n" + MINI_JSON).openapi).toBe("3.0.3");
  });

  it.each([
    ["Swagger 2.0", "swagger: '2.0'\ninfo: {title: x, version: '1'}\npaths: {}", "unsupported_version"],
    ["openapi 4.x", "openapi: 4.0.0\ninfo: {title: x, version: '1'}\npaths: {}", "unsupported_version"],
    ["không có trường openapi", "info: {title: x, version: '1'}\npaths: {}", "invalid_document"],
    ["thiếu paths", "openapi: 3.1.0\ninfo: {title: x, version: '1'}", "invalid_document"],
    ["paths không phải đối tượng", "openapi: 3.1.0\ninfo: {title: x, version: '1'}\npaths: [1]", "invalid_document"],
    ["rỗng", "", "invalid_document"],
    ["chỉ khoảng trắng", "   \n  ", "invalid_document"],
    ["rác", "\u0000\u0001 ::: {{{", "invalid_document"],
    ["JSON cụt", '{"openapi": "3.1.0", "paths": {', "invalid_document"],
    ["mảng ở gốc", "- a\n- b", "invalid_document"],
    ["chuỗi ở gốc", "chỉ là một câu", "invalid_document"],
  ])("%s → %s", (_name, text, code) => {
    expect(() => loadSpec(text)).toThrowError(expect.objectContaining({ code }));
  });

  it("YAML bom alias (billion laughs) bị từ chối, không treo", () => {
    const lines = ["a: &a [x,x,x,x,x,x,x,x,x]"];
    for (let i = 0; i < 9; i++) lines.push(`${String.fromCharCode(98 + i)}: &${String.fromCharCode(98 + i)} [${Array(9).fill(`*${String.fromCharCode(97 + i)}`).join(",")}]`);
    const started = Date.now();
    expect(() => loadSpec(`openapi: 3.1.0\npaths: {}\n${lines.join("\n")}`)).toThrowError(expect.objectContaining({ code: "invalid_document" }));
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("lồng 100 000 cấp: đọc được, và bước giải $ref cắt gọn thay vì tràn ngăn xếp", () => {
    const deep = '{"openapi":"3.1.0","paths":{},"x":' + "[".repeat(100_000) + "]".repeat(100_000) + "}";
    const spec = loadSpec(deep);
    const r = resolveRefs(spec.x, spec, { maxDepth: 6, maxProperties: 60, maxText: 500 });
    expect(r.truncated).toBe(true);
    expect(JSON.stringify(r.value).length).toBeLessThan(10_000);
    const yamlDeep = "openapi: 3.1.0\npaths: {}\nx: " + "[".repeat(50_000) + "]".repeat(50_000);
    expect(() => loadSpec(yamlDeep)).toThrowError(SpecError); // YAML: bộ đọc từ chối (không sập tiến trình)
  });

  it("quá 5 MiB → too_large; đúng ngưỡng thì được", () => {
    expect(() => loadSpec("x".repeat(LIMITS.MAX_SPEC_BYTES + 1))).toThrowError(expect.objectContaining({ code: "too_large" }));
    const head = '{"openapi":"3.1.0","paths":{},"x":"';
    const ok = head + "a".repeat(LIMITS.MAX_SPEC_BYTES - head.length - 2) + '"}';
    expect(Buffer.byteLength(ok)).toBe(LIMITS.MAX_SPEC_BYTES);
    expect(loadSpec(ok).openapi).toBe("3.1.0");
  });

  it("thông điệp lỗi không chứa nội dung tài liệu hay đường dẫn", () => {
    try {
      loadSpec("openapi: 3.1.0\nbí_mật: PASSWORD123\n  lỗi: [");
    } catch (e) {
      expect((e as Error).message).not.toContain("PASSWORD123");
      expect((e as Error).message).not.toMatch(/\/home|\/tmp/);
    }
  });
});

describe("buildEndpointIndex / findEndpoint (MCP-031, 032)", () => {
  const idx = buildEndpointIndex(loadSpec(MINI_YAML));

  it("id = operationId nếu có, ngược lại 'METHOD path'; tham số mức path được kế thừa", () => {
    expect(idx.endpoints.map((e) => e.id)).toEqual(["listSanPham", "GET /san-pham/{id}", "xoaSanPham"]);
    expect(idx.endpoints[1].pathItem.parameters).toHaveLength(1);
  });

  it("tìm bằng operationId, 'METHOD path' (không phân biệt hoa thường, khoảng trắng thừa) và cả khi có operationId", () => {
    expect(findEndpoint(idx.endpoints, "listSanPham")?.id).toBe("listSanPham");
    expect(findEndpoint(idx.endpoints, "LISTSANPHAM")?.id).toBe("listSanPham");
    expect(findEndpoint(idx.endpoints, "get /san-pham/{id}")?.id).toBe("GET /san-pham/{id}");
    expect(findEndpoint(idx.endpoints, "  GET   /san-pham ")?.id).toBe("listSanPham");
    expect(findEndpoint(idx.endpoints, "delete /san-pham/{id}")?.id).toBe("xoaSanPham");
    expect(findEndpoint(idx.endpoints, "PATCH /san-pham")).toBeUndefined();
    expect(findEndpoint(idx.endpoints, "'; DROP --")).toBeUndefined();
  });

  it("operationId trùng: phần sau dùng 'METHOD path' kèm cảnh báo", () => {
    const spec = loadSpec(`openapi: 3.1.0
paths:
  /a: { get: { operationId: dup, responses: {} } }
  /b: { get: { operationId: dup, responses: {} } }`);
    const r = buildEndpointIndex(spec);
    expect(r.endpoints.map((e) => e.id)).toEqual(["dup", "GET /b"]);
    expect(r.warnings.join(" ")).toMatch(/trùng/i);
  });

  it("chỉ nhận 8 phương thức HTTP; bỏ parameters, summary, x-… ở mức path", () => {
    const spec = loadSpec(`openapi: 3.1.0
paths:
  /a:
    summary: bỏ
    x-nội-bộ: bỏ
    parameters: []
    get: { responses: {} }
    put: { responses: {} }
    post: { responses: {} }
    delete: { responses: {} }
    options: { responses: {} }
    head: { responses: {} }
    patch: { responses: {} }
    trace: { responses: {} }
    connect: { responses: {} }
  x-ext: { get: { responses: {} } }
  không-bắt-đầu-bằng-gạch: { get: { responses: {} } }`);
    expect(buildEndpointIndex(spec).endpoints.map((e) => e.id)).toHaveLength(8);
  });

  it("2 001 endpoint → too_many_endpoints; 2 000 được", () => {
    const mk = (n: number) => ({ openapi: "3.1.0", paths: Object.fromEntries(Array.from({ length: n }, (_, i) => [`/p${i}`, { get: { responses: {} } }])) });
    expect(buildEndpointIndex(mk(LIMITS.MAX_ENDPOINTS)).endpoints).toHaveLength(LIMITS.MAX_ENDPOINTS);
    expect(() => buildEndpointIndex(mk(LIMITS.MAX_ENDPOINTS + 1))).toThrowError(expect.objectContaining({ code: "too_many_endpoints" }));
  });
});

describe("resolveRefs (MCP-034)", () => {
  const opts: DerefOptions = { maxDepth: 6, maxProperties: 60, maxText: 500 };
  const spec = {
    paths: {},
    components: {
      schemas: {
        Khach: { type: "object", properties: { ten: { type: "string" }, don: { type: "array", items: { $ref: "#/components/schemas/Don" } } } },
        Don: { type: "object", properties: { khach: { $ref: "#/components/schemas/Khach" }, ma: { type: "string" } } },
        "A/B": { type: "string" },
        Chuoi1: { $ref: "#/components/schemas/Chuoi2" },
        Chuoi2: { $ref: "#/components/schemas/Chuoi3" },
        Chuoi3: { $ref: "#/components/schemas/Chuoi4" },
        Chuoi4: { type: "integer" },
      },
    },
  };

  it("giải $ref nội bộ, kể cả khoá có dấu / (~1) và chuỗi $ref nối tiếp", () => {
    expect(resolveRefs({ $ref: "#/components/schemas/A~1B" }, spec, opts).value).toEqual({ type: "string" });
    expect(resolveRefs({ $ref: "#/components/schemas/Chuoi1" }, spec, opts)).toEqual({ value: { type: "integer" }, truncated: false });
  });

  it("vòng (Khach → Don → Khach) dừng với circular:true, không lặp vô hạn", () => {
    const r = resolveRefs({ $ref: "#/components/schemas/Khach" }, spec, opts);
    const v = r.value as { properties: { don: { items: { properties: { khach: unknown } } } } };
    expect(v.properties.don.items.properties.khach).toEqual({ $ref: "#/components/schemas/Khach", circular: true });
    expect(r.truncated).toBe(false);
  });

  it("vượt maxDepth: giữ $ref + truncated", () => {
    const r = resolveRefs({ $ref: "#/components/schemas/Chuoi1" }, spec, { ...opts, maxDepth: 2 });
    expect(r.truncated).toBe(true);
    expect(JSON.stringify(r.value)).toContain('"truncated":true');
    const zero = resolveRefs({ $ref: "#/components/schemas/Khach" }, spec, { ...opts, maxDepth: 0 });
    expect(zero.value).toEqual({ $ref: "#/components/schemas/Khach", truncated: true });
  });

  it("$ref ngoài tài liệu không được giải (không truy cập mạng / tệp); $ref hỏng được đánh dấu", () => {
    for (const ref of ["http://evil.test/x.yaml#/a", "./x.yaml#/a", "file:///etc/passwd", "https://evil.test/#/a"]) {
      expect(resolveRefs({ $ref: ref }, spec, opts).value).toEqual({ $ref: ref, unresolved: "external" });
    }
    expect(resolveRefs({ $ref: "#/components/schemas/KhongCo" }, spec, opts).value).toEqual({ $ref: "#/components/schemas/KhongCo", unresolved: "missing" });
    expect(resolveRefs({ $ref: "#/components/schemas/Khach/properties/__proto__" }, spec, opts).value).toMatchObject({ unresolved: "missing" });
    expect(resolveRefs({ $ref: "#/constructor/prototype" }, spec, opts).value).toMatchObject({ unresolved: "missing" });
  });

  it("hơn maxProperties thuộc tính: cắt, ghi omittedProperties, truncated", () => {
    const big = { type: "object", properties: Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`p${i}`, { type: "string" }])) };
    const r = resolveRefs(big, spec, opts);
    const v = r.value as { properties: Record<string, unknown>; omittedProperties: number };
    expect(Object.keys(v.properties)).toHaveLength(60);
    expect(v.omittedProperties).toBe(40);
    expect(r.truncated).toBe(true);
  });

  it("chuỗi dài hơn maxText bị cắt kèm …", () => {
    const r = resolveRefs({ description: "x".repeat(2000) }, spec, opts).value as { description: string };
    expect(r.description.length).toBe(501);
    expect(r.description.endsWith("…")).toBe(true);
  });

  it("lồng cực sâu (không qua $ref) bị cắt, không tràn ngăn xếp", () => {
    let deep: Record<string, unknown> = { type: "string" };
    for (let i = 0; i < 5000; i++) deep = { items: deep };
    const r = resolveRefs(deep, spec, opts);
    expect(r.truncated).toBe(true);
    expect(JSON.stringify(r.value).length).toBeLessThan(10_000);
  });

  it("bom $ref KHÔNG có chu trình (nở theo cấp số nhân) bị chặn bởi ngân sách nút, không treo", () => {
    const schemas: Record<string, unknown> = {};
    for (let level = 0; level < 9; level++) {
      schemas[`S${level}`] = { type: "object", properties: Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`p${i}`, level < 8 ? { $ref: `#/components/schemas/S${level + 1}` } : { type: "string" }])) };
    }
    const bomb = { components: { schemas } };
    const started = Date.now();
    const r = resolveRefs({ $ref: "#/components/schemas/S0" }, { paths: {}, ...bomb }, { ...opts, maxDepth: 9 });
    expect(Date.now() - started).toBeLessThan(3000);
    expect(r.truncated).toBe(true);
    expect(JSON.stringify(r.value).length).toBeLessThan(8_000_000);
  });

  it("không đổi tài liệu gốc", () => {
    const before = JSON.stringify(spec);
    resolveRefs({ $ref: "#/components/schemas/Khach" }, spec, opts);
    expect(JSON.stringify(spec)).toBe(before);
  });
});
