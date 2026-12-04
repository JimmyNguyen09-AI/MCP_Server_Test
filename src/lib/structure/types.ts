// Kiểu cấu trúc dùng chung của server `db` (Postgres) và `schema` (DDL): cùng hình dạng để ERD / tài liệu dùng một cách.
export interface ColumnInfo {
  name: string;
  type: string;
  nullable: boolean;
  default?: string;
  primaryKey: boolean;
  unique: boolean;
  comment?: string;
  /** Chỉ `db`: nhãn của kiểu enum. */
  enumValues?: string[];
  /** Chỉ `db`: cột identity / generated. */
  identity?: boolean;
}

export interface ForeignKeyInfo {
  name?: string;
  columns: string[];
  refTable: string;
  refColumns: string[];
  onDelete?: string;
  onUpdate?: string;
  /** Chỉ `schema`: bảng được trỏ tới không có trong DDL. */
  unresolved?: boolean;
}

export interface IndexInfo {
  name: string;
  columns: string[];
  unique: boolean;
  primary: boolean;
  method: string;
  definition: string;
}

export interface TableDetail {
  name: string;
  schema?: string;
  kind: "table" | "view";
  comment?: string;
  columns: ColumnInfo[];
  primaryKey: string[];
  uniques: string[][];
  foreignKeys: ForeignKeyInfo[];
  /** Chỉ `db`. */
  indexes?: IndexInfo[];
  referencedBy: Array<{ table: string; columns: string[] }>;
}

export interface TableSummary {
  name: string;
  kind: "table" | "view";
  columns: number;
  primaryKey: string[];
  /** Chỉ `db`: số dòng ước tính từ thống kê (không phải dữ liệu). */
  approxRows?: number;
  comment?: string;
}

export interface Relation {
  name?: string;
  from: { table: string; columns: string[] };
  to: { table: string; columns: string[] };
  onDelete?: string;
  onUpdate?: string;
  cardinality: "many-to-one" | "one-to-one";
  unresolved?: boolean;
}
