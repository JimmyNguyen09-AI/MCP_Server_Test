import { describe, expect, it } from "vitest";
import {
  buildManyToMany,
  buildRelations,
  findTable,
  finalizeModel,
  foldVi,
  neighborhood,
  parseGroupTag,
  suggestNames,
} from "@/lib/structure/model";
import { miniModel, table } from "../helpers/mini-model";

describe("foldVi / parseGroupTag", () => {
  it("bỏ dấu tiếng Việt, đ → d, về chữ thường", () => {
    expect(foldVi("Nhân viên Đào tạo")).toBe("nhan vien dao tao");
  });
  it("tách thẻ nhóm ở đầu comment", () => {
    expect(parseGroupTag("[Nhân sự] Phòng ban.")).toEqual({ group: "Nhân sự", description: "Phòng ban." });
    expect(parseGroupTag("Không có thẻ")).toEqual({ description: "Không có thẻ" });
    expect(parseGroupTag("[ ] rỗng")).toEqual({ description: "[ ] rỗng" });
    expect(parseGroupTag(undefined)).toEqual({});
  });
});

describe("finalizeModel", () => {
  const m = miniModel();
  it("suy nhóm và mô tả từ comment; bảng không thẻ không có nhóm", () => {
    expect(table(m, "hr_employees")).toMatchObject({ group: "Nhân sự", description: "Nhân viên." });
    expect(table(m, "sys_audit_log").group).toBeUndefined();
  });
  it("suy referencedBy (khoá ngoại ĐẾN), kể cả tự tham chiếu", () => {
    const refs = table(m, "hr_employees").referencedBy.map((r) => `${r.table}.${r.columns.join(",")}`).sort();
    expect(refs).toEqual(["hr_employee_skills.employee_id", "hr_employees.manager_id", "pm_issues.assignee_id", "pm_projects.owner_id"]);
  });
  it("khoá ngoại có cờ nullable theo cột", () => {
    const fks = table(m, "hr_employees").foreignKeys;
    expect(fks.find((f) => f.name === "fk_emp_dept")?.nullable).toBe(false);
    expect(fks.find((f) => f.name === "fk_emp_manager")?.nullable).toBe(true);
  });
  it("nhận ra bảng nối nhiều-nhiều", () => {
    expect(table(m, "hr_employee_skills").junction).toBe(true);
    expect(table(m, "hr_employees").junction).toBeUndefined();
  });
  it("cột enum nhận nhãn, kể cả mảng enum; cột khoá chính / unique đúng", () => {
    expect(table(m, "hr_employees").columns.find((c) => c.name === "status")?.enumValues).toEqual(["active", "on_leave", "left"]);
    expect(table(m, "hr_employees").columns.find((c) => c.name === "email")?.unique).toBe(true);
    expect(table(m, "hr_employees").columns.find((c) => c.name === "id")?.primaryKey).toBe(true);
  });
  it("khoá ngoại trỏ bảng không có được đánh dấu unresolved và có cảnh báo", () => {
    const bad = finalizeModel({
      source: "x",
      tables: [
        {
          name: "a",
          columns: [{ name: "b_id", type: "int", nullable: true, primaryKey: false, unique: false }],
          primaryKey: [],
          foreignKeys: [{ columns: ["b_id"], refTable: "khong_co", refColumns: ["id"] }],
        },
      ],
      views: [],
      enums: [],
      warnings: [],
    });
    expect(bad.tables[0].foreignKeys[0].unresolved).toBe(true);
    expect(bad.warnings.join(" ")).toContain("khong_co");
  });
});

describe("findTable / suggestNames", () => {
  const m = miniModel();
  it("khớp đúng, không phân biệt hoa thường khi duy nhất, bỏ tiền tố schema và ngoặc kép", () => {
    expect(findTable(m, "hr_employees")?.name).toBe("hr_employees");
    expect(findTable(m, "HR_Employees")?.name).toBe("hr_employees");
    expect(findTable(m, "jn_mock.hr_employees")?.name).toBe("hr_employees");
    expect(findTable(m, '"hr_employees"')?.name).toBe("hr_employees");
    expect(findTable(m, "khong_co")).toBeUndefined();
    expect(findTable(m, "'; DROP TABLE x; --")).toBeUndefined();
  });
  it("gợi ý tên gần đúng (tối đa 5)", () => {
    expect(suggestNames(m.tables.map((t) => t.name), "employee")).toContain("hr_employees");
    expect(suggestNames(m.tables.map((t) => t.name), "hr_employes")[0]).toBe("hr_employees");
    expect(suggestNames(m.tables.map((t) => t.name), "zzzzzzzzz")).toEqual([]);
    expect(suggestNames(Array.from({ length: 20 }, (_, i) => `t_${i}`), "t_").length).toBeLessThanOrEqual(5);
  });
});

describe("buildRelations / neighborhood / buildManyToMany", () => {
  const m = miniModel();
  const rels = buildRelations(m);
  it("mỗi khoá ngoại là một cạnh, có cardinality, nullable, junction", () => {
    expect(rels).toHaveLength(8);
    const e = rels.find((r) => r.name === "fk_emp_manager")!;
    expect(e).toMatchObject({ from: { table: "hr_employees", columns: ["manager_id"] }, to: { table: "hr_employees", columns: ["id"] }, nullable: true, cardinality: "many-to-one", onDelete: "SET NULL" });
    expect(rels.find((r) => r.name === "fk_es_emp")?.junction).toBe(true);
  });
  it("khoá ngoại trùng khoá chính / unique thì one-to-one", () => {
    const one = finalizeModel({
      source: "x",
      tables: [
        { name: "a", columns: [{ name: "id", type: "int", nullable: false, primaryKey: true, unique: false }], primaryKey: ["id"] },
        { name: "b", columns: [{ name: "a_id", type: "int", nullable: false, primaryKey: true, unique: false }], primaryKey: ["a_id"], foreignKeys: [{ columns: ["a_id"], refTable: "a", refColumns: ["id"] }] },
      ],
      views: [],
      enums: [],
      warnings: [],
    });
    expect(buildRelations(one)[0].cardinality).toBe("one-to-one");
  });
  it("many-to-many suy từ bảng nối", () => {
    expect(buildManyToMany(m)).toEqual([{ via: "hr_employee_skills", a: "hr_employees", b: "hr_skills" }]);
  });
  it("neighborhood: độ sâu 1 chỉ gồm láng giềng trực tiếp, độ sâu 2 gồm thêm một tầng; vô hướng", () => {
    const d1 = neighborhood(rels, "pm_projects", 1);
    expect([...d1].sort()).toEqual(["hr_employees", "pm_issues", "pm_projects"]);
    const d2 = neighborhood(rels, "pm_projects", 2);
    expect(d2.has("hr_departments")).toBe(true);
    expect(d2.has("hr_skills")).toBe(false);
    expect(neighborhood(rels, "khong_co", 2).size).toBe(1);
  });
});
