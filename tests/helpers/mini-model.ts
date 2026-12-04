import type { ColumnInfo, StructureModel, TableDetail } from "@/lib/structure/types";
import { finalizeModel, type RawTable } from "@/lib/structure/model";

export const col = (name: string, type: string, extra: Partial<ColumnInfo> = {}): ColumnInfo => ({
  name,
  type,
  nullable: true,
  primaryKey: false,
  unique: false,
  ...extra,
});

/** Mô hình nhỏ của một công ty giả: 7 bảng, 2 nhóm, có tự tham chiếu, bảng nối, khoá ngoại cho phép NULL. */
export function miniModel(): StructureModel {
  const tables: RawTable[] = [
    {
      name: "hr_departments",
      comment: "[Nhân sự] Phòng ban, có phòng ban cha.",
      columns: [
        col("id", "bigint", { nullable: false, primaryKey: true }),
        col("name", "text", { nullable: false, comment: "Tên phòng ban" }),
        col("parent_id", "bigint"),
      ],
      primaryKey: ["id"],
      foreignKeys: [{ name: "fk_dept_parent", columns: ["parent_id"], refTable: "hr_departments", refColumns: ["id"] }],
    },
    {
      name: "hr_employees",
      comment: "[Nhân sự] Nhân viên.",
      approxRows: 420,
      columns: [
        col("id", "bigint", { nullable: false, primaryKey: true }),
        col("department_id", "bigint", { nullable: false }),
        col("manager_id", "bigint"),
        col("status", "employee_status", { nullable: false, default: "'active'::employee_status" }),
        col("email", "text", { nullable: false, unique: true }),
      ],
      primaryKey: ["id"],
      uniques: [["email"]],
      foreignKeys: [
        { name: "fk_emp_dept", columns: ["department_id"], refTable: "hr_departments", refColumns: ["id"], onDelete: "RESTRICT" },
        { name: "fk_emp_manager", columns: ["manager_id"], refTable: "hr_employees", refColumns: ["id"], onDelete: "SET NULL" },
      ],
    },
    {
      name: "hr_skills",
      comment: "[Nhân sự] Kỹ năng.",
      columns: [col("id", "bigint", { nullable: false, primaryKey: true }), col("name", "text", { nullable: false })],
      primaryKey: ["id"],
    },
    {
      name: "hr_employee_skills",
      comment: "[Nhân sự] Bảng nối nhân viên - kỹ năng.",
      columns: [
        col("employee_id", "bigint", { nullable: false, primaryKey: true }),
        col("skill_id", "bigint", { nullable: false, primaryKey: true }),
        col("level", "smallint"),
      ],
      primaryKey: ["employee_id", "skill_id"],
      foreignKeys: [
        { name: "fk_es_emp", columns: ["employee_id"], refTable: "hr_employees", refColumns: ["id"], onDelete: "CASCADE" },
        { name: "fk_es_skill", columns: ["skill_id"], refTable: "hr_skills", refColumns: ["id"], onDelete: "CASCADE" },
      ],
    },
    {
      name: "pm_projects",
      comment: "[Dự án] Dự án.",
      columns: [col("id", "bigint", { nullable: false, primaryKey: true }), col("owner_id", "bigint")],
      primaryKey: ["id"],
      foreignKeys: [{ name: "fk_proj_owner", columns: ["owner_id"], refTable: "hr_employees", refColumns: ["id"] }],
    },
    {
      name: "pm_issues",
      comment: "[Dự án] Issue.",
      approxRows: 5000,
      columns: [
        col("id", "bigint", { nullable: false, primaryKey: true }),
        col("project_id", "bigint", { nullable: false }),
        col("assignee_id", "bigint"),
        col("labels", "text[]"),
        col("meta", "jsonb", { default: "'{}'::jsonb" }),
      ],
      primaryKey: ["id"],
      foreignKeys: [
        { name: "fk_issue_project", columns: ["project_id"], refTable: "pm_projects", refColumns: ["id"] },
        { name: "fk_issue_assignee", columns: ["assignee_id"], refTable: "hr_employees", refColumns: ["id"] },
      ],
    },
    {
      name: "sys_audit_log",
      comment: "Nhật ký kiểm toán (không có thẻ nhóm).",
      columns: [col("id", "bigint", { nullable: false, primaryKey: true }), col("actor_id", "bigint")],
      primaryKey: ["id"],
    },
  ];
  return finalizeModel({
    source: "mini",
    schema: "jn_mock",
    tables,
    views: [
      {
        name: "pm_v_workload",
        comment: "[Dự án] Tải công việc theo người.",
        columns: [
          { name: "employee_id", type: "bigint" },
          { name: "open_issues", type: "bigint" },
        ],
        definition: "SELECT assignee_id AS employee_id, count(*) AS open_issues FROM pm_issues GROUP BY assignee_id",
      },
    ],
    enums: [{ name: "employee_status", values: ["active", "on_leave", "left"] }],
    warnings: [],
  });
}

export function table(model: StructureModel, name: string): TableDetail {
  const t = model.tables.find((x) => x.name === name);
  if (!t) throw new Error("test: không có bảng " + name);
  return t;
}
