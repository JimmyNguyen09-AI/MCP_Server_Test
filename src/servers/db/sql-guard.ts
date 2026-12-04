// Bộ lọc SQL cho `run_select` (MCP-013). Nhiều lớp, cố ý KHẮT KHE: thà từ chối nhầm một câu hợp lệ còn hơn để lọt một câu nguy hiểm.
// Chiến lược: loại bỏ MỌI ký tự có thể làm bộ tách từ của ta lệch với Postgres (chú thích, dấu \, $, &, ;) ngay ở văn bản gốc,
// rồi mới phân tích từ vựng trên phần còn lại.
export const SQL_LIMITS = { MAX_SQL_CHARS: 10_000, MAX_ROWS: 100, MAX_CELL_CHARS: 1000 } as const;

export type GuardResult = { ok: true; sql: string } | { ok: false; reason: string };

/** Từ cấm (từ trần; chuỗi và định danh có ngoặc kép không bị xét). */
const FORBIDDEN_WORDS = new Set([
  "insert", "update", "delete", "merge", "into", "truncate", "drop", "alter", "create", "grant", "revoke", "copy", "call",
  "do", "execute", "lock", "vacuum", "reindex", "refresh", "listen", "notify", "discard", "load", "import", "set", "uescape",
  // lộ thông tin về role / phiên
  "current_user", "session_user", "user", "current_role", "current_catalog", "current_schema", "system_user",
]);

/** Từ cú pháp có thể đứng ngay trước "(". */
const SYNTAX_WORDS = new Set([
  "in", "any", "all", "some", "exists", "over", "filter", "as", "on", "using", "and", "or", "not", "select", "from", "where",
  "join", "inner", "full", "cross", "natural", "values", "by", "row", "with", "union", "intersect", "except", "limit", "offset",
  "having", "case", "when", "then", "else", "lateral", "array", "distinct", "only", "within", "group", "order", "partition",
  "rows", "range", "between", "like", "ilike", "similar", "is", "null", "to", "cast", "symmetric", "asymmetric", "nulls",
]);

/** Tên kiểu dữ liệu có tham số, ví dụ numeric(10,2). */
const TYPE_WORDS = new Set([
  "numeric", "decimal", "varchar", "char", "character", "bpchar", "timestamp", "timestamptz", "time", "timetz", "interval",
  "bit", "varbit", "float", "date",
]);

/** Hàm cho phép (không phân biệt hoa thường). Không có hàm đọc tệp, mạng, trình tự, cấu hình, thời gian ngủ, sinh hàng loạt. */
export const ALLOWED_FUNCTIONS: ReadonlySet<string> = new Set([
  // tổng hợp
  "count", "sum", "avg", "min", "max", "bool_and", "bool_or", "every", "array_agg", "string_agg", "json_agg", "jsonb_agg",
  "stddev", "variance", "percentile_cont", "percentile_disc",
  // chuỗi
  "lower", "upper", "initcap", "length", "char_length", "character_length", "octet_length", "substring", "substr", "trim",
  "ltrim", "rtrim", "btrim", "replace", "concat", "concat_ws", "left", "right", "position", "strpos", "split_part", "lpad",
  "rpad", "repeat", "reverse", "translate", "regexp_replace", "overlay", "to_char", "to_number", "string_to_array", "array_to_string",
  // số
  "coalesce", "nullif", "greatest", "least", "round", "ceil", "ceiling", "floor", "abs", "mod", "power", "sqrt", "sign", "trunc", "div", "exp", "ln",
  // ngày giờ
  "now", "date_trunc", "date_part", "extract", "to_date", "age", "make_date", "make_timestamp",
  // cửa sổ
  "row_number", "rank", "dense_rank", "percent_rank", "cume_dist", "ntile", "lag", "lead", "first_value", "last_value", "nth_value",
  // mảng / JSON
  "array_length", "cardinality", "unnest", "array_position", "jsonb_array_length", "json_array_length", "json_build_object",
  "jsonb_build_object", "json_build_array", "jsonb_build_array", "to_json", "to_jsonb",
]);

const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const FORBIDDEN_SCHEMAS = new Set(["information_schema", "public"]);
const PUNCT = new Set("(),.*+-/%=<>!~^|:[]@#?".split(""));

type Token =
  | { t: "word"; v: string }
  | { t: "qident"; v: string }
  | { t: "string" }
  | { t: "number" }
  | { t: "punct"; v: string };

const reject = (reason: string): GuardResult => ({ ok: false, reason });

function tokenize(sql: string): Token[] | string {
  const tokens: Token[] = [];
  let i = 0;
  const n = sql.length;
  while (i < n) {
    const c = sql[i];
    if (c === " " || c === "\t" || c === "\n" || c === "\r") {
      i++;
    } else if (c === "'") {
      i++;
      for (;;) {
        if (i >= n) return "Chuỗi ' chưa đóng.";
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") i += 2;
          else break;
        } else i++;
      }
      i++;
      tokens.push({ t: "string" });
    } else if (c === '"') {
      i++;
      let v = "";
      for (;;) {
        if (i >= n) return 'Định danh " chưa đóng.';
        if (sql[i] === '"') {
          if (sql[i + 1] === '"') {
            v += '"';
            i += 2;
          } else break;
        } else v += sql[i++];
      }
      i++;
      tokens.push({ t: "qident", v });
    } else if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(sql[i + 1] ?? ""))) {
      let j = i + 1;
      while (j < n && /[0-9._eE]/.test(sql[j])) j++;
      tokens.push({ t: "number" });
      i = j;
    } else if (/[\p{L}_]/u.test(c)) {
      let j = i + 1;
      while (j < n && /[\p{L}\p{N}_]/u.test(sql[j])) j++;
      tokens.push({ t: "word", v: sql.slice(i, j).toLowerCase() });
      i = j;
    } else if (c === "&") {
      return "Ký tự & ngoài chuỗi không được phép (tránh U&\"…\").";
    } else if (PUNCT.has(c)) {
      tokens.push({ t: "punct", v: c });
      i++;
    } else {
      return `Ký tự không được phép: ${JSON.stringify(c)}.`;
    }
  }
  return tokens;
}

export function validateSelect(input: string): GuardResult {
  if (typeof input !== "string") return reject("Câu lệnh phải là chuỗi.");
  if (input.length > SQL_LIMITS.MAX_SQL_CHARS) return reject(`Câu lệnh dài quá ${SQL_LIMITS.MAX_SQL_CHARS} ký tự (tối đa).`);
  if (CONTROL_CHARS.test(input)) return reject("Câu lệnh chứa ký tự điều khiển không được phép.");

  // Một dấu ; ở cuối là được; mọi ; khác (kể cả trong chuỗi) bị từ chối.
  const sql = input.replace(/\s*;?\s*$/, "").trim();
  if (sql === "") return reject("Câu lệnh rỗng.");
  if (sql.includes(";")) return reject("Chỉ cho một câu lệnh: không có dấu ; ở giữa.");
  if (sql.includes("--") || sql.includes("/*") || sql.includes("*/")) {
    return reject("Không cho chú thích (-- hoặc /* */) để tránh che giấu lệnh.");
  }
  if (sql.includes("\\")) return reject("Không cho dấu \\ (chuỗi thoát kiểu E'…').");
  if (sql.includes("$")) return reject("Không cho ký tự $ (dollar-quote, tham số).");

  const tokens = tokenize(sql);
  if (typeof tokens === "string") return reject(tokens);

  // Ngoặc phải cân (để câu bọc LIMIT giữ nguyên nghĩa).
  let depth = 0;
  for (const tok of tokens) {
    if (tok.t === "punct" && tok.v === "(") depth++;
    if (tok.t === "punct" && tok.v === ")" && --depth < 0) return reject("Ngoặc đóng thừa: dấu ngoặc phải cân.");
  }
  if (depth !== 0) return reject("Ngoặc mở thiếu đóng: dấu ngoặc phải cân.");

  const first = tokens[0];
  if (!first || first.t !== "word" || (first.v !== "select" && first.v !== "with")) {
    return reject("Chỉ cho câu lệnh bắt đầu bằng SELECT hoặc WITH.");
  }

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const prev = tokens[i - 1];
    const next = tokens[i + 1];
    const afterDot = prev?.t === "punct" && prev.v === ".";
    const callNext = next?.t === "punct" && next.v === "(";

    if (tok.t === "word") {
      const w = tok.v;
      if (FORBIDDEN_WORDS.has(w)) return reject(`Từ khoá bị cấm: ${w.toUpperCase()}.`);
      if (w === "for" && next?.t === "word" && ["update", "share", "key", "no"].includes(next.v)) {
        return reject("Không cho khoá dòng (FOR UPDATE / SHARE / KEY / NO KEY).");
      }
      if (w.startsWith("pg_")) return reject(`Không cho đối tượng hệ thống (${w}): tên bắt đầu bằng pg_.`);
      if (FORBIDDEN_SCHEMAS.has(w)) return reject(`Không cho schema hệ thống / công khai (${w}).`);
      if (callNext) {
        if (afterDot) return reject(`Không cho gọi hàm có tên schema (…${w}(…)).`);
        if (!ALLOWED_FUNCTIONS.has(w) && !SYNTAX_WORDS.has(w) && !TYPE_WORDS.has(w)) {
          return reject(`Hàm ${w}( không có trong danh sách cho phép.`);
        }
      }
    } else if (tok.t === "qident") {
      const q = tok.v.toLowerCase();
      if (q.startsWith("pg_")) return reject(`Không cho đối tượng hệ thống ("${tok.v}"): tên bắt đầu bằng pg_.`);
      if (FORBIDDEN_SCHEMAS.has(q)) return reject(`Không cho schema hệ thống / công khai ("${tok.v}").`);
      if (callNext) return reject(`Không cho gọi hàm qua tên có ngoặc kép ("${tok.v}"(…)).`);
    }
  }
  return { ok: true, sql };
}

/** Bọc để ép là một biểu thức truy vấn và biết có bị cắt hay không (lấy limit + 1 dòng). */
export function wrapWithLimit(sql: string, limit: number): string {
  if (!Number.isInteger(limit) || limit < 1) throw new Error("limit phải là số nguyên dương");
  return `SELECT * FROM (${sql}) AS jn_q LIMIT ${limit + 1}`;
}

export function quoteIdent(name: string): string {
  if (name === "" || name.includes("\u0000")) throw new Error("Tên định danh không hợp lệ");
  return `"${name.replaceAll('"', '""')}"`;
}

const MAX_PLAN_DEPTH = 50;
const MAX_PLAN_NODES = 5000;

/** `EXPLAIN (VERBOSE, FORMAT JSON)`: mọi nút quét bảng phải thuộc đúng schema cho phép (VERBOSE mới có trường "Schema"). */
export function planTouchesOnlySchema(planJson: unknown, schema: string): { ok: true } | { ok: false; reason: string } {
  let root: unknown = planJson;
  if (Array.isArray(root)) root = root[0];
  if (root && typeof root === "object" && "QUERY PLAN" in root) {
    const qp = (root as Record<string, unknown>)["QUERY PLAN"];
    root = Array.isArray(qp) ? qp[0] : qp;
  }
  const top = root && typeof root === "object" ? (root as Record<string, unknown>).Plan : undefined;
  if (!top || typeof top !== "object") return { ok: false, reason: "Không đọc được kế hoạch thực thi." };

  const stack: Array<{ node: Record<string, unknown>; depth: number }> = [{ node: top as Record<string, unknown>, depth: 0 }];
  let visited = 0;
  while (stack.length > 0) {
    const { node, depth } = stack.pop()!;
    if (++visited > MAX_PLAN_NODES) return { ok: false, reason: "Kế hoạch thực thi quá lớn." };
    if (depth > MAX_PLAN_DEPTH) return { ok: false, reason: "Kế hoạch thực thi lồng quá sâu." };
    if (typeof node["Relation Name"] === "string" && node["Schema"] !== schema) {
      return { ok: false, reason: "Truy vấn chạm tới bảng ngoài schema được phép." };
    }
    const children = node["Plans"];
    if (Array.isArray(children)) {
      for (const child of children) {
        if (child && typeof child === "object") stack.push({ node: child as Record<string, unknown>, depth: depth + 1 });
      }
    }
  }
  return { ok: true };
}
