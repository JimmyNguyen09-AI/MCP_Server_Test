import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { INSERT_ORDER, generateSeed } from "../../scripts/mock";
import { TODAY, day } from "../../scripts/mock/dates";
import type { Cell, Row } from "../../scripts/mock/types";
import { ddlToModel } from "@/servers/schema/server";

const model = ddlToModel(readFileSync(join(process.cwd(), "data", "cong-ty.sql"), "utf8"), "cong-ty.sql");
const A = generateSeed();
const data = A.data;
const T = (name: string): Row[] => data[name];
const ids = (name: string) => new Map(T(name).map((r) => [r.id as number, r]));
const d = (v: Cell) => day(String(v).slice(0, 10));
const mins = (v: Cell) => Math.floor(Date.parse(String(v)) / 60000);
const NOW_MIN = TODAY * 1440 + 600;

describe("dữ liệu mock: cấu trúc khớp DDL (MCP-017)", () => {
  it("tất định: cùng hạt giống cho đúng cùng dữ liệu; hạt giống khác cho dữ liệu khác", () => {
    const B = generateSeed();
    expect(JSON.stringify(B)).toBe(JSON.stringify(A));
    expect(JSON.stringify(generateSeed(7).data.hr_employees)).not.toBe(JSON.stringify(data.hr_employees));
  });

  it("đúng 48 bảng, trùng tập bảng của DDL; thứ tự chèn tôn trọng khoá ngoại", () => {
    expect(new Set(Object.keys(data))).toEqual(new Set(model.tables.map((t) => t.name)));
    expect([...INSERT_ORDER].sort()).toEqual(model.tables.map((t) => t.name).sort());
    const pos = new Map(INSERT_ORDER.map((n, i) => [n as string, i]));
    for (const t of model.tables) for (const fk of t.foreignKeys) {
      if (fk.refTable === t.name || fk.name === "fk_dept_head") continue; // tự tham chiếu: hàng cha đi trước trong cùng bảng; vòng khoá ngoại đi qua ctx.post
      expect(pos.get(fk.refTable)!, `${t.name} → ${fk.refTable}`).toBeLessThan(pos.get(t.name)!);
    }
  });

  it("số dòng hợp lý: mỗi bảng có dữ liệu, tổng vài chục nghìn dòng", () => {
    let total = 0;
    for (const t of model.tables) {
      const n = T(t.name).length;
      expect(n, `${t.name} rỗng`).toBeGreaterThan(0);
      total += n;
    }
    expect(total).toBeGreaterThan(20_000);
    expect(total).toBeLessThan(60_000);
  });

  it("mọi cột có trong DDL, cột sinh không bị ghi, cột NOT NULL không mặc định luôn có giá trị", () => {
    for (const t of model.tables) {
      const cols = new Map(t.columns.map((c) => [c.name, c]));
      const required = t.columns.filter((c) => !c.nullable && c.default === undefined && !c.identity && c.generated === undefined).map((c) => c.name);
      for (const r of T(t.name)) {
        for (const k of Object.keys(r)) {
          expect(cols.has(k), `${t.name}.${k} không có trong DDL`).toBe(true);
          expect(cols.get(k)!.generated, `${t.name}.${k} là cột sinh`).toBeUndefined();
        }
        for (const k of required) expect(r[k] ?? null, `${t.name}.${k} NULL`).not.toBeNull();
      }
    }
  });

  it("kiểu giá trị khớp kiểu cột (số nguyên, numeric(p,s), boolean, date, timestamptz, uuid, jsonb, mảng, độ dài char/varchar, enum)", () => {
    const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
    const ISO_TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
    const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    for (const t of model.tables) for (const c of t.columns) {
      if (c.generated !== undefined) continue;
      const type = c.type.toLowerCase();
      for (const r of T(t.name)) {
        const v = r[c.name];
        if (v === null || v === undefined) continue;
        const where = `${t.name}.${c.name}=${JSON.stringify(v)}`;
        if (c.enumValues) expect(c.enumValues, where).toContain(v);
        else if (/^(bigint|integer|smallint)$/.test(type)) expect(Number.isInteger(v), where).toBe(true);
        else if (type.startsWith("numeric")) {
          const [, p, s] = /numeric\((\d+),(\d+)\)/.exec(type)!;
          expect(typeof v, where).toBe("number");
          expect(Math.abs(v as number), where).toBeLessThan(10 ** (Number(p) - Number(s)));
          expect(Math.round((v as number) * 10 ** Number(s)) / 10 ** Number(s), where).toBe(v);
        } else if (type === "boolean") expect(typeof v, where).toBe("boolean");
        else if (type === "date") expect(v as string, where).toMatch(ISO_DATE);
        else if (type === "timestamptz") expect(v as string, where).toMatch(ISO_TS);
        else if (type === "uuid") expect(v as string, where).toMatch(UUID);
        else if (type === "jsonb") expect(typeof v, where).toBe("object");
        else if (type === "text[]") expect(Array.isArray(v) && v.every((x) => typeof x === "string"), where).toBe(true);
        else if (/^char\(\d+\)$|^varchar\(\d+\)$/.test(type)) {
          expect(typeof v, where).toBe("string");
          expect((v as string).length, where).toBeLessThanOrEqual(Number(/\((\d+)\)/.exec(type)![1]));
        } else if (type === "text") expect(typeof v, where).toBe("string");
      }
    }
  });
});

describe("dữ liệu mock: toàn vẹn khoá (MCP-017)", () => {
  const tuple = (r: Row, cols: string[]) => JSON.stringify(cols.map((c) => r[c]));

  it("khoá chính và UNIQUE (kể cả kép, kể cả chỉ mục duy nhất một phần) không trùng", () => {
    for (const t of model.tables) {
      const rows = T(t.name);
      const check = (cols: string[], label: string, filter: (r: Row) => boolean = () => true) => {
        const seen = new Set<string>();
        for (const r of rows) {
          if (!filter(r) || cols.some((c) => r[c] === null || r[c] === undefined)) continue;
          const k = tuple(r, cols);
          expect(seen.has(k), `${t.name} ${label} trùng ${k}`).toBe(false);
          seen.add(k);
        }
      };
      if (t.primaryKey.length) check(t.primaryKey, "PK");
      for (const u of t.uniques) check(u, `UNIQUE(${u.join(",")})`);
      for (const ix of t.indexes ?? []) if (ix.unique && !ix.predicate) check(ix.columns, ix.name);
    }
    // chỉ mục duy nhất một phần: mỗi khách tối đa một liên hệ chính
    const primaries = T("crm_contacts").filter((r) => r.is_primary).map((r) => r.customer_id);
    expect(new Set(primaries).size).toBe(primaries.length);
  });

  it("mọi khoá ngoại trỏ tới hàng có thật (NULL được bỏ qua)", () => {
    for (const t of model.tables) for (const fk of t.foreignKeys) {
      const parent = model.tables.find((x) => x.name === fk.refTable)!;
      const keys = new Set(T(parent.name).map((r) => tuple(r, fk.refColumns)));
      for (const r of T(t.name)) {
        if (fk.columns.some((c) => r[c] === null)) continue;
        expect(keys.has(tuple(r, fk.columns)), `${t.name}(${fk.columns}) → ${fk.refTable}: ${tuple(r, fk.columns)}`).toBe(true);
      }
    }
  });

  it("khoá ngoại KHÔNG cho NULL thì không có NULL; khoá ngoại cho NULL thì thật sự có vài NULL ở các cột chủ chốt", () => {
    for (const col of ["manager_id", "epic_id", "sprint_id", "assignee_id", "parent_customer_id", "pull_request_id", "build_id"]) {
      const tbl = model.tables.find((t) => t.foreignKeys.some((f) => f.columns[0] === col))!;
      expect(T(tbl.name).some((r) => r[col] === null), `${tbl.name}.${col} không có NULL nào`).toBe(true);
    }
  });
});

describe("dữ liệu mock: nhất quán nghiệp vụ (ngày tháng, tiền, quan hệ)", () => {
  const emp = ids("hr_employees");
  const employed = (id: number, at: number) => {
    const e = emp.get(id)!;
    return d(e.hired_on) <= at && (e.terminated_on === null || at <= d(e.terminated_on));
  };

  it("nhân sự: ngày vào / nghỉ, trạng thái, quản lý có id nhỏ hơn, cây phòng ban", () => {
    for (const e of T("hr_employees")) {
      if (e.terminated_on !== null) expect(d(e.terminated_on)).toBeGreaterThanOrEqual(d(e.hired_on));
      expect(e.status === "terminated").toBe(e.terminated_on !== null);
      if (e.status === "probation") expect(d(e.hired_on)).toBeGreaterThan(TODAY - 91);
      if (e.manager_id !== null) expect(e.manager_id as number).toBeLessThan(e.id as number);
      expect(e.email).toMatch(/^nv\d{4}@example\.com$/);
    }
    expect(T("hr_employees").filter((e) => e.manager_id === null)).toHaveLength(1);
    for (const dpt of T("hr_departments")) if (dpt.parent_id !== null) expect(dpt.parent_id as number).toBeLessThan(dpt.id as number);
    expect(A.post.filter((s) => s.startsWith("UPDATE hr_departments SET head_employee_id")).length).toBe(14);
  });

  it("hợp đồng: nối tiếp nhau, bắt đầu đúng ngày vào, kết thúc đúng ngày nghỉ, lương trong khung", () => {
    const byEmp = new Map<number, Row[]>();
    for (const c of T("hr_contracts")) byEmp.set(c.employee_id as number, [...(byEmp.get(c.employee_id as number) ?? []), c]);
    expect(byEmp.size).toBe(T("hr_employees").length);
    for (const [id, list] of byEmp) {
      const e = emp.get(id)!;
      expect(list[0].start_date).toBe(e.hired_on);
      for (let i = 0; i < list.length; i++) {
        if (list[i].end_date !== null) expect(d(list[i].end_date)).toBeGreaterThan(d(list[i].start_date));
        if (i > 0) expect(list[i].start_date).toBe(list[i - 1].end_date);
        if (i < list.length - 1) expect(list[i].end_date).not.toBeNull();
      }
      if (e.terminated_on !== null) expect(list[list.length - 1].end_date).not.toBeNull();
    }
  });

  it("phiếu lương: mỗi người một phiếu mỗi kỳ, chỉ khi đang làm việc; tiền thực nhận dương", () => {
    const periods = ids("hr_payroll_periods");
    for (const s of T("hr_payslips")) {
      const p = periods.get(s.period_id as number)!;
      const e = emp.get(s.employee_id as number)!;
      expect(d(e.hired_on)).toBeLessThanOrEqual(d(p.period_end));
      if (e.terminated_on !== null) expect(d(e.terminated_on)).toBeGreaterThanOrEqual(d(p.period_start));
      expect((s.gross as number) - (s.tax as number) - (s.insurance as number)).toBeGreaterThan(0);
      expect(s.paid_at !== null).toBe(p.status === "paid");
    }
  });

  it("nghỉ phép: ngày hợp lệ, số ngày ≤ khoảng ngày, người duyệt chỉ trống khi chờ duyệt", () => {
    for (const l of T("hr_leave_requests")) {
      const span = d(l.end_date) - d(l.start_date) + 1;
      expect(span).toBeGreaterThanOrEqual(1);
      expect(l.days as number).toBeLessThanOrEqual(span);
      expect(l.days as number).toBeGreaterThan(0);
      expect(d(l.start_date)).toBeGreaterThanOrEqual(d(emp.get(l.employee_id as number)!.hired_on));
      expect(l.approver_id === null).toBe(l.status === "pending");
    }
  });

  it("kỹ thuật: PR / build / triển khai / sự cố theo đúng trình tự thời gian", () => {
    const repos = ids("eng_repositories");
    const prs = ids("eng_pull_requests");
    for (const p of T("eng_pull_requests")) {
      expect(d(p.opened_at)).toBeGreaterThanOrEqual(d(repos.get(p.repo_id as number)!.created_on));
      expect(employed(p.author_id as number, d(p.opened_at))).toBe(true);
      if (p.merged_at !== null) expect(mins(p.merged_at)).toBeGreaterThanOrEqual(mins(p.opened_at));
      expect(p.status === "merged").toBe(p.merged_at !== null);
      expect(mins(p.opened_at)).toBeLessThanOrEqual(NOW_MIN);
    }
    for (const b of T("eng_builds")) {
      expect(mins(b.started_at)).toBeLessThanOrEqual(NOW_MIN);
      if (b.pull_request_id !== null) {
        const pr = prs.get(b.pull_request_id as number)!;
        expect(b.repo_id).toBe(pr.repo_id);
        expect(mins(b.started_at)).toBeGreaterThan(mins(pr.opened_at));
      }
      expect(b.duration_s === null).toBe(b.status === "queued" || b.status === "running");
    }
    const releases = ids("eng_releases");
    const products = ids("eng_products");
    for (const r of T("eng_releases")) expect(d(r.released_on)).toBeGreaterThan(d(products.get(r.product_id as number)!.launched_on));
    const envOrder = new Map<number, Row[]>();
    for (const dep of T("eng_deployments")) {
      expect(employed(dep.deployed_by as number, d(dep.deployed_at))).toBe(true);
      expect(mins(dep.deployed_at)).toBeLessThanOrEqual(NOW_MIN);
      const rel = releases.get(dep.release_id as number)!;
      if (dep.build_id !== null) {
        const b = ids("eng_builds").get(dep.build_id as number)!;
        expect(repos.get(b.repo_id as number)!.product_id).toBe(rel.product_id);
        expect(b.status).toBe("passed");
      }
      envOrder.set(dep.release_id as number, [...(envOrder.get(dep.release_id as number) ?? []), dep]);
    }
    for (const inc of T("eng_incidents")) {
      expect(inc.status === "resolved").toBe(inc.resolved_at !== null);
      if (inc.resolved_at !== null) {
        expect(mins(inc.resolved_at)).toBeGreaterThanOrEqual(mins(inc.started_at));
        expect(mins(inc.resolved_at)).toBeLessThanOrEqual(NOW_MIN);
      }
    }
    const incidents = ids("eng_incidents");
    for (const pm of T("eng_postmortems")) {
      const inc = incidents.get(pm.incident_id as number)!;
      expect(inc.resolved_at).not.toBeNull();
      expect(d(pm.published_on)).toBeGreaterThanOrEqual(d(inc.resolved_at));
      expect(d(pm.published_on)).toBeLessThanOrEqual(TODAY);
      expect(Array.isArray(pm.action_items) && (pm.action_items as unknown[]).length > 0).toBe(true);
    }
    const dag = new Set<string>();
    for (const e of T("eng_service_dependencies")) {
      expect(e.service_id).not.toBe(e.depends_on_id);
      expect(dag.has(`${e.depends_on_id}-${e.service_id}`), "vòng phụ thuộc 2 chiều").toBe(false);
      dag.add(`${e.service_id}-${e.depends_on_id}`);
    }
  });

  it("dự án: sprint nối tiếp nhau, issue nhất quán trạng thái / ngày / sprint, timesheet đúng người đang làm", () => {
    const bySprint = new Map<number, Row[]>();
    for (const s of T("pm_sprints")) bySprint.set(s.project_id as number, [...(bySprint.get(s.project_id as number) ?? []), s]);
    for (const list of bySprint.values()) {
      list.forEach((s, i) => {
        expect(s.number).toBe(i + 1);
        if (i > 0) expect(d(s.start_date)).toBe(d(list[i - 1].end_date) + 1);
      });
    }
    const projects = ids("pm_projects");
    const sprints = ids("pm_sprints");
    const epics = ids("pm_epics");
    for (const i of T("pm_issues")) {
      expect(d(i.created_at)).toBeGreaterThanOrEqual(d(projects.get(i.project_id as number)!.start_date));
      if (i.sprint_id !== null) expect(sprints.get(i.sprint_id as number)!.project_id).toBe(i.project_id);
      if (i.epic_id !== null) expect(epics.get(i.epic_id as number)!.project_id).toBe(i.project_id);
      const finished = i.status === "done" || i.status === "cancelled";
      expect(i.resolved_at !== null, `issue ${i.id as number}`).toBe(finished);
      if (i.resolved_at !== null) {
        expect(mins(i.resolved_at)).toBeGreaterThan(mins(i.created_at));
        expect(mins(i.resolved_at)).toBeLessThanOrEqual(NOW_MIN);
      }
      expect(employed(i.reporter_id as number, d(i.created_at))).toBe(true);
    }
    const issues = ids("pm_issues");
    for (const c of T("pm_issue_comments")) {
      const i = issues.get(c.issue_id as number)!;
      expect(mins(c.created_at)).toBeGreaterThan(mins(i.created_at));
      expect(employed(c.author_id as number, d(c.created_at))).toBe(true);
    }
    for (const t of T("pm_timesheets")) {
      expect(employed(t.employee_id as number, d(t.work_date))).toBe(true);
      expect(d(t.work_date)).toBeLessThan(TODAY);
      expect(t.hours as number).toBeGreaterThan(0);
      expect(t.hours as number).toBeLessThanOrEqual(24);
      if (t.issue_id !== null) expect(issues.get(t.issue_id as number)!.project_id).toBe(t.project_id);
    }
  });

  it("kinh doanh: hoá đơn khớp dòng và thanh toán, nằm trong thời hạn thuê bao; vé và phản hồi đúng trình tự", () => {
    const lineSum = new Map<number, number>();
    for (const l of T("crm_invoice_lines")) lineSum.set(l.invoice_id as number, (lineSum.get(l.invoice_id as number) ?? 0) + (l.quantity as number) * (l.unit_price as number));
    const paid = new Map<number, number>();
    for (const p of T("crm_payments")) paid.set(p.invoice_id as number, (paid.get(p.invoice_id as number) ?? 0) + (p.amount as number));
    const subs = ids("crm_subscriptions");
    const invoices = ids("crm_invoices");
    for (const inv of T("crm_invoices")) {
      expect(lineSum.get(inv.id as number), `hoá đơn ${inv.number as string}`).toBe(inv.total);
      expect(d(inv.due_on)).toBeGreaterThanOrEqual(d(inv.issued_on));
      if (inv.status === "paid") expect(paid.get(inv.id as number)).toBe(inv.total);
      else expect(paid.has(inv.id as number)).toBe(false);
      const sub = subs.get(inv.subscription_id as number)!;
      expect(sub.customer_id).toBe(inv.customer_id);
      expect(d(inv.issued_on)).toBeGreaterThanOrEqual(d(sub.started_on));
      if (sub.ends_on !== null) expect(d(inv.issued_on)).toBeLessThanOrEqual(d(sub.ends_on));
      expect(d(inv.issued_on)).toBeLessThanOrEqual(TODAY);
    }
    for (const p of T("crm_payments")) {
      const inv = invoices.get(p.invoice_id as number)!;
      expect(d(p.paid_on)).toBeGreaterThanOrEqual(d(inv.issued_on));
      expect(d(p.paid_on)).toBeLessThanOrEqual(TODAY);
    }
    const seqs = new Map<string, number[]>();
    for (const inv of T("crm_invoices")) {
      const [, year, seq] = /^HD-(\d{4})-(\d{6})$/.exec(inv.number as string)!;
      expect(year).toBe(String(inv.issued_on).slice(0, 4));
      seqs.set(year, [...(seqs.get(year) ?? []), Number(seq)]);
    }
    for (const list of seqs.values()) expect(list).toEqual(list.map((_, i) => i + 1));
    for (const s of T("crm_subscriptions")) if (s.ends_on !== null) expect(d(s.ends_on)).toBeGreaterThan(d(s.started_on));
    const customers = ids("crm_customers");
    for (const s of T("crm_subscriptions")) expect(d(s.started_on)).toBeGreaterThanOrEqual(d(customers.get(s.customer_id as number)!.created_on));

    const tickets = ids("crm_tickets");
    const contacts = ids("crm_contacts");
    for (const t of T("crm_tickets")) {
      if (t.contact_id !== null) expect(contacts.get(t.contact_id as number)!.customer_id).toBe(t.customer_id);
      expect(t.closed_at !== null).toBe(t.status === "resolved" || t.status === "closed");
      if (t.closed_at !== null) expect(mins(t.closed_at)).toBeGreaterThan(mins(t.opened_at));
      expect(mins(t.opened_at)).toBeLessThanOrEqual(NOW_MIN);
    }
    for (const r of T("crm_ticket_replies")) {
      const t = tickets.get(r.ticket_id as number)!;
      expect(mins(r.created_at)).toBeGreaterThan(mins(t.opened_at));
      expect(mins(r.created_at)).toBeLessThanOrEqual(t.closed_at ? mins(t.closed_at) : NOW_MIN);
      expect(r.author_employee_id === null).toBe(r.author_kind === "customer");
      if (r.author_employee_id !== null) expect(employed(r.author_employee_id as number, d(r.created_at))).toBe(true);
    }
  });

  it("hạ tầng và hệ thống: tài sản, đơn mua, chi phí, nhật ký, thông báo", () => {
    const laptopHolders = new Set<number>();
    for (const a of T("ops_assets")) {
      expect(a.assigned_to !== null).toBe(a.status === "assigned");
      if (a.assigned_to !== null) expect(emp.get(a.assigned_to as number)!.terminated_on).toBeNull();
      if (a.kind === "laptop" && a.assigned_to !== null) {
        expect(laptopHolders.has(a.assigned_to as number)).toBe(false);
        laptopHolders.add(a.assigned_to as number);
      }
    }
    for (const p of T("ops_purchase_orders")) expect(d(p.ordered_on)).toBeLessThan(TODAY);
    for (const c of T("ops_cloud_costs")) expect(d(c.month)).toBeLessThanOrEqual(TODAY);
    const pools: Record<string, Map<number, Row>> = {};
    for (const a of T("sys_audit_log")) {
      expect(employed(a.actor_id as number, d(a.occurred_at))).toBe(true);
      expect(mins(a.occurred_at)).toBeLessThanOrEqual(NOW_MIN);
      if (a.entity_id !== null) {
        pools[a.entity_type as string] ??= ids(a.entity_type as string);
        expect(pools[a.entity_type as string].has(a.entity_id as number), `${a.entity_type as string}#${a.entity_id as number}`).toBe(true);
      }
    }
    for (const n of T("sys_notifications")) {
      expect(employed(n.recipient_id as number, d(n.created_at))).toBe(true);
      if (n.read_at !== null) expect(mins(n.read_at)).toBeGreaterThanOrEqual(mins(n.created_at));
    }
  });
});

describe("dữ liệu mock: hoàn toàn giả, không có thông tin thật (public-release)", () => {
  const allStrings: Array<[string, string]> = [];
  const walk = (where: string, v: unknown) => {
    if (typeof v === "string") allStrings.push([where, v]);
    else if (Array.isArray(v)) v.forEach((x) => walk(where, x));
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(`${where}.${k}`, x);
  };
  for (const [t, rows] of Object.entries(data)) for (const r of rows) for (const [k, v] of Object.entries(r)) walk(`${t}.${k}`, v);

  it("email chỉ ở miền example.com; tên người đều có chữ 'Mẫu'; không chuỗi nào giống số điện thoại", () => {
    for (const [where, s] of allStrings) {
      for (const m of s.match(/[\w.+-]+@[\w.-]+/g) ?? []) expect(m, where).toMatch(/@example\.com$/);
      if (/(^|\.)full_name$/.test(where)) expect(s).toMatch(/Mẫu/);
      if (/\d{9,}/.test(s)) expect(s, where).toMatch(/^[0-9a-f]{40}$|^[0-9a-f]{8}-[0-9a-f]{4}-/);
      const plain = s.replace(/\b(HD|PO)-\d{4}-\d{4,6}\b|\bTS-\d{6}\b|\bGD-[0-9a-f]{8}\b/g, "");
      if (!/^\d{4}-\d{2}-\d{2}(T[\d:]+Z)?$|^[0-9a-f]{40}$|^[0-9a-f]{8}-[0-9a-f]{4}-/.test(plain)) expect(plain, where).not.toMatch(/\+?\d[\d .-]{8,}\d/);
    }
    expect(T("hr_employees").every((e) => /^Nhân viên Mẫu \d{4}$/.test(e.full_name as string))).toBe(true);
    expect(T("crm_customers").every((c) => /^Công ty Mẫu \d{3} /.test(c.name as string))).toBe(true);
  });
});
