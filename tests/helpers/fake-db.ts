import type { DbClient, DbQuery, Row } from "@/servers/db/client";
import { CATALOG_QUERIES, RELATION_NAMES_QUERY } from "@/servers/db/catalog";

type Answer = (q: DbQuery) => Row[] | Error | undefined;

/** Đồ giả của DbClient: ghi lại mọi truy vấn và trả hàng đóng sẵn. */
export class FakeDb implements DbClient {
  calls: DbQuery[][] = [];
  constructor(private answer: Answer = () => []) {}
  get queries(): DbQuery[] {
    return this.calls.flat();
  }
  async readOnly(queries: DbQuery[]): Promise<Row[][]> {
    this.calls.push(queries);
    return queries.map((q) => {
      const a = this.answer(q);
      if (a instanceof Error) throw a;
      return a ?? [];
    });
  }
}

/** Hàng catalog của một schema nhỏ: 2 bảng, 1 view, 1 enum. Dạng giống kết quả thật của driver (số nguyên lớn là chuỗi). */
export function miniCatalogAnswer(q: DbQuery): Row[] | undefined {
  switch (q.text) {
    case CATALOG_QUERIES.tables.text:
      return [
        { name: "hr_departments", comment: "[Nhân sự] Phòng ban.", approx_rows: 12 },
        { name: "hr_employees", comment: "[Nhân sự] Nhân viên.", approx_rows: -1 },
      ];
    case CATALOG_QUERIES.columns.text:
      return [
        { table_name: "hr_departments", relkind: "r", num: 1, name: "id", type: "bigint", not_null: true, default_expr: null, comment: null, identity: "a", generated: "" },
        { table_name: "hr_departments", relkind: "r", num: 2, name: "parent_id", type: "bigint", not_null: false, default_expr: null, comment: "Phòng ban cha", identity: "", generated: "" },
        { table_name: "hr_employees", relkind: "r", num: 1, name: "id", type: "bigint", not_null: true, default_expr: null, comment: null, identity: "a", generated: "" },
        { table_name: "hr_employees", relkind: "r", num: 2, name: "department_id", type: "bigint", not_null: true, default_expr: null, comment: null, identity: "", generated: "" },
        { table_name: "hr_employees", relkind: "r", num: 3, name: "status", type: "employee_status", not_null: true, default_expr: "'active'::employee_status", comment: null, identity: "", generated: "" },
        { table_name: "hr_employees", relkind: "r", num: 4, name: "full_name", type: "text", not_null: true, default_expr: null, comment: "Họ tên", identity: "", generated: "" },
        { table_name: "hr_employees", relkind: "r", num: 5, name: "name_len", type: "integer", not_null: false, default_expr: "length(full_name)", comment: null, identity: "", generated: "s" },
        { table_name: "hr_employees", relkind: "r", num: 6, name: "email", type: "text", not_null: true, default_expr: null, comment: null, identity: "", generated: "" },
        { table_name: "hr_v_headcount", relkind: "v", num: 1, name: "department_id", type: "bigint", not_null: false, default_expr: null, comment: null, identity: "", generated: "" },
        { table_name: "hr_v_headcount", relkind: "v", num: 2, name: "headcount", type: "bigint", not_null: false, default_expr: null, comment: "Số người", identity: "", generated: "" },
      ];
    case CATALOG_QUERIES.constraints.text:
      return [
        { table_name: "hr_departments", name: "hr_departments_pkey", type: "p", columns: ["id"], ref_table: null, ref_columns: null, on_delete: " ", on_update: " ", definition: "PRIMARY KEY (id)" },
        { table_name: "hr_departments", name: "fk_dept_parent", type: "f", columns: "{parent_id}", ref_table: "hr_departments", ref_columns: "{id}", on_delete: "n", on_update: "a", definition: "FOREIGN KEY (parent_id) REFERENCES hr_departments(id) ON DELETE SET NULL" },
        { table_name: "hr_employees", name: "hr_employees_pkey", type: "p", columns: ["id"], ref_table: null, ref_columns: null, on_delete: " ", on_update: " ", definition: "PRIMARY KEY (id)" },
        { table_name: "hr_employees", name: "hr_employees_email_key", type: "u", columns: ["email"], ref_table: null, ref_columns: null, on_delete: " ", on_update: " ", definition: "UNIQUE (email)" },
        { table_name: "hr_employees", name: "fk_emp_dept", type: "f", columns: ["department_id"], ref_table: "hr_departments", ref_columns: ["id"], on_delete: "c", on_update: "a", definition: "FOREIGN KEY …" },
        { table_name: "hr_employees", name: "chk_email", type: "c", columns: ["email"], ref_table: null, ref_columns: null, on_delete: " ", on_update: " ", definition: "CHECK ((email ~~ '%@%'::text))" },
      ];
    case CATALOG_QUERIES.indexes.text:
      return [
        { table_name: "hr_employees", name: "hr_employees_pkey", is_unique: true, is_primary: true, method: "btree", definition: "CREATE UNIQUE INDEX hr_employees_pkey ON hr_employees USING btree (id)", columns: ["id"], predicate: null },
        { table_name: "hr_employees", name: "ix_emp_active", is_unique: false, is_primary: false, method: "btree", definition: "CREATE INDEX ix_emp_active ON hr_employees USING btree (department_id) WHERE (status = 'active')", columns: ["department_id"], predicate: "(status = 'active'::employee_status)" },
      ];
    case CATALOG_QUERIES.views.text:
      return [{ name: "hr_v_headcount", comment: "[Nhân sự] Số nhân viên theo phòng ban.", definition: " SELECT department_id, count(*) AS headcount FROM hr_employees GROUP BY department_id;" }];
    case CATALOG_QUERIES.enums.text:
      return [{ name: "employee_status", values: "{active,on_leave,left}", comment: null }];
    case RELATION_NAMES_QUERY.text:
      return [{ name: "hr_departments" }, { name: "hr_employees" }, { name: "hr_v_headcount" }];
    default:
      return undefined;
  }
}
