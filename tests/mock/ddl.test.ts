import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildManyToMany, buildRelations, finalizeModel } from "@/lib/structure/model";
import { parseDdl } from "@/servers/schema/ddl-parser";
import { ddlToModel } from "@/servers/schema/server";

const SQL = readFileSync(join(process.cwd(), "data", "cong-ty.sql"), "utf8");
const GROUPS = ["Nhân sự", "Sản phẩm & kỹ thuật", "Quản lý dự án", "Kinh doanh", "Hạ tầng & tài sản", "Hệ thống"];

describe("data/cong-ty.sql: DDL mock của công ty giả lập (MCP-017, MCP-022)", () => {
  const parsed = parseDdl(SQL);
  const model = ddlToModel(SQL, "cong-ty.sql");

  it("không có INSERT / dữ liệu; mọi câu lệnh đều được nhận ra (không cảnh báo, không bỏ sót)", () => {
    expect(SQL).not.toMatch(/^\s*INSERT\s/im);
    expect(parsed.warnings).toEqual([]);
    expect(parsed.skippedStatements).toBe(0);
  });

  it("48 bảng, 5 view, 29 enum; mọi bảng và view có comment kèm thẻ nhóm đúng danh sách", () => {
    expect(model.tables).toHaveLength(48);
    expect(model.views).toHaveLength(5);
    expect(model.enums).toHaveLength(29);
    for (const t of model.tables) {
      expect(t.group, `${t.name} thiếu thẻ nhóm`).toBeDefined();
      expect(GROUPS, t.name).toContain(t.group);
      expect(t.description, `${t.name} thiếu mô tả`).toBeTruthy();
    }
    for (const v of model.views) expect(GROUPS).toContain(v.group);
    expect(new Set(model.tables.map((t) => t.group))).toEqual(new Set(GROUPS));
  });

  it("tiền tố tên bảng khớp nhóm", () => {
    const prefix: Record<string, string> = { hr: "Nhân sự", eng: "Sản phẩm & kỹ thuật", pm: "Quản lý dự án", crm: "Kinh doanh", ops: "Hạ tầng & tài sản", sys: "Hệ thống" };
    for (const t of model.tables) expect(t.group, t.name).toBe(prefix[t.name.split("_")[0]]);
  });

  it("mọi khoá ngoại trỏ tới bảng có thật; REFERENCES có cột đầy đủ", () => {
    const names = new Set(model.tables.map((t) => t.name));
    for (const t of model.tables) for (const fk of t.foreignKeys) {
      expect(names.has(fk.refTable), `${t.name} → ${fk.refTable}`).toBe(true);
      expect(fk.unresolved).toBeUndefined();
      expect(fk.refColumns.length).toBe(fk.columns.length);
    }
  });

  it("cấu trúc đa dạng cho việc thử công cụ MCP", () => {
    const t = (n: string) => model.tables.find((x) => x.name === n)!;
    // khoá chính kép
    expect(t("hr_employee_skills").primaryKey).toEqual(["employee_id", "skill_id"]);
    expect(t("ops_cloud_costs").primaryKey).toEqual(["account_id", "month", "service"]);
    // tự tham chiếu: cây phòng ban và quản lý
    expect(t("hr_departments").foreignKeys.some((f) => f.refTable === "hr_departments")).toBe(true);
    expect(t("hr_employees").foreignKeys.find((f) => f.name === undefined && f.columns[0] === "manager_id")?.nullable).toBe(true);
    // vòng khoá ngoại phòng ban ↔ nhân viên (qua ALTER TABLE)
    expect(t("hr_departments").foreignKeys.find((f) => f.name === "fk_dept_head")).toMatchObject({ refTable: "hr_employees", nullable: true });
    // bảng nối nhiều-nhiều
    const junctions = model.tables.filter((x) => x.junction).map((x) => x.name).sort();
    expect(junctions).toEqual(["eng_service_dependencies", "hr_employee_skills", "hr_employee_trainings", "pm_issue_labels"]);
    expect(buildManyToMany(model).map((x) => x.via).sort()).toEqual(["hr_employee_skills", "hr_employee_trainings", "pm_issue_labels"]); // eng_service_dependencies nối một bảng với chính nó: không phải quan hệ giữa hai bảng
    // một-một và UNIQUE
    expect(buildRelations(model).find((r) => r.from.table === "eng_postmortems")?.cardinality).toBe("one-to-one");
    expect(t("hr_employees").uniques).toContainEqual(["email"]);
    expect(t("pm_sprints").uniques).toContainEqual(["project_id", "number"]);
    // kiểu đặc biệt
    const col = (tb: string, c: string) => t(tb).columns.find((x) => x.name === c)!;
    expect(col("hr_employees", "profile").type).toBe("jsonb");
    expect(col("eng_products", "tags").type).toBe("text[]");
    expect(col("eng_feature_flags", "id")).toMatchObject({ type: "uuid", default: "gen_random_uuid()" });
    expect(col("hr_contracts", "base_salary").type).toBe("numeric(12,2)");
    expect(col("hr_employees", "created_at").type).toBe("timestamptz"); // giữ nguyên như viết trong DDL (db thì ra "timestamp with time zone")
    expect(col("hr_employees", "status")).toMatchObject({ enumValues: ["probation", "active", "on_leave", "terminated"], default: "'probation'::employee_status" });
    // cột sinh, identity, CHECK
    expect(col("hr_payslips", "net").generated).toBe("(gross - tax - insurance)");
    expect(col("crm_invoice_lines", "amount").generated).toBe("(quantity * unit_price)");
    expect(col("pm_issues", "is_open").generated).toBe("(resolved_at IS NULL)");
    expect(col("hr_departments", "id").identity).toBe(true);
    expect(t("pm_timesheets").checks.length).toBeGreaterThan(0);
    // chỉ mục một phần và duy nhất một phần
    const partial = t("crm_contacts").indexes?.find((i) => i.name === "ux_contacts_primary");
    expect(partial).toMatchObject({ unique: true, columns: ["customer_id"], predicate: "is_primary" });
    expect(t("pm_issues").indexes?.find((i) => i.name === "ix_issues_open_assignee")?.predicate).toBe("resolved_at IS NULL");
    expect(t("hr_employees").indexes?.find((i) => i.name === "ix_employees_profile")?.method).toBe("gin");
  });

  it("comment cột quan trọng có mặt (describe_table có nghĩa)", () => {
    const e = model.tables.find((x) => x.name === "hr_employees")!;
    expect(e.columns.find((c) => c.name === "manager_id")?.comment).toContain("Quản lý trực tiếp");
    const commented = model.tables.flatMap((t) => t.columns).filter((c) => c.comment).length;
    expect(commented).toBeGreaterThanOrEqual(60);
  });

  it("view có câu SELECT và nhóm", () => {
    const v = model.views.find((x) => x.name === "crm_v_revenue_monthly")!;
    expect(v.definition).toContain("sum(p.amount)");
    expect(v.group).toBe("Kinh doanh");
  });

  it("finalizeModel không sinh cảnh báo cho DDL này", () => {
    expect(finalizeModel({ source: "x", ...parsed, warnings: parsed.warnings }).warnings).toEqual([]);
  });
});
