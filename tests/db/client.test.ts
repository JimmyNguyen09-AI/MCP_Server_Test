import { describe, expect, it, vi } from "vitest";
import { DbQueryError, DbUnavailableError, createNeonClient, mapDbError } from "@/servers/db/client";

const URL_FAKE = "postgresql://app_user_x:HUNTER2pass@ep-cool-123-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require&channel_binding=require";

function fakeNeon(results: unknown[][] | Error) {
  const recorded: Array<{ text: string; params: unknown[]; opts?: unknown }> = [];
  const calls: Array<{ opts: { readOnly?: boolean; fetchOptions?: { signal?: AbortSignal } } }> = [];
  const factory = vi.fn(() => ({
    transaction: async (fn: (txn: { query: (t: string, p: unknown[], o?: unknown) => unknown }) => unknown[], opts: never) => {
      const queries = fn({ query: (text, params, opts) => ({ text, params, ...(opts ? { opts } : {}) }) }) as Array<{ text: string; params: unknown[]; opts?: unknown }>;
      recorded.push(...queries);
      calls.push({ opts });
      if (results instanceof Error) throw results;
      return [[], [], [], ...results];
    },
  }));
  return { factory: factory as never, recorded, calls };
}

describe("createNeonClient (MCP-010)", () => {
  it("chạy trong giao dịch READ ONLY, ba set_config đầu (hết giờ, hết giờ rảnh, search_path), có tín hiệu huỷ", async () => {
    const { factory, recorded, calls } = fakeNeon([[{ a: 1 }]]);
    const db = createNeonClient({ databaseUrl: URL_FAKE, dbSchema: "jn_mock" }, factory);
    const out = await db.readOnly([{ text: "SELECT 1 AS a", params: [] }]);
    expect(out).toEqual([[{ a: 1 }]]);
    expect(calls[0].opts.readOnly).toBe(true);
    expect(calls[0].opts.fetchOptions?.signal).toBeInstanceOf(AbortSignal);
    expect(recorded.slice(0, 3)).toMatchObject([
      { text: "SELECT set_config('statement_timeout', $1, true)", params: ["5000"] },
      { text: "SELECT set_config('idle_in_transaction_session_timeout', $1, true)", params: ["5000"] },
      { text: "SELECT set_config('search_path', $1, true)", params: ["jn_mock"] },
    ]);
    expect(recorded[3]).toMatchObject({ text: "SELECT 1 AS a", params: [] });
  });

  it("timeoutMs tuỳ chỉnh đi vào set_config; schema không bao giờ nằm trong văn bản SQL", async () => {
    const { factory, recorded } = fakeNeon([]);
    const db = createNeonClient({ databaseUrl: URL_FAKE, dbSchema: "jn_mock" }, factory);
    await db.readOnly([], { timeoutMs: 1234 });
    expect(recorded[0].params).toEqual(["1234"]);
    expect(recorded.every((r) => !r.text.includes("jn_mock"))).toBe(true);
  });

  it("thiếu chuỗi kết nối → DbUnavailableError, không gọi driver", async () => {
    const { factory } = fakeNeon([]);
    const db = createNeonClient({ databaseUrl: undefined, dbSchema: "jn_mock" }, factory);
    await expect(db.readOnly([])).rejects.toBeInstanceOf(DbUnavailableError);
    expect(factory).not.toHaveBeenCalled();
  });

  it("lỗi chứa chuỗi kết nối: thông điệp cuối không có bí mật nào", async () => {
    const boom = Object.assign(new Error(`fetch failed to ${URL_FAKE} user app_user_x`), { name: "TypeError" });
    const { factory } = fakeNeon(boom);
    const db = createNeonClient({ databaseUrl: URL_FAKE, dbSchema: "jn_mock" }, factory);
    const err = (await db.readOnly([]).catch((e: unknown) => e)) as Error;
    expect(err).toBeInstanceOf(DbUnavailableError);
    for (const s of ["HUNTER2pass", "app_user_x", "ep-cool-123", "postgresql://"]) expect(err.message).not.toContain(s);
    expect(err.message).toContain("Không kết nối được");
  });
});

describe("createNeonClient: ngày giờ trả về nguyên văn Postgres (không đổi múi giờ)", () => {
  it("date / timestamp / timestamptz / interval không bị đổi thành Date của JS; kiểu khác dùng bộ phân tích mặc định", async () => {
    const { factory, recorded } = fakeNeon([[]]);
    const db = createNeonClient({ databaseUrl: URL_FAKE, dbSchema: "jn_mock" }, factory);
    await db.readOnly([{ text: "SELECT 1" }]);
    type Parsers = { types: { getTypeParser(oid: number): (v: string) => unknown } };
    // Driver (1.2.2) chỉ áp `types` từ tuỳ chọn của TỪNG câu trong transaction(): mọi câu, kể cả ba set_config đầu, phải mang `types`.
    expect(recorded.length).toBe(4);
    for (const r of recorded) {
      const opts = r.opts as Parsers;
      expect(opts, r.text).toBeDefined();
      for (const oid of [1082, 1114, 1184, 1186]) expect(opts.types.getTypeParser(oid)("2026-11-01")).toBe("2026-11-01");
      expect(opts.types.getTypeParser(23)("42")).toBe(42); // int4
    }
  });
});

describe("createNeonClient: thử lại khi gói miễn phí đang thức dậy (MCP-016)", () => {
  function flaky(failures: Error[], ok: unknown[][]) {
    let n = 0;
    const factory = vi.fn(() => ({
      transaction: async (fn: (txn: { query: (t: string, p: unknown[]) => unknown }) => unknown[]) => {
        fn({ query: (text, params) => ({ text, params }) });
        const err = failures[n++];
        if (err) throw err;
        return [[], [], [], ...ok];
      },
    }));
    return { factory: factory as never, calls: () => n };
  }
  const cold = () => Object.assign(new TypeError("fetch failed"), { name: "TypeError" });

  it("lỗi mạng ở lần đầu (compute vừa ngủ dậy) → thử lại rồi thành công", async () => {
    const { factory, calls } = flaky([cold()], [[{ a: 1 }]]);
    const db = createNeonClient({ databaseUrl: URL_FAKE, dbSchema: "jn_mock" }, factory, { retryDelayMs: 1 });
    expect(await db.readOnly([{ text: "SELECT 1" }])).toEqual([[{ a: 1 }]]);
    expect(calls()).toBe(2);
  });

  it("lỗi mạng hai lần liên tiếp vẫn thành công ở lần thứ ba", async () => {
    const { factory, calls } = flaky([cold(), cold()], [[{ a: 2 }]]);
    const db = createNeonClient({ databaseUrl: URL_FAKE, dbSchema: "jn_mock" }, factory, { retryDelayMs: 1 });
    expect(await db.readOnly([{ text: "SELECT 2" }])).toEqual([[{ a: 2 }]]);
    expect(calls()).toBe(3);
  });

  it("lỗi mạng ba lần liên tiếp → DbUnavailableError sau đúng 3 lần thử", async () => {
    const { factory, calls } = flaky([cold(), cold(), cold()], []);
    const db = createNeonClient({ databaseUrl: URL_FAKE, dbSchema: "jn_mock" }, factory, { retryDelayMs: 1 });
    await expect(db.readOnly([])).rejects.toBeInstanceOf(DbUnavailableError);
    expect(calls()).toBe(3);
  });

  it("lỗi SQL (có SQLSTATE) và hết giờ KHÔNG được thử lại", async () => {
    for (const err of [Object.assign(new Error("syntax error"), { code: "42601" }), Object.assign(new Error("t"), { name: "TimeoutError" })]) {
      const { factory, calls } = flaky([err, err], []);
      const db = createNeonClient({ databaseUrl: URL_FAKE, dbSchema: "jn_mock" }, factory, { retryDelayMs: 1 });
      await expect(db.readOnly([])).rejects.toBeInstanceOf(DbQueryError);
      expect(calls()).toBe(1);
    }
  });
});

describe("mapDbError (MCP-016)", () => {
  const env = { databaseUrl: URL_FAKE };
  it("57014 → hết giờ 5 s", () => {
    const e = mapDbError(Object.assign(new Error("canceling statement due to statement timeout"), { code: "57014" }), env);
    expect(e).toBeInstanceOf(DbQueryError);
    expect(e.message).toContain("5 giây");
  });
  it("lỗi SQL có SQLSTATE: giữ dòng đầu ≤ 300 ký tự, đã gỡ bí mật", () => {
    const msg = `relation "x" does not exist ${URL_FAKE}\nLINE 2: dòng hai`;
    const e = mapDbError(Object.assign(new Error(msg), { code: "42P01" }), env) as DbQueryError;
    expect(e).toBeInstanceOf(DbQueryError);
    expect(e.sqlState).toBe("42P01");
    expect(e.message).not.toContain("HUNTER2pass");
    expect(e.message).not.toContain("dòng hai");
    expect(mapDbError(Object.assign(new Error("x".repeat(1000)), { code: "42601" }), env).message.length).toBeLessThanOrEqual(300);
  });
  it("hết giờ fetch (TimeoutError / AbortError) → DbQueryError", () => {
    expect(mapDbError(Object.assign(new Error("t"), { name: "TimeoutError" }), env)).toBeInstanceOf(DbQueryError);
    expect(mapDbError(Object.assign(new Error("a"), { name: "AbortError" }), env)).toBeInstanceOf(DbQueryError);
  });
  it("lỗi mạng → DbUnavailableError chỉ có tên lỗi, mã và host đã che", () => {
    const e = mapDbError(Object.assign(new Error("getaddrinfo ENOTFOUND ep-cool-123-pooler.us-east-2.aws.neon.tech"), { name: "Error", code: "ENOTFOUND" }), env);
    expect(e).toBeInstanceOf(DbUnavailableError);
    expect(e.message).toContain("ENOTFOUND");
    expect(e.message).not.toContain("ep-cool-123");
    expect(e.message).toContain("neon.tech");
  });
});
