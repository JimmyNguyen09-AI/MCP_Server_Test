import { describe, expect, it } from "vitest";
import { CATALOG_QUERIES, listRelationNames, loadCatalog, toStrArray } from "@/servers/db/catalog";
import { FakeDb, miniCatalogAnswer } from "../helpers/fake-db";
import { table } from "../helpers/mini-model";

describe("loadCatalog (MCP-010…012)", () => {
  it("MỘT lượt readOnly với 6 truy vấn, mỗi truy vấn có tham số $1 = schema và không nối schema vào SQL", async () => {
    const db = new FakeDb(miniCatalogAnswer);
    await loadCatalog(db, "jn_mock");
    expect(db.calls).toHaveLength(1);
    expect(db.calls[0].map((c) => c.text)).toEqual(Object.values(CATALOG_QUERIES).map((c) => c.text));
    for (const c of db.calls[0]) {
      expect(c.params).toEqual(["jn_mock"]);
      expect(c.text).toContain("$1");
      expect(c.text).not.toContain("jn_mock");
    }
  });

  it("ánh xạ bảng, cột, khoá chính / unique / ngoại / check, chỉ mục, view, enum", async () => {
    const m = await loadCatalog(new FakeDb(miniCatalogAnswer), "jn_mock");
    expect(m.source).toBe("schema jn_mock (Postgres)");
    expect(m.tables.map((t) => t.name)).toEqual(["hr_departments", "hr_employees"]);

    const dept = table(m, "hr_departments");
    expect(dept).toMatchObject({ group: "Nhân sự", description: "Phòng ban.", primaryKey: ["id"], approxRows: 12 });
    expect(dept.columns[0]).toMatchObject({ name: "id", nullable: false, primaryKey: true, identity: true });
    expect(dept.foreignKeys).toEqual([
      { name: "fk_dept_parent", columns: ["parent_id"], refTable: "hr_departments", refColumns: ["id"], nullable: true, onDelete: "SET NULL" },
    ]);

    const emp = table(m, "hr_employees");
    expect(emp.approxRows).toBeUndefined(); // reltuples = -1: chưa có thống kê
    expect(emp.uniques).toEqual([["email"]]);
    expect(emp.columns.find((c) => c.name === "email")?.unique).toBe(true);
    expect(emp.columns.find((c) => c.name === "status")).toMatchObject({ enumValues: ["active", "on_leave", "left"], default: "'active'::employee_status" });
    expect(emp.columns.find((c) => c.name === "name_len")).toMatchObject({ generated: "length(full_name)" });
    expect(emp.columns.find((c) => c.name === "name_len")?.default).toBeUndefined();
    expect(emp.checks).toEqual([{ name: "chk_email", expression: "((email ~~ '%@%'::text))" }]);
    expect(emp.foreignKeys[0]).toMatchObject({ onDelete: "CASCADE", nullable: false });
    expect(emp.foreignKeys[0].onUpdate).toBeUndefined(); // NO ACTION = mặc định, bỏ cho gọn
    expect(emp.indexes?.find((i) => i.name === "ix_emp_active")).toMatchObject({ columns: ["department_id"], predicate: "(status = 'active'::employee_status)", unique: false });
    expect(dept.referencedBy.map((r) => r.table).sort()).toEqual(["hr_departments", "hr_employees"]);

    expect(m.views).toHaveLength(1);
    expect(m.views[0]).toMatchObject({ name: "hr_v_headcount", group: "Nhân sự", description: "Số nhân viên theo phòng ban." });
    expect(m.views[0].columns.map((c) => c.name)).toEqual(["department_id", "headcount"]);
    expect(m.enums).toEqual([{ name: "employee_status", values: ["active", "on_leave", "left"] }]);
  });

  it("cột của view không lẫn vào bảng", async () => {
    const m = await loadCatalog(new FakeDb(miniCatalogAnswer), "jn_mock");
    expect(m.tables.flatMap((t) => t.columns).some((c) => c.name === "headcount")).toBe(false);
  });

  it("lỗi từ DbClient được ném nguyên cho tầng công cụ xử lý", async () => {
    const db = new FakeDb(() => new Error("boom"));
    await expect(loadCatalog(db, "jn_mock")).rejects.toThrow("boom");
  });
});

describe("toStrArray / listRelationNames", () => {
  it("nhận mảng thật và chuỗi {a,b}", () => {
    expect(toStrArray(["a", "b"])).toEqual(["a", "b"]);
    expect(toStrArray("{a,b}")).toEqual(["a", "b"]);
    expect(toStrArray('{"a b",c}')).toEqual(["a b", "c"]);
    expect(toStrArray("{}")).toEqual([]);
    expect(toStrArray(null)).toEqual([]);
  });
  it("tên bảng / view cho danh sách cho phép đi qua tham số", async () => {
    const db = new FakeDb(miniCatalogAnswer);
    expect(await listRelationNames(db, "jn_mock")).toEqual(["hr_departments", "hr_employees", "hr_v_headcount"]);
    expect(db.queries[0].params).toEqual(["jn_mock"]);
  });
});
