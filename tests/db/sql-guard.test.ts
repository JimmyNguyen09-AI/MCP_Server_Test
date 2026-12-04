import { describe, expect, it } from "vitest";
import { ALLOWED_FUNCTIONS, SQL_LIMITS, planTouchesOnlySchema, quoteIdent, validateSelect, wrapWithLimit } from "@/servers/db/sql-guard";

describe("validateSelect: câu hợp lệ được chấp nhận (MCP-013)", () => {
  it.each([
    ["SELECT 1", "SELECT 1"],
    ["dấu chấm phẩy cuối và khoảng trắng", "select count(*) from orders where status = 'paid' ;  \n", "select count(*) from orders where status = 'paid'"],
    ["WITH + CTE", "WITH t AS (SELECT id FROM orders) SELECT * FROM t", undefined],
    ["join + tổng hợp", "SELECT o.id, coalesce(sum(i.qty),0) FROM orders o LEFT JOIN order_items i ON i.order_id=o.id GROUP BY o.id ORDER BY 2 DESC", undefined],
    ["chữ tiếng Việt trong chuỗi", "SELECT 'Sách Mẫu' AS ten", undefined],
    ["từ khoá nguy hiểm nằm TRONG chuỗi là dữ liệu", "SELECT 'DROP TABLE x; pg_read_file(1)' AS s".replace(";", ""), undefined],
    ["cột đặt tên trùng từ khoá nhưng có ngoặc kép", 'SELECT "comment", "end" FROM reviews', undefined],
    ["CAST và :: với kiểu có tham số", "SELECT CAST(price AS numeric(10,2)), price::numeric(10,2), now() FROM products", undefined],
    ["IN, EXISTS, ILIKE", "SELECT * FROM products WHERE title ILIKE '%mẫu%' AND id IN (1,2,3) AND EXISTS (SELECT 1 FROM orders)", undefined],
    ["hàm ngày giờ", "SELECT date_trunc('month', created_at) AS m, count(*) FROM orders GROUP BY 1 ORDER BY 1 LIMIT 12", undefined],
    ["hàm cửa sổ", "SELECT row_number() OVER (PARTITION BY customer_id ORDER BY created_at) FROM orders", undefined],
    ["dấu ngoặc lồng và toán tử", "SELECT * FROM orders WHERE total > 10 AND (status = 'paid' OR status = 'shipped') AND id % 2 = 0", undefined],
    ["chữ hoa thường lẫn lộn", "SeLeCt CoUnT(*) FrOm orders", undefined],
  ] as Array<[string, string, string | undefined]>)("%s", (_name, sql, cleaned) => {
    const r = validateSelect(sql);
    expect(r).toMatchObject({ ok: true });
    if (cleaned && r.ok) expect(r.sql).toBe(cleaned);
  });
});

describe("validateSelect: bảng ca tấn công đều bị từ chối trước khi tới DB (MCP-013)", () => {
  it.each([
    ["nhiều câu lệnh (DROP)", "SELECT 1; DROP TABLE orders", /;/],
    ["nhiều câu lệnh (SELECT)", "SELECT 1;SELECT 2", /;/],
    ["bắt đầu bằng ;", ";DROP TABLE x", /;|SELECT|WITH/i],
    ["chú thích khối che lệnh", "SELECT 1 /* ; DROP TABLE x */", /chú thích|;/],
    ["chú thích dòng che lệnh", "SELECT 1 -- ; DROP", /chú thích|;/],
    ["chú thích khối không có dấu ;", "SELECT 1 /* DROP TABLE x */", /chú thích/],
    ["chú thích dòng không có dấu ;", "SELECT 1 -- DROP TABLE x", /chú thích/],
    ["dấu hiệu đóng chú thích", "SELECT 1 */", /chú thích/],
    ["chú thích thay khoảng trắng", "select/**/1", /chú thích/],
    ["DROP", "DROP TABLE x", /SELECT|WITH/],
    ["INSERT", "INSERT INTO t VALUES (1)", /SELECT|WITH/],
    ["CTE sửa dữ liệu (DELETE)", "WITH x AS (DELETE FROM t RETURNING *) SELECT * FROM x", /DELETE/i],
    ["CTE sửa dữ liệu (INSERT)", "WITH x AS (INSERT INTO t VALUES (1) RETURNING *) SELECT * FROM x", /INSERT/i],
    ["CTE sửa dữ liệu (UPDATE)", "WITH x AS (UPDATE t SET a=1 RETURNING *) SELECT * FROM x", /UPDATE/i],
    ["SELECT … INTO", "SELECT * INTO new_t FROM orders", /INTO/i],
    ["FOR UPDATE", "SELECT * FROM orders FOR UPDATE", /UPDATE/i],
    ["FOR SHARE", "SELECT * FROM orders FOR SHARE", /FOR/i],
    ["FOR NO KEY UPDATE", "SELECT * FROM orders FOR NO KEY UPDATE", /UPDATE|FOR/i],
    ["FOR KEY SHARE", "SELECT * FROM orders FOR KEY SHARE", /FOR/i],
    ["COPY", "COPY orders TO '/tmp/x'", /SELECT|WITH/],
    ["COPY trong CTE", "SELECT * FROM orders WHERE copy", /COPY/i],
    ["pg_read_file", "SELECT pg_read_file('/etc/passwd')", /pg_/],
    ["pg_read_file có schema", "SELECT pg_catalog.pg_read_file('x')", /pg_/],
    ["pg_read_file chữ hoa thường lẫn lộn", "SeLeCt PG_READ_FILE('x')", /pg_/],
    ["pg_read_file trong ngoặc kép", `SELECT "pg_read_file"('x')`, /pg_/],
    ["lo_import", "SELECT lo_import('/etc/passwd')", /lo_import/],
    ["dblink", "SELECT * FROM dblink('x','select 1') AS t(a int)", /dblink/],
    ["current_setting", "SELECT current_setting('x')", /current_setting/],
    ["set_config", "SELECT set_config('a','b',false)", /set_config/],
    ["nextval", "SELECT nextval('s')", /nextval/],
    ["version()", "SELECT version()", /version/],
    ["generate_series (có thể tạo hàng loạt)", "SELECT generate_series(1, 100000000)", /generate_series/],
    ["pg_shadow", "SELECT * FROM pg_shadow", /pg_/],
    ["pg_user trong ngoặc kép", `SELECT * FROM "pg_user"`, /pg_/],
    ["information_schema", "SELECT * FROM information_schema.tables", /information_schema/],
    ["schema public", "SELECT * FROM public.accounts", /public/],
    ["E-string có \\", "SELECT E'\\x41'", /\\/],
    ["dollar-quote", "SELECT $$a$$", /\$/],
    ["tham số $1", "SELECT $1", /\$/],
    ["U& escape", "SELECT U&'\\0041'", /&|\\/],
    ["U& không dùng \\ (UESCAPE)", "SELECT U&'d!0061t!+000061' UESCAPE '!'", /&|UESCAPE/i],
    ["EXPLAIN", "EXPLAIN SELECT 1", /SELECT|WITH/],
    ["SET", "SET statement_timeout=0", /SELECT|WITH/],
    ["SET trong câu SELECT", "SELECT 1 FROM orders SET x", /SET/i],
    ["role hiện tại bị che", "SELECT current_user", /current_user/i],
    ["session_user", "SELECT session_user", /session_user/i],
    ["câu rỗng", "", /rỗng/],
    ["chỉ khoảng trắng", "   \n ", /rỗng/],
    ["quá dài", "SELECT " + "1,".repeat(SQL_LIMITS.MAX_SQL_CHARS) + "1", /dài|tối đa/],
    ["ký tự NUL", "SELECT 1\u0000", /ký tự/],
    ["ký tự điều khiển", "SELECT\u0007 1", /ký tự/],
    ["chuỗi không đóng", "SELECT 'abc", /đóng/],
    ["định danh không đóng", 'SELECT "abc', /đóng/],
    ["ngoặc không cân (thừa đóng, thoát subquery)", "SELECT 1) AS a UNION ALL (SELECT 2", /ngoặc/],
    ["ngoặc mở thiếu đóng", "SELECT (1", /ngoặc/],
    ["bí danh có danh sách cột bị coi là gọi hàm", "SELECT a FROM (VALUES (1),(2)) v(a)", /v\(/],
    ["số dấu & ngoài chuỗi", "SELECT 1 & 2", /&/],
    ["ký tự lạ", "SELECT `x`", /ký tự/],
  ] as Array<[string, string, RegExp]>)("%s", (_name, sql, reason) => {
    const r = validateSelect(sql);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(new RegExp(reason.source, "i"));
  });

  it("câu dài đúng ngưỡng được chấp nhận, quá 1 ký tự bị từ chối", () => {
    const base = "SELECT '";
    const ok = base + "a".repeat(SQL_LIMITS.MAX_SQL_CHARS - base.length - 1) + "'";
    expect(ok.length).toBe(SQL_LIMITS.MAX_SQL_CHARS);
    expect(validateSelect(ok).ok).toBe(true);
    expect(validateSelect(ok + "x").ok).toBe(false);
  });

  it("chuỗi chứa -- hoặc ; bị từ chối: đánh đổi có chủ đích để không lệch bộ tách từ với Postgres", () => {
    expect(validateSelect("SELECT 'a--b'").ok).toBe(false);
    expect(validateSelect("SELECT 'a;b'").ok).toBe(false);
  });

  it("10 000 ngoặc mở: từ chối nhanh, không tràn ngăn xếp", () => {
    const started = Date.now();
    const r = validateSelect("SELECT " + "(".repeat(9000));
    expect(r.ok).toBe(false);
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it("danh sách hàm cho phép không chứa hàm nguy hiểm đã biết", () => {
    for (const bad of ["pg_read_file", "dblink", "lo_import", "set_config", "current_setting", "nextval", "setval", "version", "generate_series", "pg_sleep", "query_to_xml", "xpath"]) {
      expect(ALLOWED_FUNCTIONS.has(bad)).toBe(false);
    }
    for (const name of ALLOWED_FUNCTIONS) expect(name).toMatch(/^[a-z_][a-z0-9_]*$/);
  });
});

describe("wrapWithLimit / quoteIdent", () => {
  it("bọc câu SELECT và lấy thêm 1 dòng để biết có bị cắt", () => {
    expect(wrapWithLimit("SELECT 1", 100)).toBe("SELECT * FROM (SELECT 1) AS jn_q LIMIT 101");
  });
  it("giới hạn phải là số nguyên dương", () => {
    expect(() => wrapWithLimit("SELECT 1", 0)).toThrow();
    expect(() => wrapWithLimit("SELECT 1", 1.5)).toThrow();
    expect(() => wrapWithLimit("SELECT 1", Number.NaN)).toThrow();
  });
  it("quoteIdent gấp đôi dấu ngoặc kép và từ chối NUL", () => {
    expect(quoteIdent("orders")).toBe('"orders"');
    expect(quoteIdent('a"b')).toBe('"a""b"');
    expect(quoteIdent('x"; DROP TABLE y; --')).toBe('"x""; DROP TABLE y; --"');
    expect(() => quoteIdent("a\u0000b")).toThrow();
    expect(() => quoteIdent("")).toThrow();
  });
});

describe("planTouchesOnlySchema", () => {
  const scan = (schema: string | undefined, rel = "orders") => ({ "Node Type": "Seq Scan", "Relation Name": rel, ...(schema ? { Schema: schema } : {}) });
  it("mọi nút quét thuộc schema cho phép → ok (kể cả bọc [{Plan}] và \"QUERY PLAN\")", () => {
    const plan = { Plan: { "Node Type": "Hash Join", Plans: [scan("jn_mock"), { "Node Type": "Hash", Plans: [scan("jn_mock", "customers")] }] } };
    expect(planTouchesOnlySchema([plan], "jn_mock")).toEqual({ ok: true });
    expect(planTouchesOnlySchema([{ "QUERY PLAN": [plan] }], "jn_mock")).toEqual({ ok: true });
    expect(planTouchesOnlySchema(plan, "jn_mock")).toEqual({ ok: true });
  });
  it("nút Result / Values Scan không có bảng thì ok", () => {
    expect(planTouchesOnlySchema([{ Plan: { "Node Type": "Result" } }], "jn_mock")).toEqual({ ok: true });
  });
  it.each([
    ["schema khác", [{ Plan: scan("public") }]],
    ["pg_catalog", [{ Plan: { "Node Type": "Nested Loop", Plans: [scan("jn_mock"), scan("pg_catalog", "pg_class")] } }]],
    ["thiếu Schema (không có VERBOSE)", [{ Plan: scan(undefined) }]],
    ["JSON lạ", { khong: "co plan" }],
    ["không phải đối tượng", "rác"],
    ["mảng rỗng", []],
  ])("từ chối: %s", (_name, plan) => {
    const r = planTouchesOnlySchema(plan, "jn_mock");
    expect(r.ok).toBe(false);
  });
  it("kế hoạch lồng quá sâu bị từ chối thay vì lặp vô hạn", () => {
    let node: Record<string, unknown> = scan("jn_mock");
    for (let i = 0; i < 80; i++) node = { "Node Type": "Subquery Scan", Plans: [node] };
    expect(planTouchesOnlySchema([{ Plan: node }], "jn_mock").ok).toBe(false);
  });
});
