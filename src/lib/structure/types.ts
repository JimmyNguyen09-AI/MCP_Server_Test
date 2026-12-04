// Kiểu cấu trúc dùng chung của server `db` (Postgres) và `schema` (DDL): cùng hình dạng để ERD / tài liệu dùng một cách.
export interface ColumnInfo {
  name: string;
  type: string;
  nullable: boolean;
  default?: string;
  primaryKey: boolean;
  unique: boolean;
  comment?: string;
  /** Nhãn của kiểu enum (cột enum hoặc mảng enum). */
  enumValues?: string[];
  /** Cột identity (GENERATED … AS IDENTITY). */
  identity?: boolean;
  /** Cột sinh (GENERATED ALWAYS AS (biểu thức) STORED): biểu thức. */
  generated?: string;
}

export interface ForeignKeyInfo {
  name?: string;
  columns: string[];
  refTable: string;
  refColumns: string[];
  /** Mọi cột khoá ngoại đều cho phép NULL. */
  nullable: boolean;
  onDelete?: string;
  onUpdate?: string;
  /** Bảng được trỏ tới không có trong nguồn. */
  unresolved?: boolean;
}

export interface IndexInfo {
  name: string;
  columns: string[];
  unique: boolean;
  primary: boolean;
  method: string;
  /** Điều kiện của chỉ mục một phần. */
  predicate?: string;
  definition: string;
}

export interface CheckInfo {
  name?: string;
  expression: string;
}

export interface TableDetail {
  name: string;
  schema?: string;
  comment?: string;
  /** Nhóm (mảng) lấy từ thẻ đầu comment: "[Nhân sự] Mô tả…". */
  group?: string;
  /** Comment đã bỏ thẻ nhóm. */
  description?: string;
  columns: ColumnInfo[];
  primaryKey: string[];
  uniques: string[][];
  checks: CheckInfo[];
  /** Khoá ngoại ĐI (từ bảng này). */
  foreignKeys: ForeignKeyInfo[];
  /** Khoá ngoại ĐẾN (từ bảng khác trỏ vào bảng này). */
  referencedBy: Array<{ table: string; columns: string[]; refColumns: string[]; name?: string; nullable: boolean }>;
  indexes?: IndexInfo[];
  /** Số dòng ước tính từ thống kê của Postgres (không phải dữ liệu). */
  approxRows?: number;
  /** Bảng nối nhiều-nhiều (khoá chính gồm toàn cột khoá ngoại, ≥ 2 khoá ngoại). */
  junction?: boolean;
}

export interface TableSummary {
  name: string;
  group?: string;
  description?: string;
  columns: number;
  primaryKey: string[];
  approxRows?: number;
  junction?: boolean;
}

export interface ViewInfo {
  name: string;
  comment?: string;
  group?: string;
  description?: string;
  columns: Array<{ name: string; type: string; comment?: string }>;
  /** Câu SELECT định nghĩa view (cấu trúc, không phải dữ liệu). */
  definition?: string;
}

export interface EnumInfo {
  name: string;
  values: string[];
  comment?: string;
}

export interface Relation {
  name?: string;
  from: { table: string; columns: string[] };
  to: { table: string; columns: string[] };
  nullable: boolean;
  onDelete?: string;
  onUpdate?: string;
  cardinality: "many-to-one" | "one-to-one";
  /** Cạnh xuất phát từ bảng nối nhiều-nhiều. */
  junction?: boolean;
  unresolved?: boolean;
}

export interface ManyToMany {
  via: string;
  a: string;
  b: string;
}

export interface StructureModel {
  /** Tên nguồn hiển thị (tên tệp hoặc "schema <tên> (Postgres)"). */
  source: string;
  schema?: string;
  tables: TableDetail[];
  views: ViewInfo[];
  enums: EnumInfo[];
  warnings: string[];
}
