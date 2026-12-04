// Bộ đọc DDL tự viết (MCP-020). Một lượt, không đệ quy: độ sâu ngoặc chỉ là bộ đếm. Không bao giờ ném lỗi cho SQL hỏng.
// Chỉ lấy CẤU TRÚC: mọi câu lệnh khác (INSERT, CREATE FUNCTION, GRANT, …) bị đếm và bỏ, nội dung không lọt ra ngoài.
import { LIMITS } from "@/lib/mcp/limits";
import type { RawForeignKey, RawTable } from "@/lib/structure/model";
import type { CheckInfo, ColumnInfo, EnumInfo, IndexInfo, ViewInfo } from "@/lib/structure/types";

export class DdlError extends Error {
  constructor(
    public readonly code: "too_large" | "too_many_tables" | "too_many_columns",
    message: string,
  ) {
    super(message);
    this.name = "DdlError";
  }
}

export interface DdlParse {
  tables: RawTable[];
  views: ViewInfo[];
  enums: EnumInfo[];
  warnings: string[];
  skippedStatements: number;
}

type Kind = "word" | "qident" | "string" | "number" | "punct" | "other";
interface Tok {
  k: Kind;
  /** word: chữ thường; qident / string: nội dung đã bỏ dấu; còn lại: nguyên văn. */
  v: string;
  start: number;
  end: number;
  line: number;
}
interface Comment {
  line: number;
  text: string;
  trailing: boolean;
}
interface Stmt {
  toks: Tok[];
  broken: boolean;
}

const STARTERS = new Set(["create", "alter", "comment", "insert", "drop", "grant", "revoke", "set", "update", "delete", "select", "truncate", "begin", "commit"]);
const COLUMN_STOPS = new Set(["not", "null", "default", "primary", "unique", "references", "check", "constraint", "collate", "generated", "comment", "auto_increment", "autoincrement", "identity"]);
const DEFAULT_STOPS = new Set(["not", "primary", "unique", "references", "check", "constraint", "collate", "generated", "comment", "auto_increment", "autoincrement"]);
const TABLE_CONSTRAINT_STARTS = new Set(["constraint", "primary", "foreign", "unique", "check", "exclude", "like", "key", "index", "fulltext", "spatial"]);
/** key / index / like cũng là tên cột hợp lệ: chỉ là ràng buộc kiểu MySQL khi theo sau là "(" hoặc "tên (". */
const AMBIGUOUS_STARTS = new Set(["key", "index", "fulltext", "spatial", "like", "exclude"]);

function startsTableConstraint(toks: Tok[]): boolean {
  const first = toks[0];
  if (!first || first.k !== "word" || !TABLE_CONSTRAINT_STARTS.has(first.v)) return false;
  if (!AMBIGUOUS_STARTS.has(first.v)) return true;
  if (first.v === "like") return toks[1]?.k !== undefined && isName(toks[1]) && toks.length === 2; // LIKE bảng_khác
  return isP(toks[1], "(") || (isName(toks[1]) && isP(toks[2], "(")) || (first.v === "key" && isW(toks[1], "index"));
}

// ---------- Tách từ ----------
function tokenize(sql: string): { toks: Tok[]; comments: Comment[] } {
  const toks: Tok[] = [];
  const comments: Comment[] = [];
  const n = sql.length;
  let i = 0;
  let line = 1;
  let lastTokLine = 0;
  const push = (k: Kind, v: string, start: number, end: number, startLine: number) => {
    toks.push({ k, v, start, end, line: startLine });
    lastTokLine = line;
  };
  while (i < n) {
    const c = sql[i];
    if (c === "\n") {
      line++;
      i++;
    } else if (c === " " || c === "\t" || c === "\r") {
      i++;
    } else if (c === "-" && sql[i + 1] === "-") {
      let j = i + 2;
      while (j < n && sql[j] !== "\n") j++;
      comments.push({ line, text: sql.slice(i + 2, j).trim(), trailing: lastTokLine === line });
      i = j;
    } else if (c === "/" && sql[i + 1] === "*") {
      let j = i + 2;
      while (j < n && !(sql[j] === "*" && sql[j + 1] === "/")) {
        if (sql[j] === "\n") line++;
        j++;
      }
      i = Math.min(n, j + 2);
    } else if (c === "'") {
      const start = i;
      const startLine = line;
      let j = i + 1;
      let v = "";
      let closed = false;
      while (j < n) {
        if (sql[j] === "'") {
          if (sql[j + 1] === "'") {
            v += "'";
            j += 2;
            continue;
          }
          closed = true;
          j++;
          break;
        }
        if (sql[j] === "\n") line++;
        v += sql[j++];
      }
      push("string", closed ? v : v, start, j, startLine);
      i = j;
    } else if (c === "$") {
      const m = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(i, i + 64));
      if (m) {
        const tag = m[0];
        const startLine = line;
        let j = sql.indexOf(tag, i + tag.length);
        j = j === -1 ? n : j + tag.length;
        for (let p = i; p < j; p++) if (sql[p] === "\n") line++;
        push("string", "", i, j, startLine);
        i = j;
      } else {
        push("other", c, i, i + 1, line);
        i++;
      }
    } else if (c === '"' || c === "`" || c === "[") {
      const close = c === "[" ? "]" : c;
      // `[` chỉ là định danh kiểu T-SQL khi theo sau là chữ cái và có `]` đóng trong cùng dòng.
      if (c === "[") {
        const m = /^\[([\p{L}_][\p{L}\p{N}_ ]*)\]/u.exec(sql.slice(i, i + 130));
        if (!m) {
          push("punct", c, i, i + 1, line);
          i++;
          continue;
        }
        push("qident", m[1], i, i + m[0].length, line);
        i += m[0].length;
        continue;
      }
      let j = i + 1;
      let v = "";
      while (j < n) {
        if (sql[j] === close) {
          if (sql[j + 1] === close) {
            v += close;
            j += 2;
            continue;
          }
          break;
        }
        if (sql[j] === "\n") line++;
        v += sql[j++];
      }
      push("qident", v, i, Math.min(n, j + 1), line);
      i = Math.min(n, j + 1);
    } else if (/[0-9]/.test(c)) {
      let j = i + 1;
      while (j < n && /[0-9._eE]/.test(sql[j])) j++;
      push("number", sql.slice(i, j), i, j, line);
      i = j;
    } else if (/[\p{L}_]/u.test(c)) {
      let j = i + 1;
      while (j < n && /[\p{L}\p{N}_$]/u.test(sql[j])) j++;
      push("word", sql.slice(i, j).toLowerCase(), i, j, line);
      i = j;
    } else if ("(),;.*+-/%=<>!~^|:[]@#?&".includes(c)) {
      push("punct", c, i, i + 1, line);
      i++;
    } else {
      push("other", c, i, i + 1, line);
      i++;
    }
  }
  return { toks, comments };
}

function splitStatements(toks: Tok[]): { stmts: Stmt[] } {
  const stmts: Stmt[] = [];
  let cur: Tok[] = [];
  let depth = 0;
  const flush = (broken: boolean) => {
    if (cur.length > 0) stmts.push({ toks: cur, broken });
    cur = [];
    depth = 0;
  };
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (t.k === "punct" && t.v === "(") depth++;
    else if (t.k === "punct" && t.v === ")") depth = Math.max(0, depth - 1);
    if (t.k === "punct" && t.v === ";") {
      if (depth === 0) {
        flush(false);
        continue;
      }
      const next = toks[i + 1];
      if (next && next.k === "word" && STARTERS.has(next.v)) {
        flush(true); // ngoặc không đóng: câu hỏng, câu sau vẫn đọc
        continue;
      }
    }
    cur.push(t);
  }
  if (cur.length > 0) stmts.push({ toks: cur, broken: depth !== 0 });
  return { stmts };
}

// ---------- Tiện ích trên danh sách từ ----------
const isW = (t: Tok | undefined, w: string) => t?.k === "word" && t.v === w;
const isP = (t: Tok | undefined, p: string) => t?.k === "punct" && t.v === p;
const isName = (t: Tok | undefined) => t !== undefined && (t.k === "word" || t.k === "qident");

class Cursor {
  i = 0;
  constructor(
    public toks: Tok[],
    public sql: string,
  ) {}
  get cur(): Tok | undefined {
    return this.toks[this.i];
  }
  peek(o = 1): Tok | undefined {
    return this.toks[this.i + o];
  }
  eatWord(w: string): boolean {
    if (isW(this.cur, w)) {
      this.i++;
      return true;
    }
    return false;
  }
  text(from: number, to: number): string {
    if (to <= from) return "";
    return this.sql.slice(this.toks[from].start, this.toks[to - 1].end).replace(/\s+/g, " ").trim();
  }
  /** Từ vị trí đang đứng ở `(` → vị trí SAU `)` tương ứng (hoặc hết danh sách). */
  skipGroup(): number {
    let depth = 0;
    let j = this.i;
    for (; j < this.toks.length; j++) {
      const t = this.toks[j];
      if (isP(t, "(")) depth++;
      else if (isP(t, ")") && --depth === 0) return j + 1;
    }
    return j;
  }
  /** Danh sách tên cột trong `( a, b DESC, … )`; đứng ở `(`, kết thúc sau `)`. */
  nameList(): string[] {
    const out: string[] = [];
    const end = this.skipGroup();
    let expectName = true;
    let depth = 0;
    for (let j = this.i; j < end; j++) {
      const t = this.toks[j];
      if (isP(t, "(")) {
        depth++;
        continue;
      }
      if (isP(t, ")")) {
        depth--;
        continue;
      }
      if (depth !== 1) continue;
      if (isP(t, ",")) expectName = true;
      else if (expectName && isName(t)) {
        // bỏ qua mục là biểu thức (tên hàm theo sau là "(")
        if (!isP(this.toks[j + 1], "(")) out.push(t.v);
        expectName = false;
      } else expectName = false;
    }
    this.i = end;
    return out;
  }
}

function qualified(c: Cursor): { name: string; schema?: string } | undefined {
  if (!isName(c.cur)) return undefined;
  let name = c.cur!.v;
  let schema: string | undefined;
  c.i++;
  while (isP(c.cur, ".") && isName(c.peek())) {
    schema = schema ? `${schema}.${name}` : name;
    name = c.peek()!.v;
    c.i += 2;
  }
  return { name, schema };
}

const ACTION_WORDS = ["cascade", "restrict", "no action", "set null", "set default"];

function parseReferences(c: Cursor): Omit<RawForeignKey, "columns" | "name"> | undefined {
  // đứng sau từ `references`
  const target = qualified(c);
  if (!target) return undefined;
  let refColumns: string[] = [];
  if (isP(c.cur, "(")) refColumns = c.nameList();
  const out: Omit<RawForeignKey, "columns" | "name"> = { refTable: target.name, refColumns };
  for (;;) {
    if (isW(c.cur, "match") && c.peek()) {
      c.i += 2;
    } else if (isW(c.cur, "on") && (isW(c.peek(), "delete") || isW(c.peek(), "update"))) {
      const which = c.peek()!.v;
      c.i += 2;
      let action: string | undefined;
      for (const a of ACTION_WORDS) {
        const parts = a.split(" ");
        if (parts.every((p, k) => isW(c.toks[c.i + k], p))) {
          action = a.toUpperCase();
          c.i += parts.length;
          if (a === "set null" || a === "set default") if (isP(c.cur, "(")) c.i = c.skipGroup();
          break;
        }
      }
      if (action && action !== "NO ACTION") {
        if (which === "delete") out.onDelete = action;
        else out.onUpdate = action;
      }
    } else if (isW(c.cur, "not") && isW(c.peek(), "deferrable")) {
      c.i += 2;
    } else if (isW(c.cur, "deferrable")) {
      c.i++;
    } else if (isW(c.cur, "initially")) {
      c.i += 2;
    } else break;
  }
  return out;
}

// ---------- CREATE TABLE ----------
interface TableBuild {
  raw: RawTable;
  line: number;
}

function normalizeType(s: string): string {
  return s.replace(/\s+/g, " ").replace(/\s*\(\s*/g, "(").replace(/\s*,\s*/g, ",").replace(/\s*\)/g, ")").replace(/\s*\[\s*/g, "[").replace(/\s*\]/g, "]").trim();
}

function parseTableConstraint(c: Cursor, t: RawTable): boolean {
  let name: string | undefined;
  if (isW(c.cur, "constraint") && isName(c.peek())) {
    name = c.peek()!.v;
    c.i += 2;
  }
  if (isW(c.cur, "primary") && isW(c.peek(), "key")) {
    c.i += 2;
    if (isP(c.cur, "(")) t.primaryKey = c.nameList();
    return true;
  }
  if (isW(c.cur, "unique")) {
    c.i++;
    c.eatWord("key");
    c.eatWord("index");
    if (isName(c.cur) && isP(c.peek(), "(")) c.i++;
    if (isP(c.cur, "(")) (t.uniques ??= []).push(c.nameList());
    return true;
  }
  if (isW(c.cur, "foreign") && isW(c.peek(), "key")) {
    c.i += 2;
    if (isName(c.cur) && isP(c.peek(), "(")) c.i++;
    const cols = isP(c.cur, "(") ? c.nameList() : [];
    if (c.eatWord("references")) {
      const ref = parseReferences(c);
      if (ref) (t.foreignKeys ??= []).push({ ...(name ? { name } : {}), columns: cols, ...ref });
    }
    return true;
  }
  if (isW(c.cur, "check")) {
    c.i++;
    if (isP(c.cur, "(")) {
      const from = c.i;
      c.i = c.skipGroup();
      (t.checks ??= []).push({ ...(name ? { name } : {}), expression: c.text(from, c.i) });
    }
    return true;
  }
  return false;
}

function parseColumn(c: Cursor): ColumnInfo & { _fk?: Omit<RawForeignKey, "columns"> ; _checks: CheckInfo[] } | undefined {
  if (!isName(c.cur)) return undefined;
  const name = c.cur!.v;
  c.i++;
  const typeFrom = c.i;
  let depth = 0;
  while (c.i < c.toks.length) {
    const t = c.cur!;
    if (isP(t, "(") || isP(t, "[")) depth++;
    else if (isP(t, ")") || isP(t, "]")) depth--;
    else if (depth <= 0 && t.k === "word" && COLUMN_STOPS.has(t.v)) break;
    c.i++;
  }
  const column: ColumnInfo & { _fk?: Omit<RawForeignKey, "columns">; _checks: CheckInfo[] } = {
    name,
    type: normalizeType(c.text(typeFrom, c.i)) || "(không rõ)",
    nullable: true,
    primaryKey: false,
    unique: false,
    _checks: [],
  };
  while (c.i < c.toks.length) {
    const t = c.cur!;
    if (isW(t, "constraint") && isName(c.peek())) {
      c.i += 2;
    } else if (isW(t, "not") && isW(c.peek(), "null")) {
      column.nullable = false;
      c.i += 2;
    } else if (isW(t, "null")) {
      column.nullable = true;
      c.i++;
    } else if (isW(t, "default")) {
      c.i++;
      const from = c.i;
      let d = 0;
      while (c.i < c.toks.length) {
        const x = c.cur!;
        if (isP(x, "(") || isP(x, "[")) d++;
        else if (isP(x, ")") || isP(x, "]")) d--;
        else if (d <= 0 && x.k === "word" && (DEFAULT_STOPS.has(x.v) || (x.v === "null" && c.i > from))) break;
        c.i++;
      }
      column.default = c.text(from, c.i);
    } else if (isW(t, "primary") && isW(c.peek(), "key")) {
      column.primaryKey = true;
      column.nullable = false;
      c.i += 2;
    } else if (isW(t, "unique")) {
      column.unique = true;
      c.i++;
    } else if (isW(t, "references")) {
      c.i++;
      const ref = parseReferences(c);
      if (ref) column._fk = ref;
    } else if (isW(t, "check")) {
      c.i++;
      if (isP(c.cur, "(")) {
        const from = c.i;
        c.i = c.skipGroup();
        column._checks.push({ expression: c.text(from, c.i) });
      }
    } else if (isW(t, "generated")) {
      c.i++;
      c.eatWord("always");
      if (isW(c.cur, "by") && isW(c.peek(), "default")) c.i += 2;
      if (c.eatWord("as")) {
        if (c.eatWord("identity")) {
          column.identity = true;
          column.nullable = false;
          if (isP(c.cur, "(")) c.i = c.skipGroup();
        } else if (isP(c.cur, "(")) {
          const from = c.i;
          c.i = c.skipGroup();
          column.generated = c.text(from, c.i);
          c.eatWord("stored");
        }
      }
    } else if (isW(t, "auto_increment") || isW(t, "autoincrement")) {
      column.identity = true;
      c.i++;
    } else if (isW(t, "collate")) {
      c.i += 2;
    } else if (isW(t, "comment") && c.peek()?.k === "string") {
      column.comment = c.peek()!.v;
      c.i += 2;
    } else c.i++;
  }
  return column;
}

function parseCreateTable(stmt: Stmt, sql: string, comments: Comment[]): TableBuild | "skip" {
  const c = new Cursor(stmt.toks, sql);
  // CREATE [GLOBAL|LOCAL] [TEMP|TEMPORARY|UNLOGGED] TABLE [IF NOT EXISTS] name
  while (c.i < c.toks.length && !isW(c.cur, "table")) c.i++;
  c.i++;
  if (isW(c.cur, "if") && isW(c.peek(), "not") && isW(c.peek(2), "exists")) c.i += 3;
  const nm = qualified(c);
  if (!nm || !isP(c.cur, "(")) return "skip"; // AS SELECT, PARTITION OF, … không có danh sách cột
  const open = c.i;
  const close = c.skipGroup();
  if (close > c.toks.length || !isP(c.toks[close - 1], ")")) return "skip";

  const raw: RawTable = { name: nm.name, ...(nm.schema ? { schema: nm.schema } : {}), columns: [], primaryKey: [] };
  const fkPending: Array<{ col: string; fk: Omit<RawForeignKey, "columns"> }> = [];

  // chia mục ở dấu phẩy độ sâu 1
  const items: Array<[number, number]> = [];
  let depth = 0;
  let from = open + 1;
  for (let j = open; j < close; j++) {
    const t = c.toks[j];
    if (isP(t, "(") || isP(t, "[")) depth++;
    else if (isP(t, ")") || isP(t, "]")) {
      depth--;
      if (depth === 0 && j === close - 1) {
        if (j > from) items.push([from, j]);
      }
    } else if (isP(t, ",") && depth === 1) {
      if (j > from) items.push([from, j]);
      from = j + 1;
    }
  }

  for (const [a, b] of items) {
    const sub = new Cursor(c.toks.slice(a, b), sql);
    if (startsTableConstraint(sub.toks)) {
      if (!parseTableConstraint(sub, raw)) {
        /* KEY / INDEX (MySQL), LIKE, EXCLUDE: bỏ */
      }
      continue;
    }
    const col = parseColumn(sub);
    if (!col) continue;
    const { _fk, _checks, ...info } = col;
    if (raw.columns.length >= LIMITS.MAX_COLUMNS_PER_TABLE) throw new DdlError("too_many_columns", `Bảng ${raw.name} có quá ${LIMITS.MAX_COLUMNS_PER_TABLE} cột.`);
    // ghi chú -- : cuối dòng của mục, hoặc các dòng chú thích ngay phía trên mục
    const firstLine = c.toks[a].line;
    const lastLine = c.toks[b - 1].line;
    const trailing = comments.find((cm) => cm.trailing && cm.line === lastLine && cm.text);
    const above = aboveComment(comments, firstLine);
    if (!info.comment) {
      const text = trailing?.text ?? above;
      if (text) info.comment = text;
    }
    if (info.primaryKey) raw.primaryKey = raw.primaryKey.length > 0 ? raw.primaryKey : [info.name];
    raw.columns.push(info);
    if (_fk) fkPending.push({ col: info.name, fk: _fk });
    if (_checks.length) (raw.checks ??= []).push(..._checks);
    if (info.unique) (raw.uniques ??= []).push([info.name]);
  }
  for (const { col, fk } of fkPending) (raw.foreignKeys ??= []).push({ columns: [col], ...fk });

  // MySQL: COMMENT='x' sau dấu đóng
  for (let j = close; j < c.toks.length; j++) {
    if (isW(c.toks[j], "comment")) {
      const s = c.toks[j + 1]?.k === "string" ? c.toks[j + 1] : isP(c.toks[j + 1], "=") && c.toks[j + 2]?.k === "string" ? c.toks[j + 2] : undefined;
      if (s) raw.comment = s.v;
    }
  }
  return { raw, line: stmt.toks[0].line };
}

/** Dòng chú thích `--` liên tiếp ngay phía trên `line` (không có dòng trống), bỏ dòng trang trí. */
function aboveComment(comments: Comment[], line: number): string | undefined {
  const parts: string[] = [];
  let want = line - 1;
  for (;;) {
    const cm = comments.find((x) => !x.trailing && x.line === want);
    if (!cm) break;
    parts.unshift(cm.text);
    want--;
  }
  const text = parts.join(" ").trim();
  if (!text) return undefined;
  if (/^[=\-*#~_+.\s]{3,}/.test(text) || /^[=\-*#~_+.\s]+$/.test(text)) return undefined;
  return text;
}

// ---------- Các câu lệnh khác ----------
function parseCreateIndex(stmt: Stmt, sql: string): { table: string; index: IndexInfo } | undefined {
  const c = new Cursor(stmt.toks, sql);
  c.i = 1;
  c.eatWord("or");
  const unique = c.eatWord("unique");
  if (!c.eatWord("index")) return undefined;
  c.eatWord("concurrently");
  if (isW(c.cur, "if") && isW(c.peek(), "not")) c.i += 3;
  let name = "";
  if (isName(c.cur) && !isW(c.cur, "on")) {
    name = c.cur!.v;
    c.i++;
  }
  if (!c.eatWord("on")) return undefined;
  c.eatWord("only");
  const tbl = qualified(c);
  if (!tbl) return undefined;
  let method = "btree";
  if (c.eatWord("using") && isName(c.cur)) {
    method = c.cur!.v;
    c.i++;
  }
  if (!isP(c.cur, "(")) return undefined;
  const columns = c.nameList();
  let predicate: string | undefined;
  for (let j = c.i; j < c.toks.length; j++) {
    if (isW(c.toks[j], "where")) {
      predicate = c.text(j + 1, c.toks.length);
      break;
    }
  }
  return {
    table: tbl.name,
    index: {
      name: name || `${tbl.name}_${columns.join("_")}_idx`,
      columns,
      unique,
      primary: false,
      method,
      ...(predicate ? { predicate } : {}),
      definition: c.text(0, c.toks.length),
    },
  };
}

function parseCreateView(stmt: Stmt, sql: string): ViewInfo | undefined {
  const c = new Cursor(stmt.toks, sql);
  while (c.i < c.toks.length && !isW(c.cur, "view")) c.i++;
  c.i++;
  if (isW(c.cur, "if") && isW(c.peek(), "not")) c.i += 3;
  const nm = qualified(c);
  if (!nm) return undefined;
  const columns: ViewInfo["columns"] = [];
  if (isP(c.cur, "(")) for (const n of c.nameList()) columns.push({ name: n, type: "(không rõ)" });
  while (c.i < c.toks.length && !isW(c.cur, "as")) c.i++;
  const definition = c.text(c.i + 1, c.toks.length).replace(/;\s*$/, "").trim();
  return { name: nm.name, columns, ...(definition ? { definition } : {}) };
}

function parseCreateEnum(stmt: Stmt, sql: string): EnumInfo | undefined {
  const c = new Cursor(stmt.toks, sql);
  c.i = 2; // CREATE TYPE
  const nm = qualified(c);
  if (!nm || !c.eatWord("as") || !c.eatWord("enum") || !isP(c.cur, "(")) return undefined;
  const end = c.skipGroup();
  const values: string[] = [];
  for (let j = c.i; j < end; j++) if (c.toks[j].k === "string") values.push(c.toks[j].v);
  return { name: nm.name, values };
}

const CREATE_MODIFIERS = new Set(["or", "replace", "global", "local", "temp", "temporary", "unlogged", "unique", "materialized", "recursive"]);

/** Loại đối tượng của câu CREATE: từ đầu tiên sau các từ bổ nghĩa. */
function objectKind(stmt: Stmt): string | undefined {
  let i = 1;
  while (stmt.toks[i]?.k === "word" && CREATE_MODIFIERS.has(stmt.toks[i].v)) i++;
  return stmt.toks[i]?.k === "word" ? stmt.toks[i].v : undefined;
}

// ---------- Điểm vào ----------
export function parseDdl(sql: string): DdlParse {
  if (sql.length > LIMITS.MAX_DDL_BYTES || Buffer.byteLength(sql, "utf8") > LIMITS.MAX_DDL_BYTES) {
    throw new DdlError("too_large", `Tệp DDL quá lớn (tối đa ${LIMITS.MAX_DDL_BYTES} byte).`);
  }
  const { toks, comments } = tokenize(sql);
  const { stmts } = splitStatements(toks);
  const warnings: string[] = [];
  let skipped = 0;

  const tables: TableBuild[] = [];
  const byLower = new Map<string, RawTable>();
  const views: ViewInfo[] = [];
  const enums: EnumInfo[] = [];
  const pendingIndexes: Array<{ table: string; index: IndexInfo }> = [];
  const alters: Stmt[] = [];
  const tableComments: Array<{ kind: string; target: string[]; text: string | undefined }> = [];

  for (const stmt of stmts) {
    const first = stmt.toks[0];
    if (stmt.broken) {
      warnings.push(`Bỏ qua một câu lệnh có ngoặc không đóng (dòng ${first.line}).`);
      skipped++;
      continue;
    }
    if (first.k !== "word") {
      skipped++;
      continue;
    }
    if (first.v === "create") {
      const kind = objectKind(stmt);
      if (kind === "table") {
        const built = parseCreateTable(stmt, sql, comments);
        if (built === "skip") {
          skipped++;
          continue;
        }
        const key = built.raw.name.toLowerCase();
        if (byLower.has(key)) {
          warnings.push(`Trùng tên bảng ${built.raw.name} (dòng ${built.line}): giữ bảng đầu tiên.`);
          continue;
        }
        if (tables.length >= LIMITS.MAX_TABLES) throw new DdlError("too_many_tables", `DDL có quá ${LIMITS.MAX_TABLES} bảng.`);
        const above = aboveComment(comments, built.line);
        if (above && !built.raw.comment) built.raw.comment = above;
        tables.push(built);
        byLower.set(key, built.raw);
        continue;
      }
      if (kind === "view") {
        const v = parseCreateView(stmt, sql);
        if (v) views.push(v);
        else skipped++;
        continue;
      }
      if (kind === "type") {
        const e = parseCreateEnum(stmt, sql);
        if (e) enums.push(e);
        else skipped++;
        continue;
      }
      if (kind === "index") {
        const ix = parseCreateIndex(stmt, sql);
        if (ix) pendingIndexes.push(ix);
        else skipped++;
        continue;
      }
      skipped++;
    } else if (first.v === "alter") {
      alters.push(stmt);
    } else if (first.v === "comment") {
      const c = new Cursor(stmt.toks, sql);
      c.i = 2; // COMMENT ON
      const kind: string[] = [];
      while (c.i < c.toks.length && c.cur!.k === "word" && !isW(c.cur, "is") && kind.length < 2 && ["table", "column", "view", "materialized", "type", "schema", "index", "function"].includes(c.cur!.v)) {
        kind.push(c.cur!.v);
        c.i++;
      }
      const target: string[] = [];
      while (isName(c.cur)) {
        target.push(c.cur!.v);
        c.i++;
        if (isP(c.cur, ".")) c.i++;
        else break;
      }
      if (c.eatWord("is")) {
        const s = c.cur;
        tableComments.push({ kind: kind[kind.length - 1] ?? "", target, text: s?.k === "string" ? s.v : undefined });
      } else skipped++;
    } else {
      skipped++;
    }
  }

  // ALTER TABLE … ADD [CONSTRAINT] …
  for (const stmt of alters) {
    const c = new Cursor(stmt.toks, sql);
    c.i = 1;
    if (!c.eatWord("table")) {
      skipped++;
      continue;
    }
    c.eatWord("only");
    if (isW(c.cur, "if") && isW(c.peek(), "exists")) c.i += 2;
    const nm = qualified(c);
    const table = nm ? byLower.get(nm.name.toLowerCase()) : undefined;
    if (!table || !c.eatWord("add")) {
      skipped++;
      continue;
    }
    if (!parseTableConstraint(c, table)) skipped++;
  }

  for (const { table, index } of pendingIndexes) {
    const t = byLower.get(table.toLowerCase());
    if (t) (t.indexes ??= []).push(index);
    else skipped++;
  }

  for (const cm of tableComments) {
    if (cm.text === undefined) continue;
    const last = (n: number) => cm.target[cm.target.length - n];
    if (cm.kind === "table") {
      const t = byLower.get((last(1) ?? "").toLowerCase());
      if (t) t.comment = cm.text;
    } else if (cm.kind === "column") {
      const t = byLower.get((last(2) ?? "").toLowerCase());
      const col = t?.columns.find((x) => x.name.toLowerCase() === (last(1) ?? "").toLowerCase());
      if (col) col.comment = cm.text;
    } else if (cm.kind === "view") {
      const v = views.find((x) => x.name.toLowerCase() === (last(1) ?? "").toLowerCase());
      if (v) v.comment = cm.text;
    } else if (cm.kind === "type") {
      const e = enums.find((x) => x.name.toLowerCase() === (last(1) ?? "").toLowerCase());
      if (e) e.comment = cm.text;
    }
  }

  // REFERENCES không nêu cột: lấy khoá chính của bảng được trỏ tới
  for (const { raw } of tables) {
    for (const fk of raw.foreignKeys ?? []) {
      if (fk.refColumns.length === 0) fk.refColumns = byLower.get(fk.refTable.toLowerCase())?.primaryKey ?? [];
    }
  }

  return { tables: tables.map((t) => t.raw), views, enums, warnings, skippedStatements: skipped };
}

/** Tách văn bản SQL thành từng câu lệnh (đúng văn bản gốc, bỏ ghi chú giữa các câu và câu rỗng). Dùng cho script seed. */
export function splitSqlStatements(sql: string): string[] {
  const { toks } = tokenize(sql);
  const { stmts } = splitStatements(toks);
  return stmts.map((s) => sql.slice(s.toks[0].start, s.toks[s.toks.length - 1].end).trim()).filter((s) => s !== "");
}
